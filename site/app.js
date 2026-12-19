(() => {
  "use strict";
  const DATA = window.SCHEME_DATA || { schemes: [], count: 0 };
  const ALL = DATA.schemes;
  const PAGE = 24;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- state ---------- */
  const state = { q: "", level: "", st: "", topics: new Set(), startupOnly: false, openOnly: false, newOnly: false, onlineOnly: false, sort: "relevance", shown: PAGE, savedView: false };
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
  let savedInit = []; try { savedInit = JSON.parse(store.get("ss-saved") || "[]"); } catch {}
  const saved = new Set(savedInit);
  const persistSaved = () => { store.set("ss-saved", JSON.stringify([...saved])); $("#savedCount").textContent = saved.size; };

  /* ---------- theme ---------- */
  const root = document.documentElement;
  $("#themeBtn").onclick = () => { root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"; store.set("ss-theme", root.dataset.theme); };

  /* ---------- index ---------- */
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = ymd(new Date());
  const recentCut = ymd(new Date(Date.now() - 45 * 864e5));
  ALL.forEach(s => {
    s._hay = [s.name, s.short, s.summary, s.ministry, s.department, (s.tags || []).join(" "), (s.states || []).join(" "), (s.topics || []).join(" ")].join(" ").toLowerCase();
    s._closed = !!(s.closeDate && s.closeDate.slice(0, 10) < today);
    s._org = s.ministry || s.department || (s.states || []).join(", ");
    s._new = !!(s.firstSeen && DATA.baselineDate && s.firstSeen > DATA.baselineDate && s.firstSeen >= recentCut);
    s._online = (s.applyModes || []).some(m => /online/i.test(m));
  });

  const states = new Map();
  ALL.forEach(s => (s.states || []).forEach(x => x !== "All" && states.set(x, (states.get(x) || 0) + 1)));
  const topicCount = new Map();
  ALL.forEach(s => (s.topics || []).forEach(t => topicCount.set(t, (topicCount.get(t) || 0) + 1)));

  /* ---------- hero stats ---------- */
  const countUp = (el, n) => {
    const t0 = performance.now(), d = 1100;
    const step = t => { const p = Math.min(1, (t - t0) / d); el.textContent = Math.round(n * (1 - Math.pow(1 - p, 3))).toLocaleString("en-IN"); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  countUp($("#stTotal"), ALL.length);
  countUp($("#stStartup"), ALL.filter(s => s.startupFocus).length);
  countUp($("#stCentral"), ALL.filter(s => s.level === "Central").length);
  countUp($("#stStates"), states.size);
  if (DATA.generatedAt) {
    const d = new Date(DATA.generatedAt);
    $("#stDate").textContent = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    $("#footMeta").textContent = `${ALL.length} schemes · data from myScheme & Startup India · refreshed daily · last update ${$("#stDate").textContent}`;
  }
  // sparkline: schemes per topic, purely decorative
  (() => {
    const vals = [...topicCount.values()].sort((a, b) => a - b);
    if (!vals.length) return;
    const max = Math.max(...vals);
    const pts = vals.map((v, i) => [i * (200 / Math.max(1, vals.length - 1)), 58 - (v / max) * 52]);
    $("#sparkPath").setAttribute("d", pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" "));
  })();

  /* ---------- filters UI ---------- */
  const stateSel = $("#stateSel");
  [...states.keys()].sort().forEach(s => stateSel.insertAdjacentHTML("beforeend", `<option value="${esc(s)}">${esc(s)} (${states.get(s)})</option>`));

  const topicChips = $("#topicChips");
  [...topicCount.entries()].sort((a, b) => b[1] - a[1]).forEach(([t, n]) =>
    topicChips.insertAdjacentHTML("beforeend", `<button class="chip" data-t="${esc(t)}">${esc(t)}<small>${n}</small></button>`));
  topicChips.onclick = e => {
    const b = e.target.closest(".chip"); if (!b) return;
    const t = b.dataset.t; state.topics.has(t) ? state.topics.delete(t) : state.topics.add(t);
    b.classList.toggle("on"); reset();
  };

  const quick = ["Seed fund", "Credit guarantee", "Women entrepreneurs", "Patent", "Incubation", "Export", "SC/ST", "Interest subsidy"];
  $("#quick").innerHTML = quick.map(q => `<button>${q}</button>`).join("");
  $("#quick").onclick = e => { if (e.target.tagName === "BUTTON") { $("#q").value = e.target.textContent; state.q = e.target.textContent.toLowerCase(); reset(); document.getElementById("explore").scrollIntoView(); } };

  $("#levelSeg").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    [...$("#levelSeg").children].forEach(x => x.classList.toggle("on", x === b));
    state.level = b.dataset.v; reset();
  };
  stateSel.onchange = () => { state.st = stateSel.value; reset(); };
  $("#startupOnly").onchange = e => { state.startupOnly = e.target.checked; reset(); };
  $("#openOnly").onchange = e => { state.openOnly = e.target.checked; reset(); };
  $("#newOnly").onchange = e => { state.newOnly = e.target.checked; reset(); };
  $("#onlineOnly").onchange = e => { state.onlineOnly = e.target.checked; reset(); };
  $("#sortSel").onchange = e => { state.sort = e.target.value; reset(); };
  let tmr; $("#q").oninput = e => { clearTimeout(tmr); tmr = setTimeout(() => { state.q = e.target.value.trim().toLowerCase(); reset(); }, 120); };
  $("#resetBtn").onclick = () => {
    Object.assign(state, { q: "", level: "", st: "", startupOnly: false, openOnly: false, newOnly: false, onlineOnly: false, savedView: false });
    state.topics.clear(); $("#q").value = ""; stateSel.value = ""; $("#startupOnly").checked = $("#openOnly").checked = $("#newOnly").checked = $("#onlineOnly").checked = false;
    [...$("#levelSeg").children].forEach((x, i) => x.classList.toggle("on", i === 0));
    topicChips.querySelectorAll(".on").forEach(c => c.classList.remove("on"));
    $("#savedBtn").classList.remove("on"); reset();
  };
  $("#savedBtn").onclick = () => { state.savedView = !state.savedView; $("#savedBtn").classList.toggle("on", state.savedView); reset(); document.getElementById("explore").scrollIntoView(); };
  $("#filterToggle").onclick = () => $("#filters").classList.toggle("open");
  document.addEventListener("keydown", e => {
    if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); $("#q").focus(); }
    if (e.key === "Escape") closeDrawer();
  });

  /* ---------- filtering ---------- */
  const score = (s, terms) => {
    let sc = s.startupFocus ? 3 : 0;
    if (s.level === "Central") sc += 1;
    for (const t of terms) { if (s.name.toLowerCase().includes(t)) sc += 6; if ((s.tags || []).join(" ").toLowerCase().includes(t)) sc += 3; }
    return sc;
  };
  function filtered() {
    const terms = state.q.split(/\s+/).filter(Boolean);
    let r = ALL.filter(s =>
      (!state.savedView || saved.has(s.id)) &&
      (!state.level || s.level === state.level) &&
      (!state.st || (s.states || []).includes(state.st) || (s.states || []).includes("All")) &&
      (!state.startupOnly || s.startupFocus) &&
      (!state.openOnly || !s._closed) &&
      (!state.newOnly || s._new) &&
      (!state.onlineOnly || s._online) &&
      [...state.topics].every(t => (s.topics || []).includes(t)) &&
      terms.every(t => s._hay.includes(t)));
    const by = {
      relevance: (a, b) => score(b, terms) - score(a, terms) || a.name.localeCompare(b.name),
      az: (a, b) => a.name.localeCompare(b.name),
      central: (a, b) => (a.level !== "Central") - (b.level !== "Central") || a.name.localeCompare(b.name),
      closing: (a, b) => (a.closeDate || "9999").localeCompare(b.closeDate || "9999"),
      newest: (a, b) => (b.firstSeen || "").localeCompare(a.firstSeen || "") || a.name.localeCompare(b.name),
    };
    return r.sort(by[state.sort]);
  }

  const hl = (text, terms) => {
    let h = esc(text);
    terms.filter(t => t.length > 1).forEach(t => { h = h.replace(new RegExp("(" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"), "<mark>$1</mark>"); });
    return h;
  };

  const arrowSvg = `<svg viewBox="0 0 24 24"><path d="M7 17L17 7M9 7h8v8"/></svg>`;
  const applyHref = s => s.applyUrl || s.sourceUrl;
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const bookmarkSvg = `<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>`;
  function card(s, terms, i) {
    const lvl = s.level === "Central" ? "central" : "state";
    const where = s.level === "Central" ? "Central" : (s.states || [])[0] || "State";
    return `<article class="card" data-id="${esc(s.id)}" tabindex="0" style="animation-delay:${Math.min(i, 12) * 25}ms">
      <div class="c-top">
        <span class="badge ${lvl}">${esc(where)}</span>
        ${s._new ? '<span class="badge new">New</span>' : ""}
        ${s.startupFocus ? '<span class="badge hot">Startup</span>' : ""}
        ${s._closed ? '<span class="badge closed">Closed</span>' : ""}
        <button class="c-save ${saved.has(s.id) ? "on" : ""}" data-save="${esc(s.id)}" aria-label="Save">${bookmarkSvg}</button>
      </div>
      <h3 class="c-title">${hl(s.name, terms)}</h3>
      <p class="c-org">${esc(s._org)}</p>
      <p class="c-sum">${hl(s.summary, terms)}</p>
      <div class="c-foot">
        <div class="c-tags">${(s.topics || []).slice(0, 2).map(t => `<span>${esc(t)}</span>`).join("")}</div>
        <a class="apply-btn" href="${esc(applyHref(s))}" target="_blank" rel="noopener" data-apply>${s.applyUrl ? "Apply" : "Details"} ${arrowSvg}</a>
      </div>
    </article>`;
  }

  let current = [];
  function render() {
    current = filtered();
    const terms = state.q.split(/\s+/).filter(Boolean);
    const list = current.slice(0, state.shown);
    $("#grid").innerHTML = list.map((s, i) => card(s, terms, i)).join("");
    $("#resultCount").innerHTML = `<b>${current.length.toLocaleString("en-IN")}</b> ${current.length === 1 ? "scheme" : "schemes"}${state.savedView ? " saved" : ""}`;
    $("#moreBtn").hidden = current.length <= state.shown;
    $("#empty").hidden = current.length > 0;
  }
  function reset() { state.shown = PAGE; render(); }
  $("#moreBtn").onclick = () => {
    const terms = state.q.split(/\s+/).filter(Boolean);
    const from = state.shown; state.shown += PAGE;
    $("#grid").insertAdjacentHTML("beforeend", current.slice(from, state.shown).map((s, i) => card(s, terms, i)).join(""));
    $("#moreBtn").hidden = current.length <= state.shown;
  };

  const toggleSave = id => {
    saved.has(id) ? saved.delete(id) : saved.add(id); persistSaved();
    document.querySelectorAll(`[data-save="${CSS.escape(id)}"]`).forEach(b => b.classList.toggle("on", saved.has(id)));
    $("#dSave").classList.toggle("on", saved.has(id));
    toast(saved.has(id) ? "Saved to your list" : "Removed from saved");
    if (state.savedView) render();
  };
  $("#grid").addEventListener("click", e => {
    const sv = e.target.closest("[data-save]");
    if (sv) { e.stopPropagation(); toggleSave(sv.dataset.save); return; }
    if (e.target.closest("[data-apply]")) return;
    const c = e.target.closest(".card"); if (c) openDrawer(c.dataset.id);
  });
  $("#grid").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.classList.contains("card")) openDrawer(e.target.dataset.id); });

  /* ---------- tiny markdown ---------- */
  function md(src = "") {
    src = src.replace(/<br\s*\/?>/gi, "\n").replace(/\r/g, "");
    const inline = t => esc(t)
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
    const out = []; let list = null;
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    for (let raw of src.split("\n")) {
      const line = raw.trim().replace(/^>\s*/, "");
      if (!line) { close(); continue; }
      if (/^\|/.test(line)) {
        close();
        if (/^\|[\s:|-]+\|$/.test(line)) continue;
        const cells = line.replace(/^\||\|$/g, "").split("|").map(c => `<td>${inline(c.trim())}</td>`).join("");
        if (out.length && out[out.length - 1].endsWith("</tr>")) out[out.length - 1] += `<tr>${cells}</tr>`; else out.push(`<tr>${cells}</tr>`);
        continue;
      }
      let m;
      if ((m = line.match(/^(?:[•\-*]|\d+[.)])\s+(.*)/))) {
        const tag = /^\d/.test(line) ? "ol" : "ul";
        if (list !== tag) { close(); out.push(`<${tag}>`); list = tag; }
        out.push(`<li>${inline(m[1])}</li>`); continue;
      }
      close();
      if ((m = line.match(/^#{1,6}\s+(.*)/))) out.push(`<h4>${inline(m[1])}</h4>`);
      else out.push(`<p>${inline(line)}</p>`);
    }
    close();
    return out.join("").replace(/(<tr>.*?<\/tr>)(?!<tr>)/gs, m => m.startsWith("<tr>") ? `<table>${m}</table>` : m);
  }

  /* ---------- drawer ---------- */
  const drawer = $("#drawer"), scrim = $("#scrim");
  let openId = null;
  function openDrawer(id) {
    const s = ALL.find(x => x.id === id); if (!s) return;
    openId = id;
    const tabs = [
      ["Overview", s.details || s.summary],
      ["Benefits", s.benefits],
      ["Eligibility", s.eligibility],
      ["How to apply", (s.apply || []).filter(a => (a.steps || "").trim()).map(a => `<span class="mode">${esc(a.mode || "")}</span>${md(a.steps)}`).join(""), true],
      ["Documents", s.documents],
      ["Not covered", s.exclusions],
    ].filter(t => t[1] && t[1].replace(/<[^>]+>/g, "").trim());
    const officialRefs = (s.refs || []).slice(0, 4);
    const facts = [
      ["Level", s.level === "Central" ? "Central Government" : "State Government"],
      ["Where", (s.states || []).join(", ") === "All" ? "All of India" : (s.states || []).join(", ")],
      ["Benefit type", s.benefitTypes || "–"],
      ["Scheme type", s.schemeType || (s.level === "State" ? "State scheme" : "–")],
    ];
    if (s.closeDate) facts.push(["Closes", new Date(s.closeDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })]);
    if ((s.targetBeneficiaries || []).length) facts.push(["For", s.targetBeneficiaries.join(", ")]);
    if ((s.applyModes || []).length) facts.push(["Apply", s.applyModes.join(" / ")]);
    if (s._new) facts.push(["Added", new Date(s.firstSeen).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })]);

    $("#dBody").innerHTML = `
      <div class="d-meta">
        <span class="badge ${s.level === "Central" ? "central" : "state"}">${esc(s.level)}</span>
        ${s._new ? '<span class="badge new">New</span>' : ""}
        ${s.startupFocus ? '<span class="badge hot">Startup</span>' : ""}
        ${s._closed ? '<span class="badge closed">Closed</span>' : ""}
        ${(s.topics || []).map(t => `<span class="badge closed">${esc(t)}</span>`).join("")}
      </div>
      <h2 class="d-title" id="dTitle">${esc(s.name)}</h2>
      <p class="d-org">${esc([s.ministry, s.department].filter(Boolean).join(" · ") || s._org)}</p>
      <p class="d-sum">${esc(s.summary)}</p>
      <div class="d-facts">${facts.map(f => `<div class="fact"><span>${esc(f[0])}</span><b>${esc(f[1])}</b></div>`).join("")}</div>
      <div class="d-cta">
        ${s.applyUrl ? `<a class="btn primary" href="${esc(s.applyUrl)}" target="_blank" rel="noopener">Apply on ${esc(host(s.applyUrl))} ${arrowSvg}</a>` : ""}
        ${officialRefs.filter(r => r.url !== s.applyUrl).map(r => `<a class="btn" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title || "Official link")} ${arrowSvg}</a>`).join("")}
        <a class="btn ${s.applyUrl ? "" : "primary"}" href="${esc(s.sourceUrl)}" target="_blank" rel="noopener">View on ${esc(s.source)} ${arrowSvg}</a>
      </div>
      <div class="tabs" role="tablist">${tabs.map((t, i) => `<button role="tab" data-i="${i}" class="${i ? "" : "on"}">${t[0]}</button>`).join("")}</div>
      ${tabs.map((t, i) => `<div class="panel" data-p="${i}" ${i ? "hidden" : ""}>${t[2] ? t[1] : md(t[1])}</div>`).join("")}
      <p class="d-src">Source: ${esc(s.source)}. Confirm the latest rules on the official site before applying.</p>`;
    $("#dBody").querySelector(".tabs").onclick = e => {
      const b = e.target.closest("button"); if (!b) return;
      $("#dBody").querySelectorAll(".tabs button").forEach(x => x.classList.toggle("on", x === b));
      $("#dBody").querySelectorAll(".panel").forEach(p => p.hidden = p.dataset.p !== b.dataset.i);
    };
    $("#dSave").classList.toggle("on", saved.has(id));
    scrim.hidden = false; drawer.classList.add("open"); drawer.setAttribute("aria-hidden", "false");
    $("#dBody").scrollTop = 0; document.body.style.overflow = "hidden";
    history.replaceState(null, "", "#s-" + id);
    $("#closeBtn").focus();
  }
  function closeDrawer() {
    if (!drawer.classList.contains("open")) return;
    drawer.classList.remove("open"); drawer.setAttribute("aria-hidden", "true"); scrim.hidden = true;
    document.body.style.overflow = ""; history.replaceState(null, "", location.pathname + location.search);
    const c = openId && document.querySelector(`.card[data-id="${CSS.escape(openId)}"]`); if (c) c.focus();
    openId = null;
  }
  $("#closeBtn").onclick = closeDrawer; scrim.onclick = closeDrawer;
  $("#dSave").onclick = () => openId && toggleSave(openId);
  $("#dShare").onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); toast("Link copied"); } catch { toast("Copy the address bar to share"); }
  };

  let tt; function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 1800); }

  /* ---------- where to apply ---------- */
  const PORTALS = [
    ["Startup India", "https://www.startupindia.gov.in", "Get DPIIT startup recognition, the 80-IAC tax holiday and the National Startup Awards.", "Start here"],
    ["Udyam Registration", "https://udyamregistration.gov.in", "Free MSME registration. Most MSME subsidies and loans ask for your Udyam number.", "Start here"],
    ["Startup India Seed Fund", "https://seedfund.startupindia.gov.in", "Apply for seed grants and loans of up to ₹50 lakh through approved incubators.", "Funding"],
    ["JanSamarth", "https://www.jansamarth.in", "One portal for government-linked loans, including the Credit Guarantee Scheme for Startups.", "Loans"],
    ["PMEGP e-Portal", "https://www.kviconline.gov.in/pmegpeportal/pmegphome/index.jsp", "Apply for PMEGP margin-money subsidy on loans for new micro enterprises.", "Subsidy"],
    ["MeitY Startup Hub", "https://msh.meity.gov.in", "Tech startup programmes such as SAMRIDH, GENESIS and TIDE 2.0.", "Tech"],
    ["BIRAC", "https://birac.nic.in", "Biotech grants including the Biotechnology Ignition Grant (BIG).", "Biotech"],
    ["Atal Innovation Mission", "https://aim.gov.in", "Find an Atal Incubation Centre and AIM innovation challenges.", "Incubation"],
    ["NIDHI (DST)", "https://nidhi.dst.gov.in", "PRAYAS prototype grants, EIR fellowships and seed support via DST incubators.", "Grants"],
    ["IP India", "https://ipindia.gov.in", "File patents and trademarks. Recognised startups get fee rebates.", "IP"],
    ["GeM", "https://gem.gov.in", "Sell to government buyers. Startups get relaxed turnover and experience norms.", "Market access"],
    ["National Single Window", "https://www.nsws.gov.in", "Approvals and registrations from central ministries and states in one place.", "Approvals"],
    ["myScheme", "https://www.myscheme.gov.in", "The government's full scheme directory, where this site's data comes from.", "Directory"],
  ];
  $("#portalGrid").innerHTML = PORTALS.map(([n, u, d, t], i) => `<a class="portal ${i < 2 ? "first" : ""}" href="${u}" target="_blank" rel="noopener">${arrowSvg}<b>${esc(n)}</b><span>${esc(d)}</span><small>${esc(t)} · ${esc(host(u))}</small></a>`).join("");
  (() => {
    const by = new Map();
    ALL.forEach(s => { if (s.level !== "State" || !s.applyUrl) return; const h = host(s.applyUrl); (s.states || []).forEach(st => { if (st === "All") return; const m = by.get(st) || new Map(); m.set(h, (m.get(h) || { n: 0, url: s.applyUrl })); m.get(h).n++; by.set(st, m); }); });
    const rows = [...by.entries()].map(([st, m]) => { const [h, v] = [...m.entries()].sort((a, b) => b[1].n - a[1].n)[0]; return { st, h, n: v.n, url: "https://" + h }; })
      .filter(r => r.n >= 2).sort((a, b) => a.st.localeCompare(b.st));
    $("#statePortalGrid").innerHTML = rows.map(r => `<a class="portal" href="${esc(r.url)}" target="_blank" rel="noopener">${arrowSvg}<b>${esc(r.st)}</b><small>${esc(r.h)} · used by ${r.n} schemes</small></a>`).join("");
  })();

  /* ---------- news ---------- */
  const NEWS = (window.NEWS_DATA && window.NEWS_DATA.stories) || [];
  const nState = { topic: "", source: "" };
  const ago = iso => {
    if (!iso) return "";
    const m = Math.round((Date.now() - new Date(iso)) / 6e4);
    if (m < 60) return `${Math.max(1, m)}m ago`;
    if (m < 1440) return `${Math.round(m / 60)}h ago`;
    if (m < 10080) return `${Math.round(m / 1440)}d ago`;
    return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  };
  const story = (n, i = 0) => `<a class="story" href="${esc(n.link)}" target="_blank" rel="noopener" style="animation-delay:${Math.min(i, 12) * 25}ms">
      <div class="s-img">${n.image ? `<img src="${esc(n.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</div>
      <div class="s-body">
        <div class="s-meta"><span class="s-src">${esc(n.source)}</span><span>·</span><time datetime="${esc(n.date || "")}">${esc(ago(n.date))}</time></div>
        <h3 class="s-title">${esc(n.title)}</h3>
        <p class="s-sum">${esc(n.summary)}</p>
        <div class="s-tags">${(n.topics || []).map(t => `<span>${esc(t)}</span>`).join("")}</div>
      </div>
    </a>`;
  function renderNews() {
    const list = NEWS.filter(n => (!nState.topic || (n.topics || []).includes(nState.topic)) && (!nState.source || n.source === nState.source));
    const lead = !nState.topic && !nState.source ? list.find(n => n.image) : null;
    $("#newsLead").innerHTML = lead ? story(lead) : "";
    $("#newsGrid").innerHTML = list.filter(n => n !== lead).map(story).join("");
    $("#newsEmpty").hidden = list.length > 0;
  }
  (() => {
    const tc = new Map(); NEWS.forEach(n => (n.topics || []).forEach(t => tc.set(t, (tc.get(t) || 0) + 1)));
    const chip = (attr, v, label, on) => `<button class="chip ${on ? "on" : ""}" data-${attr}="${esc(v)}">${esc(label)}</button>`;
    $("#newsTopics").innerHTML = chip("topic", "", "All news", true) + [...tc.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => chip("topic", t, t)).join("");
    const srcs = [...new Set(NEWS.map(n => n.source))];
    $("#newsSources").innerHTML = chip("source", "", "All sources", true) + srcs.map(x => chip("source", x, x)).join("");
    const bind = (el, key) => el.onclick = e => {
      const b = e.target.closest(".chip"); if (!b) return;
      el.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b));
      nState[key] = b.dataset[key]; renderNews();
    };
    bind($("#newsTopics"), "topic"); bind($("#newsSources"), "source");
    const nd = window.NEWS_DATA;
    if (nd && nd.generatedAt) $("#newsUpdated").textContent = `Updated ${ago(nd.generatedAt)} · refreshed every 6 hours`;
    $("#newsCredit").innerHTML = "Headlines from " + ((nd && nd.sources) || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`).join(", ") + ". Stories belong to their publishers.";
    document.getElementById("viewNews").addEventListener("error", e => { if (e.target.tagName === "IMG") e.target.remove(); }, true);
    renderNews();
  })();

  /* ---------- views ---------- */
  function showView() {
    const news = location.hash === "#news";
    $("#viewNews").hidden = !news; $("#viewSchemes").hidden = news;
    document.body.classList.toggle("on-news", news);
    $("#tabNews").classList.toggle("on", news); $("#tabSchemes").classList.toggle("on", !news);
    $("#tabNews").setAttribute("aria-selected", news); $("#tabSchemes").setAttribute("aria-selected", !news);
    if (news || location.hash === "#top") scrollTo(0, 0);
  }
  addEventListener("hashchange", showView);
  showView();

  /* ---------- boot ---------- */
  persistSaved();
  render();
  const fromHash = () => { const m = location.hash.match(/^#s-(.+)/); if (m && m[1] !== openId) openDrawer(decodeURIComponent(m[1])); };
  fromHash(); addEventListener("hashchange", fromHash);
})();
