// Match momentum: which side is on top, minute by minute.
//
// A scoreline says what has happened, and the stats say it in totals. Neither
// says what a viewer coming to a live match actually wants first — who is on top
// *right now*. That is what this is: one signed series, +100 all home, -100 all
// away, sampled per minute and read as a bar chart on the match screen.
//
// Two sources, in this order:
//
//   FotMob    publishes its own model at content.momentum.main.data, already
//             minute/value and already signed home-positive. Where the fixture
//             resolved there, that is the series — it is a better model than
//             anything reconstructible here, it agrees with what FotMob shows,
//             and it costs nothing extra: /matchDetails is already loaded for
//             this screen's faces and ratings.
//
//   ESPN      publishes no momentum at all, but its commentary is Opta's play
//             feed — a hundred-odd incidents per match, each with a type and the
//             team it belongs to (see EspnCommentary). Weighted and decayed,
//             those make the same shape. This is the fallback for every fixture
//             FotMob has no id for, which is most of the lower divisions.
//
// Nothing here throws or invents: a fixture with neither source returns an empty
// series and the card does not draw.

import type { EspnCommentary } from './espn';

export type MomentumPoint = {
  /** Minutes played. Whole minutes from either source; FotMob adds fractions in stoppage. */
  minute: number;
  /** -100 (all away) … +100 (all home). */
  value: number;
};

export type MomentumSeries = {
  points: MomentumPoint[];
  source: 'fotmob' | 'commentary';
};

// the computed model

// What each Opta play is worth, in pressure points, to the side it belongs to.
//
// Calibrated against the one thing a reader checks the graph for: the bar under
// a goal should be the tallest thing on screen, a spell of shots should out-read
// a spell of corners, and possession without incident should read as nothing —
// because it is nothing. Types are ESPN's own `play.type.type` slugs.
const WEIGHTS: Record<string, number> = {
  'goal': 100,
  'penalty-goal': 100,
  'own-goal': 100,
  'penalty-awarded': 70,
  'shot-hit-woodwork': 55,
  'penalty-missed': 50,
  'penalty-saved': 50,
  'shot-on-target': 45,
  'shot-blocked': 25,
  'shot-off-target': 20,
  'corner-awarded': 12,
  'offside': 5,
};

// Plays that count for the *other* side: the team named on a foul is the one
// that committed it, and on a card the one that was shown it. Both are pressure
// by the side they were given away to — a run of fouls conceded in your own half
// is one of the clearer signs of a team under it.
const AGAINST: Record<string, number> = {
  'foul': 4,
  'yellow-card': 5,
  'second-yellow-card': 30,
  'red-card': 35,
  'penalty-conceded': 60,
};

// How long a moment stays on the graph. At a four-minute half-life a goal is
// still the tallest bar around three minutes later and is gone inside ten, which
// is about how long a goal actually changes a match's shape for.
const HALF_LIFE = 4;

// Damping. Without it the first incident of the match — one throw-in-grade foul
// on 2' — reads as 100% one-way pressure, because it is the only thing in the
// sum. This is the weight of "nothing in particular is happening", against which
// real pressure has to argue.
const FLOOR = 22;

type Beat = { minute: number; home: number; away: number };

// One weighted, attributed, timed incident per line of commentary that is one.
function beatsFrom(rows: EspnCommentary[]): Beat[] {
  const out: Beat[] = [];
  for (const c of rows) {
    const kind = c.kind || '';
    const side = c.side || '';
    if (!kind || !side) continue;
    const minute = c.min || 0;
    // A goal on 0' is the kickoff line, not a goal.
    if (minute <= 0) continue;
    const forSide = WEIGHTS[kind];
    if (forSide) {
      out.push({ minute, home: side === 'home' ? forSide : 0, away: side === 'away' ? forSide : 0 });
      continue;
    }
    const against = AGAINST[kind];
    if (against) {
      out.push({ minute, home: side === 'away' ? against : 0, away: side === 'home' ? against : 0 });
    }
  }
  return out;
}

/**
 * The graph, reconstructed from ESPN's play feed.
 *
 * `upTo` is the last minute to draw — the running clock for a live match, and
 * the last incident's minute for one that is over. Both sides decay
 * exponentially from every incident, and the sample is the difference between
 * them against their own total, so a wide-open end-to-end spell reads as level
 * rather than as two hundred points of nothing.
 */
export function momentumFromCommentary(rows: EspnCommentary[], upTo?: number): MomentumSeries {
  const beats = beatsFrom(rows);
  if (beats.length < 6) return { points: [], source: 'commentary' };
  const last = Math.max(upTo || 0, ...beats.map((b) => b.minute));
  const end = Math.min(130, Math.max(1, Math.round(last)));

  const points: MomentumPoint[] = [];
  for (let m = 0; m <= end; m++) {
    let h = 0, a = 0;
    for (const b of beats) {
      if (b.minute > m) continue;
      const decay = Math.pow(0.5, (m - b.minute) / HALF_LIFE);
      // Anything four half-lives old is worth a sixteenth of itself. Dropping it
      // keeps the inner loop off the whole match for every sample.
      if (decay < 0.06) continue;
      h += b.home * decay;
      a += b.away * decay;
    }
    const total = h + a + FLOOR;
    points.push({ minute: m, value: Math.round(((h - a) / total) * 100) });
  }
  return { points, source: 'commentary' };
}

/** FotMob's own series, as it comes off /matchDetails. See fmbMomentum(). */
export function momentumFromFotmob(raw: any): MomentumSeries {
  const data: any[] = raw?.main?.data || [];
  const points: MomentumPoint[] = [];
  for (const p of data) {
    const minute = Number(p?.minute);
    const value = Number(p?.value);
    if (!isFinite(minute) || !isFinite(value)) continue;
    points.push({ minute, value: Math.max(-100, Math.min(100, Math.round(value))) });
  }
  // A series that is one long flat zero is FotMob having the field but no model
  // for this fixture — a straight line down the middle of the card says nothing
  // and looks broken. Treated as no series at all.
  if (points.length < 6 || points.every((p) => p.value === 0)) return { points: [], source: 'fotmob' };
  return { points, source: 'fotmob' };
}
