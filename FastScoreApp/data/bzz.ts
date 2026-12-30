// Bzzoiro Sports Data API (sports.bzzoiro.com) — used ONLY to fill the gaps
// ESPN leaves open. ESPN stays the primary source for scores, fixtures,
// lineups, stats and commentary; this module supplies:
//
//   • coaches / managers  — ESPN's summary has no coach field at all, and its
//     /teams/{id}/roster `coach` array is a stale historical archive
//     (it still lists Mancini for Man City), so it is unusable.
//   • standings form      — ESPN's standings carry no W/D/L streak.
//
// Everything here is best-effort: every call is wrapped so a failure or a
// missing league mapping degrades to "no extra data", never a broken screen.
//
// Docs: https://sports.bzzoiro.com/docs/football/  •  schema: /api/schema/

import { kickoffText } from './status';
import { arrangeXI, fixText, type Sec } from './espn';
import type { Nav } from './nav';
import type { TimelineRow, TableRowVM } from './logic';
import { ratingScale } from './rating';

export const BZZ_BASE = 'https://sports.bzzoiro.com';
// NOTE: same caveat as the other keys in config.ts — anything in the app bundle
// is extractable. Move behind a proxy and rotate before shipping publicly.
export const BZZ_KEY = '4e7f41832df56a23ecda418624983e247ad382b7';
export const BZZ_HEADERS = { Authorization: `Token ${BZZ_KEY}` };
export const USE_BZZ = true;

type Entry = { at: number; data: any };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<any>>();

export async function bzzGet<T = any>(path: string, ttl = 10 * 60_000): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.data as T;
  if (inflight.has(path)) return inflight.get(path)!;
  const p = (async () => {
    const res = await fetch(BZZ_BASE + path, { headers: BZZ_HEADERS });
    if (!res.ok) throw new Error(`BZZ ${res.status} ${path}`);
    const data = await res.json();
    cache.set(path, { at: Date.now(), data });
    inflight.delete(path);
    return data;
  })().catch((e) => { inflight.delete(path); throw e; });
  inflight.set(path, p);
  return p;
}

// ESPN league slug → Bzzoiro league id. Only leagues both sources carry.
export const BZZ_LEAGUE: Record<string, number> = {
  'eng.1': 1, 'eng.2': 12,
  'esp.1': 3, 'esp.2': 38,
  'ita.1': 4,
  'ger.1': 5,
  'fra.1': 6,
  'uefa.champions': 7, 'uefa.europa': 8, 'uefa.europa.conf': 83, 'uefa.euro': 66,
  'ned.1': 10,
  'por.1': 2,
  'tur.1': 11,
  'bel.1': 14,
  'sco.1': 13,
  'gre.1': 24,
  'sui.1': 15,
  'den.1': 84,
  'nor.1': 54,
  'swe.1': 26,
  'usa.1': 18,
  'mex.1': 19, // Apertura; Clausura is 20 — resolved at runtime by date match
  'bra.1': 9,
  'jpn.1': 49,
  'ksa.1': 17,
  'conmebol.libertadores': 32,
  'fifa.world': 27,
};
// Leagues that split a year into two tournaments — try both ids when joining.
const ALT_LEAGUE: Record<string, number[]> = { 'mex.1': [19, 20] };

// team-name matching

// The two providers name clubs differently — "Vålerenga" vs "Vålerenga IF",
// "Tromso" vs "Tromsø IL", "Athletico Paranaense" vs "Athletico". Compare on a
// stripped-down core: no diacritics, no punctuation, no legal-form suffix.
//
// Only pure club-type abbreviations are stripped. Words like "atletico" or
// "sporting" are deliberately KEPT — they are often the distinguishing part of
// the name, and removing them turns "Atlético-MG" into "mg", which then
// substring-matches unrelated clubs.
const NOISE = /\b(fc|afc|cf|sc|if|ik|bk|fk|sk|vfl|vfb|tsv|sv|fsv|rb|cd|ud|sd|rcd)\b/g;

// Nine passes over the string including an NFD normalise, called once per club
// per comparison — and a day's merge makes tens of thousands of comparisons over
// a few thousand distinct names. Memoised, with a cap so a long session cannot
// grow it without bound.
const normCache = new Map<string, string>();
const MAX_NORM = 4000;

/**
 * A club key that keeps what normTeam deliberately throws away.
 *
 * normTeam strips the legal form — FC, SC, CF — because that is what pairs one
 * feed's "Vålerenga" with another's "Vålerenga IF". For matching a club across
 * feeds that is exactly right. For *storing* something about a club it is wrong,
 * because "FC Barcelona" and "Barcelona SC" both come out as "barcelona", and
 * two clubs sharing one cache entry means the Ecuadorian club wearing the
 * Spanish one's badge.
 *
 * So anything cached per club is keyed with this instead: the same normalisation
 * without the stripping. Two spellings of one club can end up as two entries,
 * which costs a second lookup and nothing else; two clubs can no longer end up
 * as one.
 */
export function clubKey(s: string): string {
  return fixText(s)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'a').replace(/ß/g, 'ss')
    .replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ð/g, 'd').replace(/þ/g, 'th')
    .replace(/ħ/g, 'h').replace(/ı/g, 'i').replace(/œ/g, 'oe')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normTeam(s: string): string {
  const hit = normCache.get(s);
  if (hit !== undefined) return hit;
  const out = normOf(s);
  if (normCache.size >= MAX_NORM) normCache.clear();
  normCache.set(s, out);
  return out;
}

// English (and other) exonyms for a club's home city, folded to the form the
// rest of the feeds use, so one source's "FC Cologne" pairs with another's "1. FC
// Köln" and "Borussia M'gladbach" with "Borussia Mönchengladbach". Gladbach
// spellings are all unified. Only unambiguous football ones — a wrong fold here
// would merge two different clubs.
const EXONYM: [RegExp, string][] = [
  [/\b(monchengladbach|moenchengladbach|mgladbach)\b/g, 'gladbach'],
  [/\bcologne\b/g, 'koln'],
  [/\bmunich\b/g, 'munchen'],
  [/\bseville\b/g, 'sevilla'],
  // Flashscore's "Newcastle Utd" is everybody else's "Newcastle United".
  [/\butd\b/g, 'united'],
];

function normOf(s: string): string {
  let out = fixText(s)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // strip combining accents
    // Letters NFD does not decompose because the stroke or bar is part of the
    // glyph, not a combining mark. Without these "Wisła Płock" normalises to
    // "wis a p ock" and never joins Flashscore's "Wisla Plock".
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'a').replace(/ß/g, 'ss')
    .replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ð/g, 'd').replace(/þ/g, 'th')
    .replace(/ħ/g, 'h').replace(/ı/g, 'i').replace(/œ/g, 'oe')
    .replace(/[^a-z0-9 ]/g, ' ');
  for (const [re, to] of EXONYM) out = out.replace(re, to);
  return out
    .replace(NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
// Tokens of 3+ chars — drops the bits one provider includes and the other
// doesn't ("08" in "Sarpsborg 08", "IL" in "Tromsø IL", "de" in "de San Luis").
const tokensOf = (s: string) => normTeam(s).split(' ').filter((w) => w.length >= 3);

/**
 * The club name to *search* with, as opposed to the one to compare with.
 *
 * Every directory's search is literal: "CA Osasuna" and "Leixões SC" return
 * nothing at all from FotMob and from ESPN, while "Osasuna" and "Leixoes" return
 * the club at the top of both. normTeam is not enough on its own — it strips the
 * suffixes it knows ("SC", "FC") but leaves the short prefixes it does not
 * ("CA", "SV", "AS"), and those are exactly as fatal to a search. The tokens the
 * matcher already ignores are the ones a query is better off without.
 */
export const searchName = (s: string): string => tokensOf(s).join(' ');

// Confidence that two names are the same club. Token-set based rather than
// substring based — plain `includes` would match "mg" inside "flamengo".
export function matchScore(a: string, b: string): number {
  const A = tokensOf(a), B = tokensOf(b);
  if (!A.length || !B.length) return 0;
  const na = A.join(' '), nb = B.join(' ');
  if (na === nb) return 100;
  const setB = new Set(B);
  const shared = A.filter((w) => setB.has(w)).length;
  // One name's tokens fully contained in the other's: "Athletico" ⊂
  // "Athletico Paranaense", "Tijuana" ⊂ "Club Tijuana".
  if (shared && (shared === A.length || shared === B.length)) return 50 + shared;
  // Single-word names differing only by a plural tail: "Aalesund"/"Aalesunds".
  if (A.length === 1 && B.length === 1) {
    const [x, y] = na.length <= nb.length ? [na, nb] : [nb, na];
    if (x.length >= 5 && y.startsWith(x)) return 40;
  }
  return 0;
}
export const sameTeam = (a: string, b: string) => matchScore(a, b) > 0;
// City names, in the two forms the providers disagree about.
//
// ESPN and the fixture feeds write the English exonym; FotMob's directory indexes
// the local name only. So "Rapid Vienna" and "Rapid Wien" are the same club and
// score zero against each other, and worse, searching the English name returns
// no teams whatsoever — Rapid Vienna, Austria Vienna and every club in a city
// with an English name were unfindable, which cost them their squad, table,
// transfers and honours.
//
// This is not fuzziness; it is a fixed, short list of translations, and treating
// the two forms as equal is exact rather than speculative.
//
// Deliberately only cities. Matching on a shared "Villa" would join Villa San
// Carlos to Aston Villa, which is the sort of confident wrong answer the
// matching in this file spends most of its length avoiding.
const CITY_ALIASES: [RegExp, string][] = [
  [/\bvienna\b/g, 'wien'], [/\bmunich\b/g, 'munchen'], [/\bcologne\b/g, 'koln'],
  [/\bprague\b/g, 'praha'], [/\bcopenhagen\b/g, 'kobenhavn'], [/\blisbon\b/g, 'lisboa'],
  [/\bmilan\b/g, 'milano'], [/\bturin\b/g, 'torino'], [/\brome\b/g, 'roma'],
  [/\bgenoa\b/g, 'genova'], [/\bseville\b/g, 'sevilla'], [/\bathens\b/g, 'athina'],
  [/\bmoscow\b/g, 'moskva'], [/\bwarsaw\b/g, 'warszawa'], [/\bbucharest\b/g, 'bucuresti'],
  [/\bbelgrade\b/g, 'beograd'], [/\bgeneva\b/g, 'geneve'], [/\bbrussels\b/g, 'brussel'],
  [/\bantwerp\b/g, 'antwerpen'], [/\bthe hague\b/g, 'den haag'], [/\bflorence\b/g, 'fiorentina'],
  [/\bnaples\b/g, 'napoli'], [/\bvenice\b/g, 'venezia'], [/\bzurich\b/g, 'zuerich'],
  [/\bgothenburg\b/g, 'goteborg'], [/\bnuremberg\b/g, 'nurnberg'], [/\bhanover\b/g, 'hannover'],
  [/\bsalonika\b/g, 'thessaloniki'], [/\bsaloniki\b/g, 'thessaloniki'], [/\bkiev\b/g, 'kyiv'],
  // Not cities but the same kind of fact: a club whose name is itself translated,
  // where the two forms share no word at all and no amount of scoring can join
  // them. Kept to cases with one unambiguous answer.
  [/\bred star\b/g, 'crvena zvezda'], [/\bolympiakos\b/g, 'olympiacos'],
  [/\bsparta prague\b/g, 'sparta praha'],
];

/** A club name with its city written the way the local directory writes it. */
export const localised = (s: string): string =>
  CITY_ALIASES.reduce((out, [re, to]) => out.replace(re, to), s);

/**
 * How alike two club names are, allowing for the English/local city split.
 *
 * Kept beside matchScore rather than folded into it: the cross-source fixture
 * merge is tuned around matchScore's exact behaviour, and this is only ever
 * wanted when naming a club to a directory.
 */
export function clubScore(a: string, b: string): number {
  const x = normTeam(a), y = normTeam(b);
  if (!x || !y) return 0;
  return Math.max(matchScore(x, y), matchScore(localised(x), localised(y)));
}

// Tokens of 3+ characters — the same ones matchScore compares.
const bigTokens = (s: string) => normTeam(s).split(' ').filter((w) => w.length >= 3);

/**
 * The same club, where one side writes its name longer than the other.
 *
 * matchScore compares whole tokens, so "Newells Old Boys" against "Newell's Old
 * Boys" agrees about two words of three and disagrees about the club, and
 * "Internazionale" against "Inter" shares nothing at all.
 *
 * The rule is deliberately narrow: the same number of tokens, in order, each one
 * a prefix of its counterpart from at least three characters. That accepts an
 * abbreviation, a possessive and a local long form, and refuses everything else —
 * in particular it refuses a name with a token the other lacks, which is what
 * tells "Fortaleza CEIF" of Colombia from "Fortaleza" of Brazil. Scored at the
 * floor, so a real token match always outranks it.
 */
export function clubPrefixScore(a: string, b: string): number {
  const A = bigTokens(a);
  const B = bigTokens(b);
  if (!A.length || A.length !== B.length) return 0;
  for (let i = 0; i < A.length; i++) {
    const [short, long] = A[i].length <= B[i].length ? [A[i], B[i]] : [B[i], A[i]];
    if (short.length < 3 || !long.startsWith(short)) return 0;
  }
  return 50;
}

/**
 * How alike two club names are, prefix spellings included.
 *
 * This is the one every directory lookup should be using. It lived in
 * data/team.ts, where only the club page could reach it — so the player resolver
 * scored "Internazionale" against FotMob's "Inter" with clubScore alone, got 40,
 * and rejected every Inter player there is on the strength of a club mismatch
 * that was not one.
 */
export const clubNameScore = (a: string, b: string): number =>
  Math.max(clubScore(a, b), clubPrefixScore(a, b), clubPrefixScore(localised(normTeam(a)), localised(normTeam(b))));


// How well one fixture matches another, for the cross-source lookups that let a
// detail screen borrow from a provider that did not list it.
//
// Both clubs have to match. Summing the two sides and taking the best total is
// not enough on its own: "Canberra Olympic v Tuggeranong Utd" scored on the home
// side alone against a Swedish fixture whose XI then appeared on an Australian
// match. One side agreeing is a coincidence — a club name is a few common words —
// so a fixture with a zero on either side is not a candidate at all.
// Requiring both sides outright is too strict on its own — providers disagree on
// club names often enough that a real fixture can score zero on one side
// ("Crvena zvezda" is "Red Star Belgrade" to ESPN). The tie-breaker is kick-off:
// two sources agree on the minute long before they agree on a name. So one strong
// side is enough *if* the two fixtures start at the same time, and never
// otherwise.
const NEAR_MIN = 15;

export function pairScore(
  homeA: string, awayA: string, homeB: string, awayB: string, apartMinutes: number | null = null
): number {
  const h = matchScore(homeA, homeB);
  const a = matchScore(awayA, awayB);
  if (h > 0 && a > 0) return h + a;
  const one = Math.max(h, a);
  const near = apartMinutes != null && Math.abs(apartMinutes) <= NEAR_MIN;
  // 50 is the containment floor in matchScore — a whole name inside the other.
  return one >= 50 && near ? one : 0;
}

// Minutes between two kick-offs, or null when either side has no usable time.
export function minutesApart(a: Date | null, b: string | Date | null | undefined): number | null {
  if (!a || !isFinite(a.getTime()) || !b) return null;
  const t = b instanceof Date ? b.getTime() : Date.parse(String(b));
  return isFinite(t) ? (t - a.getTime()) / 60_000 : null;
}

// Best candidate from a list, or -1. Always takes the strongest match so two
// ESPN clubs can't both collapse onto the same Bzzoiro row.
export function bestMatch(name: string, candidates: string[]): number {
  let best = -1, bestScore = 0;
  candidates.forEach((c, i) => {
    const s = matchScore(name, c);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return best;
}

const ymdDash = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// event join

type BzzEvent = {
  id: number; home_team: string; away_team: string;
  home_coach_id: number | null; away_coach_id: number | null;
  referee_id: number | null; event_date: string; attendance?: number | null;
};

// Find the Bzzoiro event matching an ESPN fixture. Searches the kickoff day and
// its neighbours, because the two sources timestamp in different zones.
async function findEvent(espnLeague: string, kickoff: Date, homeName: string, awayName: string): Promise<BzzEvent | null> {
  const ids = ALT_LEAGUE[espnLeague] || [BZZ_LEAGUE[espnLeague]];
  if (!ids[0]) return null;
  const from = new Date(kickoff); from.setDate(from.getDate() - 1);
  const to = new Date(kickoff); to.setDate(to.getDate() + 1);
  for (const id of ids) {
    try {
      const d = await bzzGet<any>(
        `/api/v2/events/?league_id=${id}&date_from=${ymdDash(from)}&date_to=${ymdDash(to)}&limit=100`,
        30 * 60_000
      );
      const hit = (d?.results || []).find((e: BzzEvent) =>
        sameTeam(e.home_team, homeName) && sameTeam(e.away_team, awayName));
      if (hit) return hit;
    } catch {
      // try the next candidate league
    }
  }
  return null;
}

async function managerName(id: number | null | undefined): Promise<string> {
  if (!id) return '';
  try {
    const m = await bzzGet<any>(`/api/v2/managers/${id}/`, 24 * 60 * 60_000);
    return fixText(m?.name || m?.short_name || '');
  } catch {
    return '';
  }
}

export type BzzForm = { team: string; form: string };
export type BzzSupplement = {
  coachHome: string; coachAway: string;
  // A list, not a name-keyed map: the two providers spell clubs differently, so
  // lookups must go through the fuzzy matcher rather than an exact key.
  form: BzzForm[];
  assists: Record<string, string>; // "minute|h" | "minute|a" → assisting player
};

// Coach names for one fixture. Two lookups, both cached for a day.
export async function bzzCoaches(espnLeague: string, kickoff: Date, homeName: string, awayName: string) {
  const ev = await findEvent(espnLeague, kickoff, homeName, awayName);
  if (!ev) return { coachHome: '', coachAway: '' };
  const [coachHome, coachAway] = await Promise.all([
    managerName(ev.home_coach_id), managerName(ev.away_coach_id),
  ]);
  return { coachHome, coachAway };
}

// Current-season W/D/L streak per team, keyed by normalised name so it can be
// merged onto the ESPN table. Empty when the season hasn't produced results yet.
export async function bzzForm(espnLeague: string): Promise<BzzForm[]> {
  const id = BZZ_LEAGUE[espnLeague];
  if (!id) return [];
  try {
    const d = await bzzGet<any>(`/api/v2/leagues/${id}/standings/`, 30 * 60_000);
    const rows: any[] = d?.grouped
      ? ([] as any[]).concat(...Object.values(d.standings || {}).map((g: any) => g?.rows || g || []))
      : (d?.standings || []);
    const out: BzzForm[] = [];
    for (const r of rows) {
      const f = String(r?.form || '').trim();
      if (f && r?.team_name) out.push({ team: fixText(r.team_name), form: f.slice(-5) });
    }
    return out;
  } catch {
    return [];
  }
}

// standings for any competition, not just the mapped ones
//
// The Table tab used to exist only where ESPN publishes standings, which is its
// own soccer catalogue and nothing else — every competition off that list opened
// with no table at all. Bzzoiro carries ~74 leagues with a full table each, keyed
// by its own ids, so the join is done on the competition *name* (and country when
// both sides state one) rather than on an ESPN slug that may not exist.

let leagueList: Promise<{ id: number; name: string; country: string }[]> | null = null;
function bzzLeagues() {
  if (!leagueList) {
    leagueList = bzzGet<any>('/api/v2/leagues/?limit=200', 24 * 60 * 60_000)
      .then((d) => (d?.results || []).map((l: any) => ({ id: l.id, name: fixText(l.name || ''), country: fixText(l.country || '') })))
      .catch(() => []);
  }
  return leagueList;
}

// Which Bzzoiro league is this competition? Name first; country only breaks ties,
// because the two sources spell it differently ("England" / "ENG") and several
// leagues share a name across countries ("Premier League", "Super League").
export async function bzzLeagueId(leagueName: string, country?: string): Promise<number | null> {
  if (!leagueName) return null;
  const all = await bzzLeagues();
  if (!all.length) return null;
  const sameCountry = (c: string) =>
    !country || !c || c.toLowerCase().startsWith(country.toLowerCase().slice(0, 3));
  let best: { id: number; score: number } | null = null;
  for (const l of all) {
    const s = matchScore(l.name, leagueName) + (sameCountry(l.country) ? 8 : 0);
    if (!best || s > best.score) best = { id: l.id, score: s };
  }
  // Same floor the day merge uses for club names — below it the hit is chance.
  return best && best.score >= 48 ? best.id : null;
}

// One league's table, in the shape the standings screen already renders. Field
// names are read defensively: this endpoint is shared across sports and the row
// keys differ between them.
export async function bzzTable(leagueName: string, country?: string): Promise<TableRowVM[]> {
  if (!USE_BZZ) return [];
  const id = await bzzLeagueId(leagueName, country);
  if (!id) return [];
  try {
    const d = await bzzGet<any>(`/api/v2/leagues/${id}/standings/`, 30 * 60_000);
    const rows: any[] = d?.grouped
      ? ([] as any[]).concat(...Object.values(d.standings || {}).map((g: any) => g?.rows || g || []))
      : (d?.standings || []);
    const num = (...v: any[]) => {
      for (const x of v) { const n = parseInt(String(x), 10); if (isFinite(n)) return n; }
      return 0;
    };
    return rows
      .map((r, i) => {
        const name = fixText(r?.team_name || r?.team?.name || r?.name || '');
        if (!name) return null;
        const gd = num(r?.goal_difference, r?.goals_diff, r?.gd,
          num(r?.goals_for, r?.goals_scored) - num(r?.goals_against, r?.goals_conceded));
        const form = String(r?.form || '').trim().slice(-5);
        return {
          pos: num(r?.position, r?.rank, i + 1),
          name,
          color: '#8C99AC',
          played: num(r?.played, r?.matches_played, r?.games_played),
          w: num(r?.wins, r?.won, r?.w),
          l: num(r?.losses, r?.lost, r?.l),
          gd: (gd > 0 ? '+' : '') + gd,
          pts: num(r?.points, r?.pts),
          zone: 'transparent',
          form: form ? form.split('').map((letter) => ({
            letter,
            color: letter === 'W' ? '#1F9D55' : letter === 'L' ? '#E63946' : '#8C99AC',
          })) : [],
          highlight: false,
          nav: { type: 'none' } as Nav,
          logo: r?.team_logo || r?.logo || r?.team?.logo || undefined,
        } as TableRowVM;
      })
      .filter(Boolean) as TableRowVM[];
  } catch {
    return [];
  }
}

// Form string for one club, matched fuzzily against the Bzzoiro table.
export function formFor(teamName: string, list: BzzForm[]): string {
  const i = bestMatch(teamName, list.map((x) => x.team));
  return i >= 0 ? list[i].form : '';
}

// Everything the ESPN match screen wants from this provider, in one call.
// Never throws — a failure just means the extra rows stay hidden.
export async function bzzSupplement(
  espnLeague: string, kickoff: Date | null, homeName: string, awayName: string
): Promise<BzzSupplement> {
  const empty: BzzSupplement = { coachHome: '', coachAway: '', form: [], assists: {} };
  if (!USE_BZZ || !BZZ_LEAGUE[espnLeague]) return empty;
  try {
    const [coaches, form, assists] = await Promise.all([
      kickoff ? bzzCoaches(espnLeague, kickoff, homeName, awayName) : Promise.resolve({ coachHome: '', coachAway: '' }),
      bzzForm(espnLeague),
      kickoff ? bzzAssists(espnLeague, kickoff, homeName, awayName) : Promise.resolve({}),
    ]);
    return { ...empty, ...coaches, form, assists };
  } catch {
    return empty;
  }
}

// "WWDLW" → the FormBadge shape the standings table renders.
export function formBadges(form: string, colors: { green: string; red: string; mute: string }) {
  return form.split('').map((letter) => ({
    letter,
    color: letter === 'W' ? colors.green : letter === 'L' ? colors.red : colors.mute,
  }));
}

// =============================================================================
// Fixtures ESPN doesn't carry
// =============================================================================
// ESPN's soccer catalogue misses several competitions entirely (Ekstraklasa,
// Parva Liga, K League, and a long tail of friendlies and second tiers). One
// unfiltered day query here returns every event across all 74 Bzzoiro leagues,
// which is far cheaper than adding ~30 more per-league ESPN requests.

export type BzzEventRow = {
  id: number; league_id: number; league_name?: string;
  home_team: string; away_team: string;
  home_score: number | null; away_score: number | null;
  event_date: string; status: string; current_minute: number | null; period?: string | null;
};

const LIVE_STATUS = /^(1st_half|2nd_half|halftime|extra_time|extra_time_halftime|penalties|live|paused|awaiting_extra_time|awaiting_penalties)$/;
const DONE_STATUS = /^(finished|finished_after_extra_time|finished_after_penalties|awarded)$/;

export async function bzzLeagueMeta(): Promise<Record<number, { name: string; country: string }>> {
  try {
    const d = await bzzGet<any>('/api/v2/leagues/?limit=200', 24 * 60 * 60_000);
    const out: Record<number, { name: string; country: string }> = {};
    for (const l of d?.results || []) out[l.id] = { name: fixText(l.name), country: fixText(l.country) };
    return out;
  } catch {
    return {};
  }
}

export async function bzzDayEvents(day: Date): Promise<BzzEventRow[]> {
  const d = ymdDash(day);
  try {
    const r = await bzzGet<any>(`/api/v2/events/?date_from=${d}&date_to=${d}&limit=500`, 60_000);
    return r?.results || [];
  } catch {
    return [];
  }
}

export async function bzzLiveEvents(): Promise<BzzEventRow[]> {
  try {
    const r = await bzzGet<any>('/api/v2/events/live/', 15_000);
    return (r?.events || []).filter((e: BzzEventRow) => LIVE_STATUS.test(e.status));
  } catch {
    return [];
  }
}

// Identity for de-duplicating against the ESPN feed.
export const pairKey = (home: string, away: string) => `${normTeam(home)}|${normTeam(away)}`;

function statusLabel(e: BzzEventRow): { live: boolean; label: string } {
  if (LIVE_STATUS.test(e.status)) {
    if (e.status === 'halftime') return { live: true, label: 'HT' };
    if (e.status === 'penalties') return { live: true, label: 'PENS' };
    return { live: true, label: e.current_minute != null ? `${e.current_minute}'` : 'LIVE' };
  }
  if (DONE_STATUS.test(e.status)) return { live: false, label: 'FT' };
  const d = new Date(e.event_date);
  // An unparseable date is not 00:00 and it is certainly not "NaN:NaN", which is
  // what getHours() on an Invalid Date renders into the time column. A feed that
  // filed no kick-off gets an empty label, which every status helper downstream
  // (started/finished/notStarted in data/day.ts) already reads as "unknown".
  if (!isFinite(d.getTime())) return { live: false, label: '' };
  return { live: false, label: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
}

const monogram = (s: string) =>
  (s || '?').replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || (s || '?').slice(0, 3).toUpperCase();

const SECTION_COLORS = ['#123B73', '#0E7C86', '#8E1B45', '#1D3A6E', '#6E1638', '#1F8C4D', '#B0332C', '#54318C'];
const colorFor = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return SECTION_COLORS[h % SECTION_COLORS.length]; };

export function bzzRow(e: BzzEventRow) {
  const s = statusLabel(e);
  const home = fixText(e.home_team), away = fixText(e.away_team);
  const sched = !s.live && !DONE_STATUS.test(e.status);
  return {
    nav: { type: 'match', id: `bzz:${e.id}` } as Nav,
    // The kick-off is what the day merge pairs rows on (data/day.ts): without it
    // a row cannot be matched against the other sources at all, and is kept as a
    // fixture of its own — which is how the same match ends up listed twice.
    kickoff: String(e.event_date || ''),
    timeLabel: s.label, live: s.live,
    homeName: home, homeColor: '#5B7290', homeShort: monogram(home),
    awayName: away, awayColor: '#5B7290', awayShort: monogram(away),
    homeScore: sched ? '–' : (e.home_score ?? '–'),
    awayScore: sched ? '–' : (e.away_score ?? '–'),
  };
}

// Group into Home sections, skipping anything ESPN already showed.
export async function bzzSections(events: BzzEventRow[], exclude: Set<string>) {
  const meta = await bzzLeagueMeta();
  const order: number[] = [];
  const byLeague: Record<number, BzzEventRow[]> = {};
  for (const e of events) {
    if (exclude.has(pairKey(e.home_team, e.away_team))) continue;
    if (!byLeague[e.league_id]) { byLeague[e.league_id] = []; order.push(e.league_id); }
    byLeague[e.league_id].push(e);
  }
  return order.map((id) => {
    const m = meta[id];
    const name = fixText(byLeague[id][0].league_name || m?.name || `League ${id}`);
    return {
      name, country: m?.country || '', mono: monogram(name), color: colorFor(name),
      nav: { type: 'none' } as Nav,
      // Behind all three of the ranked sources. data/day.ts lifts a section to
      // the rank its *name* earns once it recognises the competition, so this
      // only decides where a league none of them has heard of sorts.
      rank: 970,
      matches: byLeague[id].map(bzzRow),
    };
  }).filter((s) => s.matches.length);
}

// Bzzoiro's fixtures for a day, shaped for the Home merge. It was the one source
// in the app whose day feed was built and never used: its ~74 competitions were
// reachable from the detail screen and from the table join, but a league none of
// the other three indexed simply was not on the Home list. Lowest priority of the
// four, so it can only ever add a fixture the others did not have — see
// mergeSources() in data/day.ts for what a losing row is still allowed to give.
export async function bzzDaySections(day: Date): Promise<Sec[]> {
  if (!USE_BZZ) return [];
  try {
    return await bzzSections(await bzzDayEvents(day), new Set()) as unknown as Sec[];
  } catch {
    return [];
  }
}

// =============================================================================
// Match detail for a Bzzoiro-only fixture
// =============================================================================

export type BzzPlayer = {
  x: number; y: number; num: number; name: string; pos: string;
  rating: string; ratingBg: string; nav: Nav;
  goals: number; assists: number; subOff: boolean; subMin: number | null;
  // Filled from FotMob at render time — Bzzoiro carries neither (see data/fmb.ts).
  photo?: string; flag?: string; country?: string;
};
export type BzzBenchPlayer = {
  num: string; name: string; subOn: boolean; subMin: number | null;
  photo?: string; flag?: string; country?: string;
};
export type BzzStatRow = { label: string; homeVal: string; awayVal: string; homePct: number; awayPct: number };
export type BzzMatchView = {
  league: string; country: string;
  live: boolean; statusLabel: string; sched: boolean; progress: number; minute: number | null;
  home: { name: string; short: string; score: string };
  away: { name: string; short: string; score: string };
  homeScorers: string[]; awayScorers: string[];
  timeline: TimelineRow[];
  statGroups: { title: string; rows: BzzStatRow[] }[]; possHome: number; possAway: number; hasStats: boolean;
  formationHome: string; formationAway: string;
  homeLineup: BzzPlayer[]; awayLineup: BzzPlayer[];
  benchHome: BzzBenchPlayer[];
  benchAway: BzzBenchPlayer[];
  substitutions: { min: string; on: string; off: string; color: string; isHome: boolean }[];
  hasLineups: boolean;
  info: { label: string; value: string }[];
  kickoff: string;                      // ISO — used to join against FotMob
  coachHome: string; coachAway: string;
};

const HOME_COLOR = '#1D3A6E', AWAY_COLOR = '#8E1B45';

// Bzzoiro reports each stat under a raw key; pick the useful ones and label them.
const STAT_SPEC: { title: string; keys: [string, string][] }[] = [
  { title: 'Attacking', keys: [['total_shots', 'Total shots'], ['shots_on_target', 'Shots on target'], ['shots_off_target', 'Shots off target'], ['blocked_shots', 'Blocked shots'], ['big_chances', 'Big chances'], ['corner_kicks', 'Corners'], ['offsides', 'Offsides'], ['hit_woodwork', 'Hit woodwork'], ['xg', 'Expected goals']] },
  { title: 'Passing', keys: [['passes', 'Passes'], ['accurate_passes', 'Accurate passes'], ['crosses', 'Crosses'], ['long_balls', 'Long balls'], ['final_third_entries', 'Final third entries']] },
  { title: 'Duels & defending', keys: [['duels', 'Duels'], ['ground_duels', 'Ground duels'], ['aerial_duels', 'Aerial duels'], ['tackles', 'Tackles'], ['interceptions', 'Interceptions'], ['clearances', 'Clearances'], ['total_saves', 'Saves'], ['recoveries', 'Recoveries']] },
  { title: 'Discipline', keys: [['fouls', 'Fouls'], ['yellow_cards', 'Yellow cards'], ['red_cards', 'Red cards']] },
];

// Values arrive either as a plain number or as {value,total,pct}.
function statNum(v: any): { n: number; text: string } | null {
  if (v == null) return null;
  if (typeof v === 'number') return { n: v, text: String(Math.round(v * 100) / 100) };
  if (typeof v === 'object' && v.value != null) {
    return { n: Number(v.value) || 0, text: v.total != null ? `${v.value}/${v.total}` : String(v.value) };
  }
  return null;
}

function statsFrom(raw: any): { groups: { title: string; rows: BzzStatRow[] }[]; possHome: number; possAway: number } {
  const h = raw?.home || {}, a = raw?.away || {};
  const poss = Number(h.ball_possession);
  const possHome = isFinite(poss) && poss > 0 ? Math.round(poss) : 50;
  const groups = STAT_SPEC.map((g) => {
    const rows = g.keys.map(([k, label]) => {
      const hv = statNum(h[k]), av = statNum(a[k]);
      if (!hv && !av) return null;
      const tot = (hv?.n || 0) + (av?.n || 0);
      const hp = tot ? Math.round(((hv?.n || 0) / tot) * 100) : 50;
      return { label, homeVal: hv?.text ?? '0', awayVal: av?.text ?? '0', homePct: Math.max(hp, 5), awayPct: Math.max(100 - hp, 5) };
    }).filter(Boolean) as BzzStatRow[];
    return { title: g.title, rows };
  }).filter((g) => g.rows.length);
  return { groups, possHome, possAway: 100 - possHome };
}

// One scale for the whole app (data/rating.ts).
const ratingBg = ratingScale;

function cancelledGoalDetail(goalType: string, reason: string): string | undefined {
  const raw = `${goalType || ''} ${reason || ''}`.trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (!/cancel|disallow|disallowed|var/i.test(lower) || !/goal/i.test(lower)) return undefined;
  const detail = fixText(reason || raw.replace(/goal/i, '').replace(/\b(?:var|video assistant referee)\b/gi, '').replace(/\s+/g, ' ').trim());
  const label = /var/i.test(lower) ? 'Cancelled by VAR' : 'Goal disallowed';
  return detail ? `${label} · ${detail}` : label;
}

// incidents → the shared Timeline rows. Unlike ESPN, goals here carry the
// assisting player, so the assist line is populated.
function timelineFrom(incidents: any[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const ord = [...incidents].sort((x, y) => (x.minute || 0) - (y.minute || 0));
  let hg = 0, ag = 0, htDone = false;
  for (const i of ord) {
    const t = String(i.type || '');
    if (t === 'injuryTime') continue;
    if (t === 'period') {
      // "HT" divider only; the full-time marker is already in the header.
      if (/^HT$/i.test(String(i.text || '')) && !htDone) { rows.push({ kind: 'divider', label: 'Half time' }); htDone = true; }
      continue;
    }
    const isHome = !!i.is_home;
    const accent = isHome ? HOME_COLOR : AWAY_COLOR;
    const side = isHome ? 'home' : 'away';
    const minute = `${i.minute ?? 0}${i.added_time ? '+' + i.added_time : ''}'`;
    if (t === 'substitution') {
      const on = fixText(i.player_in), off = fixText(i.player_out);
      if (!on) continue;
      rows.push({ kind: 'event', isHome, minute, player: on, detail: off ? 'for ' + off : undefined, hasDetail: !!off, isGoal: false, eventType: 'sub', scoreAfter: '', assist: null, accent, side });
      continue;
    }
    const cancelledDetail = cancelledGoalDetail(String(i.goal_type || ''), String(i.reason || ''));
    if (cancelledDetail) {
      rows.push({
        kind: 'event', isHome, minute, player: fixText(i.player),
        detail: cancelledDetail, hasDetail: true, isGoal: false, eventType: 'goal-cancelled',
        scoreAfter: '', assist: null, accent, side,
      });
      continue;
    }
    if (t === 'goal') {
      const own = /own/i.test(String(i.goal_type || ''));
      if (isHome) hg++; else ag++;
      // The API already reports the running score; trust it when present.
      if (i.home_score != null) hg = i.home_score;
      if (i.away_score != null) ag = i.away_score;
      const assist = fixText(i.assist) || null;
      const pen = /penalty/i.test(String(i.goal_type || ''));
      rows.push({
        kind: 'event', isHome, minute, player: fixText(i.player),
        detail: own ? 'Own goal' : pen ? 'Penalty' : assist ? 'Assist · ' + assist : undefined,
        hasDetail: !!(own || pen || assist), isGoal: true, eventType: 'goal',
        scoreAfter: `${hg}-${ag}`, assist: own || pen ? null : assist, accent, side,
      });
      continue;
    }
    if (t === 'card') {
      const red = /red/i.test(String(i.card_type || ''));
      rows.push({ kind: 'event', isHome, minute, player: fixText(i.player), detail: fixText(i.reason) || undefined, hasDetail: !!i.reason, isGoal: false, eventType: red ? 'red' : 'yellow', scoreAfter: '', assist: null, accent, side });
    }
  }
  return rows;
}

function lineupFrom(
  side: any, isHome: boolean,
  perPlayer: Record<number, { rating: number; goals: number; assists: number }>,
  subs: { min: number; onId: number; offId: number }[],
  teamKey: string
) {
  const formation = String(side?.formation || '4-3-3');
  const placed = arrangeXI(
    (side?.players || []).slice(0, 11),
    (p: any) => ({ pos: String(p.position || ''), place: Number(p.jersey_number) || 99 }),
    formation, isHome
  );
  const xi: BzzPlayer[] = placed.map(({ player: p, x, y }, i: number) => {
    const st = perPlayer[p.id] || { rating: 0, goals: 0, assists: 0 };
    const off = subs.find((s) => s.offId === p.id);
    const name = fixText(p.short_name || p.name);
    return {
      x, y, num: Number(p.jersey_number) || i + 1, name, pos: String(p.position || ''),
      rating: st.rating ? st.rating.toFixed(1) : '–', ratingBg: ratingBg(st.rating || 0),
      nav: { type: 'player', name, teamId: teamKey, num: Number(p.jersey_number) || null, pos: String(p.position || ''), country: fixText(p.country || p.nationality || '') } as Nav,
      goals: st.goals, assists: st.assists, subOff: !!off, subMin: off ? off.min : null,
    };
  });
  const bench = (side?.substitutes || []).map((p: any) => {
    const on = subs.find((s) => s.onId === p.id);
    return { num: String(p.jersey_number || ''), name: fixText(p.short_name || p.name), subOn: !!on, subMin: on ? on.min : null };
  });
  return { formation, xi, bench };
}

// The cheap per-fixture read, the same shape espnPulse()/fmbPulse() return.
//
// Bzzoiro is the fourth source in the Home union and owns competitions the other
// three never index, so a followed team playing in one of them had nothing
// watching it: data/starwatch.ts could not address a `bzz:` row at all and its
// goals, kick-off and full time all went unannounced. The single-event resource
// is the one to poll rather than the live list, because a fixture only appears in
// the live list while it is running — and "was not live, now is" and "was live,
// now is not" are exactly the two transitions the alerts are read off.
export async function bzzPulse(
  eventId: string,
  ttl = 4_000
): Promise<{ score: string; minute: number | null; live: boolean; label: string } | null> {
  try {
    const ev = await bzzGet<any>(`/api/v2/events/${eventId}/`, ttl);
    if (!ev?.id) return null;
    const s = statusLabel(ev);
    return {
      score: `${ev.home_score ?? ''}-${ev.away_score ?? ''}`,
      minute: s.live ? ev.current_minute ?? null : null,
      live: s.live,
      label: s.label,
    };
  } catch {
    return null;
  }
}

// Full detail for one Bzzoiro event. Each sub-resource is optional — a match
// with no lineups still renders its score and timeline.
export async function bzzMatch(eventId: string): Promise<BzzMatchView> {
  const [ev, meta, inc, lineups, stats, pstats] = await Promise.all([
    bzzGet<any>(`/api/v2/events/${eventId}/`, 15_000).catch(() => null),
    bzzLeagueMeta(),
    bzzGet<any>(`/api/v2/events/${eventId}/incidents/`, 15_000).catch(() => null),
    bzzGet<any>(`/api/v2/events/${eventId}/lineups/`, 5 * 60_000).catch(() => null),
    bzzGet<any>(`/api/v2/events/${eventId}/stats/`, 20_000).catch(() => null),
    bzzGet<any>(`/api/v2/events/${eventId}/player-stats/`, 60_000).catch(() => null),
  ]);
  if (!ev) throw new Error('event not found');

  // The event carries manager ids, not names — one cached lookup each.
  const [coachHome, coachAway] = await Promise.all([
    managerName(ev.home_coach_id), managerName(ev.away_coach_id),
  ]);

  const s = statusLabel(ev);
  const sched = !s.live && !DONE_STATUS.test(ev.status);
  const home = fixText(ev.home_team), away = fixText(ev.away_team);
  const lm = meta[ev.league_id];

  const incidents: any[] = inc?.incidents || [];
  const timeline = timelineFrom(incidents);
  const scorers = (isHome: boolean) =>
    timeline.filter((r): r is Extract<TimelineRow, { kind: 'event' }> => r.kind === 'event' && r.isGoal && r.isHome === isHome)
      .map((r) => `${r.player} ${r.minute}`);

  // Real per-player ratings — Bzzoiro publishes them, ESPN does not.
  const perPlayer: Record<number, { rating: number; goals: number; assists: number }> = {};
  for (const p of pstats?.player_stats || []) {
    perPlayer[p.player_id] = { rating: Number(p.rating) || 0, goals: Number(p.goals) || 0, assists: Number(p.goal_assist) || 0 };
  }
  const subs = incidents.filter((i) => i.type === 'substitution')
    .map((i) => ({ min: i.minute || 0, onId: i.player_in_id, offId: i.player_out_id, isHome: !!i.is_home }));

  const hl = lineups?.lineups?.home ? lineupFrom(lineups.lineups.home, true, perPlayer, subs, home) : null;
  const al = lineups?.lineups?.away ? lineupFrom(lineups.lineups.away, false, perPlayer, subs, away) : null;

  const st = statsFrom(stats?.stats);
  const minute = s.live ? ev.current_minute ?? null : null;
  const progress = DONE_STATUS.test(ev.status) ? 100 : sched ? 0 : Math.min(100, Math.round(((minute || 0) / 90) * 100));

  const info: { label: string; value: string }[] = [];
  // toLocaleString() on an unparseable date renders the literal string
  // "Invalid Date" into the Match info card. A truthy event_date is not a valid
  // one, so the row is only added once it parses.
  const evAt = ev.event_date ? new Date(ev.event_date) : null;
  if (evAt && isFinite(evAt.getTime())) info.push({ label: 'Kick-off', value: kickoffText(evAt) });
  if (lm) info.push({ label: 'Competition', value: `${lm.name} · ${lm.country}` });
  if (ev.round_name || ev.round_number) info.push({ label: 'Round', value: fixText(ev.round_name) || `Round ${ev.round_number}` });
  if (ev.attendance) info.push({ label: 'Attendance', value: String(ev.attendance).replace(/\B(?=(\d{3})+(?!\d))/g, ',') });
  if (ev.home_score_ht != null && ev.away_score_ht != null && !sched) {
    info.push({ label: 'Half time', value: `${ev.home_score_ht} – ${ev.away_score_ht}` });
  }

  return {
    league: lm?.name || fixText(ev.league_name) || 'Football', country: lm?.country || '',
    live: s.live, statusLabel: s.label, sched, progress, minute,
    home: { name: home, short: monogram(home), score: sched ? '–' : String(ev.home_score ?? 0) },
    away: { name: away, short: monogram(away), score: sched ? '–' : String(ev.away_score ?? 0) },
    homeScorers: scorers(true), awayScorers: scorers(false),
    timeline,
    statGroups: st.groups, possHome: st.possHome, possAway: st.possAway, hasStats: st.groups.length > 0,
    formationHome: hl?.formation || '', formationAway: al?.formation || '',
    homeLineup: hl?.xi || [], awayLineup: al?.xi || [],
    benchHome: hl?.bench || [], benchAway: al?.bench || [],
    substitutions: subs.map((x) => ({
      min: String(x.min),
      on: fixText(incidents.find((i) => i.player_in_id === x.onId)?.player_in || ''),
      off: fixText(incidents.find((i) => i.player_out_id === x.offId)?.player_out || ''),
      color: x.isHome ? HOME_COLOR : AWAY_COLOR,
      isHome: x.isHome,
    })),
    hasLineups: !!(hl && hl.xi.length),
    info,
    kickoff: ev.event_date || '',
    coachHome, coachAway,
  };
}

export type SideRatings = { num: string; name: string; rating: number }[];

/**
 * Published match ratings for a fixture another source is drawing, substitutes
 * included — ESPN has none of its own. Empty when Bzzoiro does not carry it.
 */
export async function bzzRatings(espnLeague: string, kickoff: Date, homeName: string, awayName: string): Promise<{ home: SideRatings; away: SideRatings }> {
  const none = { home: [], away: [] };
  try {
    const ev = await findEvent(espnLeague, kickoff, homeName, awayName);
    if (!ev) return none;
    const [stats, sheet] = await Promise.all([
      bzzGet<any>(`/api/v2/events/${ev.id}/player-stats/`, 60_000),
      bzzGet<any>(`/api/v2/events/${ev.id}/lineups/`, 60_000),
    ]);
    const by = new Map<number, number>();
    for (const p of stats?.player_stats || []) if (Number(p.rating) > 0) by.set(p.player_id, Number(p.rating));
    const side = (x: any): SideRatings => [...(x?.players || []), ...(x?.substitutes || [])]
      .filter((p: any) => by.has(p.id))
      .map((p: any) => ({ num: String(p.jersey_number || ''), name: fixText(p.name || p.short_name || ''), rating: by.get(p.id)! }));
    return { home: side(sheet?.lineups?.home), away: side(sheet?.lineups?.away) };
  } catch {
    return none;
  }
}

export type AddedTime = { first: number | null; second: number | null };

/**
 * The added time the fourth official held up, per half — "+5" at 90'.
 *
 * Bzzoiro is the one source here that publishes the board itself, as an
 * `injuryTime` incident ({ type: 'injuryTime', length: 5, minute: 90 }). ESPN's
 * "90'+2'" and FotMob's running clock only say how far into it the match has
 * gone, which is why the header used to show "+1" first and creep upwards.
 *
 * The fixture is found the way the assists are, through the league mapping, and
 * failing that among Bzzoiro's live events by club names and kick-off.
 */
export async function bzzAddedTime(espnLeague: string, kickoff: Date | null, homeName: string, awayName: string): Promise<AddedTime> {
  const none: AddedTime = { first: null, second: null };
  try {
    let id: number | null = null;
    if (kickoff && espnLeague) id = (await findEvent(espnLeague, kickoff, homeName, awayName).catch(() => null))?.id ?? null;
    if (!id) {
      let best = 0;
      for (const e of await bzzLiveEvents()) {
        const s = pairScore(homeName, awayName, e.home_team, e.away_team, minutesApart(kickoff, e.event_date));
        if (s > best) { best = s; id = e.id; }
      }
    }
    if (!id) return none;
    const inc = await bzzGet<any>(`/api/v2/events/${id}/incidents/`, 15_000);
    const out = { ...none };
    for (const i of inc?.incidents || []) {
      const len = Number(i?.length), at = Number(i?.minute);
      if (i?.type !== 'injuryTime' || !(len > 0)) continue;
      // Extra time's own boards (105', 120') are left out: the header only
      // speaks for the two halves.
      if (at <= 45) out.first = len;
      else if (at <= 90) out.second = len;
    }
    return out;
  } catch {
    return none;
  }
}

// Assists for an ESPN fixture. ESPN's keyEvents usually list only the scorer,
// so goals show no assist; Bzzoiro records it. Keyed by "minute|home".
export async function bzzAssists(espnLeague: string, kickoff: Date, homeName: string, awayName: string): Promise<Record<string, string>> {
  try {
    const ev = await findEvent(espnLeague, kickoff, homeName, awayName);
    if (!ev) return {};
    const inc = await bzzGet<any>(`/api/v2/events/${ev.id}/incidents/`, 60_000);
    const out: Record<string, string> = {};
    for (const i of inc?.incidents || []) {
      if (i.type === 'goal' && i.assist) out[`${i.minute}|${i.is_home ? 'h' : 'a'}`] = fixText(i.assist);
    }
    return out;
  } catch {
    return {};
  }
}
