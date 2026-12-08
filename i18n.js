"use strict";
// Interface text in English and Portuguese (Portugal). IPMA's own texts (place names, warning
// descriptions) stay as IPMA sends them. Dates and numbers are formatted with Intl for the chosen language.
// Choice: localStorage "oi.lang", else the browser's language (Portuguese if it starts with "pt", else English).

const STR = {
  en: {
    locale: "en-GB",
    // header, picker
    searchLabel: "Search places", loadingPlaces: "Loading places…", searchN: (n) => `Search ${n} places`, cancel: "Cancel",
    places: "Places", savedPlaces: "Saved places",
    themeNames: { auto: "Auto (follows your device)", light: "Light", dark: "Dark" }, themeLabel: (n) => `Theme: ${n}. Tap to change.`,
    refreshTitle: "Fetch the latest data from IPMA", fetchedAt: (t) => `Updated ${t}`, refreshing: "Updating…",
    fetchedSaved: (t) => (t ? `Offline · ${t}` : "Offline"), notUpdated: () => "Couldn't update",
    staleTitle: (t) => `Couldn't reach IPMA. Showing data saved on this device${t ? ` (fetched ${t})` : ""}. Tap to try again.`,
    nPlaces: (n) => (n === 1 ? "1 place" : `${n} places`), inArea: (a) => `In ${a}`, inAreas: "In matching areas",
    noMatch: (q, n) => `No forecast place matches “${q}”. IPMA forecasts ${n} places, mostly municipalities and beaches; try the nearest town.`,
    allDistricts: "‹ All districts", towns: "Towns", beaches: "Beaches",
    useLocation: "📍 Use my location", nearestHint: "Opens the nearest forecast place", finding: "Finding where you are…",
    saved: "Saved", savedMark: "saved", recent: "Recent", clear: "Clear", browse: "Browse by district",
    noGeo: "Your browser can't share its location.", geoOff: "Location access is off for this site. Search for a place instead.",
    geoFail: (m) => `Couldn't get your location (${m}). Search for a place instead.`,
    district: (d) => `${d} district`, mainland: "Mainland",
    // place, views
    loading: "Loading…", save: "Save this place", unsave: "Remove from saved places", view: "View",
    forecast: "Forecast", obs: "Observations", warn: "Warnings", map: "Map",
    titles: { forecast: "forecast", obs: "observations", warn: "weather warnings", map: "map" },
    docTitle: (place, v) => `${place} ${v}: Open IPMA weather`,
    sub: (area, code) => `${area} · warning area ${code}`,
    offline: "You're offline. Showing the last forecast saved on this device.",
    // forecast
    next48: "Next 48 hours", earlier: "Earlier hours", later: "Later hours", hourlyFc: "Hourly forecast", tenDays: "10 days",
    today: "Today", tomorrow: "Tomorrow", now: "Now",
    feels: (t, at) => `Feels like ${t}° · forecast for ${at}`, humidity: "Humidity", wind: "Wind", rainChance: "Rain chance",
    sunrise: "Sunrise", sunset: "Sunset",
    upTo: (v) => `up to ${v} km/h`, uvMax: "UV index", feelsLike: "Feels like", to: "to", steps3h: "Every 3 hours",
    dailyOnly: "IPMA only gives a daily summary this far ahead.",
    sun: "Sun", daylight: (h, m) => `${h} h ${m} min of daylight`, uvToday: "UV index today", dailyMax: "Daily maximum",
    uv: ["Low", "Moderate", "High", "Very high", "Extreme"],
    fireRisk: "Fire risk", fireToday: "today", fireTomorrow: "tomorrow", municipality: "Municipality of the place",
    fire: { 1: "Low", 2: "Moderate", 3: "High", 4: "Very high", 5: "Maximum" },
    sea: "Sea", swell: "Swell", period: "period", seaHeight: "Total sea height",
    issued: (when) => `Forecast issued by IPMA ${when} (local time).`,
    loadingFc: (p) => `Loading the forecast for ${p}…`,
    fcFail: (p, e) => `Couldn't load the forecast for ${p} (${e}). IPMA's server is sometimes slow; try again in a moment.`,
    windClass: { 1: "Weak", 2: "Moderate", 3: "Strong", 4: "Very strong" },
    // observations
    stationsH: "Weather station readings", station: "Station", chart: "Chart", hourlyReadings: "Hourly readings, last 24 hours",
    nearby: "Nearby stations", thStation: "Station", thTemp: "Temp", thRain24: "Rain 24 h", thAt: "At", thTime: "Time",
    obsNote: "Hourly readings from IPMA's automatic weather stations, last 24 hours. Times are local.",
    noStation: "No IPMA weather station has reported near here in the last 24 hours.",
    noReadings: "No readings in the last 24 hours.",
    readingFor: (t) => `Reading for ${t} local time`, noNewer: "(no newer report)", ipmaStation: (id) => `IPMA station ${id}`,
    metrics: { temp: "Temperature", rain: "Rain", wind: "Wind", hum: "Humidity", pres: "Pressure" },
    range24: (a, b) => `24 h: ${a}° to ${b}°`, max24: (v) => `24 h max ${v} km/h`, rainHour: "Rain, last hour",
    rain24: (v) => `24 h: ${v} mm`, hoursReported: (n) => `(${n} h reported)`,
    steady: "Steady", rising: "▲ Rising", falling: "▼ Falling", in3h: (d) => `(${d} in 3 h)`,
    solar: "Solar radiation", lastHour: "Last hour", noReport: "No report", noValue: "no value", noReportL: "no report",
    noRain24: "No rain in the last 24 hours", chartLabel: (m, s) => `${m} at ${s}, last 24 hours`, calm: "Calm",
    loadingObs: (p) => `Loading station readings near ${p}…`,
    obsFail: (e) => `Couldn't load station readings (${e}). IPMA's server is sometimes slow; try again in a moment.`,
    // warnings
    warnTypes: {
      "Agitação Marítima": "Rough sea", "Neve": "Snow", "Nevoeiro": "Fog", "Precipitação": "Rain",
      "Tempo Frio": "Cold", "Tempo Quente": "Heat", "Trovoada": "Thunderstorms", "Vento": "Wind",
    },
    level: { yellow: "yellow", orange: "orange", red: "red" },
    until: (e) => `<b>Now</b> until ${e}`,
    noWarnHere: "No weather warnings for the next 3 days.",
    nWarnings: (n) => (n === 1 ? "1 warning" : `${n} warnings`),
    elsewhere: "Elsewhere in Portugal", noWarnElsewhere: "No warnings anywhere else in Portugal.",
    worstLevel: (l) => `worst level ${l}`, badge: (n, l) => `${n} active, worst ${l}`,
    warnIssued: (when) => `Warnings issued by IPMA${when ? ` ${when} (local time)` : ""}, for the next 3 days. Descriptions are IPMA's, in Portuguese.`,
    loadingWarn: "Loading weather warnings…",
    alTitle: "Alerts", alDesc: (a) => `Get a notification when IPMA issues a new weather warning for ${a}.`,
    alLevel: "Which warnings", alLevels: { 1: "Yellow and up", 2: "Orange and red", 3: "Red only" },
    alAlso: (list) => `Also on for ${list}.`,
    alHomeScreen: "On iPhone and iPad, alerts work in the installed app: tap Share, then Add to Home Screen, and turn them on from there.",
    alNoSupport: "This browser can't receive notifications.",
    alBlocked: "Notifications are turned off for this app. Allow them in your device's settings, then try again.",
    alFail: (e) => `Couldn't change alerts (${e}). Try again in a moment.`,
    warnFail: (e) => `Couldn't load the weather warnings (${e}). Try again in a moment.`,
    // map
    portugal: "Portugal", day: "Day", azores: "Azores", madeira: "Madeira",
    legend: "Warning colours", noWarn: "No warning", yellow: "Yellow", orange: "Orange", red: "Red",
    tapHint: "Tap a place to open its forecast.", loadingMap: "Loading the map…",
    mapFail: (e) => `Couldn't load the map data (${e}). Try again in a moment.`,
    pinTip: (n, w, lo, hi) => `${n}: ${w}, ${lo}° to ${hi}°`, shapeWarn: (l) => `${l} warning`,
    mapIssued: (when) => `Daily maximum and minimum for the district capitals and islands${when ? `, issued by IPMA ${when} (Lisbon time)` : ""}. Districts are coloured by that day's worst weather warning.`,
    region: { 1: "Mainland", 2: "Madeira", 3: "Azores" },
    areas: { AOR: "Azores, eastern group", ACE: "Azores, central group", AOC: "Azores, western group",
      MCN: "Madeira, north coast", MCS: "Madeira, south coast", MRM: "Madeira, mountains" },
    // footer, startup
    dataCredit: 'Data © <a href="https://www.ipma.pt/">IPMA</a>, fetched live from <code>api.ipma.pt</code> (<a href="https://api.ipma.pt/">terms</a>).',
    apiNotes: "API notes", docs: "Docs", source: "Source",
    live: (sha, when) => `Live version ${sha}, deployed ${when} (Lisbon time)`, updated: (when) => `Site updated ${when} (Lisbon time)`,
    newer: 'a newer version is live: <a href="" id="reload">reload</a>',
    placesFail: (e) => `Couldn't load the list of places from api.ipma.pt (${e}). Reload to try again.`,
    types: {
      0: "No information", 1: "Clear sky", 2: "Partly cloudy", 3: "Sunny intervals", 4: "Cloudy",
      5: "High cloud", 6: "Showers", 7: "Light showers", 8: "Heavy showers", 9: "Rain",
      10: "Light rain", 11: "Heavy rain", 12: "Intermittent rain", 13: "Intermittent light rain",
      14: "Intermittent heavy rain", 15: "Drizzle", 16: "Mist", 17: "Fog", 18: "Snow",
      19: "Thunderstorms", 20: "Showers and thunderstorms", 21: "Hail", 22: "Frost",
      23: "Rain and thunderstorms", 24: "Convective clouds", 25: "Partly cloudy", 26: "Fog",
      27: "Cloudy", 28: "Snow showers", 29: "Rain and snow", 30: "Rain and snow",
    },
  },

  pt: {
    locale: "pt-PT",
    searchLabel: "Procurar locais", loadingPlaces: "A carregar locais…", searchN: (n) => `Procurar em ${n} locais`, cancel: "Cancelar",
    places: "Locais", savedPlaces: "Locais guardados",
    nPlaces: (n) => (n === 1 ? "1 local" : `${n} locais`), inArea: (a) => `Em ${a}`, inAreas: "Nas zonas encontradas",
    noMatch: (q, n) => `Nenhum local com previsão corresponde a “${q}”. O IPMA tem previsões para ${n} locais, sobretudo concelhos e praias; experimente a localidade mais próxima.`,
    allDistricts: "‹ Todos os distritos", towns: "Localidades", beaches: "Praias",
    useLocation: "📍 Usar a minha localização", nearestHint: "Abre o local com previsão mais próximo", finding: "A procurar onde está…",
    saved: "Guardados", savedMark: "guardado", recent: "Recentes", clear: "Limpar", browse: "Por distrito",
    noGeo: "O seu navegador não consegue partilhar a localização.", geoOff: "O acesso à localização está desligado para este site. Procure um local.",
    geoFail: (m) => `Não foi possível obter a sua localização (${m}). Procure um local.`,
    district: (d) => `Distrito de ${d}`, mainland: "Continente",
    loading: "A carregar…", save: "Guardar este local", unsave: "Remover dos locais guardados", view: "Vista",
    forecast: "Previsão", obs: "Observações", warn: "Avisos", map: "Mapa",
    titles: { forecast: "previsão", obs: "observações", warn: "avisos meteorológicos", map: "mapa" },
    docTitle: (place, v) => `${place}, ${v}: Open IPMA`,
    sub: (area, code) => `${area} · área de aviso ${code}`,
    offline: "Está sem ligação. A mostrar a última previsão guardada neste dispositivo.",
    next48: "Próximas 48 horas", earlier: "Horas anteriores", later: "Horas seguintes", hourlyFc: "Previsão horária", tenDays: "10 dias",
    today: "Hoje", tomorrow: "Amanhã", now: "Agora",
    feels: (t, at) => `Sensação ${t}° · previsão das ${at}`, humidity: "Humidade", wind: "Vento", rainChance: "Prob. de chuva",
    sunrise: "Nascer do sol", sunset: "Pôr do sol",
    upTo: (v) => `até ${v} km/h`, uvMax: "Índice UV", feelsLike: "Sensação", to: "a", steps3h: "De 3 em 3 horas",
    dailyOnly: "Para estes dias, o IPMA só dá o resumo diário.",
    sun: "Sol", daylight: (h, m) => `${h} h ${m} min de luz do dia`, uvToday: "Índice UV hoje", dailyMax: "Máximo diário",
    uv: ["Baixo", "Moderado", "Elevado", "Muito elevado", "Extremo"],
    fireRisk: "Risco de incêndio", fireToday: "hoje", fireTomorrow: "amanhã", municipality: "Concelho do local",
    fire: { 1: "Reduzido", 2: "Moderado", 3: "Elevado", 4: "Muito elevado", 5: "Máximo" },
    sea: "Mar", swell: "Ondulação", period: "período", seaHeight: "Altura total do mar",
    issued: (when) => `Previsão emitida pelo IPMA a ${when} (hora local).`,
    loadingFc: (p) => `A carregar a previsão para ${p}…`,
    fcFail: (p, e) => `Não foi possível carregar a previsão para ${p} (${e}). O servidor do IPMA às vezes é lento; tente daqui a pouco.`,
    windClass: { 1: "Fraco", 2: "Moderado", 3: "Forte", 4: "Muito forte" },
    stationsH: "Leituras das estações meteorológicas", station: "Estação", chart: "Gráfico", hourlyReadings: "Leituras horárias, últimas 24 horas",
    nearby: "Estações próximas", thStation: "Estação", thTemp: "Temp.", thRain24: "Chuva 24 h", thAt: "Às", thTime: "Hora",
    obsNote: "Leituras horárias das estações meteorológicas automáticas do IPMA, últimas 24 horas. Horas locais.",
    noStation: "Nenhuma estação do IPMA perto daqui enviou leituras nas últimas 24 horas.",
    noReadings: "Sem leituras nas últimas 24 horas.",
    readingFor: (t) => `Leitura das ${t}, hora local`, noNewer: "(sem leitura mais recente)", ipmaStation: (id) => `Estação IPMA ${id}`,
    metrics: { temp: "Temperatura", rain: "Chuva", wind: "Vento", hum: "Humidade", pres: "Pressão" },
    range24: (a, b) => `24 h: ${a}° a ${b}°`, max24: (v) => `Máx. 24 h ${v} km/h`, rainHour: "Chuva, última hora",
    rain24: (v) => `24 h: ${v} mm`, hoursReported: (n) => `(${n} h com leitura)`,
    steady: "Estável", rising: "▲ A subir", falling: "▼ A descer", in3h: (d) => `(${d} em 3 h)`,
    solar: "Radiação solar", lastHour: "Última hora", noReport: "Sem leitura", noValue: "sem valor", noReportL: "sem leitura",
    noRain24: "Sem chuva nas últimas 24 horas", chartLabel: (m, s) => `${m} em ${s}, últimas 24 horas`, calm: "Calmo",
    loadingObs: (p) => `A carregar leituras perto de ${p}…`,
    obsFail: (e) => `Não foi possível carregar as leituras das estações (${e}). O servidor do IPMA às vezes é lento; tente daqui a pouco.`,
    // IPMA's own Portuguese names.
    warnTypes: {
      "Agitação Marítima": "Agitação marítima", "Neve": "Neve", "Nevoeiro": "Nevoeiro", "Precipitação": "Precipitação",
      "Tempo Frio": "Tempo frio", "Tempo Quente": "Tempo quente", "Trovoada": "Trovoada", "Vento": "Vento",
    },
    level: { yellow: "amarelo", orange: "laranja", red: "vermelho" },
    until: (e) => `<b>Agora</b> até ${e}`,
    noWarnHere: "Sem avisos meteorológicos para os próximos 3 dias.",
    nWarnings: (n) => (n === 1 ? "1 aviso" : `${n} avisos`),
    elsewhere: "No resto do país", noWarnElsewhere: "Sem avisos no resto do país.",
    worstLevel: (l) => `nível mais alto ${l}`, badge: (n, l) => `${n} ativos, o mais alto ${l}`,
    warnIssued: (when) => `Avisos emitidos pelo IPMA${when ? ` a ${when} (hora local)` : ""}, para os próximos 3 dias.`,
    loadingWarn: "A carregar os avisos meteorológicos…",
    alTitle: "Alertas", alDesc: (a) => `Receba uma notificação quando o IPMA emitir um novo aviso meteorológico para esta área (${a}).`,
    alLevel: "Que avisos", alLevels: { 1: "Amarelo ou mais", 2: "Laranja e vermelho", 3: "Só vermelho" },
    alAlso: (list) => `Também ligados para: ${list}.`,
    alHomeScreen: "No iPhone e no iPad, os alertas funcionam na app instalada: toque em Partilhar, depois em Adicionar ao ecrã principal, e ligue-os a partir daí.",
    alNoSupport: "Este navegador não recebe notificações.",
    alBlocked: "As notificações estão desligadas para esta app. Permita-as nas definições do dispositivo e tente de novo.",
    alFail: (e) => `Não foi possível alterar os alertas (${e}). Tente daqui a pouco.`,
    warnFail: (e) => `Não foi possível carregar os avisos (${e}). Tente daqui a pouco.`,
    portugal: "Portugal", day: "Dia", azores: "Açores", madeira: "Madeira",
    legend: "Cores dos avisos", noWarn: "Sem aviso", yellow: "Amarelo", orange: "Laranja", red: "Vermelho",
    tapHint: "Toque num local para abrir a previsão.", loadingMap: "A carregar o mapa…",
    mapFail: (e) => `Não foi possível carregar o mapa (${e}). Tente daqui a pouco.`,
    pinTip: (n, w, lo, hi) => `${n}: ${w}, ${lo}° a ${hi}°`, shapeWarn: (l) => `aviso ${l}`,
    mapIssued: (when) => `Máximas e mínimas do dia nas capitais de distrito e ilhas${when ? `, emitidas pelo IPMA a ${when} (hora de Lisboa)` : ""}. Cada distrito tem a cor do aviso mais alto desse dia.`,
    region: { 1: "Continente", 2: "Madeira", 3: "Açores" },
    areas: { AOR: "Açores, grupo oriental", ACE: "Açores, grupo central", AOC: "Açores, grupo ocidental",
      MCN: "Madeira, costa norte", MCS: "Madeira, costa sul", MRM: "Madeira, regiões montanhosas" },
    themeNames: { auto: "Automático (segue o dispositivo)", light: "Claro", dark: "Escuro" }, themeLabel: (n) => `Tema: ${n}. Toque para mudar.`,
    refreshTitle: "Obter os dados mais recentes do IPMA", fetchedAt: (t) => `Atualizado ${t}`, refreshing: "A atualizar…",
    fetchedSaved: (t) => (t ? `Sem ligação · ${t}` : "Sem ligação"), notUpdated: () => "Falha ao atualizar",
    staleTitle: (t) => `Não foi possível contactar o IPMA. A mostrar dados guardados neste dispositivo${t ? ` (obtidos ${t})` : ""}. Toque para tentar de novo.`,
    dataCredit: 'Dados © <a href="https://www.ipma.pt/">IPMA</a>, obtidos em direto de <code>api.ipma.pt</code> (<a href="https://api.ipma.pt/">termos</a>).',
    apiNotes: "Notas da API", docs: "Documentação", source: "Código",
    live: (sha, when) => `Versão ${sha}, publicada a ${when} (hora de Lisboa)`, updated: (when) => `Site atualizado a ${when} (hora de Lisboa)`,
    newer: 'há uma versão mais recente: <a href="" id="reload">recarregar</a>',
    placesFail: (e) => `Não foi possível carregar a lista de locais de api.ipma.pt (${e}). Recarregue para tentar de novo.`,
    // Short forms of IPMA's own descriptions (descWeatherTypePT), matching the English list.
    types: {
      0: "Sem informação", 1: "Céu limpo", 2: "Pouco nublado", 3: "Parcialmente nublado", 4: "Muito nublado",
      5: "Nuvens altas", 6: "Aguaceiros", 7: "Aguaceiros fracos", 8: "Aguaceiros fortes", 9: "Chuva",
      10: "Chuva fraca", 11: "Chuva forte", 12: "Períodos de chuva", 13: "Períodos de chuva fraca",
      14: "Períodos de chuva forte", 15: "Chuvisco", 16: "Neblina", 17: "Nevoeiro", 18: "Neve",
      19: "Trovoada", 20: "Aguaceiros e trovoada", 21: "Granizo", 22: "Geada",
      23: "Chuva e trovoada", 24: "Nebulosidade convectiva", 25: "Pouco nublado", 26: "Nevoeiro",
      27: "Nublado", 28: "Aguaceiros de neve", 29: "Chuva e neve", 30: "Chuva e neve",
    },
  },
};

const LANGS = Object.keys(STR);
let LANG = (() => {
  try { const s = localStorage.getItem("oi.lang"); if (LANGS.includes(s)) return s; } catch { /* private mode */ }
  return (navigator.languages || [navigator.language || ""]).some((l) => /^pt\b/i.test(l)) ? "pt" : "en";
})();
const T = () => STR[LANG];
const PT_WD = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Number with a fixed count of decimals, in the language's style ("12.5" / "12,5").
const nf = (v, dp = 0, o = {}) => v.toLocaleString(T().locale, { minimumFractionDigits: dp, maximumFractionDigits: dp, ...o });

// Static text in index.html: data-i18n="key" sets the text, data-i18n-html the markup,
// data-i18n-attr="attr:key[,attr:key]" sets attributes.
function applyStatic() {
  const t = T();
  document.documentElement.lang = LANG === "pt" ? "pt-PT" : "en";
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t[el.dataset.i18n];
  for (const el of document.querySelectorAll("[data-i18n-html]")) el.innerHTML = t[el.dataset.i18nHtml];
  for (const el of document.querySelectorAll("[data-i18n-attr]")) {
    for (const pair of el.dataset.i18nAttr.split(",")) { const [a, k] = pair.split(":"); el.setAttribute(a, t[k]); }
  }
  for (const b of document.querySelectorAll("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === LANG));
}
