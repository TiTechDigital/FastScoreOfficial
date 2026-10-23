// The named events of a watched match — substitutions, cards, and the moment a
// real team sheet is published.
//
// data/starwatch.ts already polls the watched set, but it polls each fixture's
// *pulse*: the cheapest endpoint each provider has, which answers with a score,
// a minute and a status and nothing else. That is the right shape for the score
// board and the wrong one for "Ødegaard on, Nwaneri off" — a substitution has two
// names in it, and no scoreline can be diffed into a name.
//
// So this is a second, slower loop over the same set, on FotMob's matchDetails
// feed, which is the only one of the four carrying all of it in one response (see
// fmbEvents in data/fmb.ts). Slower on purpose: a substitution is not a goal, and
// nobody needs it inside four seconds.
//
// Nothing here decides whether to notify. It reports what it saw, once each, and
// data/notify.ts applies the user's switches — the same split as data/goals.ts.

import { fmbEvents, fmbFaces, lastKey, findMatch, type FmbEvent } from './fmb';
import { watchedEntries, watchedMatch } from './starred';
import { statusOf } from './goals';

// A live match is polled on this; one that has not kicked off is polled on the
// slow clock below, where the only thing being waited for is the team sheet.
const LIVE_MS = 25_000;
const PRE_MS = 3 * 60_000;
// How far ahead of kick-off a fixture starts being watched for its lineup. Team
// sheets land about an hour before; two gives room for the ones that come early
// without polling a match that is still a day away.
const PRE_WINDOW_MS = 2 * 60 * 60_000;

export type WatchedEvent =
  | { kind: 'event'; id: string; event: FmbEvent }
  | { kind: 'lineup'; id: string };

type Listener = (e: WatchedEvent) => void;
const listeners = new Set<Listener>();

// Every event key already announced, per fixture. The feed republishes the whole
// match every poll, so without this each card would be announced for as long as
// the match lasted.
const seen = new Map<string, Set<string>>();
// FotMob's id for a fixture this app addresses by another provider's id. Resolved
// by name and kick-off (findMatch), which is a search — so it is resolved once
// and remembered, and a failure is remembered too rather than retried every poll.
const fmbIds = new Map<string, number | null>();
const lineupSaid = new Set<string>();
// Per watched fixture: its players' faces, keyed by surname, for the scorer photo
// on an alert (data/notify.ts). Built from the same matchDetails this already
// polls, so it costs no extra request.
const faces = new Map<string, Record<string, string>>();

/** The FotMob photo URL for a named player in a watched match, or '' if unknown. */
export function photoFor(navId: string, name: string, side?: 'home' | 'away'): string {
  const map = faces.get(navId);
  if (!map || !name) return '';
  const key = lastKey(name);
  if (side) return map[`${side}|${key}`] || '';
  return map[`home|${key}`] || map[`away|${key}`] || '';
}

let timer: any = null;
let running = false;

const emit = (e: WatchedEvent) => { for (const fn of listeners) fn(e); };

export function subscribeEvents(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * The FotMob id for a watched fixture.
 *
 * A `fmb:` nav id already is one. Everything else has to be searched for, which
 * needs the kick-off — so a star made before this app stored kick-offs
 * (data/starred.ts) simply has no events, rather than the search being run
 * against a guess at the date.
 */
async function idFor(navId: string, kickoff?: number): Promise<number | null> {
  if (fmbIds.has(navId)) return fmbIds.get(navId)!;
  const parts = navId.split(':');
  if (parts[0] === 'fmb' && parts[1]) {
    const n = Number(parts[1]) || null;
    fmbIds.set(navId, n);
    return n;
  }
  const m = watchedMatch(navId);
  if (!m || !kickoff) return null;
  try {
    const found = await findMatch(m.home, m.away, new Date(kickoff));
    fmbIds.set(navId, found);
    return found;
  } catch {
    fmbIds.set(navId, null);
    return null;
  }
}

async function round() {
  const now = Date.now();
  const rows = watchedEntries().filter(([id]) => {
    const st = statusOf(id);
    if (st?.live) return true;
    // Not live: only worth asking while the team sheet is still to come.
    const m = watchedMatch(id);
    const ko = m?.kickoff || 0;
    return !!ko && ko > now && ko - now < PRE_WINDOW_MS && !lineupSaid.has(id);
  });
  if (!rows.length) { stop(); return; }

  await Promise.allSettled(rows.map(async ([navId, m]) => {
    const live = !!statusOf(navId)?.live;
    const id = await idFor(navId, m.kickoff);
    if (!id) return;
    // The scorer/card/sub faces, from the same cached matchDetails. Refreshed
    // each live round so a substitute who comes on later also gets a face; kept
    // from the last good read rather than blanked when a poll returns none.
    if (live) {
      const f = await fmbFaces(id, LIVE_MS);
      if (f && Object.keys(f).length) faces.set(navId, f);
    }
    const feed = await fmbEvents(id, live ? LIVE_MS / 2 : PRE_MS / 2);
    if (!feed) return;

    if (feed.lineupConfirmed && !lineupSaid.has(navId)) {
      lineupSaid.add(navId);
      emit({ kind: 'lineup', id: navId });
    }

    const already = seen.get(navId) || new Set<string>();
    const first = !seen.has(navId);
    seen.set(navId, already);
    for (const event of feed.events) {
      if (already.has(event.key)) continue;
      already.add(event.key);
      // The first poll of a match already in progress is a backlog, not news:
      // starring a game at 70' must not fire eleven substitution alerts. Those
      // events are marked seen and nothing is sent for them.
      if (first) continue;
      emit({ kind: 'event', id: navId, event });
    }
  }));
}

async function cycle() {
  if (running) return;
  running = true;
  try { await round(); } finally { running = false; }
}

/** Started once, from data/warm.ts, and restarted whenever the watched set grows. */
export function startEventWatch() {
  if (timer) return;
  void cycle();
  // One interval at the live rate; a pre-match fixture is simply skipped on most
  // ticks, because its own feed is cached for longer than the tick is (fmbEvents
  // takes the ttl above). Two timers for two rates would poll the same endpoint
  // twice for a match that changed state between them.
  timer = setInterval(() => { void cycle(); }, LIVE_MS);
}

export function stop() {
  clearInterval(timer);
  timer = null;
}

/** Forget a fixture that is no longer watched, so unstarring really does stop it. */
export function forget(navId: string) {
  seen.delete(navId);
  fmbIds.delete(navId);
  lineupSaid.delete(navId);
  faces.delete(navId);
}
