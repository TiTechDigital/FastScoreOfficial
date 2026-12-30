// SportAPI7 (SofaScore mirror via RapidAPI) config.
// NOTE: keys ship in the app bundle — extractable. Move behind a proxy before a
// public release, and rotate anything shared publicly.

export const API_HOST = 'sportapi7.p.rapidapi.com';
export const API_KEY = 'a4c5ccd7b7msh73f0e3de361be95p16de51jsn7c10a3b28df8';
export const API_BASE = `https://${API_HOST}/api/v1`;

// Master switch — flip to false to force the synthetic engine everywhere.
export const USE_API = true;

/**
 * The sports offered in the UI. Football is the only one with real sources.
 */
export const ENABLED_SPORTS: readonly string[] = ['football'];

// Secondary API: free-api-live-football-data (RapidAPI). Independent quota.
export const FB_HOST = 'free-api-live-football-data.p.rapidapi.com';
export const FB_KEY = 'a4c5ccd7b7msh73f0e3de361be95p16de51jsn7c10a3b28df8';
export const FB_BASE = `https://${FB_HOST}`;
export const FB_HEADERS = { 'x-rapidapi-host': FB_HOST, 'x-rapidapi-key': FB_KEY };
export const USE_FB_FOOTBALL = false;

// Apify actor run (scraped football fixtures + odds).
export const APIFY_TOKEN = 'apify_api_EB3imkSRJPhpM2sOn6eLCi8PeFta2M0C1Koh';
export const APIFY_RUN_ID = 'DGdZqdCkuURRMytn6';
export const APIFY_BASE = 'https://api.apify.com/v2';
export const USE_APIFY_FOOTBALL = true;

// Sofascore through Apify's "superapis/sofascore" actor (Standby REST).
export const SOFA_APIFY_BASE = 'https://superapis--sofascore.apify.actor';
export const SOFA_APIFY_TOKEN = 'apify_api_vZ4ju81DdCZT3vNmbffrfZCqPdWc3W3mt3tP';

// sportdb.dev (Flashscore mirror). /live gives real scores + logos + leagues.
export const SDB_BASE = 'https://api.sportdb.dev/api';
export const SDB_KEY = 'HzpWLJ7NopiduKxjBZw9L3L6GrhQ5Ie3X1JYL9u5';
export const SDB_HEADERS = { 'X-API-Key': SDB_KEY };
export const USE_SDB_LIVE = true;

// ESPN public soccer API — keyless, no quota, richest source.
export const USE_ESPN_FOOTBALL = true;

// Keyless JSON source hosts, fetched directly. (Kept as named consts because the
// data modules import them; they are just the real origins now.)
export const FMB_DATA = 'https://www.fotmob.com/api/data';
export const FMB_TABLE_BASE = 'https://data.fotmob.com/tables.ext';
export const ESPN_SITE_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
export const ESPN_V2_BASE = 'https://site.api.espn.com/apis/v2/sports/soccer';
export const ESPN_WEB_BASE = 'https://site.web.api.espn.com/apis/common/v3';

// Transfermarkt — community FastAPI wrapper (felipeall/transfermarkt-api). Bonus
// source, never a dependency; volunteer instances fall over independently.
export const TM_BASES = [
  'https://transfermarkt-api.onrender.com',
  'https://transfermarkt-api.fly.dev',
];
export const TM_BASE = TM_BASES[0];
export const USE_TRANSFERMARKT = true;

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

// By-date events are only exposed per-category. Curated top categories per sport.
export const DATE_CATEGORIES: Record<string, number[]> = {
  football: [1, 32, 31, 30, 7, 1465], // England, Spain, Italy, Germany, France, Europe(UCL)
  basketball: [1075], // USA (NBA)
  hockey: [1968], // USA (NHL)
  tennis: [785], // ATP
};

/**
 * The AI news writer (not built yet). When set, the News tab asks it first.
 */
export const NEWS_API_URL: string = '';

// The public privacy policy and the address it gives for questions
// (PRIVACY_POLICY.md at the root of this repository). Opened from Settings.
export const PRIVACY_URL = 'https://github.com/TiTechDigital/FastScoreOfficial/blob/main/PRIVACY_POLICY.md';
export const CONTACT_EMAIL = 'info@titechdigital.it';
