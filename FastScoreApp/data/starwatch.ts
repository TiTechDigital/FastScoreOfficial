// The starred matches, watched wherever the user happens to be.
//
// The Home list's poll (data/livescores.ts) only covers the rows currently on
// screen, and the match screen's watcher only runs while that screen is open. A
// starred match has to be followed regardless: the user starred it precisely so
// they could go and look at something else.
//
// So this is a second, much smaller loop over just the starred set — a handful of
// fixtures, each on the cheapest endpoint its provider has (the same three
// data/pulse.ts races). It writes to the shared board, which is what the alerts
// and every open screen read from, so nothing else needs to know it exists.

import { fsPulse } from './fs';
import { espnPulse } from './espn';
import { fmbPulse } from './fmb';
import { publish, publishStatus } from './goals';
import { subscribeStars, starredEntries } from './starred';

// A starred match is a handful of fixtures, not a thousand, so this can poll as
// hard as the match screen's own watcher without costing anything meaningful.
const EVERY_MS = 4_000;

// Once nothing is starred there is nothing to poll, so the loop stops rather than
// idling. Starring something restarts it.
let timer: any = null;
let running = false;

type Ref =
  | { kind: 'fs'; navId: string; id: string }
  | { kind: 'espn'; navId: string; league: string; id: string }
  | { kind: 'fmb'; navId: string; id: string; day: Date };

// `at` is when the match was starred, which for a FotMob id is the day whose
// fixture list has to be asked for — always the match's own day or the one either
// side of it, which is the window that feed covers anyway.
function refOf(navId: string, at: number): Ref | null {
  const p = navId.split(':');
  if (p[0] === 'fs' && p[2]) return { kind: 'fs', navId, id: p[2] };
  if (p[0] === 'espn' && p[2]) return { kind: 'espn', navId, league: p[1], id: p[2] };
  if (p[0] === 'fmb' && p[1]) return { kind: 'fmb', navId, id: p[1], day: new Date(at) };
  return null;
}

async function round() {
  const list = starredEntries()
    .map(([id, m]) => refOf(id, m.at))
    .filter(Boolean) as Ref[];
  if (!list.length) { stop(); return; }

  await Promise.allSettled(list.map(async (r) => {
    if (r.kind === 'fs') {
      const p = await fsPulse(r.id, EVERY_MS / 2);
      if (!p) return;
      const last = p.goals[p.goals.length - 1];
      const [h, a] = p.score.split('-');
      // Flashscore's pulse feed is the only one of the three that names the
      // scorer this cheaply, which is what puts a name in the alert.
      publish(r.navId, h, a, { minute: last?.minute, player: last?.player, source: 'fs' });
      // It carries no status though, so full time for a Flashscore-only fixture
      // is left to whichever other watcher sees it first.
      return;
    }
    const p = r.kind === 'espn'
      ? await espnPulse(r.league, r.id, EVERY_MS / 2)
      : await fmbPulse(r.id, r.day, EVERY_MS / 2);
    if (!p) return;
    const [h, a] = p.score.split('-');
    publish(r.navId, h, a, { minute: p.minute != null ? `${p.minute}'` : '', source: r.kind });
    publishStatus(r.navId, p.live, p.label);
  }));
}

function loop() {
  if (!running) return;
  void round().finally(() => { if (running) timer = setTimeout(loop, EVERY_MS); });
}

function stop() {
  running = false;
  clearTimeout(timer);
  timer = null;
}

function sync() {
  if (!starredEntries().length) { stop(); return; }
  // The board is seeded where the star is pressed, from the score the row was
  // actually showing (see MatchRow) — so the first poll here is a comparison
  // rather than an announcement of a goal scored before anyone was watching.
  if (!running) { running = true; loop(); }
}

/** Begin following the starred set. Called once, from data/warm.ts. */
export function startStarWatch() {
  subscribeStars(sync);
  sync();
}
