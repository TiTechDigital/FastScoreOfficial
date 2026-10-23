// FastScore proxy — the thin edge layer that (1) keeps the paid API keys off the
// phone and (2) caches everything the app reads so a player, team, competition or
// match opens from the edge instead of from the source.
//
// Two cache layers, picked by how fast the data goes stale:
//
//   • Static entities — a player profile, a squad, a league table, a finished
//     match — barely change. These go in Cloudflare KV, which is global and
//     persistent: the first person anywhere to open a player warms it, and every
//     reader after that gets it back in a few milliseconds from the nearest edge,
//     for as long as the TTL holds. Served stale-while-revalidate, so an expired
//     entry is still returned instantly and refreshed in the background — the app
//     never waits on the source. Over time KV fills with every entity anyone has
//     opened: "everything", lazily, without ever trying to crawl the whole sport.
//
//   • Live data — the scoreboard, a match in play, incidents — changes by the
//     second and would burn KV's write budget. These use the per-colo edge cache
//     (caches.default), free and unlimited, on a seconds-long TTL.
//
// Keys live in the Worker's secrets (see README.md); the app ships none.

import { buildDay } from './day';

export interface Env {
  CACHE: KVNamespace;        // persistent static-entity cache
  RAPIDAPI_KEY: string;      // sportapi7 + free-api-live-football-data
  APIFY_TOKEN: string;       // Apify scraped-fixtures actor run
  SOFA_APIFY_TOKEN: string;  // Apify sofascore standby actor
  SDB_KEY: string;           // sportdb.dev (Flashscore mirror)
  APP_TOKEN?: string;        // optional speed-bump header, see README
}

type Route = {
  origin: string;
  headers?: (env: Env) => Record<string, string>;
  query?: (env: Env) => Record<string, string>;
};

const ROUTES: Record<string, Route> = {
  // --- keyed sources (secret injected) ---
  s7:    { origin: 'https://sportapi7.p.rapidapi.com/api/v1', headers: (e) => ({ 'x-rapidapi-host': 'sportapi7.p.rapidapi.com', 'x-rapidapi-key': e.RAPIDAPI_KEY }) },
  fb:    { origin: 'https://free-api-live-football-data.p.rapidapi.com', headers: (e) => ({ 'x-rapidapi-host': 'free-api-live-football-data.p.rapidapi.com', 'x-rapidapi-key': e.RAPIDAPI_KEY }) },
  sdb:   { origin: 'https://api.sportdb.dev/api', headers: (e) => ({ 'X-API-Key': e.SDB_KEY }) },
  apify: { origin: 'https://api.apify.com/v2', query: (e) => ({ token: e.APIFY_TOKEN }) },
  sofa:  { origin: 'https://superapis--sofascore.apify.actor', headers: (e) => ({ Authorization: `Bearer ${e.SOFA_APIFY_TOKEN}` }) },
  // --- keyless sources (cached passthrough) ---
  fmb:      { origin: 'https://www.fotmob.com/api/data' },
  fmbtable: { origin: 'https://data.fotmob.com' },
  espn:     { origin: 'https://site.api.espn.com/apis/site/v2/sports/soccer' },
  espn2:    { origin: 'https://site.api.espn.com/apis/v2/sports/soccer' },
  espnweb:  { origin: 'https://site.web.api.espn.com/apis/common/v3' },
};

const SEC = 1, MIN = 60, HOUR = 3600, DAY = 86400;

// How long a path may be served fresh, how long it may then be served stale
// while it refreshes behind the reader, and whether it belongs in persistent KV
// (static) or the per-colo edge cache (live, churny). The default is a short
// edge cache — anything not recognised is treated as volatile.
type Tier = { fresh: number; swr: number; persist: boolean };

function tierFor(prefix: string, path: string): Tier {
  const p = path.toLowerCase();

  // Live, by the second — edge cache only, never KV.
  if (p.includes('/events/live') || p.includes('/live') || p.includes('scoreboard')) return { fresh: 15 * SEC, swr: 20 * SEC, persist: false };
  if (p.includes('/incidents') || p.includes('/statistics') || p.includes('/match/')) return { fresh: 20 * SEC, swr: 40 * SEC, persist: false };

  // A whole day's fixtures (FotMob's /matches?date=…). This carries every live
  // score, minute and started/finished flag for the day, so it is as live as the
  // scoreboard — NOT a static entity. It fell through to the 6-hour default
  // before, which froze the Home list: live matches read as not started and
  // finished ones kept "playing". Short edge cache, never KV.
  if (p.startsWith('/matches') || p.includes('matches?date')) return { fresh: 15 * SEC, swr: 15 * SEC, persist: false };

  // A match's own detail. Short-fresh so a live clock/score is current (the app
  // polls it every few seconds); the long stale window only ever serves a
  // finished match, which never changes again.
  if (p.includes('matchdetails') || p.includes('/event/') || p.includes('/summary')) return { fresh: 10 * SEC, swr: 30 * MIN, persist: true };

  // Scheduled fixtures / scraped snapshots — persisted, refreshed often.
  if (p.includes('scheduled-events') || p.includes('matches-by-date') || p.includes('dataset/items')) return { fresh: 60 * SEC, swr: 30 * MIN, persist: true };

  // Tables / standings — move on match days, settle otherwise.
  if (p.includes('table') || p.includes('standings')) return { fresh: 10 * MIN, swr: 12 * HOUR, persist: true };

  // Everything else is a static entity: player, team, competition, squad,
  // search, h2h, history. Long fresh, day-long stale, persisted — this is the
  // "every player, every team" store that makes the profile pages open instant.
  return { fresh: 6 * HOUR, swr: 2 * DAY, persist: true };
}

type Meta = { at: number; ct: string; status: number };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'x-app-token, content-type',
};

// FotMob's CloudFront rejects a request with no browser-shaped User-Agent (the
// Worker's default egress is refused with a 403, which surfaced here as a 502).
// A plain browser UA + Accept is sent on every upstream fetch; the keyed sources
// ignore it, FotMob needs it.
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

// The headers sent upstream: the browser UA, then the source's injected secret.
function upstreamHeaders(route: Route, env: Env): Record<string, string> {
  return { ...UA, ...(route.headers ? route.headers(env) : {}) };
}

// The live feeds worth keeping hot so the Home and Live tabs are instant even on
// the very first open after a cold edge. Cheap, global, no per-user data.
const WARM = ['s7/sport/football/events/live', 'sdb/flashscore/football/live'];

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (request.method !== 'GET') return json(405, { error: 'method not allowed' });
    if (env.APP_TOKEN && request.headers.get('x-app-token') !== env.APP_TOKEN) return json(401, { error: 'unauthorized' });

    const url = new URL(request.url);
    const seg = url.pathname.replace(/^\/+/, '').split('/');
    const prefix = seg.shift() || '';

    // The pre-built day union (data in day.ts). Its own short edge cache: it is
    // semi-live (scores move), so 25s, shared across all users.
    if (prefix === 'day') return serveDay(url, ctx);

    const route = ROUTES[prefix];
    if (!route) return json(404, { error: `unknown route: ${prefix}` });

    const rest = '/' + seg.join('/');
    const tier = tierFor(prefix, rest + url.search);
    const target = buildTarget(route, rest, url, env);

    // The cache key never contains a secret — it is the incoming path+query, so
    // every user shares one cached copy whatever their (absent) token.
    const key = prefix + rest + url.search;

    if (tier.persist) return servePersistent(key, target, route, env, ctx, tier);
    return serveEdge(key, target, route, env, ctx, tier);
  },

  // Cron (see wrangler.toml): keep the live feeds warm so they never cold-start.
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    await Promise.all(WARM.map(async (path) => {
      const seg = path.split('/');
      const route = ROUTES[seg.shift() || ''];
      if (!route) return;
      const target = buildTarget(route, '/' + seg.join('/'), new URL('https://x/' + path), env);
      try {
        const r = await fetch(target, { headers: upstreamHeaders(route, env) });
        if (r.ok) {
          // The same key a real request to this path would read (edgeKey).
          ctx.waitUntil(caches.default.put(edgeKey(path), new Response(await r.arrayBuffer(), {
            headers: { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'public, max-age=20' },
          })));
        }
      } catch { /* a warm miss is harmless; the next real request fills it */ }
    }));
  },
};

// The pre-built day union. date defaults to today (UTC); ?live=1 trims to
// matches in play. Cached at the edge for 25s, shared across users.
async function serveDay(url: URL, ctx: ExecutionContext): Promise<Response> {
  const today = new Date();
  const date = url.searchParams.get('date') || `${today.getUTCFullYear()}${pad2(today.getUTCMonth() + 1)}${pad2(today.getUTCDate())}`;
  if (!/^\d{8}$/.test(date)) return json(400, { error: 'date must be YYYYMMDD' });
  const liveOnly = url.searchParams.get('live') === '1';

  const cacheKey = new Request(`https://edge.cache/day/${date}/${liveOnly ? 1 : 0}`, { method: 'GET' });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return withCors(cached);

  let payload;
  try { payload = await buildDay(date, liveOnly); }
  catch { return json(502, { error: 'day build failed' }); }

  const out = new Response(JSON.stringify(payload), {
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=25', 'x-cache': 'miss', ...CORS },
  });
  ctx.waitUntil(cache.put(cacheKey, out.clone()));
  return out;
}
const pad2 = (n: number) => String(n).padStart(2, '0');

function buildTarget(route: Route, rest: string, url: URL, env: Env): string {
  const target = new URL(route.origin + (rest === '/' ? '' : rest));
  url.searchParams.forEach((v, k) => target.searchParams.set(k, v));
  if (route.query) for (const [k, v] of Object.entries(route.query(env))) target.searchParams.set(k, v);
  return target.toString();
}

// Persistent path: KV with stale-while-revalidate.
async function servePersistent(key: string, target: string, route: Route, env: Env, ctx: ExecutionContext, tier: Tier): Promise<Response> {
  const hit = await env.CACHE.getWithMetadata<Meta>(key, { type: 'arrayBuffer' });
  if (hit.value && hit.metadata) {
    const age = (Date.now() - hit.metadata.at) / 1000;
    if (age < tier.fresh) return bytes(hit.value, hit.metadata.ct, 'hit');
    if (age < tier.fresh + tier.swr) {
      ctx.waitUntil(refresh(key, target, route, env, tier)); // refresh behind the reader
      return bytes(hit.value, hit.metadata.ct, 'stale');
    }
  }
  const got = await refresh(key, target, route, env, tier);
  if (got) return bytes(got.buf, got.ct, 'miss');
  // Upstream failed and nothing cached: last-ditch serve of whatever KV held.
  if (hit.value && hit.metadata) return bytes(hit.value, hit.metadata.ct, 'stale-error');
  return json(502, { error: 'upstream fetch failed' });
}

async function refresh(key: string, target: string, route: Route, env: Env, tier: Tier): Promise<{ buf: ArrayBuffer; ct: string } | null> {
  let res: Response;
  try {
    res = await fetch(target, { headers: upstreamHeaders(route, env) });
  } catch { return null; }
  if (!res.ok) return null;
  const buf = await res.arrayBuffer();
  const ct = res.headers.get('content-type') || 'application/json';
  // Keep it in KV a little past the stale window so a refresh never finds it
  // already evicted. KV requires an expiry of at least 60s.
  const ttl = Math.max(60, Math.round(tier.fresh + tier.swr + 300));
  await env.CACHE.put(key, buf, { metadata: { at: Date.now(), ct, status: res.status } satisfies Meta, expirationTtl: ttl });
  return { buf, ct };
}

// A stable edge-cache key from the normalised path, so the cron warm below and a
// real request land on the same entry (the incoming Worker URL varies by
// hostname; this does not).
const edgeKey = (key: string) => new Request('https://edge.cache/' + key.replace(/^\/+/, ''), { method: 'GET' });

// Edge path: per-colo Cache API, for the churny live feeds.
async function serveEdge(key: string, target: string, route: Route, env: Env, ctx: ExecutionContext, tier: Tier): Promise<Response> {
  const cacheKey = edgeKey(key);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return withCors(cached);
  let upstream: Response;
  try { upstream = await fetch(target, { headers: upstreamHeaders(route, env) }); }
  catch { return json(502, { error: 'upstream fetch failed' }); }
  const out = new Response(upstream.body, {
    status: upstream.status,
    headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': `public, max-age=${tier.fresh}`, 'x-cache': 'miss', ...CORS },
  });
  if (upstream.ok) ctx.waitUntil(cache.put(cacheKey, out.clone()));
  return out;
}

function bytes(buf: ArrayBuffer, ct: string, state: string): Response {
  return new Response(buf, { headers: { 'content-type': ct, 'x-cache': state, 'cache-control': 'public, max-age=30', ...CORS } });
}
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS } });
}
function withCors(res: Response): Response {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) h.set(k, v);
  h.set('x-cache', 'hit');
  return new Response(res.body, { status: res.status, headers: h });
}
