// SportAPI7 (SofaScore mirror via RapidAPI) config.
// NOTE: for personal testing only. Before publishing, move this key behind a
// serverless proxy — anything shipped in the app bundle is extractable. Rotate
// the key if it has been shared anywhere public.

export const API_HOST = 'sportapi7.p.rapidapi.com';
export const API_KEY = 'a4c5ccd7b7msh73f0e3de361be95p16de51jsn7c10a3b28df8';
export const API_BASE = `https://${API_HOST}/api/v1`;

// Master switch — flip to false to force the synthetic engine everywhere.
export const USE_API = true;

// Secondary API: free-api-live-football-data (RapidAPI). Independent quota from
// sportapi7; football only, flatter shape, but exposes real live minutes.
export const FB_HOST = 'free-api-live-football-data.p.rapidapi.com';
export const FB_KEY = 'a4c5ccd7b7msh73f0e3de361be95p16de51jsn7c10a3b28df8';
export const FB_BASE = `https://${FB_HOST}`;
export const FB_HEADERS = { 'x-rapidapi-host': FB_HOST, 'x-rapidapi-key': FB_KEY };
// Use this API for football Home lists (it actually has quota).
export const USE_FB_FOOTBALL = false;

// Apify actor run (scraped football fixtures + odds, grouped by real league name).
// NOTE: a fixed run = a snapshot. For fresh data, re-run the actor (run-sync) and
// swap the run id, or point at the actor's last run. Token exposed → rotate.
export const APIFY_TOKEN = 'apify_api_EB3imkSRJPhpM2sOn6eLCi8PeFta2M0C1Koh';
export const APIFY_RUN_ID = 'DGdZqdCkuURRMytn6';
export const APIFY_BASE = 'https://api.apify.com/v2';
export const USE_APIFY_FOOTBALL = true;

// sportdb.dev (Flashscore mirror). /live gives real scores + logos + league names.
// Token exposed → rotate. Logo URLs are public CDN (no key needed for <Image>).
export const SDB_BASE = 'https://api.sportdb.dev/api';
export const SDB_KEY = 'HzpWLJ7NopiduKxjBZw9L3L6GrhQ5Ie3X1JYL9u5';
export const SDB_HEADERS = { 'X-API-Key': SDB_KEY };
export const USE_SDB_LIVE = true;

// ESPN public soccer API — keyless, no quota, and the richest source we have
// (fixtures per day, live clock, scorers, lineups, stats, commentary, tables).
// Primary football source; the others stay as fallbacks. See data/espn.ts.
export const USE_ESPN_FOOTBALL = true;

// RapidAPI headers, reused for both JSON calls and image requests.
export const API_HEADERS = {
  'x-rapidapi-host': API_HOST,
  'x-rapidapi-key': API_KEY,
};

// Sport slugs for the live feed (/sport/{slug}/events/live).
export const SPORT_SLUG: Record<string, string> = {
  football: 'football',
  basketball: 'basketball',
  tennis: 'tennis',
  hockey: 'ice-hockey',
};

// By-date events are only exposed per-category (/category/{id}/scheduled-events/{date}).
// Curated top categories per sport (SofaScore category ids). Kept short to limit
// calls against the RapidAPI quota.
export const DATE_CATEGORIES: Record<string, number[]> = {
  football: [1, 32, 31, 30, 7, 1465], // England, Spain, Italy, Germany, France, Europe(UCL)
  basketball: [1075], // USA (NBA)
  hockey: [1968], // USA (NHL)
  tennis: [785], // ATP
};
