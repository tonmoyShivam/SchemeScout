#!/usr/bin/env python3
"""
SchemeScout scraper
===================

Collects Indian government schemes that are relevant to startups and small
businesses, and writes them to ../data/schemes.json and ../site/data.js (the
file the website reads).

Sources
-------
1. myScheme (https://www.myscheme.gov.in) - the Government of India's national
   scheme directory (MeitY / NeGD). It aggregates central-ministry and state
   schemes and exposes the same JSON the public website uses.
   We pull every scheme that matches any of these searches:
     * keyword "startup"
     * keyword "entrepreneur"
     * category "Business & Entrepreneurship" + level "Central"
     * category "Business & Entrepreneurship" + employment "Self-Employed/ Entrepreneur"
   ...then fetch each scheme's full page data (benefits, eligibility,
   application steps, documents, official links).

2. Startup India (https://www.startupindia.gov.in) flagship programmes and any
   other official pages listed in EXTRA_SOURCES are added as hand-checked seed
   records (see seed_schemes.json) so the site always shows the core DPIIT
   programmes, even if a portal is down.

Usage
-----
    pip install requests
    python scrape.py                 # full scrape (~450 schemes, ~4 min)
    python scrape.py --limit 50      # quick test run
    python scrape.py --no-details    # list data only (fast)

Be polite: the default is 4 parallel requests with retries and back-off.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import json
import re
import sys
import time
from pathlib import Path

try:
    import requests
except ImportError:  # pragma: no cover
    sys.exit("Please `pip install requests` first.")

ROOT = Path(__file__).resolve().parent.parent
DATA_JSON = ROOT / "data" / "schemes.json"
SITE_JS = ROOT / "site" / "data.js"
SEED_JSON = Path(__file__).resolve().parent / "seed_schemes.json"

BASE = "https://www.myscheme.gov.in"
SEARCH = BASE + "/api/apisetu/search/schemes"
DETAIL = BASE + "/api/apisetu/schemes"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Referer": BASE + "/search",
    "Origin": BASE,
}

BIZ = {"identifier": "schemeCategory", "value": "Business & Entrepreneurship"}
QUERIES = [
    ([], "startup"),
    ([], "entrepreneur"),
    ([BIZ, {"identifier": "level", "value": "Central"}], ""),
    ([BIZ, {"identifier": "employmentStatus", "value": "Self-Employed/ Entrepreneur"}], ""),
]

session = requests.Session()
session.headers.update(HEADERS)


def get_json(url: str, params: dict | None = None, tries: int = 4):
    for attempt in range(tries):
        try:
            r = session.get(url, params=params, timeout=30)
            if r.status_code == 200:
                return r.json()
            if r.status_code in (403, 429, 500, 502, 503, 504):
                time.sleep(1.5 * (attempt + 1))
                continue
            r.raise_for_status()
        except requests.RequestException:
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed: {url} {params}")


def search_all(filters: list, keyword: str) -> list[dict]:
    out, start, total = [], 0, 1
    while start < total:
        params = {
            "lang": "en",
            "q": json.dumps(filters),
            "keyword": keyword,
            "sort": "",
            "from": start,
            "size": 100,
        }
        hits = get_json(SEARCH, params)["data"]["hits"]
        total = hits["page"]["total"]
        out += [h["fields"] for h in hits["items"]]
        start += 100
    return out


def fetch_detail(slug: str) -> dict:
    d = get_json(DETAIL, {"slug": slug, "lang": "en"})["data"]
    en = d.get("en") or {}
    sc = en.get("schemeContent") or {}
    bd = en.get("basicDetails") or {}
    docs = ""
    try:
        dj = get_json(f"{DETAIL}/{d['_id']}/documents", {"lang": "en"}, tries=2)
        docs = ((dj.get("data") or {}).get("en") or {}).get("documentsRequired_md", "")
    except Exception:
        pass
    return {
        "details": sc.get("detailedDescription_md") or "",
        "benefits": sc.get("benefits_md") or "",
        "exclusions": sc.get("exclusions_md") or "",
        "benefitTypes": (sc.get("benefitTypes") or {}).get("label", ""),
        "refs": [
            {"title": r.get("title", "Link"), "url": (r.get("url") or "").strip()}
            for r in sc.get("references") or []
            if (r.get("url") or "").strip().startswith("http")
        ],
        "eligibility": (en.get("eligibilityCriteria") or {}).get("eligibilityDescription_md", ""),
        "apply": [
            {"mode": a.get("mode"), "steps": a.get("process_md", "")}
            for a in en.get("applicationProcess") or []
        ],
        "documents": docs,
        "schemeType": (bd.get("schemeType") or {}).get("label", ""),
        "subCategory": [x["label"] for x in bd.get("schemeSubCategory") or []],
        "targetBeneficiaries": [x["label"] for x in bd.get("targetBeneficiaries") or []],
        "openDate": bd.get("schemeOpenDate"),
    }


# ---------------------------------------------------------------- normalise
STARTUP_WORDS = re.compile(
    r"start-?\s?ups?\b|incubat|accelerat|seed fund|venture capital|dpiit|founder",
    re.I,
)
TOPICS = {
    "Funding & Grants": r"grant|seed|fund|venture|equity|investment|capital",
    "Loans & Credit": r"loan|credit|interest subvention|guarantee|mudra|collateral",
    "Subsidies": r"subsid|reimburse|rebate|incentive|concession",
    "Tax Benefits": r"tax|gst|stamp duty|exemption",
    "Incubation & Mentoring": r"incubat|accelerat|mentor|bootcamp|hackathon",
    "Skilling & Training": r"training|skill|capacity building|workshop",
    "Patents & IP": r"patent|trademark|intellectual property|\bipr\b|copyright",
    "Market Access & Export": r"export|market|trade fair|exhibition|procurement|e-?commerce",
    "Manufacturing & PLI": r"manufactur|production linked|\bpli\b|plant|machinery",
    "Technology & R&D": r"research|r&d|technology|digital|electronics|software|\bai\b",
}


def classify(rec: dict) -> list[str]:
    text = " ".join(
        [rec["name"], rec["summary"], " ".join(rec["tags"]), rec.get("benefits", "")[:800]]
    )
    return [t for t, pat in TOPICS.items() if re.search(pat, text, re.I)] or ["Other Support"]


def normalise(f: dict, det: dict | None) -> dict:
    det = det or {}
    states = f.get("beneficiaryState") or ["All"]
    rec = {
        "id": f["slug"],
        "name": f.get("schemeName", "").strip(),
        "short": f.get("schemeShortTitle") or "",
        "level": f.get("level") or "",
        "states": states,
        "ministry": f.get("nodalMinistryName") or "",
        "department": f.get("nodalDepartmentName") or "",
        "categories": f.get("schemeCategory") or [],
        "tags": f.get("tags") or [],
        "closeDate": f.get("schemeCloseDate"),
        "summary": re.sub(r"\s+", " ", f.get("briefDescription") or "").strip(),
        "source": "myScheme",
        "sourceUrl": f"{BASE}/schemes/{f['slug']}",
        **det,
    }
    rec["topics"] = classify(rec)
    blob = " ".join([rec["name"], rec["summary"], " ".join(rec["tags"])])
    rec["startupFocus"] = bool(STARTUP_WORDS.search(blob))
    return rec


def write_outputs(records: list[dict]):
    records.sort(key=lambda r: (not r["startupFocus"], r["level"] != "Central", r["name"].lower()))
    payload = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "count": len(records),
        "sources": ["https://www.myscheme.gov.in", "https://www.startupindia.gov.in"],
        "schemes": records,
    }
    DATA_JSON.parent.mkdir(parents=True, exist_ok=True)
    DATA_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    SITE_JS.write_text(
        "window.SCHEME_DATA = " + json.dumps(payload, ensure_ascii=False) + ";\n", encoding="utf-8"
    )
    print(f"Wrote {len(records)} schemes -> {DATA_JSON} and {SITE_JS}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--no-details", action="store_true")
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()

    found: dict[str, dict] = {}
    for filters, kw in QUERIES:
        rows = search_all(filters, kw)
        print(f"  search {kw or filters[-1]['value']!r}: {len(rows)}")
        for r in rows:
            found[r["slug"]] = r
    items = list(found.values())[: a.limit or None]
    print(f"{len(items)} unique schemes")

    details: dict[str, dict] = {}
    if not a.no_details:
        with cf.ThreadPoolExecutor(a.workers) as ex:
            futs = {ex.submit(fetch_detail, f["slug"]): f["slug"] for f in items}
            for i, fut in enumerate(cf.as_completed(futs), 1):
                slug = futs[fut]
                try:
                    details[slug] = fut.result()
                except Exception as e:
                    print("  ! detail failed", slug, e)
                if i % 25 == 0:
                    print(f"  details {i}/{len(items)}")

    records = [normalise(f, details.get(f["slug"])) for f in items]

    if SEED_JSON.exists():
        seeds = json.loads(SEED_JSON.read_text(encoding="utf-8"))
        known = {r["name"].lower() for r in records}
        for s in seeds:
            if s["name"].lower() not in known:
                s.setdefault("topics", classify({**s, "benefits": s.get("benefits", "")}))
                records.append(s)

    write_outputs(records)


if __name__ == "__main__":
    main()
