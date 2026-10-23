// The last things opened from Search, kept on the phone — what every score app
// shows under an empty search box, so a club looked up yesterday is one tap away
// today instead of a retyped name.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Nav } from './nav';

export type RecentItem = {
  key: string;
  kind: 'team' | 'player' | 'league';
  name: string;
  sub?: string;
  img?: string;
  color?: string;
  nav: Nav;
};

const KEY = 'fs.recentSearches.v1';
const MAX = 10;
let items: RecentItem[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function load() {
  if (loaded) return;
  loaded = true;
  AsyncStorage.getItem(KEY)
    .then((raw) => { if (raw) { items = JSON.parse(raw); emit(); } })
    .catch(() => {});
}
const save = () => { AsyncStorage.setItem(KEY, JSON.stringify(items)).catch(() => {}); };

export function rememberRecent(item: RecentItem) {
  items = [item, ...items.filter((x) => x.key !== item.key)].slice(0, MAX);
  save(); emit();
}
export function clearRecent() { items = []; save(); emit(); }

export function useRecent(): RecentItem[] {
  const [list, setList] = useState(items);
  useEffect(() => {
    load();
    const fn = () => setList(items);
    listeners.add(fn);
    fn();
    return () => { listeners.delete(fn); };
  }, []);
  return list;
}
