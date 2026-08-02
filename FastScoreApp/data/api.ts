// SportAPI7 client: typed fetch with an in-memory TTL cache to conserve the
// RapidAPI quota. All screens go through here; on any failure the caller falls
// back to the synthetic engine.

import { API_BASE, API_HEADERS, FB_BASE, FB_HEADERS, APIFY_BASE, APIFY_TOKEN, APIFY_RUN_ID, SDB_BASE, SDB_HEADERS } from './config';

type CacheEntry = { at: number; data: any };
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<any>>();

// Default TTLs (ms) by path shape — live data short, reference data long.
function ttlFor(path: string): number {
  if (path.includes('/events/live')) return 20 * 1000;
  if (path.includes('/scheduled-events/')) return 60 * 1000;
  if (path.includes('/incidents') || path.includes('/statistics')) return 30 * 1000;
  if (path.includes('/lineups')) return 5 * 60 * 1000;
  if (path.includes('/standings') || path.includes('/top-players') || path.includes('/top-teams')) return 30 * 60 * 1000;
  return 10 * 60 * 1000;
}

export async function apiGet<T = any>(path: string): Promise<T> {
  const now = Date.now();
  const hit = cache.get(path);
  if (hit && now - hit.at < ttlFor(path)) return hit.data as T;
  if (inflight.has(path)) return inflight.get(path)!;

  const p = (async () => {
    const res = await fetch(API_BASE + path, { headers: API_HEADERS });
    if (!res.ok) throw new Error(`API ${res.status} ${path}`);
    const data = await res.json();
    cache.set(path, { at: Date.now(), data });
    inflight.delete(path);
    return data;
  })().catch((e) => {
    inflight.delete(path);
    throw e;
  });
  inflight.set(path, p);
  return p;
}

// --- free-api-live-football-data client (independent host + cache namespace) ---
export async function fbGet<T = any>(path: string): Promise<T> {
  const key = 'FB' + path;
  const now = Date.now();
  const hit = cache.get(key);
  const ttl = path.includes('live') ? 20 * 1000 : path.includes('matches-by-date') ? 60 * 1000 : 10 * 60 * 1000;
  if (hit && now - hit.at < ttl) return hit.data as T;
  if (inflight.has(key)) return inflight.get(key)!;
  const p = (async () => {
    const res = await fetch(FB_BASE + path, { headers: FB_HEADERS });
    if (!res.ok) throw new Error(`FB ${res.status} ${path}`);
    const data = await res.json();
    cache.set(key, { at: Date.now(), data });
    inflight.delete(key);
    return data;
  })().catch((e) => { inflight.delete(key); throw e; });
  inflight.set(key, p);
  return p;
}
export function fbTeamLogo(teamId: number | string) {
  return { uri: `${FB_BASE}/football-team-logo?teamid=${teamId}`, headers: FB_HEADERS };
}
export const fbEp = {
  live: () => `/football-current-live`,
  byDate: (yyyymmdd: string) => `/football-get-matches-by-date?date=${yyyymmdd}`,
};

// --- sportdb.dev (Flashscore) — /live gives real scores+logos+leagues ---
export async function sdbGet<T = any>(path: string): Promise<T> {
  const key = 'SDB' + path;
  const now = Date.now();
  const hit = cache.get(key);
  const ttl = path.includes('/live') ? 20 * 1000 : 5 * 60 * 1000;
  if (hit && now - hit.at < ttl) return hit.data as T;
  if (inflight.has(key)) return inflight.get(key)!;
  const p = (async () => {
    const res = await fetch(SDB_BASE + path, { headers: SDB_HEADERS });
    if (!res.ok) throw new Error(`SDB ${res.status} ${path}`);
    const data = await res.json();
    cache.set(key, { at: Date.now(), data });
    inflight.delete(key);
    return data;
  })().catch((e) => { inflight.delete(key); throw e; });
  inflight.set(key, p);
  return p;
}
export const sdbEp = { live: () => '/flashscore/football/live' };

// --- Apify: read the run's dataset items (scraped football fixtures + odds) ---
export async function apifyItems<T = any>(): Promise<T[]> {
  const key = 'APIFY' + APIFY_RUN_ID;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < 60 * 1000) return hit.data as T[];
  if (inflight.has(key)) return inflight.get(key)!;
  const url = `${APIFY_BASE}/actor-runs/${APIFY_RUN_ID}/dataset/items?token=${APIFY_TOKEN}&format=json&clean=true`;
  const p = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Apify ${res.status}`);
    const data = await res.json();
    cache.set(key, { at: Date.now(), data });
    inflight.delete(key);
    return data;
  })().catch((e) => { inflight.delete(key); throw e; });
  inflight.set(key, p);
  return p;
}

// Team/player crest images require the RapidAPI headers, so RN <Image> must be
// given { uri, headers }. Helper returns a ready source object.
export function teamImage(teamId: number | string) {
  return { uri: `${API_BASE}/team/${teamId}/image`, headers: API_HEADERS };
}
export function playerImage(playerId: number | string) {
  return { uri: `${API_BASE}/player/${playerId}/image`, headers: API_HEADERS };
}
export function tournamentImage(utId: number | string) {
  return { uri: `${API_BASE}/unique-tournament/${utId}/image`, headers: API_HEADERS };
}

// ---- Endpoints ---------------------------------------------------------------

const YMD = (d: Date) => d.toISOString().slice(0, 10);

// Football category id per SofaScore: England=1 etc. The sport-wide "live" and
// date feeds below cover all leagues, which is what Home needs.
export const ep = {
  liveEvents: (sportSlug: string) => `/sport/${sportSlug}/events/live`,
  scheduledByCategory: (categoryId: number | string, date: Date) => `/category/${categoryId}/scheduled-events/${YMD(date)}`,
  event: (id: number | string) => `/event/${id}`,
  incidents: (id: number | string) => `/event/${id}/incidents`,
  statistics: (id: number | string) => `/event/${id}/statistics`,
  lineups: (id: number | string) => `/event/${id}/lineups`,
  h2h: (customId: string) => `/event/${customId}/h2h/events`,
  team: (id: number | string) => `/team/${id}`,
  teamLastEvents: (id: number | string) => `/team/${id}/events/last/0`,
  teamNextEvents: (id: number | string) => `/team/${id}/events/next/0`,
  player: (id: number | string) => `/player/${id}`,
  playerLastEvents: (id: number | string) => `/player/${id}/events/last/0`,
  seasonStandings: (utId: number | string, seasonId: number | string) => `/unique-tournament/${utId}/season/${seasonId}/standings/total`,
  seasonTopScorers: (utId: number | string, seasonId: number | string) => `/unique-tournament/${utId}/season/${seasonId}/top-players/overall`,
  seasonEvents: (utId: number | string, seasonId: number | string, page = 0) => `/unique-tournament/${utId}/season/${seasonId}/events/last/${page}`,
};
