// Sharp crests for the clubs only Flashscore carries.
//
// The three big feeds serve badges at very different resolutions: ESPN 500×500,
// FotMob 256×256, Flashscore 30×30. Thirty pixels is smaller than the 18pt badge
// on a Home row already is on a 3× phone, so every one of those is upscaled, and
// there is no larger Flashscore file to ask for — see the note in data/fs.ts,
// which measured it. Flashscore is also the widest feed by a distance, so it wins
// a lot of rows on its own: measured 2026-08-23, 1186 of the union's 2440 club
// slots were showing a 30×30 badge.
//
// data/day.ts already reuses any crest it has seen for a club, across sections and
// across days and across launches. That only helps a club another source also
// listed at some point. This is the other half: three club directories that know
// clubs which are in none of today's feeds, asked sharpest-first, so a name goes
// in and a 500×500 badge comes back. Resolved once per club, then remembered for
// good.
//
// Everything here is lazy and best-effort. A club is only looked up when a badge
// for it is actually on screen, a failure is remembered so it is never retried,
// and until an answer arrives the row keeps drawing the small one it already had.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FMB_DATA, ESPN_WEB_BASE } from './config';
import { fmbFetch } from './fmbgate';
import { normTeam, clubKey, matchScore, searchName } from './bzz';
import { rowTier, teamTier, parseTeamQuery } from './tier';
import { fmbTeamLogo } from './fmb';
import { footballLogo } from './flogos';

// Bumped from 'fs.crests' when the resolver was fixed (see fromEspn). The old
// store is full of badges chosen by whichever candidate ESPN happened to list
// first — Athletic Club wearing Athletic Club Women's crest, and the like — and
// those entries are permanent: a resolved club is never looked up again. Nothing
// short of a new key gets the fix onto a phone that has already run the app.
// The previous store is deleted rather than left to sit there for good.
const KEY = 'fs.crests.v4';
const KEY_OLD = 'fs.crests.v3';

// Flashscore's image host is the only low-resolution one of the four, so it is
// the only thing worth replacing. Anything else on a row is already sharp.
const LOW_RES = /static\.flashscore\.com/;

// How much of the name has to agree before a search result is accepted as the
// same club. matchScore gives 100 for an exact normalised match and 50+ for one
// name containing the other ("Charlotte" ⊂ "Charlotte FC"), which is the level
// this needs — below that it starts handing Real Madrid's badge to Real Salt Lake.
const MIN_SCORE = 50;

// The score a search candidate must beat, but stricter for a one-word query key.
// A lone word is usually a city the feed abbreviated the club down to — "I.
// Bratislava" normalises to just "bratislava" — and a bare city is contained in
// every club of that city, so matchScore's containment (51) would hand it the
// most prominent one's crest (Inter Bratislava ended up wearing Slovan's badge).
// With only one real token, nothing short of an exact match is trusted.
const crestScore = (key: string, cand: string): number => {
  const s = matchScore(key, cand);
  const lone = key.split(' ').filter((w) => w.length >= 3).length < 2;
  return lone && s < 100 ? 0 : s;
};

// A phone scrolling the Home list only ever has a couple of dozen badges on
// screen, so this is a trickle rather than a fan-out. The ceiling is there for a
// session spent scrolling a thousand rows.
const MAX_ACTIVE = 3;
// Raised from 600: a busy Saturday puts well over a thousand Flashscore-only
// clubs on the list, and every one past the cap stayed a blurry 30×30 badge.
// Lookups are still lazy — only for badges actually scrolled onto screen.
const MAX_LOOKUPS = 2500;

// Keyed with clubKey, not the matcher's normaliser: that one strips the legal
// form, so "Barcelona SC" and "FC Barcelona" shared an entry and the Ecuadorian
// club wore the Spanish club's badge. All three directories answer "Barcelona
// SC" with the Ecuadorian club, so telling the two keys apart is the whole fix.
const hi = new Map<string, string>();   // club name → sharp badge URL
const missing = new Set<string>();      // looked up, nothing usable came back
const queued = new Set<string>();
const queue: string[] = [];
const listeners = new Set<() => void>();

let active = 0;
let lookups = 0;
let loaded = false;

const emit = () => { for (const fn of listeners) fn(); };

let saveTimer: any = null;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    AsyncStorage.setItem(KEY, JSON.stringify([...hi])).catch(() => {});
  }, 1_000);
};

/** Read the resolved badges back. Called once, from data/warm.ts. */
export async function hydrateCrests(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    // Best-effort and deliberately unawaited: dropping the superseded store is
    // housekeeping, and it must never delay the badges this call is here to load.
    void AsyncStorage.removeItem(KEY_OLD).catch(() => {});
    if (!raw) return;
    for (const [k, v] of JSON.parse(raw) as [string, string][]) if (k && v) hi.set(k, v);
    emit();
  } catch {}
}

// A URL built around an id the feed never had. Every source composes its badge
// URL from an id, and a row whose club was not identified produced
// ".../undefined.png" — a string that passes for a badge everywhere until the
// image 404s. Treated as no badge at all, so the club gets looked up properly.
const DEAD = /\/(undefined|null|NaN)(_[a-z]+)?\.(png|jpg|jpeg|svg|webp)/i;

/** The URL out of whatever shape a row put in its logo field. */
export const urlOf = (src: any): string | undefined => {
  const url = (typeof src === 'string' ? src : src?.uri) || undefined;
  return url && !DEAD.test(url) ? url : undefined;
};

/** Is this the badge worth replacing, or is there simply none at all? */
export const isLowRes = (src: any): boolean => {
  const url = urlOf(src);
  return !url || LOW_RES.test(url);
};

// The badge directories, best resolution first. Each takes a club name and
// returns a URL or nothing; the first one that answers wins and the rest are
// never asked. None of them covers football on its own, which is the whole
// reason there are three:
//
//   ESPN          500×500, the widest index of the three, but a third of the
//                 clubs it can name have no badge file behind the id — so its
//                 answer is checked before it is believed.
//   TheSportsDB   512×512 and the sharpest, community-maintained, strong on
//                 Europe and thin outside it.
//   FotMob        256×256, no verification needed (the id comes from the same
//                 database that serves the image), and the best coverage of the
//                 lower divisions the other two have never heard of.
type Directory = (key: string, name: string) => Promise<string | undefined>;

const json = async (url: string): Promise<any> => {
  const res = await (url.startsWith(FMB_DATA) ? fmbFetch(url) : fetch(url));
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
};

// Does this URL actually serve an image? ESPN's search will happily name a club
// whose logo file is a 404, and an unchecked answer is worse than none — it would
// be cached forever and every render would retry the same dead URL.
const exists = async (url: string): Promise<boolean> => {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
};

// Which squad the club being looked up is. A directory answers "Barcelona" with
// the men's club, the women's club and three youth sides, and the matcher cannot
// tell them apart — it ignores tokens shorter than three letters, so the "W" that
// marks one of them is invisible to it (data/tier.ts). Clubs usually share one
// badge across their squads, so this changes little; what it prevents is a
// youth or reserve side being handed a different club's badge entirely because
// it happened to score higher.
// ESPN's league slug for a women's competition carries ".w." — "esp.w.1" is
// Liga F, "eng.w.1" the WSL. It is the only thing that separates the two clubs
// ESPN calls "Athletic Club": id 93 in esp.1 and id 21372 in esp.w.1, identical
// displayName, identical abbreviation, different badge. teamTier() reads the
// club's name and the name does not say, which is exactly the case rowTier()
// exists for — it just needs the competition, and ESPN publishes it on the
// search result.
const ESPN_WOMEN_SLUG = /\.w\./i;

/**
 * How many extra name parts a candidate carries that the club being looked up
 * does not.
 *
 * matchScore ignores tokens shorter than three letters — deliberately, so
 * "Sarpsborg 08" still joins "Sarpsborg". The cost is that a short token which
 * IS the distinguishing part becomes invisible: TheSportsDB answers "Athletic
 * Club" with the Brazilian "Athletic Club-MG" and it scores a perfect 100,
 * because "mg" is two letters. clubKey keeps every token, so counting the ones
 * a candidate adds is what tells the two apart.
 *
 * Used only to order equally-scoring candidates, never to reject one: "Tijuana"
 * legitimately resolves to "Club Tijuana", and that extra word is not a reason
 * to refuse the badge when nothing closer exists.
 */
const extraBits = (name: string, candidate: string): number => {
  const want = new Set(clubKey(name).split(' ').filter(Boolean));
  return clubKey(candidate).split(' ').filter((w) => w && !want.has(w)).length;
};

const fromEspn: Directory = async (key, name) => {
  const want = teamTier(name);
  const d = await json(`${ESPN_WEB_BASE}/search?query=${encodeURIComponent(name)}&limit=8&mode=prefix`);
  // Every acceptable candidate, not just the best one.
  //
  // Two bugs came out of keeping only a single leader. Ties are common — ESPN
  // returned three items scoring 100 for "Athletic Club" on 2026-09-04 — and
  // `score > best` silently kept whichever the response happened to list first,
  // so the badge a club got depended on ESPN's ordering that minute. That is the
  // "Bilbao is wearing someone else's crest" bug, and the someone else was
  // usually Athletic Club Women.
  //
  // The second: if that single winner's logo file 404s, this used to give up on
  // ESPN altogether even when the next candidate was the right club with a
  // perfectly good badge. That is the "Bilbao has no crest at all" half.
  const hits: { id: string; score: number; extra: number; relevance: number }[] = [];
  for (const it of d?.items || []) {
    if (it?.type !== 'team' || !it.id) continue;
    const league = String(it.league || it.defaultLeagueSlug || '');
    // The name first, then the competition — the same two-step rowTier() uses.
    const tier = ESPN_WOMEN_SLUG.test(league) ? 'women' : teamTier(String(it.displayName || ''));
    if (tier !== want) continue;
    const score = crestScore(key, normTeam(String(it.displayName || '')));
    if (score < MIN_SCORE) continue;
    hits.push({
      id: String(it.id), score,
      extra: extraBits(name, String(it.displayName || '')),
      relevance: Number(it.relevance) || 0,
    });
  }
  // Best name match first, and ESPN's own relevance breaks the tie: it is the
  // search index's ranking of which club someone typing this name meant, and it
  // is decisive here — the men's Athletic Club scores 13,715,486 against the
  // women's side's 9.
  hits.sort((x, y) => y.score - x.score || x.extra - y.extra || y.relevance - x.relevance);
  for (const hit of hits) {
    const url = `https://a.espncdn.com/i/teamlogos/soccer/500/${hit.id}.png`;
    if (await exists(url)) return url;
  }
  return undefined;
};

// Its free key allows a few dozen requests a minute. Past that it answers 429, and
// asking again for every badge on screen only keeps it that way.
let sdbQuietUntil = 0;
const fromSportsDb: Directory = async (key, name) => {
  if (Date.now() < sdbQuietUntil) return undefined;
  const want = teamTier(name);
  // 123 is TheSportsDB's public test key. The old one, 3, was switched off.
  const d = await json(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(name)}`)
    .catch((e) => { if (String(e?.message) === '429') sdbQuietUntil = Date.now() + 60_000; throw e; });
  // Same ordering as fromEspn, and for the same reason: this directory answers
  // "Athletic Club" with "Athletic Club-MG" at a perfect score.
  let bestUrl = '', best = 0, bestExtra = Infinity;
  for (const t of d?.teams || []) {
    if (!/soccer/i.test(String(t?.strSport || ''))) continue;
    const badge = t.strBadge || t.strTeamBadge;
    if (!badge) continue;
    if (teamTier(String(t.strTeam || '')) !== want) continue;
    const score = crestScore(key, normTeam(String(t.strTeam || '')));
    if (score < MIN_SCORE) continue;
    const extra = extraBits(name, String(t.strTeam || ''));
    if (score > best || (score === best && extra < bestExtra)) {
      best = score; bestExtra = extra; bestUrl = String(badge);
    }
  }
  return bestUrl || undefined;
};

const fromFmb: Directory = async (key, name) => {
  const want = teamTier(name);
  const groups = await json(`${FMB_DATA}/search/suggest?term=${encodeURIComponent(name)}`);
  let bestId = '', best = 0, bestExtra = Infinity;
  for (const g of groups || []) {
    for (const s of g?.suggestions || []) {
      if (s?.type !== 'team' || !s.id) continue;
      // This one publishes the competition beside the club, so it can tell a
      // women's side apart even when the club's own name does not say so.
      if (rowTier(String(s.name || ''), String(s.leagueName || '')) !== want) continue;
      const score = crestScore(key, normTeam(String(s.name || '')));
      if (score < MIN_SCORE) continue;
      const extra = extraBits(name, String(s.name || ''));
      if (score > best || (score === best && extra < bestExtra)) {
        best = score; bestExtra = extra; bestId = String(s.id);
      }
    }
  }
  if (!bestId) return undefined;
  // The 256×256 file is not published for every club — measured 2026-08-29,
  // Leixões (6421) serves 403 for `_large` and 200 for the plain id, while the
  // eight clubs either side of it in the same search have both. An unverified
  // `_large` was being written into the store and persisted to disk, so one
  // missing file meant that club drew a monogram in this session and every
  // session after it. The 192×192 fallback always exists.
  const large = fmbTeamLogo(bestId);
  if (large && (await exists(large))) return large;
  const plain = fmbTeamLogo(bestId, false);
  return plain && (await exists(plain)) ? plain : undefined;
};

const DIRECTORIES: Directory[] = [fromEspn, fromSportsDb, fromFmb];

async function lookup(key: string, name: string) {
  // What the directories are scored against is still the matcher's spelling:
  // the club being asked for and the club that answers are meant to be the same
  // one, and one of them writing "SC" is not a difference. The key above says
  // which club this is; this says whether the answer is it.
  const scoreKey = normTeam(name);
  // The club as the feed spells it, and then as this app normalises it. Both
  // search indexes are literal: "Leixões SC" returns nothing whatsoever from
  // ESPN and from FotMob, while "Leixoes" returns the club at the top of both.
  // The legal-form suffix a feed happens to include was the whole difference
  // between a badge and a monogram, so the stripped spelling is tried behind the
  // published one rather than the club being written off.
  const terms = [name];
  for (const alt of [scoreKey, searchName(name)]) if (alt && !terms.includes(alt)) terms.push(alt);
  for (const term of terms) {
    for (const ask of DIRECTORIES) {
      try {
        const url = await ask(scoreKey, term);
        if (url) {
          hi.set(key, url);
          save();
          emit();
          return;
        }
      } catch {
        // One directory being down, rate-limited or reshaped is not a reason to
        // skip the others.
      }
    }
  }
  // Remembered as a miss rather than left to be asked again on the next scroll
  // past the same row. It is not persisted: a club FotMob does not know today may
  // well be one it knows next season.
  missing.add(key);
}

// The spelling to search with, kept alongside the key it was normalised from.
const pending = new Map<string, string>();

function pump() {
  while (active < MAX_ACTIVE && queue.length) {
    const key = queue.shift()!;
    queued.delete(key);
    const name = pending.get(key) || '';
    pending.delete(key);
    if (!name || hi.has(key) || missing.has(key)) continue;
    active++;
    lookups++;
    void lookup(key, name).finally(() => { active--; pump(); });
  }
}

/**
 * The sharp badge for this club if one is known. Asks for one in the background
 * when it is not, so the next render has it.
 */
export function betterCrest(name: string | undefined, current: any): string | undefined {
  if (!name) return undefined;
  // A youth or reserve side wears its club's badge ("Reggina U20", "Lanus 2"),
  // so a missing or blurry one is looked up as the club. A women's side only
  // when its name is distinctive: "Seoul W" is a club of its own, not FC Seoul.
  const q = parseTeamQuery(name);
  if (q.name.length >= 3 && (q.tier === 'youth' || q.tier === 'reserve' || (q.tier === 'women' && q.name.includes(' ')))) name = q.name;
  const key = clubKey(name);
  if (!key) return undefined;
  // A blurry or missing badge: football-logos.cc's transparent 256px crest when
  // it has this club, read from the bundled index with no lookup.
  if (isLowRes(current)) {
    const fl = footballLogo(name);
    if (fl) return fl;
  }
  const known = hi.get(key);
  if (known) return known;
  // Only what is actually small is worth a request. A row already carrying an
  // ESPN or FotMob badge is left alone.
  if (!isLowRes(current) || missing.has(key) || queued.has(key) || lookups >= MAX_LOOKUPS) return undefined;
  queued.add(key);
  pending.set(key, name);
  queue.push(key);
  pump();
  return undefined;
}

/** Re-renders when this club's sharp badge arrives. */
export function useCrest(name: string | undefined, current: any): string | undefined {
  const [url, setUrl] = useState(() => betterCrest(name, current));
  useEffect(() => {
    // Called on mount as well as on every resolution, because the lookup this
    // row asked for may already have been answered by a row above it.
    const fn = () => setUrl(betterCrest(name, current));
    fn();
    listeners.add(fn);
    return () => { listeners.delete(fn); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, urlOf(current)]);
  return url;
}
