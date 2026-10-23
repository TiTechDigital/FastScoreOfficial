// The feed, read as teams rather than as a list of competitions.
//
// Following a team has to start somewhere, and the app has no team directory:
// the four sources index clubs by four different id spaces and none of them
// publishes a searchable roster cheaply. What it does have is the day's union,
// already built and already in memory (data/day.ts's feed cache, kept warm by
// data/warm.ts) — around a thousand fixtures, which is two thousand club names
// with their crests attached.
//
// So the Favourites page's team search runs off that, and so does the watcher
// that decides which fixtures a followed team has today. Nothing here fetches;
// it only reads what the Home list has already paid for.

import { cachedFeed, feedKey, LIVE_KEY } from './day';
import { normTeam } from './bzz';
import { continentOf, countryKey, isContinent, sameFootballPlace } from './geo';
import { leagueRank, UNRANKED } from './leagues';
import { parseTeamQuery, rowTier, type Tier } from './tier';
import type { Sec } from './espn';

export type FeedRow = Sec['matches'][number];

/**
 * A row with the country of the competition it sits in.
 *
 * Rows do not carry it — a fixture only knows its two clubs — but a club's name
 * is not unique across countries, and telling "FC Barcelona" from "Barcelona SC"
 * is the whole reason follows are qualified (data/follows.ts). The section knows,
 * so it is carried down with the row.
 */
export type FeedEntry = { row: FeedRow; country: string; league: string };

const dayAt = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d;
};

// Yesterday for a match that kicked off before midnight and is still running,
// tomorrow because a followed team's next fixture is worth showing before it is
// worth watching. LIVE last — it is a filtered copy of the same rows, so it only
// ever contributes what the day feeds have not been rebuilt with yet.
const KEYS = () => [feedKey(dayAt(0)), feedKey(dayAt(-1)), feedKey(dayAt(1)), LIVE_KEY];

/** Every row the cached unions hold, deduped by nav id, with its country. */
export function feedEntries(): FeedEntry[] {
  const out: FeedEntry[] = [];
  const seen = new Set<string>();
  for (const key of KEYS()) {
    for (const sec of cachedFeed(key)?.sections || []) {
      const country = String((sec as any)?.country || '');
      // The competition's name travels with the row because it is what says
      // which squad a fixture is between when the club names do not — plenty of
      // feeds list the women's Barcelona as plain "Barcelona" (data/tier.ts).
      const league = String((sec as any)?.name || '');
      for (const row of sec.matches) {
        const id = (row as any)?.nav?.id;
        if (!id || seen.has(String(id))) continue;
        seen.add(String(id));
        out.push({ row, country, league });
      }
    }
  }
  return out;
}

/** Every row the cached unions hold, deduped by nav id. */
export function feedRows(): FeedRow[] {
  return feedEntries().map((e) => e.row);
}

const kickoffOf = (row: FeedRow) => Date.parse((row as any).kickoff) || 0;

/**
 * A club as followed: the name as a feed spells it, the country it plays in, and
 * which squad it is. All three are needed to name one club — the men's and the
 * women's Barcelona share a name and a country, and a follow of one must never
 * pick up the other's fixtures.
 */
export type TeamRef = { name: string; country?: string; tier?: Tier; crest?: string };

/**
 * Rows involving any of these clubs, in kick-off order.
 *
 * The name has to match and the country has to be compatible — the same nation,
 * or a continental competition that nation plays in (data/geo.ts). A follow with
 * no country recorded matches on the name alone, which is what every follow made
 * before the qualifier existed does.
 */
export function rowsForTeams(teams: TeamRef[]): FeedRow[] {
  if (!teams.length) return [];
  const wanted = new Map<string, { country: string; tier: Tier; crest?: string }[]>();
  for (const t of teams) {
    const k = normTeam(t.name);
    if (!k) continue;
    const list = wanted.get(k) || [];
    // A follow stored before squads were told apart carries no tier. It means
    // the men's side, which is the only thing it could have been chosen from.
    list.push({ country: String(t.country || ''), tier: t.tier || 'senior', crest: t.crest });
    wanted.set(k, list);
  }
  const hit = (name: any, country: string, league: string, crest?: string) => {
    const refs = wanted.get(normTeam(String(name || '')));
    if (!refs) return false;
    const tier = rowTier(String(name || ''), league);
    // A qualified follow has to agree with the competition this fixture is in.
    // The squad always has to agree — there is no such thing as a follow that
    // means both.
    //
    // An unqualified follow ("") is one stored before the country was kept, and
    // it used to match every country there is — which is exactly how a follow of
    // FC Barcelona picked up Barcelona SC of Ecuador. It cannot simply be made
    // strict (there is no country to be strict about, and dropping it would take
    // a followed club's fixtures away), so the crest decides: the badge was saved
    // with the follow, and two clubs sharing a name do not share a badge. Only
    // when the club is genuinely ambiguous on today's feed — a name in more than
    // one nation — is the crest required. A unique name still matches as it did.
    return refs.some((r) => {
      if (r.tier !== tier) return false;
      if (r.country) return sameFootballPlace(r.country, country);
      if (!ambiguous.has(`${normTeam(String(name || ''))}|${tier}`)) return true;
      // Only when both badges are actually known can they separate two clubs.
      // With either missing there is nothing to judge on, and the rule this file
      // works to is that a followed club losing its fixtures is the worse
      // failure — so it stays permissive, exactly as it behaved before.
      if (!r.crest || !crest) return true;
      return r.crest === crest;
    });
  };
  const entries = feedEntries();
  // Which club names are played by more than one nation's club today. Only these
  // need a crest to resolve an unqualified follow; every other name is unique and
  // keeps matching on the name alone.
  const nations = new Map<string, Set<string>>();
  for (const e of entries) {
    for (const side of ['homeName', 'awayName'] as const) {
      const n = normTeam(String((e.row as any)[side] || ''));
      if (!n || !wanted.has(n)) continue;
      const ck = countryKey(e.country);
      if (!ck || isContinent(ck)) continue;
      const id = `${n}|${rowTier(String((e.row as any)[side] || ''), e.league)}`;
      const set = nations.get(id) || new Set<string>();
      set.add(ck);
      nations.set(id, set);
    }
  }
  const ambiguous = new Set([...nations].filter(([, v]) => v.size > 1).map(([k]) => k));

  return entries
    .filter((e) => hit((e.row as any).homeName, e.country, e.league, crestUrl((e.row as any).homeLogo))
      || hit((e.row as any).awayName, e.country, e.league, crestUrl((e.row as any).awayLogo)))
    .map((e) => e.row)
    .sort((a, b) => kickoffOf(a) - kickoffOf(b));
}

/** Rows by nav id — how the Favourites page draws a starred match properly. */
export function rowsById(ids: Set<string>): Map<string, FeedRow> {
  const out = new Map<string, FeedRow>();
  if (!ids.size) return out;
  for (const row of feedRows()) {
    const id = String((row as any).nav?.id || '');
    if (ids.has(id)) out.set(id, row);
  }
  return out;
}

export type TeamHit = { name: string; key: string; country: string; crest?: string; tier: Tier };

const crestUrl = (logo: any): string | undefined =>
  typeof logo === 'string' ? logo : logo?.uri || undefined;

/**
 * Clubs on the feed whose name matches `q`. One entry per club however many
 * fixtures it appears in, and the spelling kept is the first one seen that
 * carried a crest — the four sources disagree about punctuation and only some of
 * them publish a badge.
 */
export function searchFeedTeams(q: string, limit = 24): TeamHit[] {
  // "barcelona w" is "barcelona", with the women's side wanted — the marker is
  // not part of any club's name, and matching it as one found nothing whenever
  // the feed left the marker to the competition instead (data/tier.ts). Here it
  // only decides what leads the list.
  const { name: bare, tier: wanted } = parseTeamQuery(q);
  const needle = normTeam(bare);
  if (needle.length < 2) return [];
  const hits = new Map<string, TeamHit>();
  // How importantly ranked each hit's competition is (data/leagues.ts) — a real
  // prominence signal, kept alongside `hits` rather than folded into TeamHit
  // itself since it is only ever used to order this one list. A club seen in
  // more than one competition keeps the best (lowest) rank of any of them.
  const compRank = new Map<string, number>();
  const add = (name: any, logo: any, country: string, league: string) => {
    if (typeof name !== 'string' || !name) return;
    const key = normTeam(name);
    if (!key || !key.includes(needle)) return;
    // Keyed on the club, its nation and its squad, not on the name alone:
    // "Barcelona" is two clubs in Spain before the women's side is counted, and
    // one row for all of them followed all of them.
    //
    // A continental competition names a continent rather than a nation, and that
    // used to be blanked here. It cannot be: an empty country on a follow means
    // "any country" (rowsForTeams below), so following Barcelona off a Champions
    // League row subscribed to Barcelona SC of Ecuador as well. The continent is
    // kept — it is a real qualifier, matching Spain and rejecting Ecuador — and
    // the duplicate entry the blanking was there to avoid is folded away after
    // the scan instead, where the domestic row is actually known about.
    const ck = countryKey(country);
    const tier = rowTier(name, league);
    const id = `${key}|${ck}|${tier}`;
    const r = leagueRank(league, country);
    const bestSoFar = compRank.get(id);
    if (bestSoFar === undefined || r < bestSoFar) compRank.set(id, r);
    const had = hits.get(id);
    if (had) {
      if (!had.crest) had.crest = crestUrl(logo);
      return;
    }
    hits.set(id, { name, key: id, country, crest: crestUrl(logo), tier });
  };
  for (const e of feedEntries()) {
    add((e.row as any).homeName, (e.row as any).homeLogo, e.country, e.league);
    add((e.row as any).awayName, (e.row as any).awayLogo, e.country, e.league);
  }
  // Fold each continental entry into the domestic one it belongs to, so a club
  // playing in both its league and a continental competition is one row rather
  // than two. Only when exactly one domestic club of that name and squad sits on
  // the right continent: if two do, there is nothing here that says which, and a
  // wrong merge would hand a follow the other club's fixtures — the whole bug
  // this file is guarding against. Unmergeable entries keep their continent,
  // which still beats the blank they used to carry.
  const domestic = [...hits.values()].filter((h) => !isContinent(countryKey(h.country)));
  for (const [id, h] of [...hits]) {
    const ck = countryKey(h.country);
    if (!isContinent(ck)) continue;
    const key = id.split('|')[0];
    const sameClub = domestic.filter(
      (d) => d.key.split('|')[0] === key && d.tier === h.tier && continentOf(countryKey(d.country)) === continentOf(ck)
    );
    if (sameClub.length !== 1) continue;
    if (!sameClub[0].crest) sameClub[0].crest = h.crest;
    hits.delete(id);
  }

  const rank: Record<Tier, number> = { senior: 0, women: 1, youth: 2, reserve: 3 };
  const sorted = [...hits.values()]
    // The squad asked for leads, then a name that starts with what was typed —
    // "Man" should reach Manchester City before it reaches Bayern Munich.
    .sort((a, b) => {
      const at = a.tier === wanted ? -1 : rank[a.tier];
      const bt = b.tier === wanted ? -1 : rank[b.tier];
      const ap = a.key.startsWith(needle) ? 0 : 1;
      const bp = b.key.startsWith(needle) ? 0 : 1;
      // Two same-named clubs used to fall through to alphabetical order here,
      // which is how "Barcelona SC" (Ecuador) ended up ahead of "FC Barcelona"
      // — nothing about it was about which club anyone actually meant, only
      // that "B" sorts before "F". Competition importance is a real signal for
      // that instead: the club playing in the bigger league sorts first.
      const ar = compRank.get(a.key) ?? UNRANKED;
      const br = compRank.get(b.key) ?? UNRANKED;
      return at - bt || ap - bp || ar - br || a.key.length - b.key.length || a.name.localeCompare(b.name);
    });

  // Every squad the name matches is listed. Hiding the others behind the right
  // query was worse than the crowding it fixed: a women's side the feed spells
  // exactly like the men's has no marker anyone could type, so it could not be
  // reached at all. Ordering and the tag on each row do the separating instead —
  // the squad asked for is at the top, and no row is mistakable for another.
  return sorted.slice(0, limit);
}

/**
 * Clubs worth putting in front of someone who has not typed anything yet.
 *
 * Not a hardcoded list: the Home union is already ordered by competition
 * importance and then kick-off (data/day.ts sorts it before handing it over), so
 * the clubs at the top of it are the ones playing in the biggest competitions
 * today. That makes "popular" mean *actually on today*, which is what a search
 * screen opened at 3pm on a Saturday should be offering.
 *
 * Empty until the union has been fetched, which the warmer does at launch
 * (data/warm.ts) — the caller retries rather than showing a placeholder.
 */
export function popularTeams(limit = 8): TeamHit[] {
  const hits = new Map<string, TeamHit>();
  for (const e of feedEntries()) {
    const r = e.row as any;
    for (const side of ['home', 'away'] as const) {
      const name = String(r[`${side}Name`] || '');
      const key = normTeam(name);
      if (!name || !key || hits.has(key)) continue;
      const ck = countryKey(e.country);
      // Suggestions are unasked-for, so they are first teams only — nobody
      // opening this screen meant to be offered a U19 side (data/tier.ts).
      if (rowTier(name, e.league) !== 'senior') continue;
      // The continent is kept here too — a suggestion is followed with one tap,
      // and a blank country is the thing that made that follow ambiguous.
      hits.set(key, {
        name,
        key: `${key}|${ck}|senior`,
        country: e.country,
        crest: crestUrl(r[`${side}Logo`]),
        tier: 'senior',
      });
      if (hits.size >= limit) return [...hits.values()];
    }
  }
  return [...hits.values()];
}

/** The crest the feed has for a followed team, when it has one. */
export function crestForTeam(name: string, country?: string, tier?: Tier): string | undefined {
  const key = normTeam(name);
  if (!key) return undefined;
  for (const e of feedEntries()) {
    const r = e.row as any;
    const ok = (n: any) =>
      normTeam(String(n || '')) === key
      && (!country || sameFootballPlace(country, e.country))
      && (!tier || rowTier(String(n || ''), e.league) === tier);
    if (ok(r.homeName)) { const c = crestUrl(r.homeLogo); if (c) return c; }
    if (ok(r.awayName)) { const c = crestUrl(r.awayLogo); if (c) return c; }
  }
  return undefined;
}
