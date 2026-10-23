// Starred matches.
//
// A star on a match row is the user saying "tell me about this one". It is the
// only thing that turns notifications on: alerting on every goal in the LIVE tab
// would be roughly one a minute, and alerting on nothing makes the feature
// pointless. Opening a match's page is not enough either — plenty of matches get
// opened out of curiosity and closed again.
//
// Kept outside React on purpose. The notifier (data/notify.ts) runs off timers
// with no component around it, and the set has to survive a screen unmounting,
// so this is a module-level store with a subscribe, plus a hook for the UI.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'fs.starred';

export type StarredMatch = {
  home: string;
  away: string;
  /**
   * The two crests, as the row that was starred had them.
   *
   * A star outlives the feed it was made from: tomorrow's union does not contain
   * yesterday's fixture, so the Favourites page has nothing to draw such a match
   * from except what the star itself remembers — which was two names and a
   * kick-off, and rendered as two lines of text with no badges. Carrying the
   * crest costs a URL per star and is the difference between that and a real row.
   */
  homeLogo?: string;
  awayLogo?: string;
  at: number;
  /**
   * Kick-off, ms. What `at` was mistaken for: `at` is when the star was made,
   * which is not the match's time and on a fixture starred days ahead is not even
   * its day. Two things need the real one — the "starts soon" reminder, and the
   * FotMob lookup in data/eventwatch.ts, which searches by name and date.
   *
   * Optional because a star made before this existed does not have one, and
   * because not every row this app draws carries a parseable kick-off. Both
   * features skip a star without it rather than guessing.
   */
  kickoff?: number;
};

// A row's logo field is `{ uri }` from some feeds and a bare string from others.
const crestUrl = (logo: any): string | undefined =>
  (typeof logo === 'string' ? logo : logo?.uri) || undefined;

const stars = new Map<string, StarredMatch>();
const listeners = new Set<() => void>();
let loaded = false;

const emit = () => { for (const fn of listeners) fn(); };

let saveTimer: any = null;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    AsyncStorage.setItem(KEY, JSON.stringify([...stars])).catch(() => {});
  }, 400);
};

/** Read the stored stars back. Called once, from data/warm.ts. */
export async function hydrateStars(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return;
    const rows: [string, StarredMatch][] = JSON.parse(raw);
    // Yesterday's starred matches are over; keeping them would leave the list
    // growing forever and the notifier watching fixtures that cannot move.
    const cutoff = Date.now() - 36 * 60 * 60_000;
    for (const [id, m] of rows) if (m?.at > cutoff) stars.set(id, m);
    if (stars.size !== rows.length) save();
    emit();
  } catch {}
}

export const isStarred = (id: string) => stars.has(id);
export const starredMatch = (id: string) => stars.get(id);
export const starredCount = () => stars.size;
export const starredEntries = (): [string, StarredMatch][] => [...stars];

/** Star or unstar. Returns the state it ended up in. */
export function toggleStar(
  id: string, home: string, away: string,
  logos?: { home?: any; away?: any },
  kickoff?: number
): boolean {
  if (!id) return false;
  if (stars.delete(id)) { save(); emit(); return false; }
  stars.set(id, {
    home, away,
    homeLogo: crestUrl(logos?.home), awayLogo: crestUrl(logos?.away),
    at: Date.now(),
    kickoff: kickoff && isFinite(kickoff) ? kickoff : undefined,
  });
  save();
  emit();
  return true;
}

export function subscribeStars(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// watched: starred plus whatever a followed team is playing
//
// Following a team (data/follows.ts) means its fixtures should behave as though
// they were starred without the user having to star each one, but they are not
// the same thing and must not be stored as though they were: an auto entry is
// derived from the feed and recomputed every scan (data/followwatch.ts), so
// writing it into `stars` would light up a star the user never pressed and
// could not turn off, and would persist a match that stops qualifying an hour
// later.
//
// So they live beside the stars, and the two are unioned for the only things
// that care about the union — the poller (data/starwatch.ts) and the alerts
// (data/notify.ts). The star in the UI keeps reading `isStarred` and stays the
// user's own.

const autos = new Map<string, StarredMatch>();

/**
 * Replace the follow-derived set. A no-op when the ids have not changed, so a
 * scan that finds the same fixtures does not wake the poller.
 */
export function setAutoWatch(next: Map<string, StarredMatch>) {
  let same = next.size === autos.size;
  if (same) for (const id of next.keys()) if (!autos.has(id)) { same = false; break; }
  if (same) return;
  autos.clear();
  for (const [id, m] of next) autos.set(id, m);
  emit();
}

export const isWatched = (id: string) => stars.has(id) || autos.has(id);
export const watchedMatch = (id: string) => stars.get(id) || autos.get(id);
export const watchedCount = () => watchedEntries().length;

/** Every match being followed, by star or by team. Stars win on a collision. */
export function watchedEntries(): [string, StarredMatch][] {
  const all = new Map(autos);
  for (const [id, m] of stars) all.set(id, m);
  return [...all];
}

/** Re-renders when anything is starred or unstarred. */
export function useStarredEntries(): [string, StarredMatch][] {
  const [list, setList] = useState<[string, StarredMatch][]>(starredEntries);
  useEffect(() => subscribeStars(() => setList(starredEntries())), []);
  return list;
}

/** Re-renders when this match's star changes. */
export function useStar(id: string | undefined): boolean {
  const [on, setOn] = useState(() => (id ? isStarred(id) : false));
  useEffect(() => {
    if (!id) return;
    setOn(isStarred(id));
    return subscribeStars(() => setOn(isStarred(id)));
  }, [id]);
  return on;
}
