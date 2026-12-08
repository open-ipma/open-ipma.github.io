// Service worker: lets the app install and open offline, and shows push alerts.
// - The app's own files: network first (always revalidated, so a deploy shows up on the next open),
//   falling back to the last copy when offline or when the network takes more than 4 s.
// - IPMA API data: network first, falling back to the last response, so the last forecast opens offline.
// - IPMA API data asked for with cache "reload" (the refresh button): network, without the 8 s limit.
// Saved IPMA copies carry x-oi-fetched (when they came from IPMA). A response answered from a saved copy
// carries x-oi-cached with that time (0 if unknown), so the app can say the data is not fresh.
// Other requests with an explicit cache mode (the footer's version check) pass straight through.
const SHELL = "shell-v2", DATA = "data-v1";
const FILES = ["./", "index.html", "style.css", "app.js", "i18n.js", "map-data.js", "manifest.webmanifest",
  "favicon.ico", "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "no-cache" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const STAMP = "x-oi-fetched";
async function savedData(url) {
  const hit = await (await caches.open(DATA)).match(url, { ignoreSearch: true });
  if (!hit) return null;
  const h = new Headers(hit.headers);
  h.set("x-oi-cached", hit.headers.get(STAMP) || "0");
  h.set("access-control-expose-headers", "x-oi-cached, last-modified");
  return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: h });
}
function ipmaData(e, wait) {
  const req = e.request;
  const net = fetch(req);
  e.waitUntil(net.then(async (r) => {
    if (!r.ok) return;
    const h = new Headers(r.headers);
    h.set(STAMP, String(Date.now()));
    const copy = new Response(await r.clone().blob(), { status: r.status, statusText: r.statusText, headers: h });
    await (await caches.open(DATA)).put(req.url, copy);
  }).catch(() => {}));
  return (async () => {
    try {
      const r = await Promise.race([net, new Promise((res) => setTimeout(res, wait))]);
      if (r) return r;
      return (await savedData(req.url)) || (await net);
    } catch (err) {
      const hit = await savedData(req.url);
      if (hit) return hit;
      throw err;
    }
  })();
}

async function networkFirst(req, cacheName, wait, key = req) {
  const cache = await caches.open(cacheName);
  const net = fetch(req).then((r) => { if (r.ok) cache.put(key, r.clone()); return r; });
  net.catch(() => {}); // a late failure after the cached copy was served is fine
  const timer = new Promise((res) => setTimeout(res, wait));
  try {
    const r = await Promise.race([net, timer.then(() => null)]);
    if (r) return r;
    const hit = await cache.match(key, { ignoreSearch: true });
    return hit || (await net);
  } catch (err) {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  if (url.hostname === "api.ipma.pt" && req.cache === "reload") { e.respondWith(ipmaData(e, 60000)); return; }
  if (req.cache !== "default") return;
  if (url.origin === location.origin) {
    // Page navigations (any #hash, or ?query) all use the one cached index.html.
    const key = req.mode === "navigate" ? "./" : req;
    e.respondWith(networkFirst(new Request(req.url, { cache: "no-cache", mode: req.mode === "navigate" ? "same-origin" : req.mode, credentials: req.credentials }), SHELL, 4000, key));
  } else if (url.hostname === "api.ipma.pt") {
    e.respondWith(ipmaData(e, 8000));
  }
});

// Push alerts for weather warnings (worker/ in this repo sends them). Every push must show a notification:
// iOS stops delivering to apps that receive pushes silently.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Open IPMA", {
    body: d.body || "", tag: d.tag, renotify: !!d.tag, icon: "icons/icon-192.png", data: { url: d.url || "./" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    const c = cs.find((c) => c.url.startsWith(self.registration.scope));
    return c ? c.focus().then((c) => c.navigate(url)) : self.clients.openWindow(url);
  }));
});
