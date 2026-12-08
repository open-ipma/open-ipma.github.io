// Open IPMA alerts: Web Push notifications for IPMA weather warnings.
//
// - POST /subscribe   {subscription, areas: {"LSB": 1110600}, minLevel, lang}  saves a device and sends a confirmation.
// - POST /unsubscribe {endpoint}                                               forgets a device.
// - GET  /status                                                               counts and the last push results.
// - GET  /vapid                                                                the public key for pushManager.subscribe().
// - Cron (every 5 minutes): reads IPMA's warnings, finds the ones not announced yet and queues a push per device
//   and warning area; then sends queued pushes in batches.

import { newVapidKeys, vapidPublicKey, sendPush, b64u } from "./webpush.js";
import { AREAS, RANK, warningMessage, confirmMessage } from "./messages.js";

const WARNINGS_URL = "https://api.ipma.pt/public-data/warnings/warnings_www.json";
const BATCH = 40;           // pushes per run; the free plan allows 50 outgoing requests per invocation
const MAX_SUBS = 5000;      // a ceiling, so a misbehaving client can't fill the database
const DAY = 864e5;

// ---------- helpers ----------
const utc = (s) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z"); // IPMA's times carry no zone; read as UTC, like the app

function cors(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
  return allowed.includes(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" }
    : {};
}
const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });

async function vapid(env) {
  const row = await env.DB.prepare("SELECT v FROM config WHERE k = 'vapid'").first();
  if (row) return JSON.parse(row.v);
  // First use: make the key pair. INSERT OR IGNORE + re-read, in case two requests race.
  const { privateJwk } = await newVapidKeys();
  await env.DB.prepare("INSERT OR IGNORE INTO config (k, v) VALUES ('vapid', ?)").bind(JSON.stringify(privateJwk)).run();
  return JSON.parse((await env.DB.prepare("SELECT v FROM config WHERE k = 'vapid'").first()).v);
}
const pushOpts = async (env, topic) => ({ jwk: await vapid(env), subject: env.VAPID_SUBJECT || "https://open-ipma.github.io", topic, onResult: logPush(env) });

// The last 20 push results (push service host, status, error text), for GET /status. No endpoints or keys.
const logPush = (env) => async (status, error, host) => {
  const row = await env.DB.prepare("SELECT v FROM config WHERE k = 'pushlog'").first();
  const log = [{ at: new Date().toISOString(), host, status, error }, ...(row ? JSON.parse(row.v) : [])].slice(0, 20);
  await env.DB.prepare("INSERT INTO config (k, v) VALUES ('pushlog', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(log)).run();
};

async function statusReport(env) {
  const one = async (sql) => (await env.DB.prepare(sql).first()) || {};
  const log = await one("SELECT v FROM config WHERE k = 'pushlog'");
  const seeded = await one("SELECT v FROM config WHERE k = 'seeded'");
  const lastCheck = await one("SELECT v FROM config WHERE k = 'lastcheck'");
  const lastError = await one("SELECT v FROM config WHERE k = 'lasterror'");
  return {
    devices: (await one("SELECT COUNT(*) AS n FROM subs")).n,
    queued: (await one("SELECT COUNT(*) AS n FROM outbox")).n,
    announced: (await one("SELECT COUNT(*) AS n FROM sent")).n,
    seeded: seeded.v ? new Date(Number(seeded.v)).toISOString() : null,
    lastCheck: lastCheck.v ? JSON.parse(lastCheck.v) : null,
    lastError: lastError.v ? JSON.parse(lastError.v) : null,
    pushes: log.v ? JSON.parse(log.v) : [],
  };
}

// ---------- HTTP ----------
function validSub(body, env) {
  const s = body && body.subscription, keys = s && s.keys;
  if (!s || typeof s.endpoint !== "string" || s.endpoint.length > 1000 || !keys) return null;
  let url;
  try { url = new URL(s.endpoint); } catch { return null; }
  if (url.protocol !== "https:" && !(env.DEV_HTTP_PUSH === "1" && url.hostname === "127.0.0.1")) return null;
  try {
    if (b64u.decode(keys.p256dh).length !== 65 || b64u.decode(keys.auth).length !== 16) return null;
  } catch { return null; }
  const areas = {};
  for (const [a, id] of Object.entries(body.areas || {})) {
    if (!(a in AREAS) || !Number.isInteger(id)) return null;
    areas[a] = id;
  }
  if (!Object.keys(areas).length) return null;
  return {
    endpoint: s.endpoint, p256dh: keys.p256dh, auth: keys.auth, areas,
    min: [1, 2, 3].includes(body.minLevel) ? body.minLevel : 1,
    lang: body.lang === "en" ? "en" : "pt",
  };
}

async function subscribe(req, env) {
  const sub = validSub(await req.json().catch(() => null), env);
  if (!sub) return { status: 400, data: { error: "bad subscription" } };
  const known = await env.DB.prepare("SELECT areas FROM subs WHERE endpoint = ?").bind(sub.endpoint).first();
  if (!known) {
    const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM subs").first();
    if (n >= MAX_SUBS) return { status: 503, data: { error: "full" } };
  }
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO subs (endpoint, p256dh, auth, areas, min_level, lang, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, areas = excluded.areas,
      min_level = excluded.min_level, lang = excluded.lang, updated = excluded.updated`)
    .bind(sub.endpoint, sub.p256dh, sub.auth, JSON.stringify(sub.areas), sub.min, sub.lang, now, now).run();
  // Confirm when an area is added, so the person sees at once that notifications reach this device.
  const before = known ? Object.keys(JSON.parse(known.areas)) : [];
  const added = Object.keys(sub.areas).filter((a) => !before.includes(a));
  let pushed = null;
  if (added.length) {
    const msg = confirmMessage(added, sub.lang);
    pushed = await sendPush(sub, { ...msg, tag: "alerts-on", url: appUrl(env, sub.areas[added[0]]) }, await pushOpts(env, "alerts-on")).catch(() => 0);
    if (pushed === 404 || pushed === 410) await drop(env, sub.endpoint);
  }
  return { status: 200, data: { ok: true, areas: Object.keys(sub.areas), pushed } };
}

async function drop(env, endpoint) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM subs WHERE endpoint = ?").bind(endpoint),
    env.DB.prepare("DELETE FROM outbox WHERE endpoint = ?").bind(endpoint),
  ]);
}

const appUrl = (env, id) => `${env.APP_URL || "https://open-ipma.github.io/"}${id ? `#${id}/warnings` : ""}`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url), h = cors(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
    try {
      if (req.method === "GET" && url.pathname === "/status") return json(await statusReport(env), 200, h);
      if (req.method === "GET" && url.pathname === "/vapid") return json({ publicKey: vapidPublicKey(await vapid(env)) }, 200, h);
      if (req.method === "POST" && url.pathname === "/subscribe") {
        const r = await subscribe(req, env);
        return json(r.data, r.status, h);
      }
      if (req.method === "POST" && url.pathname === "/unsubscribe") {
        const body = await req.json().catch(() => null);
        if (!body || typeof body.endpoint !== "string") return json({ error: "bad request" }, 400, h);
        await drop(env, body.endpoint);
        return json({ ok: true }, 200, h);
      }
      if (req.method === "GET" && url.pathname === "/") {
        return new Response("Open IPMA alerts: push notifications for IPMA weather warnings. https://github.com/open-ipma/open-ipma.github.io\n", { headers: h });
      }
      return json({ error: "not found" }, 404, h);
    } catch (e) {
      console.error(e);
      return json({ error: "server error" }, 500, h);
    }
  },

  async scheduled(event, env, ctx) {
    // A failed IPMA check is recorded for /status and doesn't stop queued pushes from going out.
    try { await check(env); } catch (e) {
      console.error(e);
      await env.DB.prepare("INSERT INTO config (k, v) VALUES ('lasterror', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v")
        .bind(JSON.stringify({ at: new Date().toISOString(), error: String(e && e.message || e).slice(0, 300) })).run();
    }
    await drain(env);
  },
};

// ---------- cron ----------
// A warning counts as already announced when an announced one for the same area and type, at the same or a
// higher level, overlaps it in time. So an IPMA reissue that only moves the times doesn't push again,
// but a yellow raised to orange does.
async function check(env, now = Date.now()) {
  const r = await fetch(env.WARNINGS_URL || WARNINGS_URL, { headers: { "User-Agent": "open-ipma-alerts (+https://github.com/open-ipma/open-ipma.github.io)" } });
  if (!r.ok) throw new Error(`IPMA warnings: HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 150)}`);
  const raw = await r.json();
  const active = (raw.data || raw)
    .filter((w) => RANK[w.awarenessLevelID] && w.idAreaAviso in AREAS)
    .map((w) => ({ area: w.idAreaAviso, type: w.awarenessTypeName, level: RANK[w.awarenessLevelID], start: utc(w.startTime), end: utc(w.endTime), text: (w.text || "").trim() }))
    .filter((w) => w.end > now);

  const sent = (await env.DB.prepare('SELECT area, type, level, start, "end" FROM sent WHERE "end" > ?').bind(now - DAY).all()).results;
  const covered = (w) => sent.some((s) => s.area === w.area && s.type === w.type && s.level >= w.level && s.start < w.end && w.start < s.end);
  const fresh = active.filter((w) => !covered(w));

  const stmts = [env.DB.prepare('DELETE FROM sent WHERE "end" < ?').bind(now - 2 * DAY)];
  for (const w of fresh) stmts.push(env.DB.prepare('INSERT INTO sent (area, type, level, start, "end") VALUES (?, ?, ?, ?, ?)').bind(w.area, w.type, w.level, w.start, w.end));

  // The first run only records what is already out, so a new deployment doesn't announce old warnings.
  const seeded = await env.DB.prepare("SELECT v FROM config WHERE k = 'seeded'").first();
  if (!seeded) stmts.push(env.DB.prepare("INSERT OR IGNORE INTO config (k, v) VALUES ('seeded', ?)").bind(String(now)));

  if (seeded && fresh.length) {
    const byArea = new Map();
    for (const w of fresh) byArea.set(w.area, [...(byArea.get(w.area) || []), w]);
    const subs = (await env.DB.prepare("SELECT endpoint, areas, min_level, lang FROM subs").all()).results;
    for (const s of subs) {
      const areas = JSON.parse(s.areas);
      for (const [area, ws] of byArea) {
        if (!(area in areas)) continue;
        const mine = ws.filter((w) => w.level >= s.min_level);
        if (!mine.length) continue;
        const payload = { ...warningMessage(area, mine, s.lang, now), tag: `warn-${area}`, url: appUrl(env, areas[area]) };
        stmts.push(env.DB.prepare("INSERT INTO outbox (endpoint, payload, topic, created) VALUES (?, ?, ?, ?)").bind(s.endpoint, JSON.stringify(payload), `warn-${area}`, now));
      }
    }
  }
  stmts.push(env.DB.prepare("INSERT INTO config (k, v) VALUES ('lastcheck', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v")
    .bind(JSON.stringify({ at: new Date(now).toISOString(), active: active.length, new: fresh.length })));
  await env.DB.batch(stmts);
  console.log(`warnings: ${active.length} active, ${fresh.length} new${seeded ? "" : " (first run: recorded, not announced)"}`);
}

async function drain(env, now = Date.now()) {
  await env.DB.prepare("DELETE FROM outbox WHERE created < ? OR tries >= 3").bind(now - DAY / 2).run();
  const rows = (await env.DB.prepare(`SELECT o.id, o.endpoint, o.payload, o.topic, s.p256dh, s.auth FROM outbox o
    JOIN subs s ON s.endpoint = o.endpoint ORDER BY o.id LIMIT ?`).bind(BATCH).all()).results;
  const jwk = await vapid(env), subject = env.VAPID_SUBJECT || "https://open-ipma.github.io", onResult = logPush(env);
  let ok = 0, gone = 0, failed = 0;
  await Promise.all(rows.map(async (r) => {
    const status = await sendPush(r, JSON.parse(r.payload), { jwk, subject, topic: r.topic, onResult }).catch(() => 0);
    if (status >= 200 && status < 300) { ok++; await env.DB.prepare("DELETE FROM outbox WHERE id = ?").bind(r.id).run(); }
    else if (status === 404 || status === 410) { gone++; await drop(env, r.endpoint); }
    else { failed++; console.warn(`push ${status} for ${new URL(r.endpoint).host}`); await env.DB.prepare("UPDATE outbox SET tries = tries + 1 WHERE id = ?").bind(r.id).run(); }
  }));
  if (rows.length) console.log(`pushes: ${ok} sent, ${gone} expired, ${failed} failed`);
}

