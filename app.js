"use strict";
// Open IPMA weather: a static client for IPMA's JSON endpoints.
// Endpoint notes: https://github.com/open-ipma/docs

const API = "https://api.ipma.pt/";
const DEFAULT_ID = 1110600; // Lisboa
const LS = { locs: "oi.locs.v1", favs: "oi.favs", last: "oi.last", stn: "oi.stn", recent: "oi.recent", alerts: "oi.alerts" };
// The push alerts service (worker/ in this repo, on Cloudflare). Empty hides the Alerts card.
// localStorage "oi.pushApi" overrides it, for testing against a local `wrangler dev`.
const PUSH_API = (() => { try { return localStorage.getItem("oi.pushApi"); } catch { return null; } })() || "https://open-ipma-alerts.halves.workers.dev";

// Weather type names (idTipoTempo / idWeatherType) are in i18n.js, from open-data/weather-type-classe.json.
const TYPE = (code) => T().types[code] || "";
const ICON = { 1:"☀️", 2:"🌤️", 3:"⛅", 4:"☁️", 5:"🌥️", 6:"🌦️", 7:"🌦️", 8:"🌧️", 9:"🌧️", 10:"🌦️", 11:"🌧️", 12:"🌦️", 13:"🌦️", 14:"🌧️", 15:"🌦️", 16:"🌫️", 17:"🌫️", 18:"🌨️", 19:"🌩️", 20:"⛈️", 21:"🌨️", 22:"❄️", 23:"⛈️", 24:"☁️", 25:"🌤️", 26:"🌫️", 27:"☁️", 28:"🌨️", 29:"🌨️", 30:"🌨️" };
const NIGHT_ICON = { 1:"🌙", 2:"🌙", 25:"🌙", 3:"☁️", 6:"🌧️", 7:"🌧️", 10:"🌧️", 12:"🌧️", 13:"🌧️", 15:"🌧️" };
const OBS_DIR = { 0: "Calm", 1: "N", 2: "NE", 3: "E", 4: "SE", 5: "S", 6: "SW", 7: "W", 8: "NW", 9: "N" };
const warnType = (t) => T().warnTypes[t] || t;
const WARN_RANK = { yellow: 1, orange: 2, red: 3 };
const REGION = (id) => T().region[id];

// ---------- helpers ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
// IPMA sends most numbers as strings and uses -99 for "missing".
const num = (v) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) && n > -99 ? n : null; };
const utc = (s) => new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z");
const round = (v) => (v == null ? "–" : Math.round(v));
const show = (el, on = true) => { el.hidden = !on; };
const status = (t) => { $("#status").textContent = t; show($("#status"), !!t); };

// While the refresh button is working, requests use cache "reload": the browser skips its HTTP cache,
// and sw.js goes to the network too (and keeps the fresh copy for offline use). `net` counts the
// requests in flight, so the button knows when everything it started has arrived.
const net = { busy: 0, reload: false, idle: [], failed: 0 };
// When the data on screen came from IPMA, by file: {t, saved}. sw.js marks a response it answered from its
// saved copy (offline, or the network too slow) with x-oi-cached: <when that copy was fetched, or 0>.
// Place and station lists are left out: they change rarely and are kept for a day or more.
const got = new Map();
const forget = () => { memo.clear(); got.clear(); };
async function getJSON(path, { timeout = 20000, tries = 2 } = {}) {
  net.busy++;
  try {
    for (let i = 1; ; i++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeout);
      try {
        const r = await fetch(API + path, { signal: ctl.signal, cache: net.reload ? "reload" : "default" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        const saved = r.headers.get("x-oi-cached");
        if (!/(locations|stations)\.json$/.test(path)) {
          got.set(path, { saved: saved != null, t: saved == null ? Date.now() : Number(saved) || Date.parse(r.headers.get("last-modified")) || 0 });
        }
        if (saved == null) loadedAt = Date.now();
        fetchedAt();
        return data;
      } catch (e) {
        if (i >= tries && net.reload) net.failed++;
        if (i >= tries) throw e.name === "AbortError" ? new Error("timed out") : e;
        await new Promise((res) => setTimeout(res, 800));
      } finally { clearTimeout(timer); }
    }
  } finally {
    if (--net.busy === 0) { net.reload = false; net.idle.splice(0).forEach((f) => f()); }
  }
}

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// Shared fetches are memoised for the page's lifetime (data changes hourly at most).
const memo = new Map();
const once = (key, fn, ttl = 30 * 60e3) => {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.p;
  const p = fn().catch((e) => { memo.delete(key); throw e; });
  memo.set(key, { t: Date.now(), p });
  return p;
};

function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, a = Math.sin((lat2 - lat1) * r / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

// Sunrise/sunset (standard sunrise equation, as in suncalc). `day` is any instant on that UTC day.
function sunTimes(day, lat, lon) {
  const rad = Math.PI / 180, J1970 = 2440588, J2000 = 2451545, dayMs = 864e5, J0 = 0.0009;
  const noon = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 12);
  const d = noon / dayMs - 0.5 + J1970 - J2000;
  const lw = -lon * rad, phi = lat * rad, e = 23.4397 * rad;
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const transit = (a) => J2000 + a + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const w = Math.acos((Math.sin(-0.833 * rad) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)));
  const jNoon = transit(ds), jSet = transit(J0 + (w + lw) / (2 * Math.PI) + n);
  const toDate = (j) => new Date((j + 0.5 - J1970) * dayMs);
  return { rise: toDate(jNoon - (jSet - jNoon)), set: toDate(jSet) };
}

// ---------- state ----------
let LOCS = [], byId = new Map(), current = null, loadedAt = 0, seq = 0;
// Two separate views per place: the forecast, and station observations (#<id>/observations).
let view = "forecast", obsFor = null, fcFor = null;
const VIEWS = { forecast: { suffix: "" }, obs: { suffix: "/observations" }, warn: { suffix: "/warnings" }, map: { suffix: "/map" } };
const hashFor = (loc, v = view) => `#${loc.globalIdLocal}${VIEWS[v].suffix}`;

const tzOf = (loc) => (loc.idRegiao === 3 ? "Atlantic/Azores" : "Europe/Lisbon");
const fmt = (d, tz, o) => d.toLocaleString(T().locale, { timeZone: tz, ...o });
// Short weekday and day + month. Portuguese uses the usual three-letter forms ("Ter", "8 dez").
const wday = (d, tz) => LANG === "pt" ? PT_WD[new Date(ymd(d, tz) + "T12:00:00Z").getUTCDay()] : fmt(d, tz, { weekday: "short" });
const wdayLong = (d, tz) => cap(fmt(d, tz, { weekday: "long" }));
const dayMonth = (d, tz) => LANG === "pt" ? `${fmt(d, tz, { day: "numeric" })} ${fmt(d, tz, { month: "short" }).replace(".", "")}` : fmt(d, tz, { day: "numeric", month: "short" });
const stamp = (d, tz) => fmt(d, tz, { dateStyle: "medium", timeStyle: "short" });
const time = (d, tz) => fmt(d, tz, { hour: "2-digit", minute: "2-digit" });
const ymd = (d, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);

function icon(code, when, loc) {
  if (when && NIGHT_ICON[code]) {
    const s = sunTimes(when, loc.lat, loc.lon);
    if (when < s.rise || when > s.set) return NIGHT_ICON[code];
  }
  return ICON[code] || "·";
}

// ---------- locations ----------
// idDistrito: mainland districts 1-18, Madeira 31-32, Azores islands 41-49 (see open-data/distrits-islands.json).
const DISTRICT = {
  1: "Aveiro", 2: "Beja", 3: "Braga", 4: "Bragança", 5: "Castelo Branco", 6: "Coimbra", 7: "Évora", 8: "Faro", 9: "Guarda",
  10: "Leiria", 11: "Lisboa", 12: "Portalegre", 13: "Porto", 14: "Santarém", 15: "Setúbal", 16: "Viana do Castelo",
  17: "Vila Real", 18: "Viseu", 31: "Madeira", 32: "Porto Santo", 41: "Santa Maria", 42: "São Miguel", 43: "Terceira",
  44: "Graciosa", 45: "São Jorge", 46: "Pico", 47: "Faial", 48: "Flores", 49: "Corvo",
};
// Where a place is, in a few words: "Faro district", "Porto Santo, Madeira", "Terceira, Azores".
function areaOf(l) {
  const d = DISTRICT[l.idDistrito];
  if (l.idRegiao === 1) return d ? T().district(d) : T().mainland;
  const r = REGION(l.idRegiao);
  return d && d !== r ? `${d}, ${r}` : r || "";
}
// Browse groups: the 18 mainland districts, then Madeira and the Azores as one group each.
const groupOf = (l) => (l.idRegiao === 1 ? `d${l.idDistrito}` : `r${l.idRegiao}`);
// Accent- and punctuation-insensitive form, one output character per input character (so matches can be highlighted).
const fold = (s) => [...s].map((c) => {
  const b = c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return /^[a-z0-9]$/.test(b) ? b : " ";
}).join("");
const words = (s) => fold(s).split(" ").filter(Boolean);

async function loadLocations() {
  const cached = store.get(LS.locs);
  let locs = cached && Date.now() - cached.t < 7 * 864e5 ? cached.locs : null;
  if (!locs) {
    try {
      locs = await getJSON("public-data/forecast/locations.json");
      store.set(LS.locs, { t: Date.now(), locs });
    } catch (e) {
      if (!cached) throw e;
      locs = cached.locs; // stale is better than nothing
    }
  }
  LOCS = locs.map((l) => ({ ...l, lat: Number(l.latitude), lon: Number(l.longitude) }))
    .sort((a, b) => a.local.localeCompare(b.local, "pt"));
  // Names are unique today; if IPMA ever repeats one, add where it is.
  const counts = {};
  for (const l of LOCS) counts[l.local] = (counts[l.local] || 0) + 1;
  for (const l of LOCS) {
    l.dup = counts[l.local] > 1;
    l.key = words(l.local).join(" ");
    l.words = words(l.local);
    l.beach = /^praia\b/i.test(l.local);
    byId.set(l.globalIdLocal, l);
  }
  relabel();
}
// The area text ("Faro district" / "Distrito de Faro") follows the language; search matches it too.
function relabel() {
  for (const l of LOCS) {
    l.area = areaOf(l);
    l.label = l.dup ? `${l.local} (${l.area})` : l.local;
    l.awords = words(l.area);
  }
}

function nearest(lat, lon) {
  let best = null, bd = Infinity;
  for (const l of LOCS) { const d = km(lat, lon, l.lat, l.lon); if (d < bd) { bd = d; best = l; } }
  return best;
}

// ---------- favourites ----------
const favs = () => store.get(LS.favs, []);
function renderFavs() {
  const list = favs().map((id) => byId.get(id)).filter(Boolean);
  $("#favs").innerHTML = list.map((l) =>
    `<a href="${hashFor(l)}" class="chip${current && current.globalIdLocal === l.globalIdLocal ? " on" : ""}">${esc(l.label)}</a>`).join("");
  show($("#favs"), list.length > 0);
  if (current) {
    const on = favs().includes(current.globalIdLocal);
    $("#star").textContent = on ? "★" : "☆";
    $("#star").setAttribute("aria-pressed", String(on));
    $("#star").title = on ? T().unsave : T().save;
  }
}
function toggleFav() {
  if (!current) return;
  const id = current.globalIdLocal, f = favs();
  store.set(LS.favs, f.includes(id) ? f.filter((x) => x !== id) : [...f, id]);
  renderFavs();
}

// ---------- place picker ----------
// A search panel under the header field: a dropdown on desktop, a full-screen sheet on phones.
// Empty query: use my location, saved and recent places (with the temperature now), and browse by district.
// Typing: accent-insensitive word-prefix search over place names, then places in a matching district.
const PK = { open: false, group: null, active: -1, geo: "" };
const recents = () => store.get(LS.recent, []);
function remember(loc) {
  store.set(LS.recent, [loc.globalIdLocal, ...recents().filter((id) => id !== loc.globalIdLocal)].slice(0, 8));
}

// Temperature and sky for this hour, for saved and recent rows (same file as the forecast, kept 30 minutes).
const nowAt = (l) => once(`now${l.globalIdLocal}`, () => getJSON(`public-data/forecast/aggregate/${l.globalIdLocal}.json`))
  .then((recs) => pickHourly(recs)[0] || null);

function hl(name, toks) {
  if (!toks.length) return esc(name);
  const f = fold(name), on = new Array(f.length).fill(false);
  for (const t of toks) {
    for (let i = f.indexOf(t); i >= 0; i = f.indexOf(t, i + 1)) {
      if (i === 0 || f[i - 1] === " ") { for (let j = i; j < i + t.length; j++) on[j] = true; break; }
    }
  }
  const cs = [...name];
  let out = "", open = false;
  cs.forEach((c, i) => {
    if (on[i] !== open) { out += on[i] ? "<mark>" : "</mark>"; open = on[i]; }
    out += esc(c);
  });
  return out + (open ? "</mark>" : "");
}

function row(l, { toks = [], temp = false, area = true } = {}) {
  const on = current && current.globalIdLocal === l.globalIdLocal;
  return `<a class="pk-opt pk-row${on ? " on" : ""}" role="option" id="pk-${l.globalIdLocal}" href="#${l.globalIdLocal}" data-id="${l.globalIdLocal}">
    <span class="pk-n">${hl(l.local, toks)}${favs().includes(l.globalIdLocal) ? ' <span class="pk-star" aria-label="${T().savedMark}">★</span>' : ""}</span>
    ${area ? `<span class="pk-a">${esc(l.area)}</span>` : ""}
    ${temp ? `<span class="pk-t" data-now="${l.globalIdLocal}" aria-hidden="true"></span>` : ""}</a>`;
}
const section = (title, body, extra = "") => `<div role="group" aria-label="${esc(title)}" class="pk-sec"><h3>${esc(title)}${extra}</h3>${body}</div>`;

function search(q) {
  const toks = words(q), key = toks.join(" ");
  const hasAll = (ws) => toks.every((t) => ws.some((w) => w.startsWith(t)));
  const named = [], inArea = [];
  for (const l of LOCS) {
    let s = -1;
    if (l.key === key) s = 0;
    else if (l.key.startsWith(key)) s = 1;
    else if (hasAll(l.words)) s = 2;
    else if (l.key.includes(key)) s = 3;
    else if (hasAll([...l.words, ...l.awords])) { inArea.push(l); continue; }
    if (s >= 0) named.push([s, l]);
  }
  named.sort((a, b) => a[0] - b[0] || a[1].beach - b[1].beach || a[1].local.localeCompare(b[1].local, "pt"));
  inArea.sort((a, b) => a.beach - b.beach || a.local.localeCompare(b.local, "pt"));
  return { toks, named: named.map((x) => x[1]), inArea };
}

function renderPicker() {
  const box = $("#picker"), q = $("#loc").value.trim();
  let html = "";
  if (q) {
    const { toks, named, inArea } = search(q);
    if (named.length) html += section(T().nPlaces(named.length), named.slice(0, 40).map((l) => row(l, { toks })).join(""));
    if (inArea.length) {
      const areas = [...new Set(inArea.map((l) => l.area))];
      html += section(areas.length === 1 ? T().inArea(areas[0]) : T().inAreas, inArea.slice(0, 60).map((l) => row(l, { toks })).join(""));
    }
    if (!html) html = `<p class="pk-empty">${T().noMatch(esc(q), LOCS.length)}</p>`;
  } else if (PK.group) {
    const list = LOCS.filter((l) => groupOf(l) === PK.group), first = list[0];
    const name = PK.group[0] === "d" ? T().district(DISTRICT[first.idDistrito]) : REGION(first.idRegiao);
    const towns = list.filter((l) => !l.beach), beaches = list.filter((l) => l.beach);
    html = `<button type="button" class="pk-opt pk-back" id="pk-back" role="option">${T().allDistricts}</button>
      <h2 class="pk-title">${esc(name)} <span class="muted">${T().nPlaces(list.length)}</span></h2>` +
      section(beaches.length ? T().towns : T().places, towns.map((l) => row(l, { area: first.idRegiao !== 1 })).join("")) +
      (beaches.length ? section(T().beaches, beaches.map((l) => row(l, { area: false })).join("")) : "");
  } else {
    const saved = favs().map((id) => byId.get(id)).filter(Boolean);
    const recent = recents().map((id) => byId.get(id)).filter((l) => l && !saved.includes(l)).slice(0, 5);
    html = `<button type="button" class="pk-opt pk-row pk-geo" id="pk-geo" role="option">
        <span class="pk-n">${T().useLocation}</span><span class="pk-a">${esc(PK.geo || T().nearestHint)}</span></button>`;
    if (saved.length) html += section(T().saved, saved.map((l) => row(l, { temp: true })).join(""));
    if (recent.length) html += section(T().recent, recent.map((l) => row(l, { temp: true })).join(""),
      ` <button type="button" class="pk-clear" id="pk-clear">${T().clear}</button>`);
    const groups = new Map();
    for (const l of LOCS) { const g = groupOf(l); groups.set(g, (groups.get(g) || 0) + 1); }
    const order = [...groups.keys()].sort((a, b) => (a[0] === b[0] ? Number(a.slice(1)) - Number(b.slice(1)) : a[0] === "d" ? -1 : 1));
    const gname = (g) => (g[0] === "d" ? DISTRICT[g.slice(1)] : REGION(g.slice(1)));
    html += section(T().browse, `<div class="pk-grid">${order.sort((a, b) => (a[0] !== b[0] ? (a[0] === "d" ? -1 : 1) : gname(a).localeCompare(gname(b), "pt")))
      .map((g) => `<button type="button" class="pk-opt pk-dist" role="option" id="pk-g${g}" data-group="${g}">${esc(gname(g))} <span>${groups.get(g)}</span></button>`).join("")}</div>`);
  }
  box.innerHTML = html;
  PK.active = -1;
  $("#loc").removeAttribute("aria-activedescendant");
  for (const el of box.querySelectorAll("[data-now]")) {
    const l = byId.get(Number(el.dataset.now));
    nowAt(l).then((r) => {
      if (r) el.innerHTML = `${icon(r.idTipoTempo, utc(r.dataPrev), l)} <b>${round(num(r.tMed))}°</b>`;
    }).catch(() => {});
  }
}

function openPicker() {
  if (PK.open) return;
  PK.open = true;
  document.body.classList.add("picking");
  $("#loc").setAttribute("aria-expanded", "true");
  show($("#picker"));
  renderPicker();
}
function closePicker({ blur = true } = {}) {
  if (!PK.open) return;
  PK.open = false; PK.group = null; PK.geo = "";
  document.body.classList.remove("picking");
  $("#loc").setAttribute("aria-expanded", "false");
  $("#loc").removeAttribute("aria-activedescendant");
  $("#loc").value = "";
  show($("#picker"), false);
  if (blur) $("#loc").blur();
}
function choose(l) {
  if (!l) return;
  closePicker();
  select(l);
}
function moveActive(d) {
  const opts = [...$("#picker").querySelectorAll(".pk-opt")];
  if (!opts.length) return;
  PK.active = Math.max(0, Math.min(opts.length - 1, PK.active + d));
  opts.forEach((o, i) => o.classList.toggle("active", i === PK.active));
  const el = opts[PK.active];
  $("#loc").setAttribute("aria-activedescendant", el.id);
  el.scrollIntoView({ block: "nearest" });
}

function initPicker() {
  const input = $("#loc"), box = $("#picker");
  input.disabled = false;
  input.placeholder = T().searchN(LOCS.length);
  input.addEventListener("focus", openPicker);
  input.addEventListener("click", openPicker);
  input.addEventListener("input", () => { openPicker(); PK.group = null; renderPicker(); box.scrollTop = 0; });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); openPicker(); moveActive(e.key === "ArrowDown" ? 1 : -1); }
    else if (e.key === "Escape") { e.preventDefault(); if (PK.group) { PK.group = null; renderPicker(); } else closePicker(); }
  });
  $("#pick").addEventListener("submit", (e) => {
    e.preventDefault();
    const opts = [...box.querySelectorAll(".pk-opt")];
    const el = opts[PK.active] || (input.value.trim() && box.querySelector(".pk-row[data-id]"));
    if (el) el.click();
  });
  // Keep focus in the field while tapping inside the panel (so the phone keyboard doesn't flicker).
  box.addEventListener("pointerdown", (e) => { if (e.target.closest(".pk-opt, .pk-clear")) e.preventDefault(); });
  box.addEventListener("click", (e) => {
    const a = e.target.closest("[data-id]"), g = e.target.closest("[data-group]");
    if (a) { e.preventDefault(); choose(byId.get(Number(a.dataset.id))); }
    else if (g) { PK.group = g.dataset.group; renderPicker(); box.scrollTop = 0; }
    else if (e.target.closest("#pk-back")) { PK.group = null; renderPicker(); }
    else if (e.target.closest("#pk-clear")) { store.set(LS.recent, current ? [current.globalIdLocal] : []); renderPicker(); }
    else if (e.target.closest("#pk-geo")) {
      locate({
        progress: () => { PK.geo = T().finding; renderPicker(); },
        done: (l) => choose(l),
        fail: (msg) => { PK.geo = msg; renderPicker(); },
      });
    }
  });
  $("#pick-cancel").addEventListener("click", () => closePicker());
  document.addEventListener("pointerdown", (e) => { if (PK.open && !e.target.closest("#pick")) closePicker({ blur: false }); });
}

// ---------- rendering ----------
// ---------- warnings ----------
const AREA_PT = {
  AVR: "Aveiro", BJA: "Beja", BRG: "Braga", BGC: "Bragança", CBO: "Castelo Branco", CBR: "Coimbra", EVR: "Évora",
  FAR: "Faro", GDA: "Guarda", LRA: "Leiria", LSB: "Lisboa", PTG: "Portalegre", PTO: "Porto", STB: "Setúbal",
  STM: "Santarém", VCT: "Viana do Castelo", VIS: "Viseu", VRL: "Vila Real",
  MPS: "Porto Santo",
};
const WARN_ICON = {
  "Agitação Marítima": "🌊", "Neve": "❄️", "Nevoeiro": "🌫️", "Precipitação": "🌧️",
  "Tempo Frio": "🥶", "Tempo Quente": "🥵", "Trovoada": "⛈️", "Vento": "💨",
};
const LEVEL = ["", "yellow", "orange", "red"];
const areaName = (code) => T().areas[code] || AREA_PT[code] || code;
const lvlName = (i) => T().level[LEVEL[i]] || "";
// "Faro district" for mainland areas; island areas are named as they are ("Azores, western group").
const areaTitle = (code) => (T().areas[code] || code === "MPS" || !AREA_PT[code] ? areaName(code) : T().district(areaName(code)));
const warnTz = (code) => (/^A/.test(code) ? "Atlantic/Azores" : "Europe/Lisbon");
let WARN = null; // the warnings file, once loaded

const activeWarnings = (all, area) => (all || [])
  .filter((w) => (!area || w.idAreaAviso === area) && WARN_RANK[w.awarenessLevelID] && utc(w.endTime) > Date.now())
  .sort((a, b) => a.startTime.localeCompare(b.startTime) || WARN_RANK[b.awarenessLevelID] - WARN_RANK[a.awarenessLevelID]);
const worstOf = (ws) => ws.reduce((m, w) => Math.max(m, WARN_RANK[w.awarenessLevelID]), 0);

// The Warnings tab carries a count, coloured by the worst level, so warnings stay visible from other views.
function renderWarnBadge(loc) {
  const ws = activeWarnings(WARN, loc.idAreaAviso), worst = worstOf(ws);
  for (const a of document.querySelectorAll('[data-view="warn"]')) {
    let b = a.querySelector(".count");
    if (!ws.length) { if (b) b.remove(); a.removeAttribute("aria-description"); continue; }
    if (!b) { b = document.createElement("span"); b.className = "count"; a.append(b); }
    b.className = `count lvl-${LEVEL[worst]}`;
    b.textContent = ws.length;
    a.setAttribute("aria-description", T().badge(ws.length, lvlName(worst)));
  }
}

function renderWarnings(loc) {
  const tz = tzOf(loc), all = WARN || [];
  const ws = activeWarnings(all, loc.idAreaAviso);
  const day = (d) => {
    const k = ymd(d, tz), today = ymd(new Date(), tz), tmr = ymd(new Date(Date.now() + 864e5), tz);
    const name = k === today ? T().today : k === tmr ? T().tomorrow : wdayLong(d, tz);
    return `${name}, ${dayMonth(d, tz)}`;
  };
  const span = (w) => {
    const s = utc(w.startTime), e = utc(w.endTime), now = Date.now();
    const sameDay = ymd(s, tz) === ymd(e, tz);
    const end = `${sameDay ? "" : wday(e, tz) + " "}${time(e, tz)}`;
    return s <= now ? T().until(end) : `${time(s, tz)} – ${end}`;
  };
  const head = $("#warn-here");
  if (!ws.length) {
    head.className = "card warn-here none";
    head.innerHTML = `<h2>${esc(areaTitle(loc.idAreaAviso))}</h2>
      <p class="ok"><span aria-hidden="true">✓</span> ${T().noWarnHere}</p>`;
  } else {
    // Group by the local day each warning starts (ongoing ones go under today).
    const groups = new Map();
    for (const w of ws) {
      const s = utc(w.startTime), k = s <= Date.now() ? ymd(new Date(), tz) : ymd(s, tz);
      if (!groups.has(k)) groups.set(k, { label: day(s <= Date.now() ? new Date() : s), items: [] });
      groups.get(k).items.push(w);
    }
    head.className = `card warn-here lvl-${LEVEL[worstOf(ws)]}`;
    head.innerHTML = `<h2>${esc(areaTitle(loc.idAreaAviso))} · ${T().nWarnings(ws.length)}</h2>
      ${[...groups.values()].map((g) => `<h3>${esc(g.label)}</h3><ul class="wlist">${g.items.map((w) => `
        <li class="lvl-${esc(w.awarenessLevelID)}">
          <span class="wi" aria-hidden="true">${WARN_ICON[w.awarenessTypeName] || "⚠️"}</span>
          <div><div class="wt"><strong>${esc(warnType(w.awarenessTypeName))}</strong>
            <span class="badge lvl-${esc(w.awarenessLevelID)}">${esc(T().level[w.awarenessLevelID] || w.awarenessLevelID)}</span></div>
            <div class="when">${span(w)}</div>
            ${w.text ? `<div class="txt" lang="pt">${esc(w.text)}</div>` : ""}</div></li>`).join("")}</ul>`).join("")}`;
  }

  // Every other area with an active warning, worst first.
  const byArea = new Map();
  for (const w of activeWarnings(all)) {
    if (w.idAreaAviso === loc.idAreaAviso) continue;
    const a = byArea.get(w.idAreaAviso) || new Map();
    const t = w.awarenessTypeName;
    a.set(t, Math.max(a.get(t) || 0, WARN_RANK[w.awarenessLevelID]));
    byArea.set(w.idAreaAviso, a);
  }
  const rows = [...byArea].map(([code, types]) => ({ code, types, worst: Math.max(...types.values()) }))
    .sort((a, b) => b.worst - a.worst || areaName(a.code).localeCompare(areaName(b.code), "pt"));
  $("#warn-all").innerHTML = `<h2>${T().elsewhere}</h2>${rows.length ? `<ul class="alist">${rows.map((r) => `
    <li><span class="dot lvl-${LEVEL[r.worst]}" aria-label="${T().worstLevel(lvlName(r.worst))}"></span>
      <span class="an">${esc(areaName(r.code))}</span>
      <span class="types">${[...r.types].sort((a, b) => b[1] - a[1]).map(([t, l]) =>
        `<span class="tchip lvl-${LEVEL[l]}" title="${esc(lvlName(l))}">${WARN_ICON[t] || ""} ${esc(warnType(t))}</span>`).join("")}</span></li>`).join("")}</ul>`
    : `<p class="muted">${T().noWarnElsewhere}</p>`}`;

  const issued = all.reduce((m, w) => (w.reportDate && w.reportDate > m ? w.reportDate : m), "");
  $("#warn-issued").textContent = T().warnIssued(issued ? stamp(utc(issued), tz) : "");
  show($("#warn-here")); show($("#warn-all"));
  renderAlerts(loc);
}

function loadWarnings(loc, my) {
  if (view === "warn" && !WARN) status(T().loadingWarn);
  return once("warn", () => getJSON("public-data/warnings/warnings_www.json"), 10 * 60e3).then((w) => {
    if (my !== seq) return;
    WARN = w.data || w;
    renderWarnBadge(loc);
    if (view === "warn") { status(""); renderWarnings(loc); }
  }).catch((e) => {
    if (my !== seq) return;
    if (view === "warn") status(T().warnFail(e.message));
  });
}

// ---------- push alerts ----------
// A device turns alerts on per warning area. The list lives here (oi.alerts) and is sent whole to the push
// service, which keeps one row per device: {areas: {"LSB": <place to open>}, minLevel, lang}.
const AL = { busy: false, msg: "" };
const alertState = () => store.get(LS.alerts, { areas: {}, min: 1, endpoint: "" });
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// ---------- no zoom in the Home Screen app ----------
// In a browser tab people can still zoom. Launched from the Home Screen the page should feel like an app,
// so pinch and double-tap zoom are off there. iOS ignores user-scalable=no, so pinches are also cancelled
// through its gesture events and two-finger touchmoves; one-finger scrolling and swiping are untouched.
if (standalone()) {
  document.documentElement.classList.add("app-mode");
  const vp = document.querySelector('meta[name="viewport"]');
  if (vp) vp.content += ", maximum-scale=1, user-scalable=no";
  const stop = (e) => e.preventDefault();
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(t, stop, { passive: false });
  document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
}
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function pushCall(path, body) {
  const r = await fetch(PUSH_API.replace(/\/$/, "") + path, {
    method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const b64uBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function pushSubscription(create) {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub || !create) return sub;
  const { publicKey } = await pushCall("/vapid");
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(publicKey) });
}

// Sends this device's areas to the push service (or removes the device when none are left).
async function syncAlerts(st, { create = false } = {}) {
  if (!Object.keys(st.areas).length) {
    const sub = await pushSubscription(false);
    if (sub) { await pushCall("/unsubscribe", { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    st.endpoint = "";
  } else {
    const sub = await pushSubscription(create);
    if (!sub) throw new Error("no subscription");
    await pushCall("/subscribe", { subscription: sub.toJSON(), areas: st.areas, minLevel: st.min, lang: LANG });
    st.endpoint = sub.endpoint;
  }
  store.set(LS.alerts, st);
}

async function toggleAlerts(loc) {
  const st = alertState(), area = loc.idAreaAviso, on = !(area in st.areas);
  AL.busy = true; AL.msg = ""; renderAlerts(loc);
  try {
    if (on) {
      // iOS only asks from a tap, so this must come before any other await.
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error(perm === "denied" ? "denied" : "dismissed");
      st.areas[area] = loc.globalIdLocal;
    } else delete st.areas[area];
    await syncAlerts(st, { create: on });
  } catch (e) {
    AL.msg = e.message === "denied" ? T().alBlocked : e.message === "dismissed" ? "" : T().alFail(e.message);
  }
  AL.busy = false; renderAlerts(loc);
}

async function setAlertLevel(loc, min) {
  const st = alertState();
  if (st.min === min) return;
  st.min = min; AL.busy = true; AL.msg = ""; renderAlerts(loc);
  try { await syncAlerts(st); } catch (e) { AL.msg = T().alFail(e.message); }
  AL.busy = false; renderAlerts(loc);
}

function renderAlerts(loc) {
  const box = $("#warn-alerts");
  if (!PUSH_API) return show(box, false);
  const st = alertState(), area = loc.idAreaAviso, on = area in st.areas;
  const others = Object.keys(st.areas).filter((a) => a !== area);
  let note = "", can = true;
  if (!pushSupported()) {
    can = false;
    note = isIOS() && !standalone() ? T().alHomeScreen : T().alNoSupport;
  } else if (Notification.permission === "denied") {
    can = on; note = T().alBlocked;
  }
  const t = T();
  box.innerHTML = `<div class="al-head">
      <div><h2><span aria-hidden="true">🔔</span> ${t.alTitle}</h2>
        <p class="small muted" id="al-desc">${t.alDesc(esc(areaTitle(area)))}</p></div>
      <button type="button" id="al-switch" class="switch" role="switch" aria-checked="${on}" aria-describedby="al-desc"
        aria-label="${esc(t.alTitle)}" ${can && !AL.busy ? "" : "disabled"}><span></span></button>
    </div>
    ${on ? `<div class="seg al-level" role="radiogroup" aria-label="${esc(t.alLevel)}">${[1, 2, 3].map((l) =>
      `<button type="button" role="radio" aria-checked="${st.min === l}" aria-selected="${st.min === l}" data-min="${l}" ${AL.busy ? "disabled" : ""}>${t.alLevels[l]}</button>`).join("")}</div>` : ""}
    ${others.length ? `<p class="small muted">${t.alAlso(others.map((a) => esc(areaTitle(a))).join(", "))}</p>` : ""}
    ${note || AL.msg ? `<p class="small al-note">${AL.msg || note}</p>` : ""}`;
  $("#al-switch").addEventListener("click", () => toggleAlerts(loc));
  for (const b of box.querySelectorAll("[data-min]")) b.addEventListener("click", () => setAlertLevel(loc, Number(b.dataset.min)));
  show(box);
}

// On start: if the browser replaced or dropped this device's push subscription, send the new one.
async function checkAlerts() {
  const st = alertState();
  if (!PUSH_API || !Object.keys(st.areas).length || !pushSupported() || Notification.permission !== "granted") return;
  try {
    const sub = await pushSubscription(true);
    if (sub.endpoint !== st.endpoint) await syncAlerts(st);
  } catch { /* try again next time */ }
}

function pickHourly(recs) {
  const now = Date.now();
  const hourly = recs.filter((r) => r.idPeriodo === 1).sort((a, b) => a.dataPrev.localeCompare(b.dataPrev));
  const three = recs.filter((r) => r.idPeriodo === 3).sort((a, b) => a.dataPrev.localeCompare(b.dataPrev));
  const lastHourly = hourly.length ? utc(hourly[hourly.length - 1].dataPrev) : 0;
  return [...hourly, ...three.filter((r) => utc(r.dataPrev) > lastHourly)]
    .filter((r) => utc(r.dataPrev) >= now - 3600e3);
}

function renderNow(loc, hours) {
  const tz = tzOf(loc), r = hours[0], el = $("#now");
  if (!r) { show(el, false); return; }
  const when = utc(r.dataPrev);
  el.innerHTML = `<div class="now-main">
      <div class="big-icon" aria-hidden="true">${icon(r.idTipoTempo, when, loc)}</div>
      <div><div class="big-temp">${round(num(r.tMed))}°</div>
      <div>${esc(TYPE(r.idTipoTempo))}</div>
      <div class="muted small">${T().feels(round(num(r.utci)), time(when, tz))}</div></div>
    </div>
    <dl class="facts">
      <div><dt>${T().humidity}</dt><dd>${round(num(r.hR))}%</dd></div>
      <div><dt>${T().wind}</dt><dd>${esc(r.ddVento || "")} ${round(num(r.ffVento))} km/h</dd></div>
      ${(() => { const p = hours.slice(0, 3).map((h) => num(h.probabilidadePrecipita)).find((v) => v != null);
        return `<div><dt>${T().rainChance}</dt><dd>${p == null ? "–" : Math.round(p) + "%"}</dd></div>`; })()}
    </dl>`;
  show(el);
}

// ---------- map ----------
// Whole-country view: today's (or the next two days') forecast for the district capitals and
// islands from open-data's hp-daily-forecast-day{0,1,2}, over district shapes (map-data.js)
// coloured by the worst weather warning that day.
const MAP_AREA_SHAPE = { MCN: "MAD", MCS: "MAD", MRM: "MAD" }; // Madeira's three areas share one island shape
let mapDay = 0, mapSeq = 0;

function frameOf(lat, lon) {
  if (lon < -24) return "azo";
  if (lat < 34) return "mad";
  return "main";
}
function mapXY(fr, lat, lon) {
  const F = MAP_FRAMES[fr];
  return [(lon - F.lon0) * F.k * Math.cos(F.latc * Math.PI / 180), (F.lat1 - lat) * F.k];
}

// Worst warning level per map shape that overlaps the given local day.
function warnLevels(dayKey) {
  const lv = {};
  for (const w of WARN || []) {
    const r = WARN_RANK[w.awarenessLevelID];
    if (!r) continue;
    const s = utc(w.startTime), e = utc(w.endTime), tz = warnTz(w.idAreaAviso);
    if (e <= Date.now() || ymd(s, tz) > dayKey || ymd(new Date(e - 1), tz) < dayKey) continue;
    const a = MAP_AREA_SHAPE[w.idAreaAviso] || w.idAreaAviso;
    lv[a] = Math.max(lv[a] || 0, r);
  }
  return lv;
}

function renderMapTabs() {
  const tz = "Europe/Lisbon";
  $("#map-days").innerHTML = [0, 1, 2].map((d) => {
    const t = new Date(Date.now() + d * 864e5);
    const label = d === 0 ? T().today : d === 1 ? T().tomorrow : wdayLong(t, tz);
    return `<button type="button" role="tab" data-day="${d}" aria-selected="${d === mapDay}">${label}</button>`;
  }).join("");
}

async function loadMap(loc, my) {
  renderMapTabs();
  const me = ++mapSeq;
  status(T().loadingMap);
  let fc;
  try {
    fc = await once(`hp${mapDay}`, () => getJSON(`open-data/forecast/meteorology/cities/daily/hp-daily-forecast-day${mapDay}.json`));
    await once("warn", () => getJSON("public-data/warnings/warnings_www.json"), 10 * 60e3).then((w) => { WARN = w.data || w; }).catch(() => null);
  } catch (e) {
    if (my === seq && me === mapSeq) status(T().mapFail(e.message));
    return;
  }
  if (my !== seq || me !== mapSeq) return;
  status("");
  renderMap(loc, fc);
}

function renderMap(loc, fc) {
  const dayKey = fc.forecastDate || ymd(new Date(Date.now() + mapDay * 864e5), "Europe/Lisbon");
  const lv = warnLevels(dayKey);
  const here = MAP_AREA_SHAPE[loc.idAreaAviso] || loc.idAreaAviso;
  const pins = { main: [], azo: [], mad: [] };
  for (const r of fc.data || []) {
    const lat = num(r.latitude), lon = num(r.longitude), l = byId.get(r.globalIdLocal);
    if (lat == null || lon == null) continue;
    pins[frameOf(lat, lon)].push({ r, l, lat, lon, name: l ? l.local : "" });
  }
  for (const box of document.querySelectorAll(".mapbox")) {
    const fr = box.dataset.frame, F = MAP_FRAMES[fr];
    const shapes = MAP_SHAPES.filter((s) => s.f === fr).map((s) =>
      `<path d="${s.d}" class="lvl${lv[s.a] || 0}"><title>${esc(s.a === "MAD" ? "Madeira" : areaName(s.a))}${lv[s.a] ? ` · ${T().shapeWarn(lvlName(lv[s.a]))}` : ""}</title></path>`).join("");
    box.querySelector("svg").setAttribute("viewBox", `0 0 ${F.w} ${F.h}`);
    // The selected district's outline is drawn last, on top, so neighbouring districts can't paint over half of it.
    const sel = MAP_SHAPES.find((s) => s.f === fr && s.a === here);
    box.querySelector(".shapes").innerHTML = (fr === "main" ? `<path class="neigh" d="${MAP_NEIGHBOURS}"/>` : "") + shapes +
      (sel ? `<path class="sel" d="${sel.d}"/>` : "");
    box.querySelector(".pins").innerHTML = pins[fr].map(({ r, l, lat, lon, name }) => {
      const [x, y] = mapXY(fr, lat, lon), tmax = num(r.tMax), tmin = num(r.tMin);
      const tip = T().pinTip(name, TYPE(r.idWeatherType), round(tmin), round(tmax));
      return `<a class="pin${l === loc ? " on" : ""}" href="${l ? "#" + l.globalIdLocal : "#"}" title="${esc(tip)}" aria-label="${esc(tip)}"
        data-x="${(x / F.w * 100).toFixed(2)}" data-y="${(y / F.h * 100).toFixed(2)}" style="left:${(x / F.w * 100).toFixed(2)}%;top:${(y / F.h * 100).toFixed(2)}%">
        <span class="pi" aria-hidden="true">${ICON[r.idWeatherType] || "·"}</span><b>${round(tmax)}°</b><span class="lo">${round(tmin)}°</span></a>`;
    }).join("");
  }
  $("#map-issued").textContent = T().mapIssued(fc.dataUpdate ? stamp(utc(fc.dataUpdate), "Europe/Lisbon") : "");
  placePins();
}

// Spread pins that would overlap: try a few offsets around each point, keep the first
// free one, and draw a short leader line back to the point when a pin moved.
function placePins() {
  for (const box of document.querySelectorAll(".mapbox")) {
    const W = box.clientWidth, H = box.clientHeight, placed = [];
    const lines = [];
    const pins = [...box.querySelectorAll(".pin")];
    // Place the pins in the most crowded spots first, from north to south.
    pins.sort((a, b) => a.dataset.y - b.dataset.y);
    for (const p of pins) {
      const w = p.offsetWidth, h = p.offsetHeight, px = p.dataset.x / 100 * W, py = p.dataset.y / 100 * H;
      const cands = [[0, 0], [0, -h * .9], [0, h * .9], [w * .75, 0], [-w * .75, 0], [w * .7, -h * .8], [-w * .7, -h * .8],
        [w * .7, h * .8], [-w * .7, h * .8], [0, -h * 1.8], [0, h * 1.8], [w * 1.4, 0], [-w * 1.4, 0]];
      let best = cands[0], bestHit = Infinity;
      for (const [dx, dy] of cands) {
        const r = { l: px + dx - w / 2, t: py + dy - h / 2, r: px + dx + w / 2, b: py + dy + h / 2 };
        if (r.l < 0 || r.t < 0 || r.r > W || r.b > H) continue;
        const hit = placed.reduce((m, q) => m + Math.max(0, Math.min(r.r, q.r) - Math.max(r.l, q.l)) * Math.max(0, Math.min(r.b, q.b) - Math.max(r.t, q.t)), 0);
        if (hit < bestHit) { best = [dx, dy]; bestHit = hit; }
        if (hit === 0) break;
      }
      const [dx, dy] = best;
      p.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      placed.push({ l: px + dx - w / 2, t: py + dy - h / 2, r: px + dx + w / 2, b: py + dy + h / 2 });
      lines.push(`<circle cx="${px}" cy="${py}" r="2.5"/>` + (dx || dy ? `<line x1="${px}" y1="${py}" x2="${px + dx * .55}" y2="${py + dy * .55}"/>` : ""));
    }
    box.querySelector(".leaders").setAttribute("viewBox", `0 0 ${W} ${H}`);
    box.querySelector(".leaders").innerHTML = lines.join("");
  }
}

function initMap() {
  $("#map-days").addEventListener("click", (e) => {
    const b = e.target.closest("[data-day]");
    if (b && current) { mapDay = Number(b.dataset.day); loadMap(current, seq); }
  });
  let t;
  addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { if (view === "map") placePins(); }, 150); });
}

// ---------- station observations ----------
// observations.json: { "<UTC hour>": { "<station id>": {...} | null } } for the last 24 hours.
const OBS_DEG = { 1: 0, 2: 45, 3: 90, 4: 135, 5: 180, 6: 225, 7: 270, 8: 315, 9: 0 };
const OBS_METRICS = {
  temp: { key: "temperatura", unit: "°C", dp: 1 },
  rain: { key: "precAcumulada", unit: "mm", dp: 1, bars: true },
  wind: { key: "intensidadeVentoKM", unit: "km/h", dp: 0 },
  hum: { key: "humidade", unit: "%", dp: 0 },
  pres: { key: "pressao", unit: "hPa", dp: 1 },
};
const STN_RADIUS = 50, STN_MAX = 8;
let OBS = null; // { loc, hours, stations, sel, metric }

// A wind arrow points where the wind blows to (IPMA gives where it comes from).
const windArrow = (code) => OBS_DEG[code] == null ? "" :
  `<span class="warr" style="transform:rotate(${OBS_DEG[code]}deg)" aria-hidden="true">↓</span>`;
const fx = (v, dp = 0) => (v == null ? "–" : nf(v, dp));
const mLabel = (k) => T().metrics[k];

function stationSeries(hours, obs, id) {
  return hours.map((h) => {
    const o = obs[h] && obs[h][id];
    const r = { h, t: utc(h + ":00"), ok: !!o };
    for (const [k, m] of Object.entries(OBS_METRICS)) r[k] = o ? num(o[m.key]) : null;
    r.dir = o ? o.idDireccVento : null;
    r.rad = o ? num(o.radiacao) : null;
    return r;
  });
}

function summarize(rows) {
  const vals = (k) => rows.map((r) => r[k]).filter((v) => v != null);
  const last = [...rows].reverse().find((r) => r.ok && r.temp != null) || [...rows].reverse().find((r) => r.ok);
  const t = vals("temp"), w = vals("wind"), rain = vals("rain");
  return { last, tmin: t.length ? Math.min(...t) : null, tmax: t.length ? Math.max(...t) : null,
    wmax: w.length ? Math.max(...w) : null, rain24: rain.length ? rain.reduce((a, b) => a + b, 0) : null,
    rainHours: rain.length, reported: rows.filter((r) => r.ok).length };
}

function renderObs(loc, my, stations, obs) {
  if (my !== seq) return;
  const hours = Object.keys(obs).sort();
  const all = stations.map((f) => {
    const id = String(f.properties.idEstacao);
    return { id, name: f.properties.localEstacao, d: km(loc.lat, loc.lon, f.geometry.coordinates[1], f.geometry.coordinates[0]) };
  }).sort((a, b) => a.d - b.d);
  const withData = (s) => hours.some((h) => obs[h] && obs[h][s.id]);
  let near = all.filter((s) => s.d <= STN_RADIUS && withData(s)).slice(0, STN_MAX);
  if (!near.length) near = all.filter((s) => s.d <= 100 && withData(s)).slice(0, 1);
  for (const s of near) { s.rows = stationSeries(hours, obs, s.id); s.sum = summarize(s.rows); }
  if (!near.length) {
    $("#stn-sub").textContent = T().noStation;
    for (const id of ["#stn", "#obs-now", "#obs-tabs", "#obs-chart", "#obs-table", "#stn-list"]) $(id).innerHTML = "";
    show($("#stations"));
    return;
  }
  // Default: the station the user picked for this place, else the nearest one with a recent temperature.
  const saved = store.get(LS.stn, {})[loc.globalIdLocal];
  const recent = hours.slice(-3);
  const sel = near.find((s) => s.id === saved) ||
    near.find((s) => s.sum.last && s.sum.last.temp != null && recent.includes(s.sum.last.h)) || near[0];
  OBS = { loc, hours, stations: near, sel: sel.id, metric: (OBS && OBS.metric) || "temp" };
  renderStations();
}

function pickStation(id) {
  if (!OBS || !OBS.stations.some((s) => s.id === id)) return;
  OBS.sel = id;
  const m = store.get(LS.stn, {}); m[OBS.loc.globalIdLocal] = id; store.set(LS.stn, m);
  renderStations();
}

function renderStations() {
  const { loc, stations, metric } = OBS, tz = tzOf(loc);
  const s = stations.find((x) => x.id === OBS.sel), { last } = s.sum;

  $("#stn").innerHTML = stations.map((x) =>
    `<option value="${esc(x.id)}"${x.id === s.id ? " selected" : ""}>${esc(x.name)} · ${fx(x.d, x.d < 10 ? 1 : 0)} km</option>`).join("");

  const latestHour = OBS.hours[OBS.hours.length - 1];
  const stale = last && last.h !== latestHour;
  $("#stn-sub").innerHTML = last
    ? `${T().readingFor(time(last.t, tz))}${stale ? ` <span class="stale">${T().noNewer}</span>` : ""} · ${T().ipmaStation(esc(s.id))}`
    : T().noReadings;

  // Latest reading tiles.
  const sm = s.sum, L = last || {}, tiles = [];
  tiles.push([mLabel("temp"), `${fx(L.temp, 1)}°`, sm.tmin == null ? "" : T().range24(fx(sm.tmin, 1), fx(sm.tmax, 1))]);
  tiles.push([mLabel("hum"), L.hum == null ? "–" : `${fx(L.hum)}%`, ""]);
  tiles.push([mLabel("wind"), L.wind == null ? "–" : `${windArrow(L.dir)}${esc(OBS_DIR[L.dir] && L.dir !== 0 ? OBS_DIR[L.dir] : "")} ${fx(L.wind)} <small>km/h</small>`.trim(),
    sm.wmax == null ? "" : T().max24(fx(sm.wmax))]);
  tiles.push([T().rainHour, L.rain == null ? "–" : `${fx(L.rain, 1)} <small>mm</small>`,
    sm.rain24 == null ? "" : `${T().rain24(fx(sm.rain24, 1))}${sm.rainHours < 24 ? ` ${T().hoursReported(sm.rainHours)}` : ""}`]);
  if (L.pres != null) {
    const prev = s.rows.find((r) => r.t - L.t === -3 * 3600e3);
    const dp = prev && prev.pres != null ? L.pres - prev.pres : null;
    tiles.push([mLabel("pres"), `${fx(L.pres, 1)} <small>hPa</small>`, dp == null ? "" :
      `${Math.abs(dp) < 0.5 ? T().steady : dp > 0 ? T().rising : T().falling} ${T().in3h(nf(dp, 1, { signDisplay: "exceptZero" }))}`]);
  }
  if (L.rad != null) tiles.push([T().solar, `${fx(L.rad)} <small>kJ/m²</small>`, T().lastHour]);
  $("#obs-now").innerHTML = tiles.map(([h, v, sub]) =>
    `<div class="ot"><h3>${h}</h3><p class="v">${v}</p>${sub ? `<p class="muted small">${sub}</p>` : ""}</div>`).join("");

  // Metric tabs (only metrics this station reports).
  const has = (k) => s.rows.some((r) => r[k] != null);
  const metrics = Object.keys(OBS_METRICS).filter(has);
  const cur = metrics.includes(metric) ? metric : metrics[0];
  $("#obs-tabs").innerHTML = metrics.map((k) =>
    `<button type="button" role="tab" data-m="${k}" aria-selected="${k === cur}">${mLabel(k)}</button>`).join("");
  show($("#stations")); // before drawing, so the chart can measure its width
  drawObsChart(s, cur);

  // Hourly table, newest first.
  const cols = metrics.filter((k) => k !== "rain").concat(has("rain") ? ["rain"] : []);
  $("#obs-table").innerHTML = `<thead><tr><th>${T().thTime}</th>${cols.map((k) => `<th>${mLabel(k)}</th>`).join("")}</tr></thead><tbody>${
    [...s.rows].reverse().map((r) => `<tr${r.ok ? "" : ' class="muted"'}><td>${wday(r.t, tz)} ${time(r.t, tz)}</td>${
      r.ok ? cols.map((k) => `<td>${k === "wind" && r.wind != null ? `${esc(r.dir === 0 ? T().calm : OBS_DIR[r.dir] || "")} ${fx(r.wind)}` : fx(r[k], OBS_METRICS[k].dp)}${r[k] != null && k !== "wind" ? `<span class="u">${{ "°C": "°", "%": "%" }[OBS_METRICS[k].unit] ?? " " + OBS_METRICS[k].unit}</span>` : r[k] != null ? '<span class="u"> km/h</span>' : ""}</td>`).join("")
        : `<td colspan="${cols.length}">${T().noReport}</td>`}</tr>`).join("")}</tbody>`;

  // Nearby stations.
  $("#stn-list").innerHTML = stations.map((x) => {
    const l = x.sum.last || {};
    return `<tr${x.id === s.id ? ' class="on" aria-current="true"' : ""}>
      <td><button type="button" class="link" data-stn="${esc(x.id)}">${esc(x.name)}</button></td>
      <td class="n">${fx(x.d, x.d < 10 ? 1 : 0)}</td>
      <td class="n"><b>${l.temp == null ? "–" : fx(l.temp, 1) + "°"}</b></td>
      <td class="n hide-s">${l.hum == null ? "–" : fx(l.hum) + "%"}</td>
      <td class="n">${l.wind == null ? "–" : `${windArrow(l.dir)} ${fx(l.wind)}`}</td>
      <td class="n">${x.sum.rain24 == null ? "–" : fx(x.sum.rain24, 1)}</td>
      <td class="n muted hide-s">${l.t ? time(l.t, tz) : "–"}</td></tr>`;
  }).join("");
}

// Single-series chart of the last 24 hours: a line, or bars for rain. Drawn at the
// container's pixel width so text isn't stretched; redrawn on resize.
function drawObsChart(s, key) {
  const box = $("#obs-chart"), m = OBS_METRICS[key], tz = tzOf(OBS.loc);
  const W = Math.max(box.clientWidth, 280), H = 170, pl = 38, pr = 8, pt = 10, pb = 24;
  const rows = s.rows, n = rows.length, vals = rows.map((r) => r[key]).filter((v) => v != null);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (m.bars) { lo = 0; hi = Math.max(hi, 1); }
  else { const pad = Math.max((hi - lo) * 0.15, key === "pres" ? 1 : key === "temp" ? 1 : 2); lo -= pad; hi += pad; }
  if (key === "hum") { lo = Math.max(lo, 0); hi = Math.min(hi, 100); }
  if (key === "wind") lo = Math.max(lo, 0);
  const step = niceStep((hi - lo) / 3);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const cw = (W - pl - pr) / n, X = (i) => pl + cw * (i + 0.5), Y = (v) => pt + (H - pt - pb) * (1 - (v - lo) / (hi - lo));
  let g = "";
  for (let v = lo; v <= hi + 1e-9; v += step) {
    g += `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${pl - 6}" y="${Y(v) + 4}" text-anchor="end">${nf(+v.toFixed(2), 0, { maximumFractionDigits: 2 })}</text>`;
  }
  rows.forEach((r, i) => {
    const hh = Number(fmt(r.t, tz, { hour: "2-digit", hourCycle: "h23" }));
    if (hh % 3 === 0) g += `<text class="ax" x="${X(i)}" y="${H - 6}" text-anchor="middle">${String(hh).padStart(2, "0")}h</text>`;
  });
  let marks = "";
  if (m.bars) {
    const bw = Math.max(cw - 2, 1);
    rows.forEach((r, i) => {
      if (r[key] == null || r[key] <= 0) return;
      const y = Y(r[key]), h = Y(0) - y, rr = Math.min(4, bw / 2, h);
      marks += `<path class="barm" d="M${X(i) - bw / 2},${Y(0)}v${-(h - rr)}q0,${-rr} ${rr},${-rr}h${bw - 2 * rr}q${rr},0 ${rr},${rr}v${h - rr}z"/>`;
    });
    if (!marks) marks = `<text class="ax" x="${(W + pl) / 2}" y="${Y(0) - 10}" text-anchor="middle">${T().noRain24}</text>`;
  } else {
    let d = "", pen = false;
    rows.forEach((r, i) => { if (r[key] == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(r[key]).toFixed(1)}`; pen = true; });
    marks = `<path class="line" d="${d}"/>`;
    const li = rows.map((r) => r[key]).lastIndexOf(vals[vals.length - 1]);
    if (li >= 0) marks += `<circle class="dot" cx="${X(li)}" cy="${Y(rows[li][key])}" r="4"/>`;
  }
  box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(T().chartLabel(mLabel(key), s.name))}">${g}${marks}
    <line class="cross" x1="0" x2="0" y1="${pt}" y2="${H - pb}" visibility="hidden"/><circle class="hdot" r="4" visibility="hidden"/></svg>
    <div class="tip" hidden></div>`;
  const svg = box.querySelector("svg"), tip = box.querySelector(".tip"), cross = svg.querySelector(".cross"), hdot = svg.querySelector(".hdot");
  const move = (e) => {
    const x = e.clientX - svg.getBoundingClientRect().left;
    const i = Math.min(n - 1, Math.max(0, Math.floor((x - pl) / cw)));
    const r = rows[i], v = r[key];
    cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); cross.setAttribute("visibility", "visible");
    if (v != null && !m.bars) { hdot.setAttribute("cx", X(i)); hdot.setAttribute("cy", Y(v)); hdot.setAttribute("visibility", "visible"); }
    else hdot.setAttribute("visibility", "hidden");
    tip.innerHTML = `<span class="muted">${wday(r.t, tz)} ${time(r.t, tz)}</span> <b>${v == null ? (r.ok ? T().noValue : T().noReportL) : fx(v, m.dp) + " " + m.unit}</b>`;
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max(X(i) - tip.offsetWidth / 2, 0), W - tip.offsetWidth)}px`;
  };
  const leave = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); hdot.setAttribute("visibility", "hidden"); };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerdown", move);
  svg.addEventListener("pointerleave", leave);
}

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x || 1)), f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function initStations() {
  $("#stn").addEventListener("change", (e) => pickStation(e.target.value));
  $("#stn-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-stn]");
    if (b) { pickStation(b.dataset.stn); $("#v-obs").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  $("#obs-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-m]");
    if (b && OBS) { OBS.metric = b.dataset.m; renderStations(); }
  });
  let t;
  addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { if (OBS && OBS.loc && view === "obs") renderStations(); }, 150); });
}

function renderHours(loc, hours) {
  const tz = tzOf(loc);
  // 3-hour steps on IPMA's own 3-hour boundaries (00, 03, … UTC): hourly records carry the
  // 3-hour precipitation probability only at those hours, and later records are 3-hourly anyway.
  const start = Math.floor(Date.now() / 10800e3) * 10800e3, end = start + 48 * 3600e3;
  const list = hours.filter((r) => { const t = utc(r.dataPrev); return t.getUTCHours() % 3 === 0 && t >= start && t < end; });
  // Sunrise and sunset are noted under the 3-hour step they fall in ("↑ 07:43", "↓ 17:16").
  const sun = [];
  for (let d = start - 864e5; d < end + 864e5; d += 864e5) {
    const s = sunTimes(new Date(d), loc.lat, loc.lon);
    sun.push({ t: s.rise, up: true }, { t: s.set, up: false });
  }
  let lastDay = null;
  $("#hours").innerHTML = list.map((r, i) => {
    const t = utc(r.dataPrev), day = ymd(t, tz);
    const dayLabel = day !== lastDay && i > 0 ? wday(t, tz) : "";
    lastDay = day;
    const p = num(r.probabilidadePrecipita);
    const ev = sun.filter((e) => e.t >= t && e.t < t.getTime() + 10800e3)
      .map((e) => `<span title="${e.up ? T().sunrise : T().sunset}">${e.up ? "↑" : "↓"} ${time(e.t, tz)}</span>`).join(" ");
    return `<div class="hour${dayLabel ? " newday" : ""}${r.idPeriodo === 3 ? " three" : ""}">
      <div class="h">${dayLabel ? `<b>${esc(dayLabel)}</b> ` : ""}${time(t, tz).slice(0, 2) + "h"}</div>
      <div class="i" title="${esc(TYPE(r.idTipoTempo))}">${icon(r.idTipoTempo, t, loc)}</div>
      <div class="t">${round(num(r.tMed))}°</div>
      <div class="p">${p == null ? "&nbsp;" : p >= 5 ? `💧${Math.round(p)}%` : "&nbsp;"}</div>
      <div class="w">${esc(r.ddVento || "")} ${round(num(r.ffVento))}</div>
      <div class="s">${ev || "&nbsp;"}</div></div>`;
  }).join("");
  $("#hours").scrollTo({ left: 0, behavior: "instant" });
  show($("#hourly"), list.length > 0);
  updateStripNav();
}

// 3-hour steps per local day, for the expanded day rows: hourly records thinned to IPMA's 3-hour
// boundaries (they carry the 3-hour rain probability only there), then the 3-hourly records.
// Unlike pickHourly this keeps today's earlier hours, so today's row shows the whole day.
function stepsByDay(loc, recs) {
  const tz = tzOf(loc), hourly = recs.filter((r) => r.idPeriodo === 1), three = recs.filter((r) => r.idPeriodo === 3);
  const lastHourly = hourly.reduce((m, r) => Math.max(m, +utc(r.dataPrev)), 0);
  const by = new Map();
  for (const r of [...hourly, ...three.filter((r) => +utc(r.dataPrev) > lastHourly)]
    .sort((a, b) => a.dataPrev.localeCompare(b.dataPrev))) {
    const t = utc(r.dataPrev);
    if (t.getUTCHours() % 3) continue;
    const d = ymd(t, tz);
    if (!by.has(d)) by.set(d, []);
    by.get(d).push(r);
  }
  return by;
}

let openDay = null; // the expanded day (YYYY-MM-DD) in the 10-day list, kept across re-renders

function dayDetail(loc, r, steps, label) {
  const tz = tzOf(loc), date = r.dataPrev.slice(0, 10), now = Date.now();
  const p = num(r.probabilidadePrecipita), uv = num(r.iUv);
  const s = sunTimes(new Date(date + "T12:00:00Z"), loc.lat, loc.lon), len = (s.set - s.rise) / 60e3;
  const nums = (k) => steps.map((h) => num(h[k])).filter((v) => v != null);
  const feels = nums("utci"), speeds = nums("ffVento");
  const facts = [
    [T().rainChance, p == null ? "–" : `${Math.round(p)}%`],
    [T().wind, `${esc(r.ddVento || "")} ${esc(T().windClass[r.idFfxVento] || "")}`,
      speeds.length ? T().upTo(Math.round(Math.max(...speeds))) : ""],
  ];
  if (uv != null) { const [lvl, cls] = uvLevel(uv); facts.push([T().uvMax, `<span class="pill ${cls}">${nf(uv, 1)}</span> ${lvl}`]); }
  if (feels.length) facts.push([T().feelsLike, `${Math.round(Math.min(...feels))}° ${T().to} ${Math.round(Math.max(...feels))}°`]);
  facts.push([T().sun, `↑ ${time(s.rise, tz)} · ↓ ${time(s.set, tz)}`, T().daylight(Math.floor(len / 60), Math.round(len % 60))]);
  const wet = steps.some((h) => num(h.probabilidadePrecipita) >= 5); // the rain row only when some step has rain
  const grid = steps.length >= 4 ? `<h3>${T().steps3h}</h3><ol class="steps" style="--n:${steps.length}">${steps.map((h) => {
    const t = utc(h.dataPrev), hp = num(h.probabilidadePrecipita), past = +t + 10800e3 <= now;
    return `<li${past ? ' class="past"' : ""}><span class="h">${time(t, tz).slice(0, 2)}h</span>
      <span class="i" title="${esc(TYPE(h.idTipoTempo))}">${icon(h.idTipoTempo, t, loc)}</span>
      <span class="t">${round(num(h.tMed))}°</span>
      ${wet ? `<span class="p">${hp != null && hp >= 5 ? `💧${Math.round(hp)}%` : ""}</span>` : ""}
      <span class="w">${esc(h.ddVento || "")} ${round(num(h.ffVento))}</span></li>`;
  }).join("")}</ol>` : `<p class="muted small">${T().dailyOnly}</p>`;
  return `<p class="day-type"><b>${esc(label)}</b> · ${esc(TYPE(r.idTipoTempo))}</p>
    <dl class="day-facts">${facts.map(([k, v, sub]) => `<div><dt>${k}</dt><dd>${v}${sub ? `<small>${sub}</small>` : ""}</dd></div>`).join("")}</dl>
    ${grid}`;
}

function renderDays(loc, recs) {
  const tz = tzOf(loc);
  const days = recs.filter((r) => r.idPeriodo === 24).sort((a, b) => a.dataPrev.localeCompare(b.dataPrev));
  const today = ymd(new Date(), tz);
  const shown = days.filter((r) => r.dataPrev.slice(0, 10) >= today);
  const steps = stepsByDay(loc, recs);
  const mins = shown.map((r) => num(r.tMin)).filter((v) => v != null);
  const maxs = shown.map((r) => num(r.tMax)).filter((v) => v != null);
  const lo = Math.min(...mins), hi = Math.max(...maxs), range = Math.max(hi - lo, 1);
  if (!shown.some((r) => r.dataPrev.slice(0, 10) === openDay)) openDay = null;
  $("#days").innerHTML = shown.map((r, i) => {
    const date = r.dataPrev.slice(0, 10); // a calendar date, not an instant
    const d = new Date(date + "T12:00:00Z");
    const label = i === 0 && date === today ? T().today : wday(d, "UTC");
    const tmin = num(r.tMin), tmax = num(r.tMax), p = num(r.probabilidadePrecipita), uv = num(r.iUv);
    const left = tmin == null ? 0 : ((tmin - lo) / range) * 100, right = tmax == null ? 100 : ((tmax - lo) / range) * 100;
    const open = date === openDay;
    // The summary row is a button (phrasing content only inside, hence spans) that shows or hides the detail below it.
    return `<li class="day${open ? " open" : ""}"><button type="button" class="day-sum" aria-expanded="${open}" aria-controls="dd-${date}" data-day="${date}">
      <span class="d"><b>${esc(label)}</b><span class="muted">${dayMonth(d, "UTC")}</span></span>
      <span class="i" title="${esc(TYPE(r.idTipoTempo))}">${ICON[r.idTipoTempo] || "·"}</span>
      <span class="desc">${esc(TYPE(r.idTipoTempo))}
        <span class="muted small">${p == null ? "" : `💧 ${Math.round(p)}% · `}💨 ${esc(r.ddVento || "")} ${esc(T().windClass[r.idFfxVento] || "")}${uv == null ? "" : ` · UV ${nf(uv)}`}</span></span>
      <span class="mob" aria-hidden="true"><span class="rain">${p == null ? "" : `💧${Math.round(p)}%`}</span>
        <span class="muted">${esc(r.ddVento || "")} ${esc(T().windClass[r.idFfxVento] || "")}</span></span>
      <span class="range"><span class="lo">${round(tmin)}°</span>
        <span class="bar"><span style="left:${left.toFixed(1)}%;right:${(100 - right).toFixed(1)}%"></span></span>
        <span class="hi">${round(tmax)}°</span></span>
      <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
      <div class="day-more" id="dd-${date}"${open ? "" : " hidden"}>${dayDetail(loc, r, steps.get(date) || [], label)}</div></li>`;
  }).join("");
  show($("#daily"), shown.length > 0);
  return shown;
}

// One day open at a time; tapping the open day closes it.
function initDays() {
  $("#days").addEventListener("click", (e) => {
    const b = e.target.closest(".day-sum");
    if (!b) return;
    const opening = b.getAttribute("aria-expanded") !== "true";
    for (const o of $("#days").querySelectorAll('.day-sum[aria-expanded="true"]')) {
      o.setAttribute("aria-expanded", "false");
      o.parentElement.classList.remove("open");
      o.nextElementSibling.hidden = true;
    }
    openDay = opening ? b.dataset.day : null;
    if (!opening) return;
    b.setAttribute("aria-expanded", "true");
    b.parentElement.classList.add("open");
    b.nextElementSibling.hidden = false;
    // Bring the whole detail into view if it opened below the fold.
    const r = b.parentElement.getBoundingClientRect();
    if (r.bottom > innerHeight) b.parentElement.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  });
}

function uvLevel(v) {
  const i = v < 3 ? 0 : v < 6 ? 1 : v < 8 ? 2 : v < 11 ? 3 : 4;
  return [T().uv[i], `uv${i + 1}`];
}

function renderExtras(loc, days, hours, fire) {
  const tz = tzOf(loc), tiles = [];
  const now = new Date(), s = sunTimes(now, loc.lat, loc.lon);
  const len = (s.set - s.rise) / 60e3;
  tiles.push(`<div class="tile"><h3>${T().sun}</h3><p class="v">🌅 ${time(s.rise, tz)} <span class="muted">·</span> 🌇 ${time(s.set, tz)}</p>
    <p class="muted small">${T().daylight(Math.floor(len / 60), Math.round(len % 60))}</p></div>`);

  const uv = days[0] && num(days[0].iUv);
  if (uv != null) {
    const [lvl, cls] = uvLevel(uv);
    tiles.push(`<div class="tile"><h3>${T().uvToday}</h3><p class="v"><span class="pill ${cls}">${nf(uv, 1)}</span> ${lvl}</p>
      <p class="muted small">${T().dailyMax}</p></div>`);
  }

  if (fire && fire.length) {
    tiles.push(`<div class="tile"><h3>${T().fireRisk}</h3>${fire.map(([day, lvl]) =>
      `<p class="v"><span class="pill fire${lvl}">${lvl}</span> ${esc(T().fire[lvl] || "")} <span class="muted small">${day ? T().fireTomorrow : T().fireToday}</span></p>`).join("")}
      <p class="muted small">${T().municipality}</p></div>`);
  }

  const sea = hours.find((h) => num(h.tempAguaMar) != null);
  if (sea) {
    const v = (x, u, dp = 1) => (num(x) == null ? "–" : nf(num(x), dp) + u);
    tiles.push(`<div class="tile"><h3>${T().sea}</h3><p class="v">🌊 ${v(sea.tempAguaMar, " °C")}</p>
      <p class="small">${T().swell} ${v(sea.ondulacao, " m")} ${esc(sea.dirOndulacao || "")} · ${T().period} ${v(sea.periodOndulacao, " s", 0)}<br>
      ${T().seaHeight} ${v(sea.marTotal, " m")}</p></div>`);
  }
  $("#extras").innerHTML = tiles.join("");
  show($("#extras"), tiles.length > 0);
}

async function fireRisk(loc) {
  if (loc.idRegiao !== 1) return null; // RCM covers mainland municipalities only
  const dico = String(loc.idDistrito).padStart(2, "0") + String(loc.idConcelho).padStart(2, "0");
  const files = await Promise.all([0, 1].map((d) =>
    once(`rcm${d}`, () => getJSON(`open-data/forecast/meteorology/rcm/rcm-d${d}.json`)).catch(() => null)));
  return files.map((f, i) => f && f.local && f.local[dico] && [i, f.local[dico].data.rcm])
    .filter(Boolean);
}

// The hourly strip hides its scrollbar; arrows (on pointer devices), edge fades,
// swipe, shift+wheel and arrow keys scroll it instead.
function updateStripNav() {
  const s = $("#hours"), max = s.scrollWidth - s.clientWidth - 1;
  $("#hprev").disabled = s.scrollLeft <= 0;
  $("#hnext").disabled = s.scrollLeft >= max;
  s.parentElement.classList.toggle("more-left", s.scrollLeft > 0);
  s.parentElement.classList.toggle("more-right", s.scrollLeft < max);
}
function initStrip() {
  const s = $("#hours"), page = (dir) => s.scrollBy({ left: dir * s.clientWidth * 0.8 });
  $("#hprev").addEventListener("click", () => page(-1));
  $("#hnext").addEventListener("click", () => page(1));
  s.addEventListener("scroll", updateStripNav, { passive: true });
  addEventListener("resize", updateStripNav);
  s.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); page(e.key === "ArrowRight" ? 1 : -1); }
  });
}

// ---------- main flow ----------
function setView(v) {
  view = v;
  show($("#v-forecast"), v === "forecast");
  show($("#v-obs"), v === "obs");
  show($("#v-warn"), v === "warn");
  show($("#v-map"), v === "map");
  for (const a of document.querySelectorAll("[data-view]")) {
    if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  if (current) {
    for (const a of document.querySelectorAll("[data-view]")) a.href = hashFor(current, a.dataset.view);
    document.title = T().docTitle(current.local, T().titles[v]);
    renderFavs();
  }
}

async function select(loc, { push = true, v = view } = {}) {
  if (!loc) return;
  const my = ++seq;
  const samePlace = current === loc;
  current = loc;
  store.set(LS.last, loc.globalIdLocal);
  remember(loc);
  setView(v);
  if (push && location.hash !== hashFor(loc)) history.replaceState(null, "", hashFor(loc));
  $("#name").textContent = loc.local;
  $("#sub").textContent = T().sub(loc.area, loc.idAreaAviso);
  show($("#place"));
  status("");
  if (!samePlace) { obsFor = fcFor = null; openDay = null; }
  loadWarnings(loc, my); // small file; also feeds the count on the Warnings tab
  if (v === "obs") loadObservations(loc, my);
  else if (v === "map") loadMap(loc, my);
  else if (v === "forecast") loadForecast(loc, my);
}

// Station observations load only when that view is open (the file is about 1 MB).
function loadObservations(loc, my) {
  if (obsFor === loc) return;
  OBS = OBS && { metric: OBS.metric }; // keep the chosen chart tab, drop the old place's stations
  show($("#stations"), false);
  status(T().loadingObs(loc.local));
  Promise.all([
    once("stations", () => getJSON("open-data/observation/meteorology/stations/stations.json"), 24 * 3600e3),
    once("obs", () => getJSON("open-data/observation/meteorology/stations/observations.json", { timeout: 30000 })),
  ]).then(([st, obs]) => {
    if (my !== seq) return;
    status("");
    obsFor = loc;
    loadedAt = Date.now();
    renderObs(loc, my, st, obs);
  }).catch((e) => {
    if (my !== seq) return;
    status(T().obsFail(e.message));
  });
}

async function loadForecast(loc, my) {
  if (fcFor === loc) return; // already showing (switching back from observations)
  status(T().loadingFc(loc.local));
  // Same memo key as the picker's temperatures, so switching language re-renders without a new request.
  const forecastP = once(`now${loc.globalIdLocal}`, () => getJSON(`public-data/forecast/aggregate/${loc.globalIdLocal}.json`));
  const fireP = fireRisk(loc).catch(() => null);

  let recs;
  try { recs = await forecastP; } catch (e) {
    if (my !== seq) return;
    status(T().fcFail(loc.local, e.message));
    for (const s of ["#now", "#hourly", "#daily", "#extras"]) show($(s), false);
    return;
  }
  if (my !== seq) return;
  status("");
  loadedAt = Date.now();
  fcFor = loc;
  const hours = pickHourly(recs);
  renderNow(loc, hours);
  renderHours(loc, hours);
  const days = renderDays(loc, recs);
  const issued = recs.reduce((m, r) => (r.dataUpdate > m ? r.dataUpdate : m), "");
  $("#issued").textContent = issued ? T().issued(stamp(utc(issued), tzOf(loc))) : "";
  renderExtras(loc, days, hours, null);

  fireP.then((f) => { if (my === seq) renderExtras(loc, days, hours, f); });
}

function locate({ progress, done, fail }) {
  if (!navigator.geolocation) { fail(T().noGeo); return; }
  progress();
  navigator.geolocation.getCurrentPosition(
    (p) => done(nearest(p.coords.latitude, p.coords.longitude)),
    (e) => fail(e.code === 1 ? T().geoOff : T().geoFail(e.message)),
    { timeout: 15000, maximumAge: 10 * 60e3 });
}

// ---------- refresh ----------
// Home Screen apps have no reload button, so the header has one: it refetches everything the open
// view shows, past every cache, and says when the data last came from IPMA.
// The label shows when the oldest data on screen was fetched, and says so when that data is a saved copy.
let refreshFailed = false;
function fetchedAt() {
  const b = $("#refresh");
  if (!b || b.classList.contains("busy")) return;
  const v = [...got.values()];
  show(b, v.length > 0 || refreshFailed);
  const saved = v.some((x) => x.saved), t = v.length ? Math.min(...v.map((x) => x.t)) : 0;
  const d = t && new Date(t), today = d && d.toDateString() === new Date().toDateString();
  const when = d ? d.toLocaleString(T().locale, today ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";
  $("#fetched").textContent = refreshFailed ? T().notUpdated(when) : saved ? T().fetchedSaved(when) : T().fetchedAt(when);
  b.classList.toggle("stale", refreshFailed || saved);
  b.title = refreshFailed || saved ? T().staleTitle(when) : T().refreshTitle;
}

async function refresh() {
  const b = $("#refresh");
  if (!current || b.classList.contains("busy")) return;
  b.classList.add("busy");
  b.setAttribute("aria-busy", "true");
  $("#fetched").textContent = T().refreshing;
  const started = Date.now();
  const idle = new Promise((res) => net.idle.push(res));
  net.reload = true;
  net.failed = 0;
  refreshFailed = false;
  fcFor = obsFor = WARN = null;
  const before = new Map(got);
  forget();
  select(current, { push: false });
  if (!net.busy) { net.reload = false; net.idle.splice(0).forEach((f) => f()); } // nothing to fetch
  await idle;
  await new Promise((res) => setTimeout(res, Math.max(0, 700 - (Date.now() - started)))); // let the spin be seen
  b.classList.remove("busy");
  b.removeAttribute("aria-busy");
  refreshFailed = net.failed > 0;
  if (!got.size) for (const [k, x] of before) got.set(k, x); // nothing arrived: the old data is still on screen
  fetchedAt();
}

// ---------- deployed version ----------
// Shows which commit GitHub Pages last deployed (from the public Actions API), and
// offers a reload when the server has newer files than the copy this tab loaded.
const REPO = "open-ipma/open-ipma.github.io";
const ASSETS = ["index.html", "style.css", "app.js", "i18n.js", "map-data.js"];
async function showVersion() {
  const el = $("#version");
  if (!el || (location.protocol !== "https:" && location.hostname !== "localhost")) return;
  const when = (d) => stamp(d, "Europe/Lisbon");
  const parts = [];
  try {
    let run = JSON.parse(sessionStorage.getItem("oi.deploy") || "null");
    if (!run || Date.now() - run.t > 5 * 60e3) {
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(`https://api.github.com/repos/${REPO}/actions/runs?status=success&event=dynamic&branch=main&per_page=1`,
        { signal: ctl.signal, headers: { Accept: "application/vnd.github+json" } });
      const w = r.ok && (await r.json()).workflow_runs[0];
      run = w ? { t: Date.now(), sha: w.head_sha, at: w.updated_at } : null;
      if (run) sessionStorage.setItem("oi.deploy", JSON.stringify(run));
    }
    if (run) parts.push(T().live(`<a href="https://github.com/${REPO}/commit/${esc(run.sha)}"><code>${esc(run.sha.slice(0, 7))}</code></a>`, esc(when(new Date(run.at)))));
  } catch { /* GitHub API unreachable or rate-limited: fall back to the file date below */ }
  // GitHub Pages lets browsers cache files for 10 minutes, so a tab (or the next page load)
  // can mix old and new files. Compare each file's cached Last-Modified with the server's.
  let stale = false;
  try {
    const lm = async (f, cache) => new Date((await fetch(f, { cache })).headers.get("Last-Modified"));
    for (const f of ASSETS) {
      const [served, cached] = await Promise.all([lm(f, "no-store"), lm(f, "force-cache")]);
      if (!parts.length && f === "index.html" && !isNaN(served)) parts.push(T().updated(esc(when(served))));
      if (served - cached > 1000) stale = true;
    }
    const doc = new Date(document.lastModified);
    if (!isNaN(doc) && (await lm("index.html", "no-store")) - doc > 60e3) stale = true;
  } catch { /* offline */ }
  if (stale) parts.push(T().newer);
  el.innerHTML = parts.join(" · ");
  const rl = $("#reload");
  // Refresh the browser's cached copies first, so the reload really gets the new files.
  if (rl) rl.addEventListener("click", async (e) => {
    e.preventDefault();
    await Promise.all(ASSETS.map((f) => fetch(f, { cache: "reload" }).catch(() => null)));
    location.reload();
  });
}

function fromHash() {
  const h = location.hash.slice(1);
  const v = Object.keys(VIEWS).find((k) => VIEWS[k].suffix && h.endsWith(VIEWS[k].suffix)) || "forecast";
  return { loc: byId.get(Number(h.slice(0, h.length - VIEWS[v].suffix.length))), v };
}

// ---------- install / offline ----------
// sw.js caches the app and the last IPMA responses, so an installed app opens without a connection.
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
function showOffline() { $("#offline").hidden = navigator.onLine; }
addEventListener("online", () => { showOffline(); if (current) { fcFor = obsFor = WARN = null; refreshFailed = false; forget(); select(current, { push: false }); } });
addEventListener("offline", showOffline);

// ---------- theme ----------
// Auto (follow the device), Light or Dark, in localStorage "oi.theme". The <head> script in index.html
// applies it before first paint (window.oiTheme); this keeps the header button in step.
const THEMES = ["auto", "light", "dark"];
function showTheme() {
  const b = $("#theme"), p = document.documentElement.getAttribute("data-theme-pref") || "auto";
  b.dataset.pref = p;
  for (const svg of b.querySelectorAll("svg")) svg.toggleAttribute("hidden", svg.dataset.icon !== p);
  const label = T().themeLabel(T().themeNames[p]);
  b.title = label;
  b.setAttribute("aria-label", label);
}
function cycleTheme() {
  const p = THEMES[(THEMES.indexOf($("#theme").dataset.pref) + 1) % THEMES.length];
  try { p === "auto" ? localStorage.removeItem("oi.theme") : localStorage.setItem("oi.theme", p); } catch { /* private mode */ }
  if (window.oiTheme) window.oiTheme();
  // Without storage (private mode) the choice still applies to this page.
  if (document.documentElement.getAttribute("data-theme-pref") !== p) {
    const dark = p === "dark" || (p === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme-pref", p);
    const c = document.querySelector('meta[name="theme-color"]');
    if (c) c.content = dark ? "#1a2025" : "#ffffff";
  }
  showTheme();
}

// ---------- language ----------
function setLang(l) {
  if (l === LANG || !STR[l]) return;
  LANG = l;
  try { localStorage.setItem("oi.lang", l); } catch { /* private mode */ }
  applyStatic();
  showTheme();
  showOffline();
  showVersion();
  fetchedAt();
  if (!LOCS.length) return;
  relabel();
  $("#loc").placeholder = T().searchN(LOCS.length);
  renderFavs();
  if (PK.open) renderPicker();
  // Notifications are written in the device's language, so tell the push service.
  const st = alertState();
  if (PUSH_API && Object.keys(st.areas).length && pushSupported() && Notification.permission === "granted") syncAlerts(st).catch(() => {});
  // Re-render the open view from the data already loaded (memoised, so no new requests).
  if (current) { fcFor = obsFor = null; select(current, { push: false }); }
}

(async function init() {
  applyStatic();
  for (const b of document.querySelectorAll("[data-lang]")) b.addEventListener("click", () => setLang(b.dataset.lang));
  showTheme();
  $("#theme").addEventListener("click", cycleTheme);
  addEventListener("storage", (e) => { if (e.key === "oi.theme") showTheme(); });
  showOffline();
  showVersion();
  try {
    await loadLocations();
  } catch (e) {
    status(T().placesFail(e.message));
    return;
  }
  initPicker();
  $("#star").addEventListener("click", toggleFav);
  $("#refresh").addEventListener("click", refresh);
  initStrip();
  initDays();
  initStations();
  initMap();
  checkAlerts();
  addEventListener("hashchange", () => {
    const { loc, v } = fromHash();
    if (loc && (loc !== current || v !== view)) select(loc, { push: false, v });
  });
  // Refresh when the tab comes back after a while (IPMA updates hourly at most).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && current && Date.now() - loadedAt > 30 * 60e3) { fcFor = obsFor = WARN = null; refreshFailed = false; forget(); select(current, { push: false }); }
  });
  const start = fromHash();
  select(start.loc || byId.get(store.get(LS.last)) || byId.get(DEFAULT_ID) || LOCS[0], { v: start.v });
})();
