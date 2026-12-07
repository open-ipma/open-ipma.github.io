const API = "https://api.ipma.pt/";
const TZ = "Europe/Lisbon";
const ICON = { 1:"☀️", 2:"🌤️", 3:"⛅", 4:"☁️", 5:"🌥️", 6:"🌦️", 7:"🌦️", 8:"🌧️", 9:"🌧️", 10:"🌦️", 11:"🌧️", 12:"🌦️", 13:"🌦️", 14:"🌧️", 15:"🌦️", 16:"🌫️", 17:"🌫️", 18:"🌨️", 19:"⛈️", 20:"⛈️", 21:"🌨️", 22:"❄️", 23:"⛈️", 24:"☁️", 25:"🌤️", 26:"🌫️", 27:"☁️", 28:"🌨️", 29:"🌨️", 30:"⛈️" };

const $ = (s) => document.querySelector(s);
const status = (t) => { $("#status").textContent = t; };
let types = {}, byName = new Map();

async function getJSON(path) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(API + path, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(timer); }
}

const num = (v) => (v == null ? null : Number(v));
const utc = (s) => new Date(s + "Z");
const fmt = (d, o) => d.toLocaleString("en-GB", { timeZone: TZ, ...o });
const prob = (v) => (num(v) < 0 ? "–" : `${Math.round(num(v))}%`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" })[c]);

function render(name, recs) {
  const daily = recs.filter((r) => r.idPeriodo === 24).sort((a, b) => a.dataPrev.localeCompare(b.dataPrev));
  const now = Date.now();
  const hourly = recs.filter((r) => r.idPeriodo === 1 && utc(r.dataPrev) >= now - 3600e3)
    .sort((a, b) => a.dataPrev.localeCompare(b.dataPrev)).slice(0, 24);
  const issued = recs.reduce((m, r) => (r.dataUpdate > m ? r.dataUpdate : m), "");

  const days = daily.map((r) => {
    // daily dataPrev is midnight UTC of the calendar date; show it as a date, not a local time
    const d = new Date(r.dataPrev.slice(0, 10) + "T12:00:00Z");
    const label = d.toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
    return `<div class="day"><div class="d">${label}</div>
      <div class="w" title="${esc(types[r.idTipoTempo] || "")}">${ICON[r.idTipoTempo] || "·"}</div>
      <div class="t">${Math.round(num(r.tMax))}° <span class="min">${Math.round(num(r.tMin))}°</span></div>
      <div class="x">${esc(types[r.idTipoTempo] || "")}<br>rain ${prob(r.probabilidadePrecipita)} · UV ${num(r.iUv) ?? "–"} · ${esc(r.ddVento || "")}</div></div>`;
  }).join("");

  const rows = hourly.map((r) => `<tr><td>${fmt(utc(r.dataPrev), { weekday: "short", hour: "2-digit", minute: "2-digit" })}</td>
    <td>${ICON[r.idTipoTempo] || ""} ${esc(types[r.idTipoTempo] || "")}</td>
    <td>${num(r.tMed)?.toFixed(1)} °C</td><td>${num(r.utci)?.toFixed(1)} °C</td>
    <td>${prob(r.probabilidadePrecipita)}</td><td>${Math.round(num(r.hR))}%</td>
    <td>${esc(r.ddVento || "")} ${Math.round(num(r.ffVento))} km/h</td>
    ${r.tempAguaMar ? `<td>${num(r.tempAguaMar).toFixed(1)} °C · ${num(r.ondulacao).toFixed(1)} m ${esc(r.dirOndulacao || "")}</td>` : hourly.some((h) => h.tempAguaMar) ? "<td></td>" : ""}</tr>`).join("");
  const sea = hourly.some((h) => h.tempAguaMar);

  $("#forecast").innerHTML = `<div class="days">${days}</div>
    ${rows ? `<div class="hours"><table><thead><tr><th>Lisbon time</th><th>Weather</th><th>Temp</th><th>Feels like</th><th>Rain</th><th>RH</th><th>Wind</th>${sea ? "<th>Sea · swell</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>` : ""}`;
  status(`${name}: issued ${fmt(utc(issued), { dateStyle: "medium", timeStyle: "short" })} (Lisbon time). Source: public-data/forecast/aggregate/${recs[0]?.globalIdLocal}.json`);
}

async function load(name) {
  const loc = byName.get(name);
  if (!loc) return;
  status(`Loading ${name}…`);
  try {
    render(name, await getJSON(`public-data/forecast/aggregate/${loc.globalIdLocal}.json`));
    history.replaceState(null, "", `#${loc.globalIdLocal}`);
  } catch (e) {
    status(`Couldn't load the forecast for ${name} (${e.message}). IPMA's server is sometimes slow; try again.`);
  }
}

(async function init() {
  try {
    const [locs, wt] = await Promise.all([
      getJSON("public-data/forecast/locations.json"),
      getJSON("open-data/weather-type-classe.json").catch(() => ({ data: [] })),
    ]);
    for (const t of wt.data) types[t.idWeatherType] = t.descWeatherTypeEN.trim();
    locs.sort((a, b) => a.local.localeCompare(b.local, "pt"));
    $("#locs").innerHTML = locs.map((l) => `<option value="${esc(l.local)}">`).join("");
    for (const l of locs) byName.set(l.local, l);
    const input = $("#loc");
    input.disabled = false;
    input.placeholder = "Type a place name";
    input.addEventListener("change", () => load(input.value));
    $("#pick").addEventListener("submit", (e) => { e.preventDefault(); load(input.value); });
    const fromHash = locs.find((l) => String(l.globalIdLocal) === location.hash.slice(1));
    const start = fromHash || locs.find((l) => l.globalIdLocal === 1110600);
    input.value = start.local;
    load(start.local);
  } catch (e) {
    status(`Couldn't load the location list from api.ipma.pt (${e.message}).`);
  }
})();
