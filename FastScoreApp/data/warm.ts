// Pre-fetch, so the app is already loaded by the time it is looked at.
//
// The Home list is three day-wide feeds unioned (data/day.ts), and the slowest of
// them — Flashscore's — is over a megabyte. Started when the Home screen mounts,
// that is a second or two of empty list. But the app spends that time anyway:
// the splash screen holds for 1.9s and the welcome screen for as long as it takes
// someone to press a button. So the fetching is moved there.
//
// warmUp() is called once from the root layout, before any screen renders. It
// fills the same in-memory caches the screens read (data/day.ts's feed cache and
// each provider's own response cache), so Home mounts onto a finished union and
// paints on its first frame.
//
// After that it keeps the today/live feeds refreshed on a slow loop, so the cache
// a screen paints from is never more than a few seconds stale — the fast goal
// updates ride on top of it (data/livescores.ts, data/pulse.ts).

import { AppState, type AppStateStatus } from 'react-native';
import { daySectionsStream, liveSectionsStream, type DayFeed } from './day';
import { prefetchMatches, prefetchRest } from './prefetch';
import { startPlayerWarm, warmWatchedSquads } from './playerwarm';
import { watchedEntries } from './starred';
import { hydrate } from './disk';
import { hydrateStars } from './starred';
import { hydrateFollows } from './follows';
import { hydrateCrests } from './crest';
import { startAlerts } from './notify';
import { hydrateAlerts } from './alertprefs';
import { refreshNews } from './news';
import { startStarWatch } from './starwatch';
import { startFollowWatch } from './followwatch';

// How often the warm feeds are refreshed while the app is open. The three
// providers behind them cache their own responses for 60s, so this is what keeps
// the union itself current rather than what drives the network.
const REFRESH_MS = 20_000;

// Yesterday and tomorrow are warmed too — they are one tap away on the date
// strip — but only after today's is in, so they never compete with it.
const NEIGHBOURS_MS = 2_500;

// How many of the live list's fixtures get their detail warmed on each cycle.
// Every one of these is several requests across two or three providers, so this
// is the top of the screen and not the whole feed — the rest are warmed as they
// scroll into view (see app/(tabs)/home.tsx).
const PREFETCH_LIVE = 12;

// The days either side that get warmed and stored, so the date strip is instant
// in both directions rather than only one day out.
const NEIGHBOUR_DAYS = [-1, 1, -2, 2, -3, 3];

// How long the splash is allowed to wait for today's union before giving up and
// letting the app through anyway. The list paints from storage in the meantime,
// so this is a ceiling on politeness, not a requirement.
const READY_CAP_MS = 4_000;

// Coming back from the background.
//
// Every clock in this app is a JS timer, and the platform suspends those the
// moment the app leaves the screen — iOS outright, Android under Doze. Nothing
// here noticed: on return, the warm loop's next tick could be a full REFRESH_MS
// away, the Home list kept re-rendering the minute the feed carried when the
// phone was locked, and the score pulse waited for its own next beat. Coming
// back to a match that had moved on ten minutes meant staring at the old minute
// for what felt like forever.
//
// So resuming is treated as an event: the warm cycle runs again at once, its
// interval is restarted from now (rather than firing again a moment later), and
// anything drawing live data is told to re-read.
//
// Short hops do not count. Pulling down the notification shade or answering a
// prompt backgrounds the app for a moment, and re-fetching the world every time
// would be a lot of network for nothing that changed.
const RESUME_MIN_AWAY_MS = 3_000;

const resumeListeners = new Set<() => void>();

/** Fires when the app returns to the foreground after being away a moment. */
export function subscribeResume(fn: () => void): () => void {
  resumeListeners.add(fn);
  return () => { resumeListeners.delete(fn); };
}

let leftAt = 0;
let appState = AppState.currentState as AppStateStatus;

let started = false;

// Resolves once today's union is complete — or once READY_CAP_MS has passed,
// whichever comes first. app/index.tsx holds the splash on this so the Home list
// is never seen assembling itself.
let markReady: () => void = () => {};
const readyPromise = new Promise<void>((res) => { markReady = res; });
export const whenReady = () => readyPromise;
let timer: any = null;
// Only the runs of the current cycle are held: a stream that has finished has
// nothing left to cancel, and keeping every cancel ever handed out would grow
// without bound over a long session.
let cancels: (() => void)[] = [];

const run = (start: (emit: (f: any) => void) => () => void) => {
  // The stream fills the cache through its own emit; nothing here needs the
  // value, only the side effect.
  cancels.push(start(() => {}));
};

const dayAt = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d;
};

/** Start pre-fetching. Safe to call more than once; only the first call acts. */
export function warmUp() {
  if (started) return;
  started = true;

  const cycle = () => {
    cancels = [];
    run((emit) => daySectionsStream(new Date(), (feed: DayFeed) => {
      emit(feed);
      if (!feed.done) return;
      markReady();
      // The whole day, not just the top of it. Ordered as the list draws it —
      // importance first, then kick-off — so the competitions someone is most
      // likely to open are warmed first and the long tail trickles in behind.
      // Anything already queued or fetched is skipped, so re-running this every
      // refresh cycle costs nothing.
      prefetchRest(allIds(feed));
    }));
    // The live feed's rows get their detail warmed as they arrive. A live match
    // is the one a user is most likely to open next, and it is also the one whose
    // detail is most expensive to assemble — three providers resolved by name.
    // Capped hard: this is the top of the list, not the whole of it.
    run((emit) => liveSectionsStream(new Date(), (feed: DayFeed) => {
      emit(feed);
      if (feed.done) {
        const live = topIds(feed, PREFETCH_LIVE);
        prefetchMatches(live);
        // Squads follow the details, a beat later so the match screens are warm
        // first — a profile is only reachable through one of them.
        setTimeout(() => warmWatchedSquads(live), 4_000);
      }
    }));
  };

  // Whatever the user has said they care about. These are a handful of fixtures
  // and they are the ones most certain to be opened, so they go in front of the
  // live list rather than behind it.
  const warmWatched = () => prefetchMatches(watchedEntries().map(([id]) => id));

  // The stored union goes in first, so a screen that mounts before the network
  // answers still has a list. It never blocks the fetching: both start on this
  // tick and whichever is ready first is what the screen paints from — storage
  // normally, the network on a launch that has nothing saved.
  void hydrate();
  // The badges resolved for Flashscore-only clubs in previous sessions, so a
  // club already looked up once never costs a second request.
  void hydrateCrests();
  // Starred matches and their alerts. Hydrating the stars first means a match
  // starred in a previous session is already being watched by the time the first
  // scores land.
  void hydrateStars().then(startStarWatch);
  // Followed teams resolve onto the same watched set, one step behind: the scan
  // reads the day's union, which is being fetched on this same tick, so its
  // first pass usually finds nothing and the one ten seconds later finds the
  // day's fixtures.
  void hydrateFollows().then(startFollowWatch);
  // Before startAlerts, so the first status a poll reports is already judged
  // against the user's own switches rather than the defaults.
  void hydrateAlerts();
  startAlerts();
  // Profiles are the most expensive thing this app fetches — 9.2 requests each —
  // so the warmer only ever works through what the user is likely to open, and
  // stops at a session cap. See data/playerwarm.ts.
  startPlayerWarm();
  // Six small RSS files, so the News tab opens on stories rather than a
  // skeleton. Off the splash's critical path: whenReady does not wait on it.
  void refreshNews();

  // Never let the splash hang on a dead network.
  setTimeout(markReady, READY_CAP_MS);

  cycle();
  setTimeout(() => {
    for (const off of NEIGHBOUR_DAYS) run((emit) => daySectionsStream(dayAt(off), emit));
    // Starred and followed fixtures, once their stores have had time to hydrate
    // off storage. Re-run on every refresh cycle below, so a match starred later
    // in the session is warmed too.
    warmWatched();
  }, NEIGHBOURS_MS);

  timer = setInterval(() => { cycle(); warmWatched(); }, REFRESH_MS);

  AppState.addEventListener('change', (next) => {
    const wasActive = appState === 'active';
    appState = next;
    if (next !== 'active') {
      if (wasActive) leftAt = Date.now();
      return;
    }
    if (!leftAt || Date.now() - leftAt < RESUME_MIN_AWAY_MS) return;
    leftAt = 0;
    // Fresh union now, and the next scheduled tick a full period from now rather
    // than whatever was left of the one that was interrupted.
    clearInterval(timer);
    cycle();
    warmWatched();
    timer = setInterval(() => { cycle(); warmWatched(); }, REFRESH_MS);
    for (const fn of resumeListeners) fn();
  });
}

// The first rows of a feed, in the order the list draws them — importance first,
// then kick-off (data/day.ts sorts the union before it hands it over), so this is
// the top of the screen rather than an arbitrary slice.
// Every fixture on the day, in the order the list draws them.
function allIds(feed: DayFeed): string[] {
  const out: string[] = [];
  for (const sec of feed.sections) {
    for (const row of sec.matches) {
      const id = (row as any)?.nav?.id;
      if (id) out.push(String(id));
    }
  }
  return out;
}

function topIds(feed: DayFeed, limit: number): string[] {
  const out: string[] = [];
  for (const sec of feed.sections) {
    for (const row of sec.matches) {
      const id = (row as any)?.nav?.id;
      if (id) out.push(String(id));
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Stop the refresh loop. Only used when tearing the app down. */
export function warmDown() {
  clearInterval(timer);
  timer = null;
  started = false;
  for (const c of cancels.splice(0)) c();
}
