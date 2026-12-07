"use strict";
// Open IPMA weather: a static client for IPMA's JSON endpoints.
// Endpoint notes: https://github.com/open-ipma/docs

const API = "https://api.ipma.pt/";
const DEFAULT_ID = 1110600; // Lisboa
const LS = { locs: "oi.locs.v1", favs: "oi.favs", last: "oi.last" };

// Weather types (idTipoTempo / idWeatherType), English, from open-data/weather-type-classe.json.
const TYPES = {
  0: "No information", 1: "Clear sky", 2: "Partly cloudy", 3: "Sunny intervals", 4: "Cloudy",
  5: "High cloud", 6: "Showers", 7: "Light showers", 8: "Heavy showers", 9: "Rain",
  10: "Light rain", 11: "Heavy rain", 12: "Intermittent rain", 13: "Intermittent light rain",
  14: "Intermittent heavy rain", 15: "Drizzle", 16: "Mist", 17: "Fog", 18: "Snow",
  19: "Thunderstorms", 20: "Showers and thunderstorms", 21: "Hail", 22: "Frost",
  23: "Rain and thunderstorms", 24: "Convective clouds", 25: "Partly cloudy", 26: "Fog",
  27: "Cloudy", 28: "Snow showers", 29: "Rain and snow", 30: "Rain and snow",
};
const ICON = { 1:"☀️", 2:"🌤️", 3:"⛅", 4:"☁️", 5:"🌥️", 6:"🌦️", 7:"🌦️", 8:"🌧️", 9:"🌧️", 10:"🌦️", 11:"🌧️", 12:"🌦️", 13:"🌦️", 14:"🌧️", 15:"🌦️", 16:"🌫️", 17:"🌫️", 18:"🌨️", 19:"🌩️", 20:"⛈️", 21:"🌨️", 22:"❄️", 23:"⛈️", 24:"☁️", 25:"🌤️", 26:"🌫️", 27:"☁️", 28:"🌨️", 29:"🌨️", 30:"🌨️" };
const NIGHT_ICON = { 1:"🌙", 2:"🌙", 25:"🌙", 3:"☁️", 6:"🌧️", 7:"🌧️", 10:"🌧️", 12:"🌧️", 13:"🌧️", 15:"🌧️" };
const WIND_CLASS = { 1: "Weak", 2: "Moderate", 3: "Strong", 4: "Very strong" };
const OBS_DIR = { 0: "Calm", 1: "N", 2: "NE", 3: "E", 4: "SE", 5: "S", 6: "SW", 7: "W", 8: "NW", 9: "N" };
const WARN_TYPE = {
  "Agitação Marítima": "Rough sea", "Neve": "Snow", "Nevoeiro": "Fog", "Precipitação": "Rain",
  "Tempo Frio": "Cold", "Tempo Quente": "Heat", "Trovoada": "Thunderstorms", "Vento": "Wind",
};
const WARN_RANK = { yellow: 1, orange: 2, red: 3 };
const FIRE = { 1: "Low", 2: "Moderate", 3: "High", 4: "Very high", 5: "Maximum" };
const REGION = { 1: "Mainland", 2: "Madeira", 3: "Azores" };

// ---------- helpers ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
// IPMA sends most numbers as strings and uses -99 for "missing".
const num = (v) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) && n > -99 ? n : null; };
const utc = (s) => new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z");
const round = (v) => (v == null ? "–" : Math.round(v));
const show = (el, on = true) => { el.hidden = !on; };
const status = (t) => { $("#status").textContent = t; show($("#status"), !!t); };

async function getJSON(path, { timeout = 20000, tries = 2 } = {}) {
  for (let i = 1; ; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(API + path, { signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw e.name === "AbortError" ? new Error("timed out") : e;
      await new Promise((res) => setTimeout(res, 800));
    } finally { clearTimeout(timer); }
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
let LOCS = [], byId = new Map(), byName = new Map(), current = null, loadedAt = 0, seq = 0;

const tzOf = (loc) => (loc.idRegiao === 3 ? "Atlantic/Azores" : "Europe/Lisbon");
const fmt = (d, tz, o) => d.toLocaleString("en-GB", { timeZone: tz, ...o });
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
  // Some names repeat across regions; add the region to make datalist entries unique.
  const counts = {};
  for (const l of LOCS) counts[l.local] = (counts[l.local] || 0) + 1;
  for (const l of LOCS) {
    l.label = counts[l.local] > 1 ? `${l.local} (${REGION[l.idRegiao] || l.idDistrito})` : l.local;
    byId.set(l.globalIdLocal, l);
    byName.set(l.label.toLocaleLowerCase("pt"), l);
  }
  $("#locs").innerHTML = LOCS.map((l) => `<option value="${esc(l.label)}"></option>`).join("");
}

const findByName = (s) => {
  const q = s.trim().toLocaleLowerCase("pt");
  if (!q) return null;
  if (byName.has(q)) return byName.get(q);
  const plain = (x) => x.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt");
  const pq = plain(q);
  return LOCS.find((l) => plain(l.label) === pq) || LOCS.find((l) => plain(l.label).startsWith(pq)) || null;
};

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
    `<a href="#${l.globalIdLocal}" class="chip${current && current.globalIdLocal === l.globalIdLocal ? " on" : ""}">${esc(l.label)}</a>`).join("");
  show($("#favs"), list.length > 0);
  if (current) {
    const on = favs().includes(current.globalIdLocal);
    $("#star").textContent = on ? "★" : "☆";
    $("#star").setAttribute("aria-pressed", String(on));
    $("#star").title = on ? "Remove from saved places" : "Save this place";
  }
}
function toggleFav() {
  if (!current) return;
  const id = current.globalIdLocal, f = favs();
  store.set(LS.favs, f.includes(id) ? f.filter((x) => x !== id) : [...f, id]);
  renderFavs();
}

// ---------- rendering ----------
function renderWarnings(loc, warnings) {
  const now = Date.now();
  const active = (warnings || [])
    .filter((w) => w.idAreaAviso === loc.idAreaAviso && WARN_RANK[w.awarenessLevelID] && utc(w.endTime) > now)
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || WARN_RANK[b.awarenessLevelID] - WARN_RANK[a.awarenessLevelID]);
  const el = $("#warnings");
  if (!active.length) { el.innerHTML = ""; show(el, false); return; }
  const tz = tzOf(loc);
  const span = (w) => {
    const s = utc(w.startTime), e = utc(w.endTime);
    const day = (d) => fmt(d, tz, { weekday: "short" });
    return `${day(s)} ${time(s, tz)} – ${day(s) === day(e) ? "" : day(e) + " "}${time(e, tz)}`;
  };
  const worst = active.reduce((m, w) => Math.max(m, WARN_RANK[w.awarenessLevelID]), 0);
  el.className = `warnings lvl-${["", "yellow", "orange", "red"][worst]}`;
  el.innerHTML = `<h2>⚠️ ${active.length} weather warning${active.length > 1 ? "s" : ""} for ${esc(loc.idAreaAviso)}</h2>
    <ul>${active.map((w) => `<li class="lvl-${esc(w.awarenessLevelID)}">
      <span class="badge">${esc(w.awarenessLevelID)}</span>
      <strong>${esc(WARN_TYPE[w.awarenessTypeName] || w.awarenessTypeName)}</strong>
      <span class="when">${span(w)}</span>
      ${w.text ? `<span class="txt" lang="pt">${esc(w.text)}</span>` : ""}</li>`).join("")}</ul>`;
  show(el);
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
      <div>${esc(TYPES[r.idTipoTempo] || "")}</div>
      <div class="muted small">Feels like ${round(num(r.utci))}° · forecast for ${time(when, tz)}</div></div>
    </div>
    <dl class="facts">
      <div><dt>Humidity</dt><dd>${round(num(r.hR))}%</dd></div>
      <div><dt>Wind</dt><dd>${esc(r.ddVento || "")} ${round(num(r.ffVento))} km/h</dd></div>
      ${(() => { const p = hours.slice(0, 3).map((h) => num(h.probabilidadePrecipita)).find((v) => v != null);
        return `<div><dt>Rain chance</dt><dd>${p == null ? "–" : Math.round(p) + "%"}</dd></div>`; })()}
    </dl>
    <div id="obs" class="obs muted small">Looking for the nearest weather station…</div>`;
  show(el);
}

function renderObs(loc, my, stations, obs) {
  const el = $("#obs");
  if (!el || my !== seq) return;
  const hours = Object.keys(obs).sort().reverse();
  const cand = stations
    .map((f) => ({ id: String(f.properties.idEstacao), name: f.properties.localEstacao,
      d: km(loc.lat, loc.lon, f.geometry.coordinates[1], f.geometry.coordinates[0]) }))
    .filter((s) => s.d <= 30).sort((a, b) => a.d - b.d);
  for (const s of cand) {
    // latest hour in which this station reported a temperature
    for (const h of hours.slice(0, 3)) {
      const o = obs[h] && obs[h][s.id];
      if (!o || num(o.temperatura) == null) continue;
      const tz = tzOf(loc), at = utc(h + ":00");
      const v = (x, u, dp = 0) => (num(x) == null ? null : `${num(x).toFixed(dp)}${u}`);
      const bits = [
        `<strong>${v(o.temperatura, "°", 1)}</strong>`,
        v(o.humidade, "% RH"),
        num(o.intensidadeVentoKM) != null ? `wind ${OBS_DIR[o.idDireccVento] ?? ""} ${Math.round(num(o.intensidadeVentoKM))} km/h`.replace("  ", " ") : null,
        num(o.precAcumulada) != null ? `${num(o.precAcumulada).toFixed(1)} mm rain` : null,
        v(o.pressao, " hPa"),
      ].filter(Boolean);
      el.innerHTML = `Observed at ${time(at, tz)} at <span title="IPMA station ${esc(s.id)}">${esc(s.name)}</span> (${s.d.toFixed(0)} km away): ${bits.join(" · ")}`;
      return;
    }
  }
  el.textContent = "No IPMA weather station reported nearby in the last few hours.";
}

function renderHours(loc, hours) {
  const tz = tzOf(loc);
  // 3-hour steps on IPMA's own 3-hour boundaries (00, 03, … UTC): hourly records carry the
  // 3-hour precipitation probability only at those hours, and later records are 3-hourly anyway.
  const start = Math.floor(Date.now() / 10800e3) * 10800e3, end = start + 48 * 3600e3;
  const list = hours.filter((r) => { const t = utc(r.dataPrev); return t.getUTCHours() % 3 === 0 && t >= start && t < end; });
  let lastDay = null;
  $("#hours").innerHTML = list.map((r, i) => {
    const t = utc(r.dataPrev), day = ymd(t, tz);
    const dayLabel = day !== lastDay && i > 0 ? fmt(t, tz, { weekday: "short" }) : "";
    lastDay = day;
    const p = num(r.probabilidadePrecipita);
    return `<div class="hour${dayLabel ? " newday" : ""}${r.idPeriodo === 3 ? " three" : ""}">
      <div class="h">${dayLabel ? `<b>${esc(dayLabel)}</b> ` : ""}${time(t, tz).slice(0, 2) + "h"}</div>
      <div class="i" title="${esc(TYPES[r.idTipoTempo] || "")}">${icon(r.idTipoTempo, t, loc)}</div>
      <div class="t">${round(num(r.tMed))}°</div>
      <div class="p">${p == null ? "&nbsp;" : p >= 5 ? `💧${Math.round(p)}%` : "&nbsp;"}</div>
      <div class="w">${esc(r.ddVento || "")} ${round(num(r.ffVento))}</div></div>`;
  }).join("");
  $("#hours").scrollTo({ left: 0, behavior: "instant" });
  show($("#hourly"), list.length > 0);
  updateStripNav();
}

function renderDays(loc, recs) {
  const tz = tzOf(loc);
  const days = recs.filter((r) => r.idPeriodo === 24).sort((a, b) => a.dataPrev.localeCompare(b.dataPrev));
  const today = ymd(new Date(), tz);
  const shown = days.filter((r) => r.dataPrev.slice(0, 10) >= today);
  const mins = shown.map((r) => num(r.tMin)).filter((v) => v != null);
  const maxs = shown.map((r) => num(r.tMax)).filter((v) => v != null);
  const lo = Math.min(...mins), hi = Math.max(...maxs), range = Math.max(hi - lo, 1);
  $("#days").innerHTML = shown.map((r, i) => {
    const date = r.dataPrev.slice(0, 10); // a calendar date, not an instant
    const d = new Date(date + "T12:00:00Z");
    const label = i === 0 && date === today ? "Today" : fmt(d, "UTC", { weekday: "short" });
    const tmin = num(r.tMin), tmax = num(r.tMax), p = num(r.probabilidadePrecipita), uv = num(r.iUv);
    const left = tmin == null ? 0 : ((tmin - lo) / range) * 100, right = tmax == null ? 100 : ((tmax - lo) / range) * 100;
    return `<li class="day">
      <div class="d"><b>${esc(label)}</b><span class="muted">${fmt(d, "UTC", { day: "numeric", month: "short" })}</span></div>
      <div class="i" title="${esc(TYPES[r.idTipoTempo] || "")}">${ICON[r.idTipoTempo] || "·"}</div>
      <div class="desc">${esc(TYPES[r.idTipoTempo] || "")}
        <span class="muted small">${p == null ? "" : `💧 ${Math.round(p)}% · `}💨 ${esc(r.ddVento || "")} ${esc(WIND_CLASS[r.idFfxVento] || "")}${uv == null ? "" : ` · UV ${uv.toFixed(0)}`}</span></div>
      <div class="mob" aria-hidden="true"><span class="rain">${p == null ? "" : `💧${Math.round(p)}%`}</span>
        <span class="muted">${esc(r.ddVento || "")} ${esc(WIND_CLASS[r.idFfxVento] || "")}</span></div>
      <div class="range"><span class="lo">${round(tmin)}°</span>
        <span class="bar"><span style="left:${left.toFixed(1)}%;right:${(100 - right).toFixed(1)}%"></span></span>
        <span class="hi">${round(tmax)}°</span></div></li>`;
  }).join("");
  show($("#daily"), shown.length > 0);
  return shown;
}

function uvLevel(v) {
  return v < 3 ? ["Low", "uv1"] : v < 6 ? ["Moderate", "uv2"] : v < 8 ? ["High", "uv3"] : v < 11 ? ["Very high", "uv4"] : ["Extreme", "uv5"];
}

function renderExtras(loc, days, hours, fire) {
  const tz = tzOf(loc), tiles = [];
  const now = new Date(), s = sunTimes(now, loc.lat, loc.lon);
  const len = (s.set - s.rise) / 60e3;
  tiles.push(`<div class="tile"><h3>Sun</h3><p class="v">🌅 ${time(s.rise, tz)} <span class="muted">·</span> 🌇 ${time(s.set, tz)}</p>
    <p class="muted small">${Math.floor(len / 60)} h ${Math.round(len % 60)} min of daylight</p></div>`);

  const uv = days[0] && num(days[0].iUv);
  if (uv != null) {
    const [lvl, cls] = uvLevel(uv);
    tiles.push(`<div class="tile"><h3>UV index today</h3><p class="v"><span class="pill ${cls}">${uv.toFixed(1)}</span> ${lvl}</p>
      <p class="muted small">Daily maximum</p></div>`);
  }

  if (fire && fire.length) {
    tiles.push(`<div class="tile"><h3>Fire risk</h3>${fire.map(([label, lvl]) =>
      `<p class="v"><span class="pill fire${lvl}">${lvl}</span> ${esc(FIRE[lvl] || "")} <span class="muted small">${esc(label)}</span></p>`).join("")}
      <p class="muted small">Municipality of the place</p></div>`);
  }

  const sea = hours.find((h) => num(h.tempAguaMar) != null);
  if (sea) {
    const v = (x, u, dp = 1) => (num(x) == null ? "–" : num(x).toFixed(dp) + u);
    tiles.push(`<div class="tile"><h3>Sea</h3><p class="v">🌊 ${v(sea.tempAguaMar, " °C")}</p>
      <p class="small">Swell ${v(sea.ondulacao, " m")} ${esc(sea.dirOndulacao || "")} · period ${v(sea.periodOndulacao, " s", 0)}<br>
      Total sea height ${v(sea.marTotal, " m")}</p></div>`);
  }
  $("#extras").innerHTML = tiles.join("");
  show($("#extras"), tiles.length > 0);
}

async function fireRisk(loc) {
  if (loc.idRegiao !== 1) return null; // RCM covers mainland municipalities only
  const dico = String(loc.idDistrito).padStart(2, "0") + String(loc.idConcelho).padStart(2, "0");
  const files = await Promise.all([0, 1].map((d) =>
    once(`rcm${d}`, () => getJSON(`open-data/forecast/meteorology/rcm/rcm-d${d}.json`)).catch(() => null)));
  return files.map((f, i) => f && f.local && f.local[dico] && [i === 0 ? "today" : "tomorrow", f.local[dico].data.rcm])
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
async function select(loc, { push = true } = {}) {
  if (!loc) return;
  const my = ++seq;
  current = loc;
  store.set(LS.last, loc.globalIdLocal);
  if (push && location.hash !== `#${loc.globalIdLocal}`) history.replaceState(null, "", `#${loc.globalIdLocal}`);
  $("#loc").value = "";
  $("#loc").placeholder = loc.label;
  document.title = `${loc.local}: Open IPMA weather`;
  $("#name").textContent = loc.local;
  $("#sub").textContent = `${REGION[loc.idRegiao] || ""} · warning area ${loc.idAreaAviso}`;
  show($("#place"));
  renderFavs();
  status(`Loading the forecast for ${loc.local}…`);

  const forecastP = getJSON(`public-data/forecast/aggregate/${loc.globalIdLocal}.json`);
  const warnP = once("warn", () => getJSON("public-data/warnings/warnings_www.json")).then((w) => w.data || w).catch(() => null);
  const fireP = fireRisk(loc).catch(() => null);

  let recs;
  try { recs = await forecastP; } catch (e) {
    if (my !== seq) return;
    status(`Couldn't load the forecast for ${loc.local} (${e.message}). IPMA's server is sometimes slow; try again in a moment.`);
    for (const s of ["#now", "#hourly", "#daily", "#extras", "#warnings"]) show($(s), false);
    return;
  }
  if (my !== seq) return;
  status("");
  loadedAt = Date.now();
  const hours = pickHourly(recs);
  renderNow(loc, hours);
  renderHours(loc, hours);
  const days = renderDays(loc, recs);
  const issued = recs.reduce((m, r) => (r.dataUpdate > m ? r.dataUpdate : m), "");
  $("#issued").textContent = issued ? `Forecast issued by IPMA ${fmt(utc(issued), tzOf(loc), { dateStyle: "medium", timeStyle: "short" })} (local time).` : "";
  renderExtras(loc, days, hours, null);

  warnP.then((w) => { if (my === seq) renderWarnings(loc, w); });
  fireP.then((f) => { if (my === seq) renderExtras(loc, days, hours, f); });
  Promise.all([
    once("stations", () => getJSON("open-data/observation/meteorology/stations/stations.json"), 24 * 3600e3),
    once("obs", () => getJSON("open-data/observation/meteorology/stations/observations.json", { timeout: 30000 })),
  ]).then(([st, obs]) => renderObs(loc, my, st, obs))
    .catch(() => { if (my === seq && $("#obs")) $("#obs").textContent = "Station observations are unavailable right now."; });
}

function locate() {
  if (!navigator.geolocation) { status("Your browser can't share its location."); return; }
  status("Finding the nearest forecast location…");
  navigator.geolocation.getCurrentPosition(
    (p) => select(nearest(p.coords.latitude, p.coords.longitude)),
    (e) => status(`Couldn't get your location (${e.message}). Type a place name instead.`),
    { timeout: 15000, maximumAge: 10 * 60e3 });
}

// ---------- deployed version ----------
// Shows which commit GitHub Pages last deployed (from the public Actions API), and
// offers a reload when the server has newer files than the copy this tab loaded.
const REPO = "open-ipma/open-ipma.github.io";
const ASSETS = ["index.html", "style.css", "app.js"];
async function showVersion() {
  const el = $("#version");
  if (!el || (location.protocol !== "https:" && location.hostname !== "localhost")) return;
  const when = (d) => d.toLocaleString("en-GB", { timeZone: "Europe/Lisbon", dateStyle: "medium", timeStyle: "short" });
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
    if (run) parts.push(`Live version <a href="https://github.com/${REPO}/commit/${esc(run.sha)}"><code>${esc(run.sha.slice(0, 7))}</code></a>, deployed ${esc(when(new Date(run.at)))} (Lisbon time)`);
  } catch { /* GitHub API unreachable or rate-limited: fall back to the file date below */ }
  // GitHub Pages lets browsers cache files for 10 minutes, so a tab (or the next page load)
  // can mix old and new files. Compare each file's cached Last-Modified with the server's.
  let stale = false;
  try {
    const lm = async (f, cache) => new Date((await fetch(f, { cache })).headers.get("Last-Modified"));
    for (const f of ASSETS) {
      const [served, cached] = await Promise.all([lm(f, "no-store"), lm(f, "force-cache")]);
      if (!parts.length && f === "index.html" && !isNaN(served)) parts.push(`Site updated ${esc(when(served))} (Lisbon time)`);
      if (served - cached > 1000) stale = true;
    }
    const doc = new Date(document.lastModified);
    if (!isNaN(doc) && (await lm("index.html", "no-store")) - doc > 60e3) stale = true;
  } catch { /* offline */ }
  if (stale) parts.push(`a newer version is live: <a href="" id="reload">reload</a>`);
  el.innerHTML = parts.join(" · ");
  const rl = $("#reload");
  // Refresh the browser's cached copies first, so the reload really gets the new files.
  if (rl) rl.addEventListener("click", async (e) => {
    e.preventDefault();
    await Promise.all(ASSETS.map((f) => fetch(f, { cache: "reload" }).catch(() => null)));
    location.reload();
  });
}

function fromHash() { return byId.get(Number(location.hash.slice(1))); }

(async function init() {
  showVersion();
  try {
    await loadLocations();
  } catch (e) {
    status(`Couldn't load the list of places from api.ipma.pt (${e.message}). Reload to try again.`);
    return;
  }
  const input = $("#loc");
  input.disabled = false;
  input.placeholder = "Search 423 places";
  const go = () => { const l = findByName(input.value); if (l) { select(l); input.blur(); } };
  input.addEventListener("change", go);
  $("#pick").addEventListener("submit", (e) => { e.preventDefault(); go(); });
  $("#geo").addEventListener("click", locate);
  $("#star").addEventListener("click", toggleFav);
  initStrip();
  addEventListener("hashchange", () => { const l = fromHash(); if (l && l !== current) select(l, { push: false }); });
  // Refresh when the tab comes back after a while (IPMA updates hourly at most).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && current && Date.now() - loadedAt > 30 * 60e3) select(current, { push: false });
  });
  select(fromHash() || byId.get(store.get(LS.last)) || byId.get(DEFAULT_ID) || LOCS[0]);
})();
