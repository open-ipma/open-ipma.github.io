// End-to-end test: runs the Worker with `wrangler dev` (local D1), a fake IPMA warnings file and a fake push
// service, then checks that pushes arrive, decrypt (with the http_ece reference library) and carry a valid VAPID JWT.
// Run: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import ece from "http_ece";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKER = "http://127.0.0.1:8799", FAKE = 8798;
const b64u = (b) => Buffer.from(b).toString("base64url");
const iso = (ms) => new Date(ms).toISOString().slice(0, 19); // IPMA style: no zone
const H = 3600e3, now = Date.now();

// ---- fake IPMA + fake push service ----
let warnings = [];
const inbox = [];
const server = http.createServer((req, res) => {
  if (req.url === "/warnings.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ data: warnings })); }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => { inbox.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.statusCode = req.url.includes("gone") ? 410 : 201; res.end(); });
});

// A browser-like subscriber: an ECDH key pair and an auth secret.
function device(name) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    ecdh, auth,
    subscription: { endpoint: `http://127.0.0.1:${FAKE}/push/${name}`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } },
  };
}
const open = (dev, msg) => JSON.parse(ece.decrypt(msg.body, { version: "aes128gcm", privateKey: dev.ecdh, authSecret: dev.auth }).toString());

async function verifyVapid(msg) {
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(msg.headers.authorization);
  const [h, p, s] = t.split(".");
  const raw = Buffer.from(k, "base64url");
  const key = await crypto.webcrypto.subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await crypto.webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(s, "base64url"), Buffer.from(`${h}.${p}`));
  const claims = JSON.parse(Buffer.from(p, "base64url"));
  return { ok, claims, k };
}

const post = (path, body) => fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8000" }, body: JSON.stringify(body) });
const cron = async () => { const r = await fetch(`${WORKER}/__scheduled?cron=*/5+*+*+*+*`); assert.equal(r.status, 200); await new Promise((r) => setTimeout(r, 300)); };
const wait = async (n) => { for (let i = 0; i < 50 && inbox.length < n; i++) await new Promise((r) => setTimeout(r, 100)); };

let wrangler, state;
before(async () => {
  await new Promise((r) => server.listen(FAKE, "127.0.0.1", r));
  state = mkdtempSync(join(tmpdir(), "alerts-"));
  writeFileSync(join(DIR, ".dev.vars"), `WARNINGS_URL=http://127.0.0.1:${FAKE}/warnings.json\nDEV_HTTP_PUSH=1\n`);
  const env = { ...process.env, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
  execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "open-ipma-alerts", "--local", "--persist-to", state], { cwd: DIR, env, stdio: "ignore" });
  wrangler = spawn("npx", ["wrangler", "dev", "--test-scheduled", "--port", "8799", "--ip", "127.0.0.1", "--persist-to", state], { cwd: DIR, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  wrangler.stdout.on("data", (d) => process.env.DEBUG && process.stdout.write(d));
  wrangler.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(WORKER + "/")).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("wrangler dev didn't start");
});
after(() => { try { process.kill(-wrangler.pid); } catch { /* already gone */ } server.close(); rmSync(state, { recursive: true, force: true }); rmSync(join(DIR, ".dev.vars"), { force: true }); });

test("public key", async () => {
  const r = await fetch(WORKER + "/vapid", { headers: { Origin: "http://localhost:8000" } });
  assert.equal(r.headers.get("access-control-allow-origin"), "http://localhost:8000");
  const { publicKey } = await r.json();
  assert.equal(Buffer.from(publicKey, "base64url").length, 65);
});

const phone = device("phone"), laptop = device("laptop");

test("subscribe sends a confirmation that decrypts", async () => {
  const r = await post("/subscribe", { subscription: phone.subscription, areas: { LSB: 1110600 }, minLevel: 1, lang: "en" });
  assert.equal(r.status, 200);
  await wait(1);
  assert.equal(inbox.length, 1);
  const m = inbox.shift();
  assert.equal(m.headers["content-encoding"], "aes128gcm");
  const v = await verifyVapid(m);
  assert.ok(v.ok, "VAPID signature verifies");
  assert.equal(v.claims.aud, `http://127.0.0.1:${FAKE}`);
  assert.equal(v.claims.sub, "https://open-ipma.github.io");
  const { publicKey } = await (await fetch(WORKER + "/vapid")).json();
  assert.equal(v.k, publicKey);
  const p = open(phone, m);
  assert.equal(p.title, "🔔 Alerts are on for Lisboa district");
  assert.equal(p.url, "https://open-ipma.github.io/#1110600/warnings");
});

test("re-saving the same areas doesn't confirm again; bad input is refused", async () => {
  await post("/subscribe", { subscription: phone.subscription, areas: { LSB: 1110600 }, minLevel: 1, lang: "en" });
  assert.equal((await post("/subscribe", { subscription: laptop.subscription, areas: { XXX: 1 } })).status, 400);
  assert.equal((await post("/subscribe", { subscription: { endpoint: "https://x", keys: { p256dh: "AA", auth: "AA" } }, areas: { LSB: 1 } })).status, 400);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(inbox.length, 0);
});

test("first run records current warnings without pushing", async () => {
  warnings = [{ idAreaAviso: "LSB", awarenessTypeName: "Vento", awarenessLevelID: "yellow", startTime: iso(now - H), endTime: iso(now + 5 * H), text: "Old one", reportDate: iso(now) }];
  await cron();
  assert.equal(inbox.length, 0);
});

test("a new warning is pushed once, in the device's language, only to its areas and levels", async () => {
  await post("/subscribe", { subscription: laptop.subscription, areas: { PTO: 1131200, LSB: 1110600 }, minLevel: 2, lang: "pt" });
  await wait(1);
  assert.match(open(laptop, inbox.shift()).title, /^🔔 Alertas ligados: Distrito de Porto e Distrito de Lisboa$/);
  warnings.push(
    { idAreaAviso: "LSB", awarenessTypeName: "Precipitação", awarenessLevelID: "orange", startTime: iso(now + 2 * H), endTime: iso(now + 8 * H), text: "Precipitação por vezes forte.", reportDate: iso(now) },
    { idAreaAviso: "FAR", awarenessTypeName: "Vento", awarenessLevelID: "red", startTime: iso(now), endTime: iso(now + 8 * H), text: "", reportDate: iso(now) },
    { idAreaAviso: "PTO", awarenessTypeName: "Agitação Marítima", awarenessLevelID: "yellow", startTime: iso(now), endTime: iso(now + 8 * H), text: "", reportDate: iso(now) },
  );
  await cron();
  await wait(2);
  assert.equal(inbox.length, 2, "phone (LSB orange) + laptop (LSB orange); PTO yellow is below the laptop's level, FAR has no subscribers");
  const byDev = Object.fromEntries(inbox.splice(0).map((m) => [m.url.split("/").pop(), m]));
  const a = open(phone, byDev.phone), b = open(laptop, byDev.laptop);
  assert.equal(a.title, "🌧️ Orange warning: Rain");
  assert.match(a.body, /^Lisboa district, \w{3} \d\d:\d\d – \d\d:\d\d\. Precipitação por vezes forte\.$/);
  assert.equal(b.title, "🌧️ Aviso laranja: Precipitação");
  assert.equal(a.tag, "warn-LSB");
  assert.equal(byDev.phone.headers.topic, undefined, "no Topic header (Apple rejects it)");
  console.log("  en:", a.title, "|", a.body, "\n  pt:", b.title, "|", b.body);

  await cron();
  assert.equal(inbox.length, 0, "no repeat on the next run");
});

test("a reissue with new times doesn't push; a raise in level does", async () => {
  warnings[1] = { ...warnings[1], endTime: iso(now + 10 * H) };
  await cron();
  assert.equal(inbox.length, 0);
  warnings.push({ ...warnings[1], awarenessLevelID: "red", startTime: iso(now + 4 * H), endTime: iso(now + 6 * H) },
    { idAreaAviso: "LSB", awarenessTypeName: "Trovoada", awarenessLevelID: "orange", startTime: iso(now + 4 * H), endTime: iso(now + 6 * H), text: "", reportDate: iso(now) });
  await cron();
  await wait(2);
  assert.equal(inbox.length, 2);
  const p = open(phone, inbox.find((m) => m.url.endsWith("phone")));
  assert.equal(p.title, "🔴 2 new warnings for Lisboa district");
  console.log("  grouped:", p.title, "|", p.body.replace(/\n/g, " / "));
  inbox.length = 0;
});

test("an expired subscription (410) is removed", async () => {
  const gone = device("gone");
  await post("/subscribe", { subscription: gone.subscription, areas: { FAR: 1080500 }, lang: "en" });
  await wait(1);
  inbox.length = 0;
  // Its confirmation came back 410, so it was already dropped: a new Faro warning reaches nobody.
  warnings.push({ idAreaAviso: "FAR", awarenessTypeName: "Neve", awarenessLevelID: "yellow", startTime: iso(now), endTime: iso(now + H), text: "", reportDate: iso(now) });
  await cron();
  assert.equal(inbox.length, 0);
});

test("unsubscribe", async () => {
  assert.equal((await post("/unsubscribe", { endpoint: phone.subscription.endpoint })).status, 200);
  warnings.push({ idAreaAviso: "LSB", awarenessTypeName: "Nevoeiro", awarenessLevelID: "red", startTime: iso(now), endTime: iso(now + H), text: "", reportDate: iso(now) });
  await cron();
  await wait(1);
  assert.equal(inbox.length, 1);
  assert.ok(inbox[0].url.endsWith("laptop"));
});
