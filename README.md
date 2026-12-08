# open-ipma.github.io

Source of <https://open-ipma.github.io>: an unofficial weather app for Portugal built on the public JSON endpoints of [IPMA](https://www.ipma.pt/) (Instituto Português do Mar e da Atmosfera). Your browser fetches everything straight from `api.ipma.pt`; there is no server and no build step. The one exception is optional push alerts for weather warnings, sent by a small Cloudflare Worker in [`worker/`](worker/).

- `index.html`, `app.js`, `style.css`: the weather app.
- `sw.js`: service worker (offline copy, push notifications).
- `worker/`: the push alerts Worker; see its README for how it works and how it's deployed.
- `api.html`, `api.css`: short notes on the endpoints it uses. The full notes live in [open-ipma/docs](https://github.com/open-ipma/docs).

To run it locally, serve the folder with any static server, e.g. `python3 -m http.server`, and open <http://localhost:8000>.

Not affiliated with IPMA. The data is IPMA's; see their terms at <https://api.ipma.pt/>.
