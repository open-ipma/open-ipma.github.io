// Notification text, in the language the device chose in the app (same wording as the app's i18n.js).

export const AREAS = {
  AVR: "Aveiro", BJA: "Beja", BRG: "Braga", BGC: "Bragança", CBO: "Castelo Branco", CBR: "Coimbra", EVR: "Évora",
  FAR: "Faro", GDA: "Guarda", LRA: "Leiria", LSB: "Lisboa", PTG: "Portalegre", PTO: "Porto", STB: "Setúbal",
  STM: "Santarém", VCT: "Viana do Castelo", VIS: "Viseu", VRL: "Vila Real", MPS: "Porto Santo",
  AOR: null, ACE: null, AOC: null, MCN: null, MCS: null, MRM: null, // named per language below
};
export const RANK = { yellow: 1, orange: 2, red: 3 };
const LEVEL = ["", "yellow", "orange", "red"];
const ICON = {
  "Agitação Marítima": "🌊", "Neve": "❄️", "Nevoeiro": "🌫️", "Precipitação": "🌧️",
  "Tempo Frio": "🥶", "Tempo Quente": "🥵", "Trovoada": "⛈️", "Vento": "💨",
};
const DOT = ["", "🟡", "🟠", "🔴"];
const PT_WD = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const STR = {
  en: {
    locale: "en-GB",
    types: { "Agitação Marítima": "Rough sea", "Neve": "Snow", "Nevoeiro": "Fog", "Precipitação": "Rain",
      "Tempo Frio": "Cold", "Tempo Quente": "Heat", "Trovoada": "Thunderstorms", "Vento": "Wind" },
    level: ["", "Yellow", "Orange", "Red"],
    islands: { AOR: "Azores, eastern group", ACE: "Azores, central group", AOC: "Azores, western group",
      MCN: "Madeira, north coast", MCS: "Madeira, south coast", MRM: "Madeira, mountains" },
    district: (d) => `${d} district`,
    one: (lvl, type) => `${lvl} warning: ${type}`,
    many: (n, area) => `${n} new warnings for ${area}`,
    now: (end) => `now until ${end}`,
    on: (areas) => `Alerts are on for ${areas}`,
    onBody: "You'll get a notification when IPMA issues a new weather warning there.",
    and: "and",
  },
  pt: {
    locale: "pt-PT",
    types: { "Agitação Marítima": "Agitação marítima", "Neve": "Neve", "Nevoeiro": "Nevoeiro", "Precipitação": "Precipitação",
      "Tempo Frio": "Tempo frio", "Tempo Quente": "Tempo quente", "Trovoada": "Trovoada", "Vento": "Vento" },
    level: ["", "amarelo", "laranja", "vermelho"],
    islands: { AOR: "Açores, grupo oriental", ACE: "Açores, grupo central", AOC: "Açores, grupo ocidental",
      MCN: "Madeira, costa norte", MCS: "Madeira, costa sul", MRM: "Madeira, regiões montanhosas" },
    district: (d) => `Distrito de ${d}`,
    one: (lvl, type) => `Aviso ${lvl}: ${type}`,
    many: (n, area) => `${n} avisos novos: ${area}`,
    now: (end) => `agora até ${end}`,
    on: (areas) => `Alertas ligados: ${areas}`,
    onBody: "Vai receber uma notificação quando o IPMA emitir um novo aviso meteorológico.",
    and: "e",
  },
};
const S = (lang) => STR[lang] || STR.pt;

export const areaTitle = (code, lang) => {
  const s = S(lang);
  if (s.islands[code]) return s.islands[code];
  return code === "MPS" ? AREAS[code] : s.district(AREAS[code] || code);
};
const tzOf = (code) => (/^A/.test(code) ? "Atlantic/Azores" : "Europe/Lisbon");
const ymd = (d, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
const hm = (d, tz, lang) => d.toLocaleString(S(lang).locale, { timeZone: tz, hour: "2-digit", minute: "2-digit" });
const wd = (d, tz, lang) => (lang === "pt" ? PT_WD[new Date(ymd(d, tz) + "T12:00:00Z").getUTCDay()]
  : d.toLocaleString("en-GB", { timeZone: tz, weekday: "short" }));

// "Tue 15:00 – 21:00", "Tue 15:00 – Wed 06:00" or "now until 21:00".
function span(w, lang, now) {
  const tz = tzOf(w.area), s = new Date(w.start), e = new Date(w.end);
  const from = w.start <= now ? new Date(now) : s;
  const end = `${ymd(from, tz) === ymd(e, tz) ? "" : wd(e, tz, lang) + " "}${hm(e, tz, lang)}`;
  return w.start <= now ? S(lang).now(end) : `${wd(s, tz, lang)} ${hm(s, tz, lang)} – ${end}`;
}

const typeName = (t, lang) => S(lang).types[t] || t;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// One notification for the new warnings of one area. ws: [{ area, type, level, start, end, text }].
export function warningMessage(area, ws, lang, now = Date.now()) {
  const s = S(lang), place = areaTitle(area, lang);
  ws = [...ws].sort((a, b) => b.level - a.level || a.start - b.start);
  if (ws.length === 1) {
    const w = ws[0];
    return {
      title: `${ICON[w.type] || "⚠️"} ${cap(s.one(s.level[w.level], typeName(w.type, lang)))}`,
      body: `${place}, ${span(w, lang, now)}.${w.text ? ` ${w.text}` : ""}`,
    };
  }
  return {
    title: `${DOT[ws[0].level]} ${s.many(ws.length, place)}`,
    body: ws.map((w) => `${ICON[w.type] || "⚠️"} ${cap(s.level[w.level])} · ${typeName(w.type, lang)} · ${span(w, lang, now)}`).join("\n"),
  };
}

export function confirmMessage(areas, lang) {
  const s = S(lang), names = areas.map((a) => areaTitle(a, lang));
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} ${s.and} ${names.at(-1)}` : names[0];
  return { title: `🔔 ${s.on(list)}`, body: s.onBody };
}

export { LEVEL };
