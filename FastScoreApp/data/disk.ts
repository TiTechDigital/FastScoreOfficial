// The day feeds, kept across launches.
//
// data/warm.ts removes the wait between opening the app and the list appearing,
// but only within one run: kill the app and the in-memory union goes with it, so
// the next cold start is back to fetching a megabyte before anything is on
// screen. This writes each finished union to storage and hands it straight back
// on the next launch, so the first frame of a fresh install-and-open already has
// yesterday's, today's and tomorrow's fixtures on it while the network catches
// up behind them.
//
// What is stored is the merged union, not the providers' responses. It is the
// expensive thing — three fetches plus a fuzzy cross-source merge — and it is
// already a plain JSON tree (rows carry strings and `{uri}` logos, nothing that
// needs reviving).
//
// Staleness is handled by never trusting it: a restored feed is only ever the
// thing on screen until the live fetch behind it lands, which is seconds later.
// The age limit below exists to stop a phone that has been offline for a week
// showing week-old scores as though they were current.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { primeFeed, onFeedCached, feedKey, LIVE_KEY, crestSnapshot, primeCrests, type DayFeed } from './day';

const PREFIX = 'fs.feed.';
// Bumped to 2: everything written under .1 learned its competition badges from
// FotMob's day feed while that read the season-stage id rather than the
// competition id, so most of the league URLs in a restored memo are 403s that
// would keep drawing monograms over the fixed ones. A crest memo is rebuilt in
// seconds, so a new key is the whole migration.
const CREST_KEY = 'fs.crests.2';
const VERSION = 1;

// A day's fixtures are worth restoring for as long as that day is interesting.
// LIVE is not: a live list from an hour ago is a list of matches that have since
// finished, which is worse than an empty one, so it is never written.
const MAX_AGE_MS = 12 * 60 * 60_000;

// A busy Saturday's union is a few hundred kilobytes of JSON. Writing that on
// every emit would stall the UI thread's bridge traffic for no gain — the union
// only changes when a provider answers — so writes are debounced and coalesced.
const WRITE_DELAY_MS = 4_000;

type Stored = { v: number; at: number; feed: DayFeed };

// A week, centred on today — the same span the date strip reaches in one tap
// either way, so a cold start has a list for every day the user is likely to
// touch rather than only yesterday and tomorrow.
const STORED_DAYS = [-3, -2, -1, 0, 1, 2, 3];

const keysToKeep = (): string[] => {
  const out: string[] = [];
  for (const offset of STORED_DAYS) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    out.push(feedKey(d));
  }
  return out;
};

/**
 * Restore whatever is on disk into the in-memory feed cache, then start writing
 * new unions back out. Awaited by data/warm.ts before it starts fetching, so a
 * restored feed is in place before the first screen asks for one.
 */
export async function hydrate(): Promise<void> {
  const keys = keysToKeep();
  try {
    const rows = await AsyncStorage.multiGet(keys.map((k) => PREFIX + k));
    for (const [storageKey, raw] of rows) {
      if (!raw) continue;
      try {
        const s: Stored = JSON.parse(raw);
        if (s?.v !== VERSION || !s.feed?.sections?.length) continue;
        if (Date.now() - s.at > MAX_AGE_MS) continue;
        // `primeFeed` never overwrites: if a live fetch has already answered for
        // this day, the fresh union wins and the stored one is simply dropped.
        primeFeed(storageKey.slice(PREFIX.length), s.feed);
      } catch {}
    }
  } catch {}

  // The crest memo, restored before the first feed is merged so even the very
  // first frame after a cold start has badges on rows whose own source has none.
  try {
    const raw = await AsyncStorage.getItem(CREST_KEY);
    if (raw) primeCrests(JSON.parse(raw));
  } catch {}

  // Anything from a day that has since rolled out of the window is dead weight.
  void prune(keys);

  const pending = new Map<string, DayFeed>();
  let timer: any = null;
  onFeedCached((key, feed) => {
    if (key === LIVE_KEY || !keys.includes(key)) return;
    pending.set(key, feed);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const batch = [...pending.entries()];
      pending.clear();
      const at = Date.now();
      const writes: [string, string][] = batch.map(([k, f]) =>
        [PREFIX + k, JSON.stringify({ v: VERSION, at, feed: f } as Stored)]);
      // Crests outlive the day they were seen on: a club's badge is the same
      // next week, and a fixture whose own providers publish none draws it
      // from here instead of a coloured monogram.
      writes.push([CREST_KEY, JSON.stringify(crestSnapshot())]);
      AsyncStorage.multiSet(writes).catch(() => {});
    }, WRITE_DELAY_MS);
  });
}

async function prune(keep: string[]) {
  try {
    const all = await AsyncStorage.getAllKeys();
    const stale = all.filter((k) => k.startsWith(PREFIX) && !keep.includes(k.slice(PREFIX.length)));
    if (stale.length) await AsyncStorage.multiRemove(stale);
  } catch {}
}
