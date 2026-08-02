// One place every score lives, so a goal seen anywhere shows up everywhere.
//
// Three things watch scores independently: the Home list's day-feed poll
// (data/livescores.ts), the match screen's per-fixture race across all three
// providers (data/pulse.ts), and the slow union rebuild behind both. Each one
// used to keep its finding to itself, so a goal the match screen saw two seconds
// after it happened was still missing from the Home row behind it, and a goal the
// Home poll found did not reach a match screen already open on that fixture.
//
// This is the shared board they all write to and read from. It is deliberately a
// plain module-level map rather than React state: it is written from timers
// outside the render tree, read by screens that may not be mounted yet, and has
// to survive a screen being closed and reopened.
//
// Keys are the row's nav id (`espn:{league}:{id}`, `fmb:{id}`, `fs:{day}:{id}`),
// which is what both the list and the detail screen already address a fixture by.

export type Score = {
  home: string;
  away: string;
  homeRedCards?: number;
  awayRedCards?: number;
  // Which side scored to reach this score, when it was seen changing. Null when
  // the score was simply observed rather than watched moving.
  scored: 'home' | 'away' | null;
  minute: string;
  player: string;
  at: number;
};

type Listener = (id: string, score: Score) => void;

const board = new Map<string, Score>();
// matchId → source name → that source's own latest reading. What the board shows
// is the highest aggregate across them, so a slow source can never drag a score
// backwards (see publish).
const sources = new Map<string, Map<string, Score>>();
const listeners = new Set<Listener>();

const total = (s: { home: string; away: string }) => {
  const h = parseInt(s.home, 10), a = parseInt(s.away, 10);
  return (isFinite(h) ? h : 0) + (isFinite(a) ? a : 0);
};

const legible = (v: string) => /^\d+$/.test(String(v ?? '').trim());

/**
 * Record a score for a fixture. Returns the side that scored if this is the
 * first time anyone has seen this goal, otherwise null — so whichever watcher
 * gets there first is the one that announces it and the others go quiet.
 *
 * A lower aggregate than the board already holds is a provider lagging or a VAR
 * check in flight; it is adopted silently rather than announced, the same rule
 * data/pulse.ts applies within one fixture.
 */
export function publish(
  id: string,
  home: string,
  away: string,
  extra: { minute?: string; player?: string; source?: string; homeRedCards?: number; awayRedCards?: number } = {}
): 'home' | 'away' | null {
  if (!id || !legible(home) || !legible(away)) return null;

  // Each source's own latest reading is kept apart, and what the board shows is
  // the *leader* — the highest aggregate anyone is reporting.
  //
  // Taking each observation at face value was wrong and visibly so: the sources
  // run at different rates (Flashscore's per-match feed every 2-6s, ESPN's
  // scoreboard on a 20s tier), so seconds after Flashscore reported 1-0, ESPN
  // would report the 0-0 it was still holding and the score everywhere snapped
  // back to 0-0 until the next round. A lagging source now simply never wins.
  //
  // It also means the board can only come down when *every* source has come
  // down, which is exactly the difference between a VAR reversal and one
  // provider being a few seconds behind.
  const source = extra.source || '?';
  const perSource = sources.get(id) || new Map<string, Score>();
  sources.set(id, perSource);

  let maxHomeReds = extra.homeRedCards;
  let maxAwayReds = extra.awayRedCards;
  for (const s of perSource.values()) {
    if (s.homeRedCards !== undefined) maxHomeReds = Math.max(maxHomeReds ?? 0, s.homeRedCards);
    if (s.awayRedCards !== undefined) maxAwayReds = Math.max(maxAwayReds ?? 0, s.awayRedCards);
  }

  perSource.set(source, {
    home: String(home), away: String(away),
    homeRedCards: extra.homeRedCards ?? maxHomeReds,
    awayRedCards: extra.awayRedCards ?? maxAwayReds,
    scored: null,
    minute: extra.minute || '', player: extra.player || '', at: Date.now(),
  });

  let leader: Score | null = null;
  for (const s of perSource.values()) {
    if (!leader || total(s) > total(leader)) leader = s;
  }
  if (!leader) return null;

  const before = board.get(id);
  const next: Score = {
    ...leader,
    homeRedCards: maxHomeReds ?? leader.homeRedCards ?? before?.homeRedCards,
    awayRedCards: maxAwayReds ?? leader.awayRedCards ?? before?.awayRedCards,
    // The minute and scorer are worth keeping from whoever last supplied one —
    // only Flashscore's feed carries a scorer this cheaply, and it is not always
    // the source holding the leading scoreline.
    minute: leader.minute || extra.minute || before?.minute || '',
    player: leader.player || extra.player || '',
    scored: null,
  };

  if (before) {
    const scoreSame = before.home === next.home && before.away === next.away;
    const redsSame = (before.homeRedCards ?? 0) === (next.homeRedCards ?? 0) && (before.awayRedCards ?? 0) === (next.awayRedCards ?? 0);
    if (scoreSame && redsSame) return null;
    if (scoreSame && !redsSame) {
      board.set(id, next);
      for (const fn of listeners) fn(id, next);
      return null;
    }
    // Equal totals that disagree on the split (2-0 against 1-1, seen live) are
    // not new information — the standing value keeps the screen from flapping.
    if (total(next) === total(before)) {
      if (!redsSame) {
        board.set(id, { ...before, homeRedCards: next.homeRedCards, awayRedCards: next.awayRedCards });
        for (const fn of listeners) fn(id, board.get(id)!);
      }
      return null;
    }
    if (total(next) < total(before)) {
      // Every source has come down: a reversed decision. Adopted, never
      // announced — announcing it would fire a goal alert for a goal being
      // taken away.
      board.set(id, next);
      for (const fn of listeners) fn(id, next);
      return null;
    }
    next.scored = parseInt(next.home, 10) > parseInt(before.home, 10) ? 'home'
      : parseInt(next.away, 10) > parseInt(before.away, 10) ? 'away' : null;
  }
  board.set(id, next);
  for (const fn of listeners) fn(id, next);
  return next.scored;
}

/** The latest score anyone has seen for this fixture, or undefined. */
export const scoreOf = (id: string): Score | undefined => board.get(id);

/** Seed the board without announcing anything — for a screen's own first load. */
export function seed(id: string, home: string, away: string, extra?: { homeRedCards?: number; awayRedCards?: number }) {
  if (!id || !legible(home) || !legible(away) || board.has(id)) return;
  const s: Score = { home: String(home), away: String(away), homeRedCards: extra?.homeRedCards, awayRedCards: extra?.awayRedCards, scored: null, minute: '', player: '', at: Date.now() };
  board.set(id, s);
  // Seeded as a source in its own right, so the leader can never fall below the
  // score the screen was already showing when it started watching.
  sources.set(id, new Map([['seed', s]]));
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// ---- status ------------------------------------------------------------------
//
// The same board, for whether a match is still running. A goal is not the only
// thing worth telling someone about — the final whistle on a match they starred
// is the other — and "it stopped being live" is the only way any of the three
// providers says so.

export type Status = { live: boolean; label: string };

const statuses = new Map<string, Status>();
const statusListeners = new Set<(id: string, now: Status, was: Status | undefined) => void>();

export const statusOf = (id: string): Status | undefined => statuses.get(id);

export function publishStatus(id: string, live: boolean, label: string) {
  if (!id) return;
  const was = statuses.get(id);
  if (was && was.live === live && was.label === label) return;
  const now: Status = { live, label };
  statuses.set(id, now);
  for (const fn of statusListeners) fn(id, now, was);
}

export function subscribeStatus(
  fn: (id: string, now: Status, was: Status | undefined) => void
): () => void {
  statusListeners.add(fn);
  return () => { statusListeners.delete(fn); };
}
