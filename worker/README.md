# Open IPMA alerts (push notifications)

A small [Cloudflare Worker](https://developers.cloudflare.com/workers/) that sends Web Push notifications when IPMA issues a weather warning. The app itself stays static on GitHub Pages; this is the only server-side part.

**How it works**

- In the app's Warnings view, the **Alerts** switch subscribes the device (`pushManager.subscribe`) and sends the subscription, the warning areas it wants (e.g. `LSB`), the lowest level (yellow, orange or red) and the language to `POST /subscribe`. The Worker answers with a confirmation push.
- Every 5 minutes a Cron Trigger reads `https://api.ipma.pt/public-data/warnings/warnings_www.json`, picks out warnings it hasn't announced yet and pushes one notification per device and area. A warning counts as announced when one for the same area and type, at the same or a higher level, overlapping in time, was already sent, so IPMA reissues with new times don't repeat, but a yellow raised to orange does. The first run after a fresh deploy only records what is already out.
- Tapping a notification opens the place's Warnings view (`sw.js` handles `push` and `notificationclick`).
- Data lives in a D1 database (`migrations/`): devices, warnings already sent, and a small outbox so each run stays under the free plan's 50 outgoing requests (40 pushes per run).
- Web Push is implemented with WebCrypto in `src/webpush.js` (VAPID, RFC 8292; aes128gcm, RFC 8291), with no npm dependencies. The VAPID key pair is made by the Worker on first use and kept in D1, so there are no keys to manage.

On iPhone and iPad, Web Push works only in the app added to the Home Screen (iOS 16.4 or later), and the permission prompt appears when the switch is tapped.

**Endpoints**: `GET /vapid` (public key), `GET /status` (counts, last IPMA check, last 20 push results), `POST /subscribe`, `POST /unsubscribe` (`{endpoint}`).

## Deploying

The GitHub Action `.github/workflows/deploy-alerts-worker.yml` deploys on every push to `main` that touches `worker/`, or by hand from the Actions tab. It creates the D1 database on its first run and applies migrations. It needs, once:

1. A free Cloudflare account. Open **Workers & Pages** once so Cloudflare gives the account a `workers.dev` subdomain.
2. An API token: **My Profile → API Tokens → Create Token → Edit Cloudflare Workers** template, then **+ Add more**: Account · D1 · Edit. Copy the token.
3. In this repository: **Settings → Secrets and variables → Actions → New repository secret** named `CLOUDFLARE_API_TOKEN`.

The account ID is in `wrangler.toml` (it isn't secret).

The Worker is then at `https://open-ipma-alerts.<subdomain>.workers.dev`. It is set as `PUSH_API` at the top of `app.js` (live: <https://open-ipma-alerts.halves.workers.dev>).

Free plan usage: 288 cron runs a day, each one IPMA request and a few D1 queries, well within the limits.

## Developing

```sh
cd worker
npm install
npm test        # runs the Worker in wrangler dev with local D1, a fake IPMA file and a fake push service,
                # and checks that pushes decrypt (http_ece) and carry a valid VAPID signature
npx wrangler d1 migrations apply open-ipma-alerts --local && npm run dev
```

With `wrangler dev` running, set `localStorage["oi.pushApi"] = "http://127.0.0.1:8787"` in the app (served on `localhost:8000`) to point the Alerts card at it. `.dev.vars` can set `WARNINGS_URL` (another warnings file) and `DEV_HTTP_PUSH=1` (allow `http://127.0.0.1` push endpoints, for tests).
