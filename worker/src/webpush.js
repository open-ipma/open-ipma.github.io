// Web Push for Cloudflare Workers with WebCrypto only: VAPID (RFC 8292) and aes128gcm payload
// encryption (RFC 8291). No npm dependencies, so it runs as-is on the Workers runtime.

const enc = new TextEncoder();
export const b64u = {
  encode(buf) {
    let s = "";
    for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  decode(str) {
    const s = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

// A new VAPID key pair, as JWKs (the private one includes x and y, so it is enough on its own).
export async function newVapidKeys() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const priv = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { privateJwk: { kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, d: priv.d } };
}

// The public key the browser needs as applicationServerKey: the uncompressed point 0x04 || x || y.
export const vapidPublicKey = (jwk) => b64u.encode(concat(new Uint8Array([4]), b64u.decode(jwk.x), b64u.decode(jwk.y)));

async function vapidAuth(endpoint, jwk, subject) {
  const aud = new URL(endpoint).origin;
  const head = b64u.encode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u.encode(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", { ...jwk, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u.encode(sig)}, k=${vapidPublicKey(jwk)}`;
}

// Encrypts the payload for one subscription (RFC 8291, a single aes128gcm record).
export async function encrypt(payload, p256dh, auth) {
  const uaPublic = b64u.decode(p256dh), authSecret = b64u.decode(auth);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plain = concat(enc.encode(payload), new Uint8Array([2])); // 0x02: last (and only) record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

// Sends one push. Returns the push service's status: 201 is delivered, 404/410 mean the subscription is gone.
export async function sendPush(sub, payload, { jwk, subject, ttl = 12 * 3600, urgency = "high", onResult }) {
  const body = await encrypt(JSON.stringify(payload), sub.p256dh, sub.auth);
  const headers = {
    "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm",
    TTL: String(ttl), Urgency: urgency, Authorization: await vapidAuth(sub.endpoint, jwk, subject),
  };
  // No Topic header: Apple's push service answers 400 BadWebPushTopic to it. The notification's tag
  // already makes a newer alert for the same area replace the older one on screen.
  const r = await fetch(sub.endpoint, { method: "POST", headers, body });
  if (onResult) await onResult(r.status, r.ok ? "" : (await r.text().catch(() => "")).slice(0, 200), new URL(sub.endpoint).host);
  return r.status;
}
