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

import { daySectionsStream, liveSectionsStream } from './day';
import { hydrate } from './disk';
import { hydrateStars } from './starred';
import { startAlerts } from './notify';
import { startStarWatch } from './starwatch';

// How often the warm feeds are refreshed while the app is open. The three
// providers behind them cache their own responses for 60s, so this is what keeps
// the union itself current rather than what drives the network.
const REFRESH_MS = 20_000;

// Yesterday and tomorrow are warmed too — they are one tap away on the date
// strip — but only after today's is in, so they never compete with it.
const NEIGHBOURS_MS = 2_500;

let started = false;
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
    run((emit) => daySectionsStream(new Date(), emit));
    run((emit) => liveSectionsStream(new Date(), emit));
  };

  // The stored union goes in first, so a screen that mounts before the network
  // answers still has a list. It never blocks the fetching: both start on this
  // tick and whichever is ready first is what the screen paints from — storage
  // normally, the network on a launch that has nothing saved.
  void hydrate();
  // Starred matches and their alerts. Hydrating the stars first means a match
  // starred in a previous session is already being watched by the time the first
  // scores land.
  void hydrateStars().then(startStarWatch);
  startAlerts();

  cycle();
  setTimeout(() => {
    run((emit) => daySectionsStream(dayAt(-1), emit));
    run((emit) => daySectionsStream(dayAt(1), emit));
  }, NEIGHBOURS_MS);

  timer = setInterval(cycle, REFRESH_MS);
}

/** Stop the refresh loop. Only used when tearing the app down. */
export function warmDown() {
  clearInterval(timer);
  timer = null;
  started = false;
  for (const c of cancels.splice(0)) c();
}
