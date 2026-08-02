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

export type StarredMatch = { home: string; away: string; at: number };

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
export function toggleStar(id: string, home: string, away: string): boolean {
  if (!id) return false;
  if (stars.delete(id)) { save(); emit(); return false; }
  stars.set(id, { home, away, at: Date.now() });
  save();
  emit();
  return true;
}

export function subscribeStars(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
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
