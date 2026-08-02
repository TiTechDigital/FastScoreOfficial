// Competition identity and importance, shared by the merge and the Home list.
//
// Two jobs:
//
//   sameLeagueName — is this the same competition under two providers' spellings?
//     ESPN says "English Premier League", FotMob says "Premier League".
//
//   leagueRank — how far up the day's list does it belong? ESPN publishes a
//     ranked competition table (data/espnLeagues.ts, ranks 0-46 for the leagues
//     people actually open), but only ESPN's own sections were ever getting it:
//     FotMob's sections were pinned at 950 and Flashscore's at 960 whatever
//     competition they were. So a league ESPN does not index — or one whose
//     fixture list that day came from another source — sank to the bottom of a
//     250-section list regardless of what it was. Matching on the name instead of
//     the provider gives every section the same ranking.

import { ESPN_LEAGUE_BY_ID } from './espnLeagues';

// ---- name identity -----------------------------------------------------------
//
// Neither name is a prefix of the other in every case, so a containment test is
// the pragmatic join — but on whole words, not characters: "I Liga" is a
// substring of "III Liga - Group I" and they are four divisions apart. A miss
// only costs a duplicate section header; a false hit files matches under the
// wrong competition.
const normLeague = (s: string) =>
  String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const runOfWords = (hay: string[], needle: string[]) => {
  if (!needle.length || needle.length > hay.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (needle.every((w, j) => hay[i + j] === w)) return true;
  }
  return false;
};

// The words that turn one competition's name into a different competition:
// "MLS" and "MLS Next Pro" are two leagues, "Premier League" and "English
// Premier League" are one.
const TIER = /^(ii|iii|iv|b|c|2|3|next|reserve|reserves|youth|u\d{2}|women|womens|w|amateur|regional|division)$/;

export const sameLeagueName = (a: string, b: string) => {
  const x = normLeague(a).split(' ').filter(Boolean);
  const y = normLeague(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return false;
  if (!runOfWords(x, y) && !runOfWords(y, x)) return false;
  const [shortName, longName] = x.length <= y.length ? [x, y] : [y, x];
  const inShort = new Set(shortName);
  return !longName.some((w) => !inShort.has(w) && TIER.test(w));
};

// ---- importance --------------------------------------------------------------

/** Anything the table does not rank. Sorted by name behind everything it does. */
export const UNRANKED = 900;

// Only the curated head of ESPN's table is worth matching against — the tail is
// all 900 anyway, and every name compared is 47 comparisons a section.
const RANKED = [...ESPN_LEAGUE_BY_ID.values()].filter((m) => m.rank < UNRANKED);

// A competition above any one country. The three sources file these differently —
// ESPN says "Europe" for the Champions League, FotMob says "International" — so
// they are compared as a class rather than by name.
const INTL = /^(world|international|intl|europe|africa|asia|oceania|south america|north america|caribbean|arab world|uefa|conmebol|concacaf|afc|caf|ofc|fifa)$/;

const sameCountry = (a: string, b: string) => {
  const x = normLeague(a), y = normLeague(b);
  return x === y || (INTL.test(x) && INTL.test(y));
};

// The handful of competitions whose provider spelling shares no run of words with
// ESPN's, so the containment test above can never join them: "Copa Libertadores"
// against "CONMEBOL Libertadores", "Liga MX" against "Mexican Liga BBVA MX",
// "Jupiler Pro League" against "Belgian Pro League". Each carries the rank of the
// table entry it is the same competition as, and the country it must be in — a
// second-tier "Serie A" somewhere else does not get Brazil's place.
const ALIASES: { re: RegExp; country?: string; rank: number }[] = [
  { re: /\blibertadores\b/i, rank: 14 },
  { re: /\bsudamericana\b/i, rank: 15 },
  { re: /\bliga\s*mx\b/i, country: 'Mexico', rank: 39 },
  // `.` not `\w` for the ü — JS `\w` is ASCII-only and "Süper Lig" is how every
  // source but ESPN spells it.
  { re: /\bs.?per\s*lig\b/i, country: 'Turkey', rank: 19 },
  { re: /\bjupiler\b|\bpro league\b/i, country: 'Belgium', rank: 18 },
  { re: /\bsuper\s*league\b/i, country: 'Greece', rank: 21 },
  { re: /\bprimeira liga\b|\bliga portugal\b/i, country: 'Portugal', rank: 17 },
  { re: /\bbrasileir\w*\b/i, country: 'Brazil', rank: 40 },
  { re: /\bliga profesional\b|\bprimera divisi\w*\b/i, country: 'Argentina', rank: 41 },
  { re: /\bj1?[. ]?league\b/i, country: 'Japan', rank: 42 },
  { re: /\bmajor league soccer\b/i, country: 'USA', rank: 38 },
  { re: /\ba[- ]?league men\b/i, country: 'Australia', rank: 45 },
  { re: /\bdfb[- ]?pokal\b/i, country: 'Germany', rank: 36 },
  { re: /\bcarabao\b|\befl cup\b/i, country: 'England', rank: 33 },
];

const rankCache = new Map<string, number>();

/**
 * Where this competition belongs in the day's list — 0 is the top, UNRANKED the
 * unremarkable rest.
 *
 * The name alone is not enough, because ESPN spells most of its entries with the
 * country in front — "Danish Superliga", "Italian Serie B" — and every other
 * source drops it. So "Superliga" from Romania matched Denmark's entry and
 * "Serie B" from Ecuador matched Italy's, and both were promoted into the top
 * thirty of the list. A name that is only *contained* in a table entry has to
 * agree on the country as well; a name that matches one outright does not, since
 * "Coppa Italia" and "MLS" are already unambiguous.
 */
export function leagueRank(name: string, country = ''): number {
  const key = `${name}|${country}`;
  const hit = rankCache.get(key);
  if (hit !== undefined) return hit;

  const norm = normLeague(name);
  const hits = RANKED.filter((m) => sameLeagueName(m.name, name)).filter(
    (m) => normLeague(m.name) === norm || !country || sameCountry(m.country, country)
  );
  let rank = hits.reduce((n, m) => Math.min(n, m.rank), UNRANKED);
  for (const a of ALIASES) {
    if (a.rank >= rank || !a.re.test(name)) continue;
    if (a.country && country && !sameCountry(a.country, country)) continue;
    rank = a.rank;
  }
  rankCache.set(key, rank);
  return rank;
}
