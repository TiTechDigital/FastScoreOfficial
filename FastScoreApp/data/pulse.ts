// Goal detection, raced across all three providers.
//
// The premise, measured on live matches on 2026-08-01: no provider is reliably
// first. Over a five-minute window Flashscore led 15 score changes, FotMob 7,
// ESPN 1 — and where the same goal could be compared across sources the loser
// trailed by 36s and 92s. So the way to be faster than any one of Flashscore,
// Sofascore or FotMob is not to poll harder than they do. It is to subscribe to
// all three and take whichever fires first. Their own apps each read one feed.
//
// What makes this affordable is picking the right endpoint per provider. Measured
// wire sizes (all three serve gzip/brotli):
//
//   Flashscore  df_sui_1_{id}    0.2 KB    ~70ms   ← per match, effectively free
//   ESPN        {league}/scoreboard 12 KB  ~40ms   ← per league, not the 376 KB summary
//   FotMob      matches?date     ~30 KB    ~50ms   ← whole day, shared with the LIVE tab
//
// The heavy surfaces are deliberately untouched here: ESPN's all-leagues
// scoreboard is 100 KB per call and Flashscore's day feed over a megabyte
// decoded. Those stay on the slow path in data/day.ts.
//
// Nothing here fetches match detail. A goal fires the callback immediately off
// whichever provider saw it; the screen patches its own scoreline from that and
// lets the full three-source merge catch up on its own slower schedule.

import { fsPulse } from './fs';
import { espnPulse } from './espn';
import { fmbPulse } from './fmb';
import type { MatchRefs } from './detail';

export type GoalEvent = {
  score: string;            // "2-1" as the winning source reported it
  isHome: boolean | null;   // which side scored, when the source says
  minute: string;           // "67'" — best available, may be empty
  player: string;           // scorer, only Flashscore's feed carries it this cheaply
  own: boolean;             // an own goal: `player` is on the side that did NOT get it
  penalty: boolean;         // from the spot
  source: 'fs' | 'espn' | 'fmb';
  at: number;               // Date.now() the change was first seen
};

export type PulseState = { score: string; minute: number | null; source: GoalEvent['source'] };

// 1.5s for the match on screen, 5s for the day-wide feed the LIVE tab shares.
// Flashscore's own app refreshes on roughly a two-second beat, so matching it is
// not enough to be ahead of it — the per-match feed costs 0.2 KB, which is cheap
// enough to poll under its interval rather than at it.
//
// Flashscore's per-match feed is the only one cheap enough for the fast tier, so
// the other two ride the slower one — which is fine, because being first only
// requires *one* of the three to be quick on any given goal.
export const WATCH_MS = 1_500;
export const DAY_MS = 5_000;

const goalsOf = (score: string): number => {
  const [h, a] = score.split('-').map((s) => parseInt(s, 10));
  return (isNaN(h) ? 0 : h) + (isNaN(a) ? 0 : a);
};

const sideOf = (before: string, after: string): boolean | null => {
  const b = before.split('-').map((s) => parseInt(s, 10));
  const a = after.split('-').map((s) => parseInt(s, 10));
  if (b.length !== 2 || a.length !== 2 || b.some(isNaN) || a.some(isNaN)) return null;
  if (a[0] > b[0]) return true;
  if (a[1] > b[1]) return false;
  return null;
};

// A scoreline is only worth reporting when it is legible and it moved forward.
// Providers publish "-" before kick-off and briefly disagree during a VAR check,
// so a score going *down* is treated as a correction, adopted silently, and never
// announced as a goal.
const usable = (s: string | undefined): s is string => !!s && /^\d+-\d+$/.test(s);

/**
 * Watch one fixture across every provider that has it. Calls `onGoal` the moment
 * any of them reports a higher aggregate score, and `onScore` on every observed
 * scoreline so the screen can stay in step even for corrections.
 *
 * Returns a cancel function. Safe to call with partial refs — a match only one
 * provider lists is simply watched on that one.
 */
export function watchMatch(
  refs: MatchRefs | undefined,
  opts: { kickoff?: Date | null; initialScore?: string; everyMs?: number },
  handlers: { onGoal?: (e: GoalEvent) => void; onScore?: (s: PulseState) => void }
): () => void {
  if (!refs) return () => {};
  const everyMs = opts.everyMs ?? WATCH_MS;
  let alive = true;
  let timer: any;

  // Each provider's own latest reading, kept separately. Sharing one "last score"
  // between them is wrong and was measurably so: ESPN sat on 0-1 while Flashscore
  // and FotMob had already moved to 0-2, and a last-write-wins value flapped
  // between the two, re-announcing the same goal every couple of seconds. What
  // the screen follows is the *leader* — the highest scoreline anyone is
  // reporting — which only moves up when someone genuinely sees a new goal.
  const latest = new Map<GoalEvent['source'], string>();

  // Seeded from what the screen already shows, so the very first poll can fire a
  // goal instead of being spent establishing a baseline.
  let best = usable(opts.initialScore) ? opts.initialScore : '';

  const day = opts.kickoff && isFinite(opts.kickoff.getTime()) ? opts.kickoff : new Date();

  const report = (
    score: string, minute: string, player: string, source: GoalEvent['source'],
    kind: { own?: boolean; penalty?: boolean } = {}
  ) => {
    if (!usable(score)) return;
    latest.set(source, score);

    // Whoever is furthest ahead leads. A provider that lags simply never wins,
    // rather than dragging everyone back to its stale number.
    // Computed over the providers only, never anchored on `best` — otherwise the
    // maximum could never come down and a reversed goal would be stuck on screen.
    let maxTotal = -1;
    for (const s of latest.values()) maxTotal = Math.max(maxTotal, goalsOf(s));
    if (maxTotal < 0) return;

    // Equal totals can still disagree about who scored — 2-0 against 1-1 was seen
    // live. That is not new information, so the standing value wins and the
    // disagreement is left alone rather than flip-flopping the header.
    if (best && goalsOf(best) === maxTotal) return;

    let leader = '', leaderSource = source;
    for (const [src, s] of latest) {
      if (goalsOf(s) === maxTotal) { leader = s; leaderSource = src; break; }
    }
    if (!leader || leader === best) return;

    const grew = goalsOf(leader) > goalsOf(best);
    const side = sideOf(best, leader);
    const previous = best;
    best = leader;
    handlers.onScore?.({ score: leader, minute: null, source: leaderSource });

    // Down or sideways is a correction — a VAR check, or a provider fixing its own
    // mistake. Adopt it silently: announcing it would fire a goal alert for a goal
    // being taken away. It can only happen once the leader itself comes down,
    // because nothing else can lower the maximum.
    if (grew && previous) handlers.onGoal?.({
      score: leader, isHome: side, minute, player,
      own: !!kind.own, penalty: !!kind.penalty,
      source: leaderSource, at: Date.now(),
    });
  };

  // All three are fired together and whichever resolves first wins the round —
  // that race is the entire point, so none of them may await another.
  const round = async () => {
    const jobs: Promise<void>[] = [];
    if (refs.fs) {
      jobs.push(fsPulse(refs.fs.id, everyMs / 2).then((p) => {
        if (!alive || !p) return;
        const last = p.goals[p.goals.length - 1];
        report(p.score, last?.minute || '', last?.player || '', 'fs', { own: last?.own, penalty: last?.penalty });
      }).catch(() => {}));
    }
    if (refs.espn) {
      jobs.push(espnPulse(refs.espn.league, refs.espn.id, DAY_MS / 2).then((p) => {
        if (!alive || !p) return;
        // No scorer and no kind from this feed; both stay unset rather than false-y
        // by accident. Nothing names an own goal without a name to go with it.
        report(p.score, p.minute != null ? `${p.minute}'` : '', '', 'espn');
      }).catch(() => {}));
    }
    if (refs.fmb) {
      jobs.push(fmbPulse(refs.fmb.id, day, DAY_MS / 2).then((p) => {
        if (!alive || !p) return;
        report(p.score, p.minute != null ? `${p.minute}'` : '', '', 'fmb');
      }).catch(() => {}));
    }
    await Promise.allSettled(jobs);
  };

  const loop = async () => {
    await round();
    if (alive) timer = setTimeout(loop, everyMs);
  };
  void loop();

  return () => { alive = false; clearTimeout(timer); };
}
