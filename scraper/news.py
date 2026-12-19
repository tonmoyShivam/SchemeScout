#!/usr/bin/env python3
"""
SchemeScout news scraper
========================

Pulls the latest Indian startup-ecosystem headlines from publishers' public
RSS feeds and writes them to ../data/news.json and ../site/news.js.

Only the headline, a short excerpt, the date, the image and a link back to the
original article are kept, so readers always go to the publisher for the story.

Usage
-----
    pip install requests
    python news.py            # fetch all feeds
    python news.py --keep 80  # number of stories to keep (default 60)

The site's News tab reads site/news.js. The GitHub Action runs this every
6 hours.
"""
from __future__ import annotations

import argparse
import datetime as dt
import email.utils
import hashlib
import html
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

try:
    import requests
except ImportError:  # pragma: no cover
    sys.exit("Please `pip install requests` first.")

ROOT = Path(__file__).resolve().parent.parent
NEWS_JSON = ROOT / "data" / "news.json"
NEWS_JS = ROOT / "site" / "news.js"

# name, feed url, home page, needs relevance filter (general-interest feeds)
FEEDS = [
    ("Inc42", "https://inc42.com/feed/", "https://inc42.com", False),
    ("Entrackr", "https://entrackr.com/rss", "https://entrackr.com", False),
    ("YourStory", "https://yourstory.com/feed", "https://yourstory.com", True),
]

UA = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36 SchemeScoutNews/1.0",
    "Accept": "application/rss+xml, application/xml, text/xml, */*",
}
NS = {
    "media": "http://search.yahoo.com/mrss/",
    "content": "http://purl.org/rss/1.0/modules/content/",
}

RELEVANT = re.compile(
    r"start-?\s?up|founder|funding|raises?|raised|seed|series [a-f]|venture|vc\b|investor|unicorn|"
    r"ipo|drhp|acqui|valuation|revenue|fy2\d|d2c|fintech|edtech|saas|ev\b|dpiit|incubat|accelerat|"
    r"policy|government|scheme|sebi|rbi|meity|layoff|profit|loss",
    re.I,
)

TOPICS = [
    ("Funding", r"raise|raised|funding|seed|series [a-f]|pre-series|round|invest"),
    ("IPO & Markets", r"\bipo\b|drhp|listing|shares|m-cap|stock|sebi"),
    ("M&A", r"acqui|merger|buyout|takeover"),
    ("Policy", r"government|ministry|meity|dpiit|rbi|policy|guideline|scheme|regulat|court|nclt|gst|tax"),
    ("Results", r"revenue|profit|loss|fy2\d|financials|ebitda"),
    ("AI & Deep Tech", r"\bai\b|artificial intelligence|llm|semiconductor|chip|deeptech|deep tech|space|drone|robot"),
    ("People", r"ceo|founder exits|steps down|appoint|hires|layoff|attrition"),
]


def strip_html(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", s or "")
    s = html.unescape(html.unescape(s))
    return re.sub(r"\s+", " ", s).strip()


def excerpt(s: str, n: int = 240) -> str:
    s = strip_html(s)
    s = re.sub(r"The post .* appeared first on .*$", "", s).strip()
    if len(s) <= n:
        return s
    return s[:n].rsplit(" ", 1)[0].rstrip(",.;:") + "…"


def parse_date(s: str) -> str | None:
    try:
        d = email.utils.parsedate_to_datetime(s)
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        return d.astimezone(dt.timezone.utc).isoformat(timespec="seconds")
    except Exception:
        return None


def find_image(item: ET.Element) -> str:
    for tag in ("media:content", "media:thumbnail"):
        el = item.find(tag, NS)
        if el is not None and el.get("url"):
            return el.get("url")
    enc = item.find("enclosure")
    if enc is not None and (enc.get("type") or "image").startswith("image") and enc.get("url"):
        return enc.get("url")
    body = (item.findtext("content:encoded", "", NS) or "") + (item.findtext("description") or "")
    m = re.search(r'<img[^>]+src="([^"]+)"', body)
    return m.group(1) if m else ""


def topics_for(text: str) -> list[str]:
    return [name for name, pat in TOPICS if re.search(pat, text, re.I)][:3]


def fetch_feed(name: str, url: str, filter_relevant: bool) -> list[dict]:
    r = requests.get(url, headers=UA, timeout=30)
    r.raise_for_status()
    root = ET.fromstring(r.content)
    out = []
    for it in root.iter("item"):
        title = strip_html(it.findtext("title") or "")
        link = (it.findtext("link") or "").strip()
        if not title or not link:
            continue
        summary = excerpt(it.findtext("description") or "")
        cats = [strip_html(c.text or "") for c in it.findall("category")][:4]
        blob = " ".join([title, summary, " ".join(cats)])
        if filter_relevant and not RELEVANT.search(blob):
            continue
        out.append(
            {
                "id": hashlib.sha1(link.encode()).hexdigest()[:12],
                "title": title,
                "link": link,
                "source": name,
                "date": parse_date(it.findtext("pubDate") or ""),
                "summary": summary,
                "image": find_image(it),
                "topics": topics_for(blob),
            }
        )
    return out


def norm_title(t: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", t.lower())[:60]


def build(items: list[dict], keep: int, prev: list[dict]) -> list[dict]:
    # keep older stories we already had so the feed doesn't shrink between runs
    merged = {i["link"]: i for i in prev}
    merged.update({i["link"]: i for i in items})
    seen_titles, out = set(), []
    for i in sorted(merged.values(), key=lambda x: x.get("date") or "", reverse=True):
        nt = norm_title(i["title"])
        if nt in seen_titles:
            continue
        seen_titles.add(nt)
        out.append(i)
    return out[:keep]


def write(stories: list[dict], sources: list[dict]):
    payload = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "sources": sources,
        "count": len(stories),
        "stories": stories,
    }
    NEWS_JSON.parent.mkdir(parents=True, exist_ok=True)
    NEWS_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    NEWS_JS.write_text("window.NEWS_DATA = " + json.dumps(payload, ensure_ascii=False) + ";\n", encoding="utf-8")
    print(f"Wrote {len(stories)} stories -> {NEWS_JSON} and {NEWS_JS}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", type=int, default=60)
    a = ap.parse_args()
    try:
        prev = json.loads(NEWS_JSON.read_text(encoding="utf-8")).get("stories", [])
    except Exception:
        prev = []

    items, ok = [], 0
    for name, url, _home, filt in FEEDS:
        try:
            got = fetch_feed(name, url, filt)
            print(f"  {name}: {len(got)} stories")
            items += got
            ok += 1
        except Exception as e:
            print(f"  ! {name} failed: {e}")
    if not ok:
        sys.exit("All news feeds failed; keeping the previous news.")
    write(build(items, a.keep, prev), [{"name": n, "url": h} for n, _u, h, _f in FEEDS])


if __name__ == "__main__":
    main()
