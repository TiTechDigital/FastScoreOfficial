// The clubs offered before anyone types: the famous ones, in order.
//
// The follow step used to offer whoever happened to be playing today, read off
// the day's union (popularTeams in data/teamfeed.ts). That is still right for
// the Search tab — at 3pm on a Saturday "popular" honestly means "on right
// now" — but it is wrong for the second screen of a sign-up. It made the list
// depend on the day: open the app on a Tuesday in June and the first thing the
// app ever asks you is whether you would like to follow a team in the Norwegian
// second tier. And it depended on a fetch that had not finished, so the list was
// often empty for the first second or two of the screen's life.
//
// So the list is a curated one, resolved to FotMob ids at build time by
// scripts/gen-famous-teams.js and shipped as data/famous.json. It costs no
// request, cannot be empty, and does not change with the calendar. It is not
// meant to be complete — search covers the rest of football, which is the whole
// division of labour here: this list only has to make search unnecessary for
// most people.
//
// The one thing it borrows from the feed is spelling. A follow is matched to
// fixtures by comparing normalised names (data/teamfeed.ts), so when a club is
// playing within the day's union, that union's spelling of it is the one worth
// storing — along with the crest and country the fixtures themselves carry.
// FotMob's spelling is the fallback, which is also what a directory search
// result stores, so the two paths agree about a club rather than inventing two
// ways to name it.

import baked from './famous.json';
import { normTeam } from './bzz';
import { CCODE, fmbTeamLogo } from './fmb';
import { countryKey, isContinent } from './geo';
import { feedEntries, type TeamHit } from './teamfeed';
import { rowTier } from './tier';

type Baked = { id: string; name: string; ccode: string };

const LIST = baked as Baked[];

// Same shape as the key searchFeedTeams and searchClubs build, because a star
// filled by following from this list has to read as filled when the same club is
// found by searching.
const keyOf = (name: string, country: string, tier = 'senior') =>
  `${normTeam(name)}|${countryKey(country)}|${tier}`;

/**
 * Every senior side in the day's union, by normalised name + country.
 *
 * One pass over the union rather than a search per club: the union is a couple
 * of thousand fixtures and this list is fifty-odd clubs, so searching it per
 * club would be fifty passes to answer one question.
 *
 * Keyed by name alone this collides two clubs that share a name across
 * countries — Barcelona (Spain) and Barcelona SC (Ecuador) both normalise to
 * "barcelona" — so whichever one the union happened to list first would win
 * and silently overwrite the other's spelling, crest and country. The country
 * is folded into the key so the two never merge.
 */
function feedIndex(): Map<string, { name: string; country: string; crest?: string }> {
  const out = new Map<string, { name: string; country: string; crest?: string }>();
  for (const e of feedEntries()) {
    const r = e.row as any;
    for (const side of ['home', 'away'] as const) {
      const name = String(r[`${side}Name`] || '');
      const nk = normTeam(name);
      if (!name || !nk) continue;
      // Suggestions are unasked-for, so they are first teams only — nobody
      // opening this screen meant to be offered a reserve side (data/tier.ts).
      if (rowTier(name, e.league) !== 'senior') continue;
      const logo = r[`${side}Logo`];
      const crest = typeof logo === 'string' ? logo : logo?.uri || undefined;
      // A continental competition contributes no nation: it is the same club as
      // its league fixtures and must not be qualified differently.
      const ck = countryKey(e.country);
      const country = isContinent(ck) ? '' : e.country;
      const key = `${nk}|${countryKey(country)}`;
      const had = out.get(key);
      if (had) {
        // The four sources disagree about punctuation and only some publish a
        // badge, so the first spelling wins and the first crest fills in.
        if (!had.crest && crest) had.crest = crest;
        if (!had.country && country) had.country = country;
        continue;
      }
      out.set(key, { name, country, crest });
    }
  }
  return out;
}

/**
 * The famous clubs, in the curated order.
 *
 * Answers without a network call and without the day's union; when the union has
 * arrived it supplies the spelling, crest and country for whichever of these
 * clubs are playing.
 *
 * The lookup into the union is by name AND the curated club's own expected
 * country, never by name alone — otherwise a same-named club from a different
 * country (Barcelona SC playing today while the real Barcelona is idle) would
 * be picked up as if it were the curated entry.
 */
export function famousTeams(limit = 0): TeamHit[] {
  const feed = feedIndex();
  const out: TeamHit[] = [];
  const seen = new Set<string>();

  for (const club of LIST) {
    const wantCountry = CCODE[club.ccode] || club.ccode;
    const hit = feed.get(`${normTeam(club.name)}|${countryKey(wantCountry)}`);
    const name = hit?.name || club.name;
    const country = hit?.country || wantCountry;
    const key = keyOf(name, country);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      key,
      country,
      // FotMob's badge CDN is keyed by the club id this list was resolved to, so
      // a club that is not playing today still arrives with its crest.
      crest: hit?.crest || fmbTeamLogo(club.id) || undefined,
      tier: 'senior',
    });
    if (limit && out.length >= limit) break;
  }
  return out;
}

/**
 * Curated clubs whose name contains what was typed — a small, guaranteed-right
 * supplement to the live directory search (data/team.ts's searchClubs).
 *
 * FotMob's own suggest endpoint is not always well-behaved for a club this
 * famous: searching the bare word "barcelona" answers with the women's side
 * and Barcelona SC of Ecuador, but never the men's first team itself — the
 * very club id this list already carries. Rather than chase why one search
 * index ranks or omits a suggestion the way it does, the fifty-odd clubs this
 * app already knows for certain are searched here too, off the same
 * build-time list and the same id, so a famous club can always be found and
 * followed even on a query the live index happens to handle badly.
 */
export function famousMatch(query: string): TeamHit[] {
  const q = normTeam(query);
  if (q.length < 2) return [];
  const feed = feedIndex();
  const out: TeamHit[] = [];
  for (const club of LIST) {
    if (!normTeam(club.name).includes(q)) continue;
    const wantCountry = CCODE[club.ccode] || club.ccode;
    const hit = feed.get(`${normTeam(club.name)}|${countryKey(wantCountry)}`);
    const name = hit?.name || club.name;
    const country = hit?.country || wantCountry;
    out.push({
      name,
      key: keyOf(name, country),
      country,
      crest: hit?.crest || fmbTeamLogo(club.id) || undefined,
      tier: 'senior',
    });
  }
  return out;
}
