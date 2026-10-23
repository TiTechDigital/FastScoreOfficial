# FastScore proxy

Thin Cloudflare Worker that keeps the paid API keys **off the phone** and caches
shared feeds at the edge. The app calls this Worker by path prefix; the Worker
injects the right secret and forwards the request to the real source.

Routes (prefix → source):

| Prefix   | Source                               | Secret            |
|----------|--------------------------------------|-------------------|
| `/s7`    | sportapi7 (SofaScore via RapidAPI)   | `RAPIDAPI_KEY`    |
| `/fb`    | free-api-live-football-data (RapidAPI)| `RAPIDAPI_KEY`   |
| `/sdb`   | sportdb.dev (Flashscore)             | `SDB_KEY`         |
| `/apify` | Apify scraped-fixtures run           | `APIFY_TOKEN`     |
| `/sofa`  | Apify sofascore standby actor        | `SOFA_APIFY_TOKEN`|

ESPN and FotMob JSON are keyless but now also route through the Worker — not for
secrecy but for the cache (below). Their **image** hosts (`images.fotmob.com`)
stay direct: already a CDN, no JSON. Transfermarkt stays direct.

## Caching — why the app opens fast

Two layers, picked per path in `tierFor`:

- **KV (persistent, global)** for static entities — player, team, competition,
  squad, finished match, table. First reader anywhere warms it; everyone after
  gets a few-ms edge read. Served **stale-while-revalidate**: an expired entry is
  returned instantly and refreshed in the background, so the app never waits on
  the source. KV fills with every entity anyone opens — "everything", lazily.
- **Edge cache (per-colo, free, unlimited)** for live/churny paths (scoreboard,
  match in play, incidents) on a seconds-long TTL — these would burn KV writes.

A `*/2 * * * *` cron keeps the two live feeds warm so Home/Live never cold-start.

**KV write budget:** Workers free tier is 1k KV writes/day — fine for testing,
not for real traffic (each newly-seen entity is one write). Before launch move to
**Workers Paid ($5/mo)** → 1M writes/mo. Reads are cheap on both.

## Deploy

```sh
cd server
npm install
npx wrangler login          # once, opens the browser

# Create the persistent cache namespace, then paste the printed id into
# wrangler.toml under [[kv_namespaces]] (replaces PASTE_KV_NAMESPACE_ID_HERE).
npx wrangler kv namespace create CACHE

# Set the secrets (never committed). Paste the value when prompted.
npx wrangler secret put RAPIDAPI_KEY
npx wrangler secret put SDB_KEY
npx wrangler secret put APIFY_TOKEN
npx wrangler secret put SOFA_APIFY_TOKEN
npx wrangler secret put APP_TOKEN        # optional, see below

npm run deploy
```

`deploy` prints the URL, e.g. `https://fastscore-proxy.<your-subdomain>.workers.dev`.
Put that in the app at `FastScoreApp/data/config.ts` as `PROXY_BASE`.

Local run: `npm run dev` (set the same secrets in a `.dev.vars` file —
`RAPIDAPI_KEY=...` one per line; `.dev.vars` is gitignored).

## IMPORTANT — rotate the old keys

The keys previously shipped in `data/config.ts` are **burned** (they were in the
app bundle and in git history). Before relying on this proxy:

1. Rotate / regenerate every key on RapidAPI, Apify and sportdb.
2. Put the **new** values into the Worker secrets above.
3. Never put the new keys back in the app.

## `APP_TOKEN` (optional)

The Worker URL is in the APK, so anyone can find it and point their own traffic
at your keys. A static `APP_TOKEN` in the app is also extractable, so it is a
speed bump — not real auth — against casual abuse. Real protection needs device
attestation (Play Integrity), which is out of scope for now. If you set
`APP_TOKEN`, the app must send it as the `x-app-token` header (wire it in
`data/config.ts`). Also lean on: the edge cache (most requests never reach the
source), and Cloudflare's per-Worker rate limiting.
