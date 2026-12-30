// The team page's data.
//
// Everything on it comes from one FotMob response — /api/data/teams?id= — which
// is the only endpoint any of this app's four sources publishes that carries a
// whole club in a single request: the squad with ratings, the season's fixtures
// and results, the league table, the trophy list, the transfer window, the
// venue and the coach. ESPN has most of the same material spread over five
// endpoints keyed by a league slug this app often does not have, and Flashscore
// has none of it outside a fixture.
//
// A club reaches this screen from a nav id in one of two shapes:
//
//   fmb:9825      FotMob's own id, carried by anything that already knew it —
//                 a standings row, a player's club, a search result.
//   name:Arsenal  A club named but not identified, which is most of the app: a
//                 match header knows "Arsenal" and nothing else. Resolved once
//                 through the same search the crest lookup uses, then cached.
//
// A name may carry the squad it belongs to — `name:Barcelona#women` — because a
// name on its own does not identify a club: Barcelona's men's, women's, B and
// youth sides all answer to it, and several feeds spell them all identically
// (data/tier.ts). Without the marker every one of those rows opened the men's
// page, which is also what the directory returns for "Barcelona W": the
// matcher drops tokens shorter than three letters, so the "W" was invisible to
// it and scored a perfect match against the men's club.
//
// Nothing here is synthetic. A club FotMob does not carry gets a page that says
// so, the same way a player does (data/player.ts).

import { FMB_DATA, ESPN_WEB_BASE, ESPN_SITE_BASE } from './config';
import { fmbFetch } from './fmbgate';
import { normTeam, searchName, localised, clubNameScore } from './bzz';
import { parseTeamQuery, rowTier, type Tier } from './tier';
import { searchFeedTeams, type TeamHit as FeedTeamHit } from './teamfeed';
import { famousMatch } from './famous';
import { countryKey } from './geo';
import { colorFor, fixText, mono } from './espn';
import { fmbTeamLogo, CCODE } from './fmb';
import { ESPN_LEAGUE_BY_SLUG } from './espnLeagues';
import type { Nav } from './nav';
import { fsClub, fsSearch, fsSquad, fsLineupPhotos, fsFaces, fsPlayer, fsSeasonOf, fsSquadFromLineups } from './fs';
import { matchScore } from './bzz';
import type { TableRowVM } from './logic';

const FMB = FMB_DATA;
const TIMEOUT_MS = 9_000;

const cache = new Map<string, any>();
const inflight = new Map<string, Promise<any>>();

async function get<T = any>(path: string): Promise<T> {
  const url = FMB + path;
  const hit = cache.get(url);
  if (hit) return hit as T;
  const running = inflight.get(url);
  if (running) return running;
  const p = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fmbFetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`team ${res.status}`);
      const data = await res.json();
      if (data == null) throw new Error('empty');
      cache.set(url, data);
      return data;
    } finally {
      clearTimeout(timer);
      inflight.delete(url);
    }
  })();
  inflight.set(url, p);
  return p;
}

// the view

export type TeamFixture = {
  id: string;
  opponent: string;
  opponentId: string;
  home: boolean;
  score: string;
  /** 'W' | 'D' | 'L' from this club's side, '' before kick-off. */
  result: string;
  competition: string;
  date: string;
  /** Sortable kick-off, ms. */
  at: number;
  played: boolean;
  live: boolean;
  nav: Nav;
  /** The opponent's crest, for fixtures whose clubs have no FotMob id. */
  opponentLogo?: string;
};

export type SquadMember = {
  id: string;
  name: string;
  shirt: string;
  role: string;
  age: string;
  country: string;
  rating: string;
  goals: number;
  assists: number;
  injured: boolean;
  photo: string;
  nav: Nav;
};

export type SquadGroup = { title: string; players: SquadMember[] };

export type TeamTransfer = {
  name: string;
  playerId: string;
  club: string;
  fee: string;
  date: string;
  incoming: boolean;
};

export type TeamTrophy = { competition: string; won: string[]; runnerUp: string[] };

export type TeamStatLine = { label: string; value: string };

export type TeamView = {
  id: string;
  name: string;
  crest: string;
  country: string;
  color: string;
  mono: string;
  leagueName: string;
  leagueId: string;
  season: string;
  /** Where they stand right now, when the club is in a league table. */
  position: number;
  played: number;
  points: number;
  coach: string;
  /** FotMob puts coaches in the same image bucket as players. Empty when the
   *  source named a coach but gave no id to fetch a face with. */
  coachPhoto: string;
  /** The coach's nationality, as FotMob spells it out ("Spain"). */
  coachCountry: string;
  venue: string;
  venueCity: string;
  /** 0 when the source does not publish one. */
  venueCapacity: number;
  /** The last five, in the order they were played — oldest first. */
  form: { letter: string; color: string }[];
  next: TeamFixture | null;
  results: TeamFixture[];
  fixtures: TeamFixture[];
  squad: SquadGroup[];
  table: TableRowVM[];
  transfersIn: TeamTransfer[];
  transfersOut: TeamTransfer[];
  trophies: TeamTrophy[];
  stats: TeamStatLine[];
  /**
   * Where the league link goes, when it is not a FotMob id — a club built from
   * its Flashscore page links to its competition's Flashscore page, and must
   * never be sent through a name search that can land in another country.
   */
  leagueNav?: Nav;
  /** 'fs' for a page built from Flashscore; the table is its own, not borrowed. */
  source?: 'fs';
  /**
   * A national side. Its standing is the FIFA ranking, not a league position:
   * the table FotMob attaches is whichever qualifying group or tournament it
   * last played, and "played 6, 13 points" from that says nothing about it.
   */
  national?: boolean;
  /** FIFA world ranking, and where it stood at the previous release (0 = none). */
  fifaRank?: number;
  fifaPrevRank?: number;
};

const RESULT_COLOR: Record<string, string> = { W: '#2ECC71', D: '#9AA7B8', L: '#E0483E' };

const dmy = (iso: string): string => {
  const t = new Date(iso);
  if (isNaN(t.getTime())) return '';
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getMonth()];
  return `${t.getDate()} ${mon} ${t.getFullYear()}`;
};

const statPair = (pairs: any, want: string): number => {
  for (const p of Array.isArray(pairs) ? pairs : []) {
    if (String(p?.[0] || '').toLowerCase() === want) {
      const n = Number(String(p?.[1] ?? '').replace(/[^0-9]/g, ''));
      if (isFinite(n)) return n;
    }
  }
  return 0;
};

/** 60704 → "60,704". */
export const grouped = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const num = (v: any): number => {
  const n = Number(v);
  return isFinite(n) ? n : 0;
};

// asking a literal directory for a club
//
// Every search index this app talks to is literal: it matches the string, not
// the club. So a club is looked up under several spellings, best first, and the
// first one that scores well enough wins. What follows is the list of spellings
// worth trying and the scoring that decides a hit, both shared by the FotMob and
// the ESPN resolver below.

// Prefixes the feeds abbreviate and the directories spell out. Each one costs a
// club its page on its own: "Dep. Pasto" returns nothing from either index,
// where "Deportivo Pasto" is the first hit.
//
// Only expanded where the feed wrote the abbreviating dot, because the same
// letters are a real word elsewhere: "AC Milan" is not Atletico Milan, and
// "Ind" is a club's whole name as often as it is short for Independiente. "Utd"
// is the one abbreviation nobody writes with a dot.
const DOTTED: Record<string, string> = {
  dep: 'deportivo', atl: 'atletico', ath: 'athletic', sp: 'sporting', univ: 'universidad',
  def: 'defensor', est: 'estudiantes', gim: 'gimnasia', ind: 'independiente', dyn: 'dynamo',
  st: 'sankt', gen: 'general', nac: 'nacional', pto: 'puerto', cd: 'deportivo',
};
const DOTLESS: Record<string, string> = { utd: 'united' };

const spellOut = (name: string): string => name
  .split(/\s+/)
  .map((w) => {
    const bare = w.replace(/\.$/, '').toLowerCase();
    return (w.endsWith('.') ? DOTTED[bare] : DOTLESS[bare]) || w;
  })
  .join(' ');

/**
 * The spellings worth searching for a club, best first.
 *
 * The squad marker is the important one. It is not part of any club's name — the
 * feeds append it — and no directory indexes it: "Cruzeiro W" and "Fortaleza
 * U17" both return nothing at all, while "Cruzeiro" and "Fortaleza" return the
 * club. Dropping it is safe because the squad is checked separately, against the
 * suggestion's own name and competition, so a search for the base name cannot
 * quietly return the wrong side.
 */
// Tokens of 3+ characters, the same ones data/bzz.ts's matcher compares.
const bigTokens = (s: string) => normTeam(s).split(' ').filter((w) => w.length >= 3);

function searchTerms(name: string): string[] {
  const out: string[] = [];
  const push = (v: string | undefined) => {
    const t = String(v || '').trim();
    if (t && !out.includes(t)) out.push(t);
  };
  push(name);
  push(normTeam(name));
  push(searchName(name));
  const bare = parseTeamQuery(name).name;
  push(bare);
  push(searchName(bare));
  push(spellOut(bare));
  // The city, written the way the directory writes it. "Rapid Vienna" and
  // "Austria Vienna" return nothing at all from FotMob; "rapid wien" and
  // "austria wien" return the club (data/bzz.ts).
  for (const t of [...out]) push(localised(normTeam(t)));
  // The longest word, cut short.
  //
  // FotMob's team index is a prefix index, so a name *longer* than the one it
  // files the club under never reaches it: "Internazionale" returns no teams
  // whatsoever, while "Inter" is the first hit. Every term above is a whole word
  // or a shorter spelling of the name, and none of them is a prefix of it, so a
  // club the feeds give its full legal name to could not be resolved at all —
  // which costs the club page its squad (buildTeam is only reached with an id;
  // without one the page falls back to a fixture-only view whose squad is empty)
  // and every player on it their profile.
  //
  // Safe because it only widens the candidate list: nameScore still has to reach
  // 50, and prefixScore only pays out when one whole token is a prefix of the
  // other from three characters — "Internacional" does not match "Inter" that
  // way, and where it competes on a real token match it wins outright at 100.
  const stemOf = bigTokens(parseTeamQuery(name).name || name);
  const longest = stemOf.reduce((a, b) => (b.length > a.length ? b : a), '');
  for (const cut of [6, 5]) {
    if (longest.length > cut + 1) push(longest.slice(0, cut));
  }
  return out;
}


// Finding the club is not enough on its own: "rapid vienna" against "rapid wien"
// shares one token of two and scores nothing, and "Internazionale" against
// "Inter" shares nothing at all. clubNameScore (data/bzz.ts) compares both
// spellings and allows a prefix; it used to live here, where the player resolver
// could not reach it.
const nameScore = clubNameScore;

// resolving a club id

const idByName = new Map<string, string>();

/**
 * FotMob's id for a club named but not identified.
 *
 * The same two-spelling retry the crest lookup needs (data/crest.ts): every
 * search index here is literal, so "CA Osasuna" returns nothing while "Osasuna"
 * is the first hit.
 */
let nations: Set<string> | null = null;
const NATIONS = () => nations || (nations = new Set(Object.values(CCODE).map((c) => normTeam(String(c)))));

export async function teamIdForName(name: string, tier: Tier = 'senior', country?: string): Promise<string> {
  const key = normTeam(name);
  if (!key) return '';
  const cacheKey = `${key}|${tier}|${country ? countryKey(country) : ''}`;
  const known = idByName.get(cacheKey);
  if (known !== undefined) return known;

  let bestId = '', best = 0;
  // Kept alongside the name-only best: when a country is known — a follow, a
  // feed row, anything that already told this app which nation the club plays
  // in — a candidate confirmed to be in that country wins even over a same-named
  // club that scored a fraction higher on the name alone. This is the whole fix
  // for "Barcelona" resolving to Barcelona SC of Ecuador instead of FC Barcelona
  // of Spain: the suggest endpoint returns both for the bare name, scored
  // identically once "FC" and "SC" are stripped, and nothing before this told
  // them apart.
  let bestInCountry = '', bestInCountryScore = 0;
  let bestFuller = '', bestFullerScore = 0;
  const wantKey = country ? countryKey(country) : '';
  for (const term of searchTerms(name)) {
    let groups: any;
    try { groups = await get<any>(`/search/suggest?term=${encodeURIComponent(term)}`); } catch { continue; }
    for (const g of groups || []) {
      for (const x of g?.suggestions || []) {
        if (x?.type !== 'team' || !x.id) continue;
        // The squad has to agree before the name is even scored. The directory
        // names the women's Barcelona in a way the matcher cannot tell from the
        // men's — the marker is a single letter and the matcher ignores those —
        // so the club it plays for is read off the suggestion instead: its own
        // name, and failing that the competition it is filed under ("Liga F").
        if (rowTier(String(x.name || ''), String(x.leagueName || '')) !== tier) continue;
        // A national side is never a club's match: "WIT Georgia" contains
        // "Georgia", and Georgia is in Georgia, so neither check caught it.
        const xKey = normTeam(String(x.name || ''));
        if (xKey !== key && NATIONS().has(xKey)) continue;
        const score = nameScore(key, xKey);
        if (score > best) { best = score; bestId = String(x.id); }
        // The asked name is the start of this one ("Cardiff" → "Cardiff City"):
        // a fuller spelling of the same club, unlike the reverse ("Athletic
        // Palermo" → "Athletic"), which is a different club with a shorter name.
        if (xKey.startsWith(key + ' ') && score > bestFullerScore) { bestFullerScore = score; bestFuller = String(x.id); }
        if (wantKey && score > bestInCountryScore) {
          const ccode = String(x.ccode || '').toUpperCase();
          const xCountry = CCODE[ccode] || ccode;
          if (xCountry && countryKey(xCountry) === wantKey) {
            bestInCountryScore = score;
            bestInCountry = String(x.id);
          }
        }
      }
    }
    if (best >= 100 && (!wantKey || bestInCountryScore >= 100)) break;
  }
  // No club of that squad is better than the wrong club's page: a women's row
  // that opened the men's team was worse than one that says the club is not
  // carried, because nothing on the page said which it was showing.
  // A bare prefix match scores exactly 50 ("Tira" ⊂ "Tirana", "Pauli" ⊂
  // "Paulistano") and opened Israel's MS Tira as KF Tirana. It is only believed
  // when the country confirms it; on the name alone a real containment (51+) or
  // better is needed. With a country known, only a club in it is taken at all.
  // A club in another country's league (Cardiff and Wrexham in England, Monaco
  // in France, Toronto in MLS) is never "in" the section's country, so the exact
  // name is still believed when nothing in the country matched at all.
  const out = wantKey
    ? (bestInCountryScore >= 50 ? bestInCountry : best >= 100 ? bestId : bestFuller)
    : (best > 50 ? bestId : '');
  idByName.set(cacheKey, out);
  return out;
}

/**
 * Shorter spellings of a club's name, longest first.
 *
 * The feeds qualify a club with its city where the directory does not: the day's
 * list says "LASK Linz" and FotMob indexes "LASK", and searching the long form
 * returns nothing at all. Dropping the tail is the only way to reach it.
 *
 * On its own this is dangerous — trimming a word off "Fortaleza CEIF" of Colombia
 * finds "Fortaleza" of Brazil and scores well enough to be believed — which is
 * why it is only ever used with a country to check the answer against.
 */
function headTerms(name: string): string[] {
  const bare = parseTeamQuery(name).name;
  const out: string[] = [];
  const add = (v: string) => { if (v.length >= 4 && !out.includes(v)) out.push(v); };

  // From the end: the feed's trailing city, "LASK Linz" -> "LASK".
  const big = searchName(bare).split(' ').filter(Boolean);
  for (let n = big.length - 1; n >= 1; n--) add(big.slice(0, n).join(' '));

  // From the front: the feed's leading honorific, "Royale Union SG" -> "Union
  // SG", which is the only spelling FotMob answers for a club that plays in the
  // Champions League. Built from the whole normalised name rather than its long
  // tokens, because the part that identifies this one is two letters.
  const all = normTeam(bare).split(' ').filter(Boolean);
  for (let i = 1; i < all.length; i++) add(all.slice(i).join(' '));

  return out;
}

/**
 * Where the day's own list says this club plays.
 *
 * The country for the confirmation below, and the best source for it: the club
 * name being resolved came off the feed in the first place, so the feed spells it
 * the same way and knows the competition it is in — free, already in memory, and
 * available for clubs no directory indexes at all. ESPN is the backstop, and it
 * is a poor one: it has never heard of Sporting Lisbon either.
 */
function feedCountry(name: string, tier: Tier): string {
  for (const hit of searchFeedTeams(name, 8)) {
    // A continental section says where the club played, not where it is from.
    if (/^(international|world|europe|asia|africa|oceania|south america|north (and )?central america|americas)$/i.test(hit.country || '')) continue;
    if (hit.tier === tier && hit.country && clubNameScore(name, hit.name) >= 50) return hit.country;
  }
  return '';
}

/**
 * A club id from the directory, confirmed to be in the country given.
 *
 * The last resort before a club is written off, and the only place a shortened
 * name is trusted. Each candidate's own record is read for its country, because
 * the suggestion does not carry one — one extra request per candidate, on a path
 * that is only reached when the club would otherwise have no page at all.
 */
// Whether a shortened search term only lost the club's honorific or generic
// marks from the front ("Royale Union SG" → "Union SG", "KV Mechelen" →
// "Mechelen"), and not a word of its name ("Athletic Palermo" → "Palermo").
// A term shortened from the end ("LASK Linz" → "LASK") always qualifies.
const HONORIFICS = new Set(['royale', 'royal', 'koninklijke', 'real', 'sporting', 'club', 'clube', 'calcio', 'football', 'futbol']);
function droppedOnlyHonorifics(key: string, term: string): boolean {
  if (!term) return false;
  if (key.startsWith(term)) return true;
  const at = key.indexOf(term);
  if (at <= 0) return false;
  const dropped = key.slice(0, at).trim().split(' ').filter(Boolean);
  return dropped.every((w) => w.length <= 3 || (HONORIFICS.has(w) && w !== 'real' && w !== 'sporting'));
}

async function teamIdInCountry(name: string, tier: Tier, country: string): Promise<string> {
  const key = normTeam(name);
  if (!key) return '';
  const want = country.trim().toLowerCase();
  if (!want) return '';

  const cands = new Map<string, number>();
  for (const term of [...searchTerms(name), ...headTerms(name)]) {
    let groups: any;
    try { groups = await get<any>(`/search/suggest?term=${encodeURIComponent(term)}`); } catch { continue; }
    for (const g of groups || []) {
      for (const x of g?.suggestions || []) {
        if (x?.type !== 'team' || !x.id) continue;
        if (rowTier(String(x.name || ''), String(x.leagueName || '')) !== tier) continue;
        // Scored against the term that found it as well as the full name. A
        // shortened term is part of the club's own name, so containment does the
        // work: "union sg" sits inside "Union St.Gilloise", where the feed's
        // "Royale Union SG" shares too little with it to score at all.
        const found = normTeam(String(x.name || ''));
        const score = Math.max(nameScore(key, found), nameScore(normTeam(term), found));
        // A bare prefix (50) is a different club as often as not: FotMob answers
        // "Reggina" with Reggiana, and it is Italian too.
        if (score <= 50) continue;
        // A term that dropped the *front* of the name ("Athletic Palermo" →
        // "Palermo") names the city's other, bigger club; only the full name or
        // its head ("LASK Linz" → "LASK") is a spelling of this one.
        if (nameScore(key, found) < 50 && !droppedOnlyHonorifics(key, normTeam(term))) continue;
        const id = String(x.id);
        if ((cands.get(id) || 0) < score) cands.set(id, score);
      }
    }
  }
  if (!cands.size) return '';

  // Best name first, and bounded: this is a request each, and a club whose fifth
  // best candidate is in the right country is a club being guessed at.
  const ranked = [...cands.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  for (const [id] of ranked) {
    try {
      const d = await get<any>(`/teams?id=${encodeURIComponent(id)}`);
      const code = String(d?.details?.country || '').toUpperCase();
      if ((CCODE[code] || code).toLowerCase() === want) return id;
    } catch {
      // A candidate whose record will not load cannot be confirmed; try the next.
    }
  }
  return '';
}

const TIERS = new Set<string>(['senior', 'women', 'youth', 'reserve']);

/** `Barcelona#women` → the club and its squad. A bare name is a first team. */
export function splitTeamName(value: string): { name: string; tier: Tier } {
  const v = String(value || '');
  const i = v.lastIndexOf('#');
  if (i > 0) {
    const t = v.slice(i + 1);
    if (TIERS.has(t)) return { name: v.slice(0, i), tier: t as Tier };
  }
  return { name: v, tier: 'senior' };
}

/**
 * The nav a club name alone can produce. The squad rides along when it is known
 * — a first team needs no marker, and leaving it off keeps every existing link
 * meaning what it already meant. The country rides along the same way, when the
 * caller already has one: it is what lets loadTeam tell two same-named clubs
 * apart (FC Barcelona vs. Barcelona SC) instead of guessing from the name alone.
 */
export const teamNavForName = (name: string, tier: Tier = 'senior', country?: string): Nav =>
  name
    ? ({ type: 'team', id: `name:${name}${tier !== 'senior' ? `#${tier}` : ''}${country ? `@${country}` : ''}` } as Nav)
    : ({ type: 'none' } as Nav);

/** The nav for a club whose FotMob id is already known. */
export const teamNavForId = (id: string | number, _name?: string): Nav =>
  id ? ({ type: 'team', id: `fmb:${id}` } as Nav) : ({ type: 'none' } as Nav);

// results before this season
//
// FotMob's team response carries the current season and nothing else: in August
// that is six or seven matches, so "recent results" was a third of a card.
//
// ESPN's team schedule takes a season year and answers with the whole of it —
// 38 completed matches for Osasuna's 2025/26 — so the club is resolved there
// once and its previous seasons are walked back until there are enough. It is a
// separate directory with its own ids, so the join is the same name-and-score
// gate the crest lookup uses (data/crest.ts): a wrong club here would be a page
// of someone else's results, which is worse than a short list.

const ESPN_SEARCH = `${ESPN_WEB_BASE}/search`;
const ESPN_SITE = ESPN_SITE_BASE;

// How far back to walk. Four seasons is well past thirty matches for any club
// that plays a league season, and it bounds a club that stopped playing.
const MAX_SEASONS_BACK = 4;

type EspnTeam = { id: string; league: string };
const espnByName = new Map<string, EspnTeam | null>();

// Which squad an ESPN search hit is.
//
// This is the whole of the women's-results bug. ESPN lists a club's women's side
// under the *identical* displayName — "Barcelona", "Chelsea", "Arsenal", "Real
// Madrid" are each two teams with one name — and the only thing telling them
// apart is the league slug: esp.w.1 against esp.1. So resolving by name alone is
// a coin toss, and losing it backfilled a men's page with thirty women's results
// which then replaced the men's list, because the backfill is longer and the
// longer list wins.
//
// The slug is read first because it is the reliable half; the name is the
// fallback, and it catches the markers ESPN does write out ("(W)", "U19", "B").
const ESPN_WOMEN = /(^|\.)w(\.|$)|nwsl|wchampions|women/i;
const ESPN_YOUTH = /u-?(15|16|17|18|19|20|21|23)|\.u\d\d(\.|$)/i;

function espnTier(displayName: string, slug: string): Tier {
  if (ESPN_YOUTH.test(slug) || ESPN_YOUTH.test(displayName)) return 'youth';
  if (ESPN_WOMEN.test(slug)) return 'women';
  return rowTier(displayName, '');
}

const json = async (url: string): Promise<any> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
};

async function espnTeamFor(name: string, tier: Tier = 'senior', country = ''): Promise<EspnTeam | null> {
  const key = normTeam(name);
  if (!key) return null;
  // Keyed by squad as well as name: the men's and the women's side of a club are
  // one string here, and caching the first answer under it served the other one.
  const cacheKey = `${key}|${tier}|${countryKey(country)}`;
  const known = espnByName.get(cacheKey);
  if (known !== undefined) return known;

  let found: EspnTeam | null = null;
  for (const term of searchTerms(name)) {
    let d: any;
    try { d = await json(`${ESPN_SEARCH}?query=${encodeURIComponent(term)}&limit=8&mode=prefix`); } catch { continue; }
    let best = 0, bestTeam: EspnTeam | null = null;
    for (const it of d?.items || []) {
      if (it?.type !== 'team' || !it.id) continue;
      const display = String(it.displayName || it.name || '');
      // `defaultLeagueSlug` is the club's own competition; `league` on a search
      // hit can be the division it was last indexed under, which for a promoted
      // club is the wrong one and answers with an empty schedule.
      const slug = String(it.defaultLeagueSlug || it.league || '');
      // The squad has to agree before the name is scored at all — see espnTier.
      if (espnTier(display, slug) !== tier) continue;
      const score = nameScore(key, normTeam(display));
      // The whole name, or part of it with the country confirming. A name that
      // merely contains the candidate's ("Athletic Palermo" ⊃ "Athletic") is a
      // different club until the country says otherwise — that containment is
      // how Serie D's Athletic Palermo opened Brazil's Athletic, and a club only
      // ESPN's friendlies list knows has no country to confirm anything with.
      const where = ESPN_LEAGUE_BY_SLUG.get(slug)?.country || '';
      const confirmed = score >= 100 || (!!country && !!where && countryKey(where) === countryKey(country));
      if (!confirmed) continue;
      if (score > best && slug) { best = score; bestTeam = { id: String(it.id), league: slug }; }
    }
    if (bestTeam && best >= 50) { found = bestTeam; break; }
  }
  espnByName.set(cacheKey, found);
  return found;
}

const espnScore = (c: any): number => {
  const raw = c?.score;
  const v = raw && typeof raw === 'object' ? (raw.value ?? raw.displayValue) : raw;
  return Number(v);
};

function espnFixture(ev: any, teamId: string): TeamFixture | null {
  const comp = ev?.competitions?.[0];
  const cs: any[] = comp?.competitors || [];
  if (!comp?.status?.type?.completed || cs.length < 2) return null;
  const mine = cs.find((c) => String(c?.id) === String(teamId));
  const other = cs.find((c) => String(c?.id) !== String(teamId));
  if (!mine || !other) return null;
  // The score is a bare string on one ESPN endpoint and an object on this one.
  // Reading it as a number blindly produced a row of "NaN - NaN" with no result
  // letter, sitting directly under the same match from FotMob.
  const my = espnScore(mine), their = espnScore(other);
  if (!isFinite(my) || !isFinite(their)) return null;
  const home = String(mine.homeAway) === 'home';
  const at = Date.parse(String(ev.date || '')) || 0;
  // ESPN files the shootout separately from the score, the way Flashscore files
  // RPA/RPB. Without it a tie settled on spot kicks is a draw on this page and
  // the club that went through has nothing to show for it — and with it, a
  // decisive scoreline still has to ignore it entirely (see resultFrom).
  const shootout = (c: any) => Number(c?.shootoutScore);
  const myPens = shootout(mine), theirPens = shootout(other);
  const pens = isFinite(myPens) && isFinite(theirPens) ? { mine: myPens, theirs: theirPens } : null;
  const line = home ? `${my} - ${their}` : `${their} - ${my}`;
  return {
    id: `espn-${ev.id}`,
    opponent: fixText(String(other?.team?.displayName || other?.team?.name || '')),
    // ESPN's club ids are its own; the crest on this row is resolved from the
    // name instead (TeamLogo does it, see data/crest.ts).
    opponentId: '',
    home,
    score: pens && my === their
      ? `${line}  (${home ? myPens : theirPens} - ${home ? theirPens : myPens})`
      : line,
    result: resultFrom(my, their, pens),
    competition: fixText(String(ev?.league?.name || '')),
    date: dmy(String(ev.date || '')),
    at,
    played: true,
    live: false,
    nav: { type: 'match', id: `espn:${String(ev?.league?.slug || '')}:${ev.id}` } as Nav,
  };
}

/**
 * The club's last `want` completed matches, this season's included.
 *
 * Called by the screen after the page has drawn: it is two or three extra
 * requests to a second directory, and the card is already showing this season's
 * results while they land.
 */
export async function teamHistory(view: TeamView, want = 30): Promise<TeamFixture[]> {
  const have = [...view.results];
  if (have.length >= want) return have.slice(0, want);

  // The squad this page is, decided the same way the header and the follow star
  // decide it (data/tier.ts), and carried into the second directory so it cannot
  // answer with the other side of the club.
  const tier = rowTier(view.name, view.leagueName);
  const espn = await espnTeamFor(view.name, tier);
  if (!espn) return have;

  // Seen by kick-off day alone. The two directories number matches differently
  // and spell the clubs differently too — "Coventry" against "Coventry City" —
  // so a key built from the opponent let the same match through twice. A club
  // plays at most once a day, which makes the day the identity.
  const dayOf = (f: TeamFixture) => Math.round(f.at / 86_400_000);
  const seen = new Set(have.map(dayOf));
  const out = [...have];
  const thisYear = new Date().getFullYear();
  // The club's own competition first. ESPN files a club under one division and
  // keeps it there — Leixões is listed as por.1 while they play the second tier
  // — so an empty answer falls back to the all-competitions schedule.
  const leagues = espn.league === 'all' ? ['all'] : [espn.league, 'all'];
  for (let back = 0; back < MAX_SEASONS_BACK && out.length < want; back++) {
    let d: any = null;
    for (const league of leagues) {
      try {
        const got = await json(`${ESPN_SITE}/${league}/teams/${espn.id}/schedule?season=${thisYear - back}`);
        if (got?.events?.length) { d = got; break; }
      } catch {
        // A slug this club was never in answers 400; the next one may not.
      }
    }
    for (const ev of d?.events || []) {
      const f = espnFixture(ev, espn.id);
      if (!f) continue;
      // A second gate, on the competition each result was played in. The club is
      // resolved by squad above, so this should never fire — except on the
      // all-competitions fallback schedule, which is the one place ESPN will
      // hand back a club's other sides' matches alongside its own.
      if (rowTier('', f.competition) !== tier) continue;
      const key = dayOf(f);
      if (!f.at || seen.has(key)) continue;
      seen.add(key);
      out.push(f);
    }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, want);
}

/** An upcoming ESPN fixture — espnFixture only builds completed ones. */
function espnUpcoming(ev: any, teamId: string): TeamFixture | null {
  const comp = ev?.competitions?.[0];
  const cs: any[] = comp?.competitors || [];
  if (comp?.status?.type?.completed || cs.length < 2) return null;
  const mine = cs.find((c) => String(c?.id) === String(teamId));
  const other = cs.find((c) => String(c?.id) !== String(teamId));
  if (!mine || !other) return null;
  const at = Date.parse(String(ev.date || '')) || 0;
  if (!at) return null;
  return {
    id: `espn-${ev.id}`,
    opponent: fixText(String(other?.team?.displayName || other?.team?.name || '')),
    opponentId: '',
    home: String(mine.homeAway) === 'home',
    score: '',
    result: '',
    competition: fixText(String(ev?.league?.name || '')),
    date: dmy(String(ev.date || '')),
    at,
    played: false,
    live: false,
    nav: { type: 'match', id: `espn:${String(ev?.league?.slug || '')}:${ev.id}` } as Nav,
  };
}

// ESPN publishes club badges on the same predictable path as everything else it
// serves, keyed by its own club id.
const espnCrest = (id: string) => `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png`;

/**
 * A club page built from ESPN, for a club FotMob's directory does not carry.
 *
 * FotMob answers the whole team page in one request, which is why it is the
 * primary source — but its search index stops well short of where the fixture
 * feeds go. Austria's LASK Linz, Germany's HEBC Hamburg and Colombia's Fortaleza
 * CEIF are all on the day's list and none of them is in that index, so tapping
 * any of them produced a page saying no directory had a record of the club, from
 * an app that was at that moment showing their match.
 *
 * What comes back is a smaller page: who they are, their results and their
 * fixtures. No squad, table, transfers or honours — ESPN keeps those behind five
 * more endpoints keyed by a league slug, and a club reaching this path is exactly
 * the kind whose slug is a cup competition rather than its league. The screen
 * already draws only the cards it has data for, so a partial club reads as a
 * quieter page rather than a broken one.
 */
async function espnTeamView(name: string, tier: Tier, country = ''): Promise<TeamView | null> {
  const espn = await espnTeamFor(name, tier, country);
  if (!espn) return null;

  const thisYear = new Date().getFullYear();
  const leagues = espn.league === 'all' ? ['all'] : [espn.league, 'all'];
  const results: TeamFixture[] = [];
  const upcoming: TeamFixture[] = [];
  const seen = new Set<number>();
  let display = '';
  let color = '';
  let league = '';

  for (let back = 0; back < MAX_SEASONS_BACK; back++) {
    let d: any = null;
    for (const slug of leagues) {
      try {
        const got = await json(`${ESPN_SITE}/${slug}/teams/${espn.id}/schedule?season=${thisYear - back}`);
        if (got?.events?.length) { d = got; break; }
      } catch {
        // A slug this club was never in answers 400; the next one may not.
      }
    }
    if (!d) continue;
    display = display || fixText(String(d?.team?.displayName || ''));
    color = color || String(d?.team?.color || '');
    for (const ev of d.events || []) {
      const done = espnFixture(ev, espn.id);
      const f = done || espnUpcoming(ev, espn.id);
      if (!f) continue;
      // The same squad gate the backfill uses: on the all-competitions schedule
      // ESPN will hand back a club's other sides' matches beside its own.
      if (rowTier('', f.competition) !== tier) continue;
      // A club plays at most once a day, and consecutive seasons overlap at the
      // edges, so the day is the identity.
      const day = Math.round(f.at / 86_400_000);
      if (seen.has(day)) continue;
      seen.add(day);
      league = league || f.competition;
      (f.played ? results : upcoming).push(f);
    }
    if (results.length >= 30) break;
  }

  const label = display || fixText(name);
  if (!label || (!results.length && !upcoming.length)) return null;
  // ESPN's record has to be the club asked for. Its "Reggina" entry serves
  // Reggiana's schedule under Reggiana's name, and the page took both.
  if (display && normTeam(display) !== normTeam(name) && nameScore(normTeam(name), normTeam(display)) < 50) return null;

  // The slug is the only thing on this path that knows where the club plays, and
  // data/espnLeagues.ts already maps every slug this app follows to a
  // competition and a country. Without it the header showed no country and the
  // screen had nothing to look a league table up with.
  const meta = ESPN_LEAGUE_BY_SLUG.get(espn.league);

  results.sort((a, b) => b.at - a.at);
  upcoming.sort((a, b) => a.at - b.at);

  return {
    id: `espn:${espn.id}`,
    name: label,
    crest: espnCrest(espn.id),
    country: meta?.country || '',
    color: color && color !== 'ffffff' ? `#${color.replace(/^#/, '')}` : colorFor(label),
    mono: mono(label),
    leagueName: meta?.name || league,
    leagueId: '',
    season: '',
    position: 0,
    played: 0,
    points: 0,
    coach: '',
    coachPhoto: '',
    coachCountry: '',
    venue: '',
    venueCity: '',
    venueCapacity: 0,
    // The last five, oldest first — the one derived thing a schedule is enough
    // for on its own.
    form: results.slice(0, 5).reverse().map((f) => ({ letter: f.result, color: RESULT_COLOR[f.result] || '#9AA7B8' })),
    next: upcoming[0] || null,
    results: results.slice(0, 30),
    fixtures: upcoming,
    squad: [],
    table: [],
    transfersIn: [],
    transfersOut: [],
    trophies: [],
    stats: [],
  };
}

// search

export type TeamHit = { id: string; name: string; country: string; league: string; crest: string; nav?: Nav };

/**
 * Clubs matching what was typed, for the search tab.
 *
 * FotMob's suggest index is the same one the player search uses, ranked by
 * following, so the club someone means is at the top. The league it names is
 * what separates two clubs sharing a name — Barcelona of Spain from Barcelona
 * SC of Ecuador — which is the whole reason the row shows it.
 */
export async function searchTeams(term: string): Promise<TeamHit[]> {
  const q = term.trim();
  if (q.length < 2) return [];
  const out: TeamHit[] = [];
  const seen = new Set<string>();
  const terms = [q];
  const bare = searchName(q);
  if (bare && bare !== q) terms.push(bare);
  let answered = false;
  for (const t of terms) {
    let groups: any;
    try { groups = await get<any>(`/search/suggest?term=${encodeURIComponent(t)}`); answered = true; } catch { continue; }
    for (const g of groups || []) {
      for (const x of g?.suggestions || []) {
        if (x?.type !== 'team' || !x.id) continue;
        const id = String(x.id);
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({
          id,
          name: fixText(String(x.name || '')),
          country: String(x.ccode || ''),
          league: fixText(String(x.leagueName || '')),
          crest: fmbTeamLogo(id),
        });
      }
    }
    if (out.length) break;
  }
  if (!answered) {
    // FotMob is not answering: Flashscore's index, opened on its own club pages.
    for (const h of await fsSearch(q, 'team')) {
      if (h.name) out.push({ id: `fst:${h.path}`, name: h.name, country: h.country, league: '', crest: h.image, nav: { type: 'team', id: `fst:${h.path}` } as Nav });
    }
    // No answer is not "no such club": the search page says which it was.
    if (!out.length) throw new Error('search unavailable');
  }
  return out.slice(0, 20);
}

// loading

const views = new Map<string, TeamView>();

export const cachedTeam = (navId: string): TeamView | undefined => views.get(navId);

/**
 * The squad of a club whose own record came without one — any club at all while
 * FotMob is not answering, since ESPN's club record has none. Flashscore's, with
 * its faces. The same name, country and side (men's, women's, youth) or nothing.
 */
export async function fsSquadFor(name: string, country: string, league = ''): Promise<SquadGroup[]> {
  const tier = rowTier(name, league);
  const same = (await fsSearch(name, 'team'))
    .filter((h) => rowTier(h.name, '') === tier && (!country || !h.country || h.country.toLowerCase() === country.toLowerCase()))
    .map((h) => ({ h, score: matchScore(h.name, name) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)[0];
  return same ? (await fsTeamView(same.h.path))?.squad || [] : [];
}

/** The club behind a nav id, or null when no directory carries it. */
/**
 * A club below everything FotMob and ESPN index — Switzerland's 1. Liga, Italy's
 * Serie D, most third tiers — from its Flashscore page: its results and
 * fixtures across every competition, and its league's table. No squad: that is
 * the one part of the page Flashscore does not embed.
 */
async function fsTeamView(path: string): Promise<TeamView | null> {
  const [c, published] = await Promise.all([fsClub(path).catch(() => null), fsSquad(path).catch(() => [])]);
  if (!c) return null;
  // No squad page for this club: the squad its recent team sheets add up to.
  const groups = published.length ? published : await fsSquadFromLineups(
    c.results.slice(0, 8).map((r) => ({ id: String(r.eventId || ''), home: r.homeId === c.id })),
  ).catch(() => []);
  // Faces: the squad page has none, but the club's recent team sheets do, keyed
  // by the same player id.
  const photos = await fsLineupPhotos(c.results.slice(0, 6).map((r) => String(r.eventId || ''))).catch(() => new Map<string, string>());
  // The rest from Flashscore's search index, which has a portrait for most of
  // them. The coach is asked for on his own page, alongside rather than in the
  // queue: he is not indexed the way players are, and at the back of thirty
  // searches his turn came after the time limit, so most clubs showed a coach
  // with no face while Flashscore had one.
  const coach = groups.find((g) => /coach|manager/i.test(g.title))?.players[0];
  const missing = groups.filter((g) => !/coach|manager/i.test(g.title)).flatMap((g) => g.players)
    // Everyone, not only the faceless: a team sheet's face is Flashscore's 36px
    // crop, and the 100px one is what the lineup and the player's page show —
    // the squad shows the same face, and the crop is only kept where there is
    // no other.
    .map((p) => ({ id: p.id, name: p.name, path: p.path }));
  const [more, coachPage] = await Promise.all([
    missing.length ? fsFaces(missing).catch(() => new Map<string, string>()) : Promise.resolve(new Map<string, string>()),
    coach ? fsPlayer(coach.path).catch(() => null) : Promise.resolve(null),
  ]);
  for (const [k, v] of more) photos.set(k, v);
  if (coach && coachPage?.photo) photos.set(coach.id, coachPage.photo);
  // Flashscore writes a name surname-first ("Afful Daniel"); every other page in
  // the app writes it forename-first.
  const forenameFirst = (n: string) => {
    const w = n.split(' ').filter(Boolean);
    return w.length > 1 ? [w[w.length - 1], ...w.slice(0, -1)].join(' ') : n;
  };
  const ROLE: Record<string, string> = { goalkeepers: 'Goalkeeper', defenders: 'Defender', midfielders: 'Midfielder', forwards: 'Forward' };
  const coachRow = groups.find((g) => /coach|manager/i.test(g.title))?.players[0];
  const squad: SquadGroup[] = groups
    .filter((g) => !/coach|manager/i.test(g.title))
    .map((g) => ({
      title: g.title,
      players: g.players.map((p) => {
        const name = forenameFirst(p.name);
        const role = ROLE[g.title.toLowerCase()] || (g.title === 'Players' ? '' : g.title);
        return {
          id: p.id, name, shirt: p.shirt, role, age: p.age, country: p.country,
          rating: '', goals: p.goals, assists: p.assists, injured: false, photo: photos.get(p.id) || '',
          nav: {
            type: 'player', name, teamId: c.name, num: parseInt(p.shirt, 10) || null, pos: role,
            pid: `fs:${p.path}`, country: p.country, goals: p.goals, assists: p.assists, photo: photos.get(p.id) || '',
          } as Nav,
        };
      }),
    }));
  const pair = (s: string) => { const m = /^(\d+)$/.exec(String(s).trim()); return m ? Number(m[1]) : NaN; };
  const fixture = (r: any): TeamFixture => {
    const home = r.homeId === c.id;
    const played = !r.live && /^(FT|PEN|AET)/i.test(String(r.timeLabel || ''));
    const hs = pair(r.homeScore), as = pair(r.awayScore);
    const mine = home ? hs : as, theirs = home ? as : hs;
    const sh = Number(r.homeShootout), sa = Number(r.awayShootout);
    const pens = isFinite(sh) && isFinite(sa) && r.homeShootout !== '' && hs === as;
    const result = !played || !isFinite(mine) || !isFinite(theirs) ? ''
      : mine > theirs ? 'W' : mine < theirs ? 'L'
      : pens ? ((home ? sh > sa : sa > sh) ? 'W' : 'L') : 'D';
    const scoreStr = played || r.live ? `${r.homeScore} - ${r.awayScore}` : '';
    return {
      id: String(r.eventId || ''),
      opponent: home ? r.awayName : r.homeName,
      opponentId: '',
      opponentLogo: ((home ? r.awayLogo : r.homeLogo) as any)?.uri || '',
      home,
      score: pens && played ? `${scoreStr}  (${r.homeShootout} - ${r.awayShootout})` : scoreStr,
      result,
      competition: r.competition,
      date: dmy(String(r.kickoff || '')),
      at: Date.parse(String(r.kickoff || '')) || 0,
      played,
      live: !!r.live,
      nav: r.nav as Nav,
    };
  };
  const results = c.results.map(fixture).sort((a, b) => b.at - a.at);
  const fixtures = c.fixtures.map(fixture).filter((f) => !f.played).sort((a, b) => a.at - b.at);
  const rows = c.league?.table?.rows || [];
  // The table's feed has names only; the club has played, or will play, nearly
  // every side in it, and those fixtures carry the badges.
  const badges = new Map<string, string>([[normTeam(c.name), c.logo]]);
  for (const r of [...c.results, ...c.fixtures]) {
    for (const [n, l] of [[r.homeName, r.homeLogo], [r.awayName, r.awayLogo]] as [string, any][]) {
      if (l?.uri && !badges.has(normTeam(n))) badges.set(normTeam(n), l.uri);
    }
  }
  const table: TableRowVM[] = rows.map((r) => {
    const me = matchScore(r.name, c.name) > 0;
    return {
      pos: r.pos, name: r.name, color: colorFor(r.name), played: r.played, w: r.w, l: r.l,
      gd: `${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga}`, pts: r.pts,
      zone: r.zone?.color || 'transparent', zoneLabel: r.zone?.label || undefined,
      form: [], highlight: me, logo: badges.get(normTeam(r.name)) || undefined,
      nav: me ? ({ type: 'team', id: `fst:${c.path}` } as Nav) : teamNavForName(r.name, 'senior', c.country),
    };
  });
  const mine = table.find((r) => r.highlight);
  return {
    id: '',
    name: c.name,
    crest: c.logo,
    country: c.country,
    color: colorFor(c.name),
    mono: mono(c.name),
    leagueName: c.league?.name || '',
    leagueId: '',
    leagueNav: c.league?.path ? ({ type: 'competition', id: `fsl:${c.league.path}` } as Nav) : undefined,
    source: 'fs',
    // This season: the league's own fixtures, last season's results left out.
    season: fsSeasonOf([...c.results, ...c.fixtures].filter((r) => r.competition === c.league?.name && (Date.parse(r.kickoff) || 0) > Date.now() - 300 * 86_400_000)),
    position: mine?.pos || 0,
    played: mine?.played || 0,
    points: mine?.pts || 0,
    coach: coachRow ? forenameFirst(coachRow.name) : '', coachPhoto: coachRow ? photos.get(coachRow.id) || '' : '', coachCountry: coachRow?.country || '',
    venue: '', venueCity: '', venueCapacity: 0,
    form: results.slice(0, 5).reverse().map((f) => ({ letter: f.result, color: RESULT_COLOR[f.result] || '#9AA7B8' })),
    next: fixtures[0] || null,
    results,
    fixtures,
    squad,
    table,
    transfersIn: [], transfersOut: [], trophies: [], stats: [],
  };
}

/** The club's Flashscore page, found by name — same country when one is known. */
async function fsTeamByName(name: string, country = '', exact = false, strictCountry = false): Promise<TeamView | null> {
  // A continental or worldwide section ("Asia", "International", "Europe") is
  // where the club played, not where it is from: Công An Hà Nội in the ASEAN
  // Club Championship is filed under Asia, and filtering on that rejected the
  // club itself.
  if (/^(international|world|europe|asia|africa|oceania|south america|north (and )?central america|americas)$/i.test(country.trim())) country = '';
  const hits = await fsSearch(name, 'team');
  const want = normTeam(name);
  // Spelled differently across the two ("Bosnia" / "Bosnia and Herzegovina"),
  // so compared the way club names are rather than for exact equality.
  const inCountry = (h: { country: string }) => !country || !h.country || normTeam(h.country) === normTeam(country) || matchScore(h.country, country) >= 50;
  const hit = hits.find((h) => normTeam(h.name) === want && inCountry(h))
    || (exact ? undefined : hits.find((h) => matchScore(h.name, name) >= 50 && inCountry(h)))
    // The country the feed gave can still be the wrong kind of place; the exact
    // name, and only one club by it, is then enough.
    || (!strictCountry && hits.filter((h) => normTeam(h.name) === want).length === 1 ? hits.find((h) => normTeam(h.name) === want) : undefined);
  if (strictCountry && hit && (!hit.country || countryKey(hit.country) !== countryKey(country))) return null;
  return hit ? fsTeamView(hit.path) : null;
}

export async function loadTeam(navId: string): Promise<TeamView | null> {
  const had = views.get(navId);
  if (had) return had;

  // A club page on Flashscore, named by its path: "fst:/team/paganese/tpTsD0cK/".
  if (navId.startsWith('fst:')) {
    const v = await fsTeamView(navId.slice(4));
    if (v) views.set(navId, v);
    return v;
  }

  const raw = String(navId || '');
  const [kind, ...rest] = raw.split(':');
  const value = rest.join(':');
  let id = '';
  // Only a nav that names a club can be looked for in a second directory. One
  // carrying a FotMob id has already been resolved, and failing on it means the
  // id is wrong, not that the club is somewhere else.
  let named = '';
  let navCountry = '';
  let tier: Tier = 'senior';
  if (kind === 'fmb' && value) id = value;
  else if (kind === 'name' && value) {
    // The country, when teamNavForName was given one, rides after an '@' —
    // appended last, so it has to be peeled off before the tier marker ('#')
    // is looked for, or "Barcelona#women@Spain" would read "women@Spain" as
    // the tier and match nothing.
    const at = value.lastIndexOf('@');
    const namePart = at > 0 ? value.slice(0, at) : value;
    const country = at > 0 ? value.slice(at + 1) : '';
    navCountry = country;
    const split = splitTeamName(namePart);
    named = split.name;
    tier = split.tier;
    // The country of the domestic section the club plays in, when the nav did
    // not carry one: MS Tira is Israeli, and without it the name alone found
    // Indonesia's TIRA-Persikabo.
    id = await teamIdForName(named, tier, country || feedCountry(named, tier) || undefined);
  }
  // A bare id is what older links carry.
  else if (/^\d+$/.test(raw)) id = raw;
  else if (raw) { named = raw; id = await teamIdForName(raw); }

  // FotMob first, because it answers the whole page in one request; then ESPN,
  // for the clubs its directory has never heard of.
  let view: TeamView | null = null;
  if (id) {
    try {
      view = buildTeam(id, await get<any>(`/teams?id=${encodeURIComponent(id)}`));
    } catch {
      view = null;
    }
  }
  // FotMob lists the club but holds next to nothing for it — no squad, or no
  // league and no matches this season (the lower divisions, the Albanian and
  // Kosovar top flights; Drita has a squad from its European nights and nothing
  // else). Flashscore has the squad, the coach, the results and the table for
  // the same club, so its page is the one shown.
  const thin = (v: TeamView) => !v.squad.length || (!v.leagueName && !v.table.length);
  // A record a season behind: FotMob still files a club relegated out of its
  // coverage under the last league it had ("Siracusa Calcio, Serie C 2025/2026"
  // for a club playing Serie D now). Flashscore follows it down.
  const stale = (v: TeamView) => {
    const years = String(v.season || '').match(/\d{4}/g);
    if (!years) return false;
    const now = new Date();
    const current = now.getMonth() >= 6 ? now.getFullYear() + 1 : now.getFullYear();
    return Number(years[years.length - 1]) < current - (years.length === 1 ? 1 : 0);
  };
  // FotMob's club is in another country than the one the link names: a
  // same-named club abroad (Colombia's Boca Juniors is not Argentina's, Lebanon's
  // Al Sahel is not Kuwait's). Flashscore's club of exactly that name in the
  // right country is the one meant; with none there (Cardiff, playing in
  // England), FotMob's stands.
  const linkCountry = /^(international|world|europe|asia|africa|oceania|south america|north (and )?central america|north & central america|americas|friendly|club friendlies)$/i.test(navCountry.trim()) ? '' : navCountry;
  if (view && named && linkCountry && view.country && countryKey(view.country) !== countryKey(linkCountry) && !view.national) {
    const home = await fsTeamByName(named, linkCountry, true, true).catch(() => null);
    if (home && (home.squad.length || home.results.length)) view = home;
  }
  if (view && view.source !== 'fs' && (thin(view) || stale(view))) {
    const fsView = (named ? await fsTeamByName(named, view.country, true).catch(() => null) : null)
      || await fsTeamByName(view.name, view.country).catch(() => null);
    // Flashscore has no FIFA ranking; a national side keeps FotMob's.
    if (fsView && (fsView.squad.length || fsView.results.length)) {
      view = { ...fsView, national: view.national, fifaRank: view.fifaRank, fifaPrevRank: view.fifaPrevRank };
    }
  }
  if (view) {
    views.set(navId, view);
    if (view.source !== 'fs') views.set(`fmb:${id}`, view);
    return view;
  }
  if (!named) return null;

  // Still nothing under any spelling of the name. What is needed next is not the
  // page but the country, because a country turns a shortened name from a guess
  // into a check: "LASK Linz" is FotMob's "LASK" and both are Austrian, while
  // "Fortaleza CEIF" of Colombia is not Brazil's "Fortaleza".
  //
  // Worth the extra requests because what it buys is the whole club — squad,
  // table, transfers and honours all come with a FotMob record, and none of them
  // is reachable from ESPN at all.
  // The link's own country first: whoever built it knew where the club plays.
  let where = /^(international|world|europe|asia|africa|oceania|south america|north (and )?central america|north & central america|americas|friendly|club friendlies)$/i.test(navCountry.trim())
    ? '' : navCountry;
  if (!where) where = feedCountry(named, tier);
  if (!where) {
    const espn = await espnTeamFor(named, tier);
    where = ESPN_LEAGUE_BY_SLUG.get(espn?.league || '')?.country || '';
  }
  // Flashscore's club of exactly this name in this country, before any shortened
  // FotMob spelling is tried: Reggina and Athletic Palermo are both there under
  // their own names, while the shortening found Reggiana and Palermo.
  if (where) {
    const exactFs = await fsTeamByName(named, where, true).catch(() => null);
    if (exactFs) {
      views.set(navId, exactFs);
      return exactFs;
    }
  }
  if (where) {
    const second = await teamIdInCountry(named, tier, where);
    if (second) {
      try {
        const confirmed = buildTeam(second, await get<any>(`/teams?id=${encodeURIComponent(second)}`));
        if (confirmed) {
          views.set(navId, confirmed);
          views.set(`fmb:${second}`, confirmed);
          return confirmed;
        }
      } catch {
        // Fall through to the partial page rather than failing outright.
      }
    }
  }

  // ESPN next, then Flashscore — which reaches far further down the pyramid
  // than either of the other two.
  // A reserve or youth side ("Belgrano 2", "Amazonas U20") has a Flashscore page
  // of its own under that exact name; only an exact match is taken for one.
  //
  // Flashscore's club of exactly this name, in this country, goes first: it has
  // the squad and the real league table, where ESPN often knows such a club only
  // from a friendly (Sambiase opened as a "Club Friendly" page).
  const fallback = (where ? await fsTeamByName(named, where, true).catch(() => null) : null)
    || (await espnTeamView(named, tier, where))
    || (await fsTeamByName(named, where, tier !== 'senior'));
  if (!fallback) return null;
  views.set(navId, fallback);
  return fallback;
}

function buildTeam(id: string, d: any): TeamView | null {
  const details = d?.details || {};
  const name = fixText(String(details.name || ''));
  if (!name) return null;
  const overview = d?.overview || {};

  const tableData = d?.table?.[0]?.data || {};
  const table = leagueTable(tableData, id);
  const mine = table.find((r) => r.highlight);

  const coach = coachOf(d);
  const fixtures = (d?.fixtures?.allFixtures?.fixtures || []).map((f: any) => fixtureOf(f, id)).filter(Boolean) as TeamFixture[];
  const played = fixtures.filter((f) => f.played).sort((a, b) => b.at - a.at);
  const upcoming = fixtures.filter((f) => !f.played).sort((a, b) => a.at - b.at);

  // FotMob files every national side under the pseudo-country "INT", and marks
  // the squad as one as well.
  const national = String(details.country || '').toUpperCase() === 'INT' || d?.squad?.isNationalTeam === true;
  const fifa = details.fifaRanking || {};
  const fifaRow = (fifa?.rankings?.ranks || []).find((r: any) => String(r?.id) === String(id));

  return {
    id,
    name,
    national,
    fifaRank: Number(fifa.rank) || Number(fifaRow?.rank) || 0,
    fifaPrevRank: Number(fifaRow?.previousRank) || 0,
    crest: fmbTeamLogo(id),
    // Spelled out, not FotMob's three-letter code: this is what the star on this
    // page stores as the club's country, and a follow is paired to fixtures by
    // comparing it against the country the feeds print (data/follows.ts).
    country: CCODE[String(details.country || '').toUpperCase()] || String(details.country || ''),
    color: String(overview?.teamColors?.lightMode || overview?.teamColors?.color || '') || colorFor(name),
    mono: mono(name),
    leagueName: fixText(String(tableData.leagueName || overview?.table?.[0]?.data?.leagueName || '')),
    leagueId: String(tableData.leagueId || ''),
    season: String(details.latestSeason || overview.season || ''),
    position: mine?.pos || 0,
    played: mine?.played || 0,
    points: mine?.pts || 0,
    coach: coach.name,
    coachPhoto: coach.photo,
    coachCountry: coach.country,
    venue: fixText(String(overview?.venue?.widget?.name || overview?.venue?.name || '')),
    venueCity: fixText(String(overview?.venue?.widget?.city || '')),
    // FotMob files the ground's facts as label/value pairs — [["Surface","Grass"],
    // ["Capacity",60704],["Opened",2006]] — rather than as fields.
    venueCapacity: statPair(overview?.venue?.statPairs, 'capacity'),
    form: formOf(overview?.teamForm),
    next: upcoming[0] || null,
    results: played,
    fixtures: upcoming,
    squad: squadOf(d?.squad?.squad, id),
    table,
    transfersIn: transfersOf(d?.transfers?.data, 'in'),
    transfersOut: transfersOf(d?.transfers?.data, 'out'),
    trophies: trophiesOf(d?.history?.trophyList),
    stats: statsOf(d?.stats),
  };
}

// The club's own row is marked so the table can highlight it, the same way the
// match screen's does.
//
// A competition played in groups arrives in a different shape. FotMob publishes
// a single division as `data.table`, but MLS, the Argentine league and anything
// else with conferences or zones as `data.tables` — an array of them, which for
// LA Galaxy is Eastern, Western and Supporters' Shield. Reading only the first
// shape meant every club in one of those competitions had no Table tab at all.
//
// The group to show is the one this club is in, not the first: a team page's
// table is the one its own position is read from.
const groupRows = (t: any): any[] => (Array.isArray(t?.all) ? t.all : Array.isArray(t) ? t : []);

function leagueTable(data: any, id: string): TableRowVM[] {
  let rows: any[] = groupRows(data?.table);
  if (!rows.length && Array.isArray(data?.tables)) {
    const groups: any[][] = data.tables.map((g: any) => groupRows(g?.table ?? g?.data?.table));
    rows = groups.find((g) => g.some((r: any) => String(r?.id) === String(id))) || groups[0] || [];
  }
  return rows.map((r: any, i: number): TableRowVM => {
    const gd = num(r.goalConDiff);
    return {
      pos: num(r.idx) || i + 1,
      name: fixText(String(r.name || '')),
      color: colorFor(String(r.name || '')),
      played: num(r.played),
      w: num(r.wins),
      l: num(r.losses),
      gd: (gd > 0 ? '+' : '') + gd,
      pts: num(r.pts),
      zone: String(r.qualColor || '') || 'transparent',
      form: [],
      highlight: String(r.id) === String(id),
      nav: teamNavForId(r.id),
      logo: r.id ? fmbTeamLogo(r.id) : undefined,
    };
  });
}

/**
 * W/D/L for one finished fixture, from this club's side.
 *
 * Derived from the scoreline on the row rather than taken from the provider's
 * own verdict, because the two disagree and the row shows the scoreline.
 * Measured on Arsenal's page:
 *
 *   Arsenal 2-3 Dortmund (friendly, shootout after)  FotMob result 0 -> "D"
 *   Arsenal 1-1 Como     (friendly, shootout after)  FotMob result 1 -> "W"
 *
 * The first is the bug as reported: a 2-3 defeat wearing a grey draw pip. FotMob
 * folds the shootout into `result` for a pre-season friendly, which makes its
 * verdict unreadable next to the ninety-minute score beside it.
 *
 * The shootout only decides when the ninety (or extra time) finished level —
 * that is what a shootout is for. A friendly that holds one anyway after a
 * decisive result keeps the result it played out: losing 2-3 and then winning a
 * penalty exhibition is a defeat.
 */
export function resultFrom(
  my: number, their: number,
  pens?: { mine: number; theirs: number } | null
): 'W' | 'D' | 'L' {
  if (my > their) return 'W';
  if (my < their) return 'L';
  if (pens && isFinite(pens.mine) && isFinite(pens.theirs) && pens.mine !== pens.theirs) {
    return pens.mine > pens.theirs ? 'W' : 'L';
  }
  return 'D';
}

// "2 - 3", "2-3", "2 : 3" -> [2, 3]. Null for anything that is not two numbers,
// which is every unplayed fixture and every provider oddity.
const scorePair = (str: string): [number, number] | null => {
  const m = /(\d+)\s*[-:–]\s*(\d+)/.exec(String(str ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
};

function fixtureOf(f: any, id: string): TeamFixture | null {
  if (!f?.id) return null;
  const home = String(f?.home?.id || '') === String(id);
  const opp = home ? f?.away : f?.home;
  const status = f?.status || {};
  const finished = !!status.finished;
  const started = !!status.started;
  const at = Date.parse(String(status.utcTime || '')) || 0;
  const scoreStr = String(status.scoreStr || '');
  // FotMob's `result` is +1/0/-1 from this club's side, and it is what this used
  // to trust. See resultFrom() for why it no longer does; it stays as the
  // fallback for a fixture whose scoreStr cannot be read.
  const r = Number(f?.result);
  const pair = scorePair(scoreStr);
  // Did it go to spot kicks? The team endpoint says so but not how it ended:
  // `reason` here is { short: "Pen", long: "After penalties" }, while the same
  // fixture's matchDetails carries `long: "Pen 5 - 4"` and `penalties: [5, 4]`.
  // So the numbers are read when they are there, and their absence is not taken
  // to mean there was no shootout.
  const reason = status?.reason || {};
  const wentToPens = /pen/i.test(String(reason.shortKey || reason.longKey || reason.short || ''));
  // The shootout, three ways, best first.
  //
  //   1. reason.penalties — [5, 4]. Only matchDetails carries it.
  //   2. reason.long — "Pen 5 - 4". Also matchDetails; the team endpoint writes
  //      the bare words "After penalties" here instead.
  //   3. The team endpoint's own arithmetic, which is where this page gets them.
  //      `status.scoreStr` is the ninety ("1 - 1") while `home.score` and
  //      `away.score` are the ninety *plus* the shootout — Arsenal 1-1 Como comes
  //      back as home 5, away 4, and 5-1 against 4-1 is the 4-3 on spot kicks.
  //      Verified against matchDetails for both of Arsenal's 2026 pre-season
  //      shootouts: 4-3 v Como and 5-4 v Dortmund, exact on each.
  const fromTotals = (): number[] => {
    if (!pair) return [];
    const H = Number(f?.home?.score), A = Number(f?.away?.score);
    if (!isFinite(H) || !isFinite(A)) return [];
    const ph = H - pair[0], pa = A - pair[1];
    // Both sides take their kicks, so neither count can be negative, and a
    // shootout nobody scored in is not one.
    return ph >= 0 && pa >= 0 && ph + pa > 0 ? [ph, pa] : [];
  };
  const penPair: number[] = Array.isArray(reason.penalties) && reason.penalties.length === 2
    ? reason.penalties.map(Number)
    : (scorePair(String(reason.long || '')) || fromTotals());
  const pens = penPair.length === 2
    ? { mine: Number(penPair[home ? 0 : 1]), theirs: Number(penPair[home ? 1 : 0]) }
    : null;
  const level = !!pair && pair[0] === pair[1];
  // FotMob's own verdict, kept for one job: a level scoreline that went to
  // penalties on a payload without the shootout numbers. `result` does encode who
  // went through; it is only unusable as a general answer, because on a decisive
  // scoreline it disagrees with the score.
  const fromProvider = (): 'W' | 'D' | 'L' => (r > 0 ? 'W' : r < 0 ? 'L' : 'D');
  // A shootout is shown, not swallowed: "1 - 1" with a green W beside it and
  // nothing to explain the win is the other half of the same bug. With the
  // numbers it reads "1 - 1 (4 - 3)", without them just "1 - 1 pens". A decisive
  // score says nothing about the shootout at all — it decided nothing.
  const shown = level && wentToPens
    ? (pens ? `${scoreStr}  (${penPair[0]} - ${penPair[1]})` : `${scoreStr}  pens`)
    : scoreStr;
  return {
    id: String(f.id),
    opponent: fixText(String(opp?.name || '')),
    opponentId: String(opp?.id || ''),
    home,
    score: finished || started ? shown : '',
    result: !finished ? ''
      : !pair ? fromProvider()
      : level && wentToPens && !pens ? fromProvider()
      : resultFrom(home ? pair[0] : pair[1], home ? pair[1] : pair[0], pens),
    competition: fixText(String(f?.tournament?.name || '')),
    date: dmy(String(status.utcTime || '')),
    at,
    played: finished,
    live: started && !finished,
    nav: { type: 'match', id: `fmb:${f.id}` } as Nav,
  };
}

// Left to right is first to last, the way a form guide is read everywhere else
// in football: a defeat four matches ago sits at the left of "LWWWW", not at the
// right. FotMob sends the season oldest-first, so the tail of it is the run.
function formOf(form: any): { letter: string; color: string }[] {
  const rows: any[] = Array.isArray(form) ? form : [];
  return rows
    .slice(-5)
    .map((f) => {
      const letter = String(f?.resultString || '').toUpperCase().slice(0, 1);
      return { letter, color: RESULT_COLOR[letter] || '#9AA7B8' };
    })
    .filter((f) => f.letter);
}

// The coach, with the id their photo is fetched by.
//
// The id was being thrown away — the walk returned a name and nothing else, so
// the club page could name a coach but never show one. It sits right there on the
// same squad node (verified on Liverpool: `overview.squad[0].members[0]` carries
// `id: 33025` beside `role.key: 'coach'`).
function coachOf(d: any): { name: string; photo: string; country: string } {
  const FMB_PLAYER_IMG = 'https://images.fotmob.com/image_resources/playerimages';
  const walk = (n: any): { name: string; photo: string; country: string } | null => {
    if (Array.isArray(n)) {
      for (const x of n) { const hit = walk(x); if (hit) return hit; }
      return null;
    }
    if (!n || typeof n !== 'object') return null;
    if (String(n?.role?.key || '') === 'coach' && n.name) {
      return { name: fixText(String(n.name)), photo: n.id ? `${FMB_PLAYER_IMG}/${n.id}.png` : '', country: String(n.cname || '') };
    }
    for (const v of Object.values(n)) { const hit = walk(v); if (hit) return hit; }
    return null;
  };
  const hit = walk(d?.squad?.squad);
  if (hit) return hit;
  // coachHistory runs oldest first, and below the leagues FotMob covers it
  // stops years ago: Vllaznia's first row is Shpëtim Duro in 2012/13, and that is
  // what every Albanian club page showed as its coach. Only a spell from this
  // season or the last names the man in charge now.
  const hist: any[] = Array.isArray(d?.overview?.coachHistory) ? d.overview.coachHistory : [];
  const h = hist[hist.length - 1];
  const yr = parseInt(String(h?.season || '').slice(-4), 10);
  if (!h || !isFinite(yr) || yr < new Date().getFullYear()) return { name: '', photo: '', country: '' };
  const name = fixText(String(h?.name || ''));
  return { name, photo: name && h?.id ? `${FMB_PLAYER_IMG}/${h.id}.png` : '', country: '' };
}

// FotMob groups the squad by role and puts the coach in the same list. The coach
// is lifted out above; the rest keep their groups, which is how a squad is read.
function squadOf(groups: any, teamId: string): SquadGroup[] {
  const rows: any[] = Array.isArray(groups) ? groups : [];
  const out: SquadGroup[] = [];
  for (const g of rows) {
    const title = String(g?.title || '');
    if (/coach/i.test(title)) continue;
    const players: SquadMember[] = (g?.members || []).map((m: any): SquadMember => ({
      id: String(m?.id || ''),
      name: fixText(String(m?.name || '')),
      shirt: m?.shirtNumber != null ? String(m.shirtNumber) : '',
      role: String(m?.role?.fallback || title || ''),
      age: m?.age != null ? String(m.age) : '',
      country: String(m?.cname || ''),
      rating: m?.rating != null ? String(m.rating) : '',
      goals: num(m?.goals),
      assists: num(m?.assists),
      injured: !!m?.injury,
      photo: m?.id ? `https://images.fotmob.com/image_resources/playerimages/${m.id}.png` : '',
      nav: {
        type: 'player',
        name: fixText(String(m?.name || '')),
        teamId: '',
        num: m?.shirtNumber ?? null,
        pos: String(m?.role?.fallback || ''),
        pid: m?.id ? `fmb:${m.id}` : '',
        photo: m?.id ? `https://images.fotmob.com/image_resources/playerimages/${m.id}.png` : '',
      } as Nav,
    })).filter((p: SquadMember) => p.name);
    if (players.length) out.push({ title: titleOf(title), players });
  }
  return out;
}

const titleOf = (t: string): string => {
  const s = String(t || '').replace(/_/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : 'Squad';
};

function transfersOf(data: any, dir: 'in' | 'out'): TeamTransfer[] {
  const rows: any[] = Array.isArray(data?.[dir === 'in' ? 'Players in' : 'Players out'])
    ? data[dir === 'in' ? 'Players in' : 'Players out']
    : [];
  return rows
    .map((r: any): TeamTransfer => ({
      name: fixText(String(r?.name || '')),
      playerId: String(r?.playerId || ''),
      // The club at the other end of the move: where they came from on the way
      // in, where they went on the way out.
      club: fixText(String((dir === 'in' ? r?.fromClubFullName || r?.fromClub : r?.toClubFullName || r?.toClub) || '')),
      fee: feeOf(r),
      date: dmy(String(r?.transferDate || '')),
      incoming: dir === 'in',
    }))
    .filter((r) => r.name);
}

// FotMob publishes the fee as a euro figure with a key saying what kind of move
// it was; a loan and a free both come through with no value, and those are worth
// naming rather than leaving the column blank.
function feeOf(r: any): string {
  const key = String(r?.fee?.localizedFeeText || r?.transferType?.localizationKey || '');
  const value = Number(r?.fee?.value);
  if (r?.onLoan || /loan/i.test(key)) return 'Loan';
  if (isFinite(value) && value > 0) return euro(value);
  if (/free/i.test(key)) return 'Free';
  if (r?.contractExtension || /contract/i.test(key)) return '';
  return '';
}

const euro = (v: number): string => {
  if (v >= 1_000_000) {
    const m = v / 1_000_000;
    return `€${m >= 100 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, '')}m`;
  }
  if (v >= 1_000) return `€${Math.round(v / 1_000)}k`;
  return `€${v}`;
};

function trophiesOf(list: any): TeamTrophy[] {
  const rows: any[] = Array.isArray(list) ? list : [];
  // Every field arrives wrapped in a one-element array, and the seasons are one
  // comma-separated string rather than a list.
  const one = (v: any): string => (Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''));
  const seasons = (v: any): string[] =>
    one(v).split(',').map((x) => x.trim()).filter(Boolean);
  return rows
    .map((t: any): TeamTrophy => ({
      competition: fixText(one(t?.name)),
      won: seasons(t?.season_won),
      runnerUp: seasons(t?.season_runnerup),
    }))
    .filter((t) => t.competition && (t.won.length || t.runnerUp.length))
    .sort((a, b) => b.won.length - a.won.length || a.competition.localeCompare(b.competition));
}

// The season's team numbers: goals per match, possession, clean sheets and the
// rest. Only the ones FotMob actually published for this competition.
//
// The league rank it attaches to each is left off. It is a rank within one
// competition and the card carries no competition, so "#1" beside a clean-sheet
// count read as a claim about football rather than about this league — and the
// number itself is the thing being looked at.
function statsOf(stats: any): TeamStatLine[] {
  const rows: any[] = Array.isArray(stats?.teams) ? stats.teams : [];
  const out: TeamStatLine[] = [];
  for (const row of rows) {
    const label = statLabel(fixText(String(row?.header || '')));
    const p = row?.participant;
    const value = p?.stat?.value ?? p?.value;
    if (!label || value == null || value === '') continue;
    out.push({ label, value: typeof value === 'number' ? trimNum(value) : String(value) });
  }
  return out.slice(0, 8);
}

// FotMob names its own rating after itself. On this page it is the club's
// rating, and whose model produced it is not what the card is about.
//
// Everything else keeps the capitalisation the source gave it: "xG difference"
// is spelled that way on purpose, and title-casing every label turned it into
// "XG difference".
const statLabel = (s: string): string => {
  if (!/fotmob/i.test(s)) return s;
  const bare = s.replace(/fotmob/i, '').replace(/\s{2,}/g, ' ').trim();
  if (/^rating$/i.test(bare)) return 'Team rating';
  return bare ? bare[0].toUpperCase() + bare.slice(1) : s;
};

const trimNum = (v: number): string =>
  Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);


// every club, not only the ones playing today
//
// The follow search reads the day's union (data/teamfeed.ts), which is free and
// instant but only knows the clubs playing between yesterday and tomorrow. Most
// of football is not playing on any given day, so a club out of season, between
// fixtures or in a league that plays on Sundays simply could not be found — and
// following one is precisely the thing you do *before* it plays.
//
// So the union answers first, and the directory fills in everything it does not
// carry. Feed clubs stay on top: they come with the crest and the country the
// fixtures actually use, and they are the ones about to play.

export type ClubHit = FeedTeamHit & { id?: string };

const hitKey = (name: string, country: string, tier: Tier) =>
  `${normTeam(name)}|${countryKey(country)}|${tier}`;

/**
 * Clubs matching what was typed: the day's union first, then FotMob's directory
 * for everything else.
 *
 * The typed squad marker is not part of any club's name, so it is split off
 * before the directory is asked — "barcelona w" is a search for "barcelona"
 * (data/tier.ts).
 */
export async function searchClubs(q: string, limit = 30): Promise<ClubHit[]> {
  const term = String(q || '').trim();
  if (term.length < 2) return [];
  const { name: bare } = parseTeamQuery(term);

  const feedHits = searchFeedTeams(term, limit);
  // A famous club FotMob's own suggest endpoint happens to handle badly for
  // this exact query — Barcelona's men's team never turns up searching
  // "barcelona" there, only the women's side and Barcelona SC — is still
  // findable off the curated list data/famous.ts already resolved to a real
  // id at build time. Treated as trustworthy as the feed: both are added
  // before the directory below, so a noisy directory duplicate of a club
  // already found here is what gets dropped, never the other way round.
  const famousHits = famousMatch(bare.length >= 2 ? bare : term);
  let dirHits: TeamHit[] = [];
  try { dirHits = await searchTeams(bare.length >= 2 ? bare : term); } catch { dirHits = []; }
  // The directory answers with a country code; a follow is keyed on the
  // country the feeds spell out, and the two have to be the same string for
  // the watcher to pair them up (data/follows.ts).
  //
  // The squad marker, when the directory spells it into the name itself
  // ("Barcelona (W)"), is stripped back to the bare club name here — the tier
  // already says which squad it is (rowTier reads the very same marker), so
  // keeping it in the name too only gave the same women's team two different
  // strings: one directory id spelled the marker into its name and another
  // left the name bare and let the competition ("Liga F") say it instead, and
  // because they were compared as text the two never matched up as one club.
  // Barring a marker to strip, this is a no-op — parseTeamQuery finds nothing
  // and hands the name straight back.
  const dirResolved = dirHits.map((h) => {
    const tier = rowTier(h.name, h.league);
    const bare = parseTeamQuery(h.name).name || h.name;
    return {
      h: { ...h, name: bare },
      country: CCODE[String(h.country || '').toUpperCase()] || h.country || '',
      tier,
    };
  });

  // Clubs either source has already placed in a real country, by name and
  // squad. FotMob's own suggest index occasionally answers a second,
  // uncountried id for a club it also lists properly — an old or duplicate
  // record with no ccode of its own, most often a Barcelona-sized name where
  // several ids share it. That second id is not a second club: nothing on it
  // can key a follow, and on screen it is a "Barcelona" indistinguishable from
  // the real row already shown, just unfollowable. Collected across both
  // sources before either is filtered, so it does not matter which one the
  // real, countried record turns up in.
  const placed = new Set<string>();
  for (const h of feedHits) if (h.country) placed.add(`${normTeam(h.name)}|${h.tier}`);
  for (const h of famousHits) if (h.country) placed.add(`${normTeam(h.name)}|${h.tier}`);
  for (const { h, country, tier } of dirResolved) if (country) placed.add(`${normTeam(h.name)}|${tier}`);

  const out: ClubHit[] = [];
  const seen = new Set<string>();
  // A feed hit from a continental competition carries no country (it is the same
  // club as its league fixtures), so it cannot be matched against the directory's
  // country on equal terms. Those are remembered by club and squad alone, or the
  // same club would be listed twice — once from each source.
  const anyCountry = new Set<string>();
  for (const h of [...feedHits, ...famousHits]) {
    const k = hitKey(h.name, h.country, h.tier);
    if (seen.has(k)) continue;
    seen.add(k);
    if (!h.country) anyCountry.add(`${normTeam(h.name)}|${h.tier}`);
    out.push(h);
  }
  for (const { h, country, tier } of dirResolved) {
    const nameKey = `${normTeam(h.name)}|${tier}`;
    const k = hitKey(h.name, country, tier);
    if (seen.has(k) || anyCountry.has(nameKey)) continue;
    if (!country && placed.has(nameKey)) continue;
    seen.add(k);
    out.push({ name: h.name, key: k, country, crest: h.crest, tier, id: h.id });
  }
  return out.slice(0, limit);
}
