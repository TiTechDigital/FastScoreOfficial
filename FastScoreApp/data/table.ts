// The live table.
//
// A league table is published as of the last completed round: while a Saturday
// is being played it is already out of date, and the position that matters to
// someone watching is the one the standings would show if every match in play
// ended right now. This projects that — the same rows, with the in-progress
// results applied and the order recomputed.
//
// It never replaces the published table silently: rows carry `playing` and the
// number of places they moved, so the screen can label it and show the movement.

import type { TableRowVM } from './logic';
import type { Sec } from './espn';
import { daySectionsStream, sameLeagueName } from './day';
import { matchScore } from './bzz';

export type LiveTableRow = TableRowVM & {
  // This club is in a match that is in progress right now.
  playing?: boolean;
  // Places gained (positive) or lost (negative) against the published table.
  move?: number;
};

export type LiveTable = {
  /** The projection: the published table with every match in play applied. */
  rows: LiveTableRow[];
  /**
   * The published table as it stands — the official one — with only the
   * `playing` marks added. This is what is shown by default; the projection is
   * one tap away (components/StandingsTable.tsx LiveTableSwitch).
   */
  official: LiveTableRow[];
  // How many matches from this competition are in play. Zero means the projection
  // is identical to the published table and the screen should not label it live.
  playing: number;
};

const goalsOf = (v: string | number): number | null => {
  const n = parseInt(String(v), 10);
  return isFinite(n) ? n : null;
};

// Table rows and match rows come from different providers often enough that the
// club name has to be matched fuzzily — the same comparison the day merge uses.
// A weak hit is worse than no hit: crediting three points to the wrong club
// moves two rows that should not have moved. 40 is matchScore's plural-tail
// floor ("Aalesund"/"Aalesunds"); anything below that is a coincidence.
const MIN_NAME_SCORE = 40;

function findRow(rows: LiveTableRow[], name: string): number {
  let best = -1, bestScore = 0;
  rows.forEach((r, i) => {
    const s = matchScore(r.name, name);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return bestScore >= MIN_NAME_SCORE ? best : -1;
}

// Apply every in-progress match to a copy of the published table, then re-sort.
export function projectLive(published: TableRowVM[], live: Sec['matches']): LiveTable {
  if (!published.length || !live.length) return { rows: published, official: published, playing: 0 };

  const rows: LiveTableRow[] = published.map((r) => ({ ...r }));
  const gdOf = (r: LiveTableRow) => parseInt(String(r.gd).replace('+', ''), 10) || 0;
  const gd = rows.map(gdOf);
  let playing = 0;

  for (const m of live) {
    const hg = goalsOf(m.homeScore), ag = goalsOf(m.awayScore);
    if (hg == null || ag == null) continue;
    const h = findRow(rows, m.homeName), a = findRow(rows, m.awayName);
    // Both clubs have to be in this table — a cup tie against a side from another
    // division would otherwise credit points to nobody's league position.
    if (h < 0 || a < 0 || h === a) continue;

    // Only matches in play are projected. This used to be inverted — live
    // matches were marked `playing` and then `continue`d past, so the one thing
    // the projection exists to do never happened and the tab showed the
    // published table with a "live" label on it. Finished matches are left
    // alone on purpose: the published standings already include them, and
    // adding them again would count every result twice.
    if (!m.live) continue;

    playing++;
    rows[h].playing = true;
    rows[a].playing = true;

    rows[h].played += 1;
    rows[a].played += 1;
    gd[h] += hg - ag;
    gd[a] += ag - hg;
    if (hg > ag) { rows[h].w += 1; rows[h].pts += 3; rows[a].l += 1; }
    else if (ag > hg) { rows[a].w += 1; rows[a].pts += 3; rows[h].l += 1; }
    else { rows[h].pts += 1; rows[a].pts += 1; }
  }

  if (!playing) return { rows: published, official: published, playing: 0 };

  const official: LiveTableRow[] = published.map((r, i) => (rows[i].playing ? { ...r, playing: true } : r));

  rows.forEach((r, i) => { r.gd = (gd[i] > 0 ? '+' : '') + gd[i]; });

  // Points, then goal difference, then goals-for is the near-universal order and
  // the only one derivable from what a table row carries. Competitions that
  // separate level teams on head-to-head will occasionally disagree by a place —
  // which is why this is presented as a projection, not as the table.
  const was = new Map(rows.map((r) => [r.name, r.pos]));
  rows.sort((x, y) => y.pts - x.pts || gdOf(y) - gdOf(x) || x.name.localeCompare(y.name));
  rows.forEach((r, i) => {
    r.pos = i + 1;
    const before = was.get(r.name);
    r.move = before ? before - r.pos : 0;
  });

  // The zone bands belong to a finishing position, not to a club, so they stay
  // with the position rather than travelling with the team that moved.
  const zones = published.map((r) => ({ zone: r.zone, zoneLabel: r.zoneLabel }));
  rows.forEach((r, i) => { r.zone = zones[i]?.zone ?? 'transparent'; r.zoneLabel = zones[i]?.zoneLabel; });

  return { rows, official, playing };
}

// The in-progress matches of one competition, taken from the live union. Every
// feed behind it is the same one the Home list already loaded, so on a warm cache
// this costs nothing; on a cold one it is off the detail screen's critical path.
export function liveMatchesFor(
  leagueName: string, country: string, teams?: { home: string; away: string }
): Promise<Sec['matches']> {
  if (!leagueName) return Promise.resolve([]);
  return new Promise((resolve) => {
    // Both of these exist because the emit below can fire *synchronously*, from
    // inside daySectionsStream itself, and on a warm app it always does: the day
    // union is cached in memory and handed straight back to a new subscriber
    // (see cached() in data/day.ts), so the callback runs before the call that
    // installed it has returned.
    //
    // That is what broke the live table everywhere. `cancel` was referenced
    // inside the callback and assigned from the call's return value, so on the
    // synchronous path it was read in its temporal dead zone — a ReferenceError
    // thrown inside the promise executor, which rejected this promise instead of
    // resolving it, on every competition, every time. The caller's .catch left
    // the projection with an empty match list and the tab showed the published
    // table with nothing live on it.
    let done = false;
    let cancel: (() => void) | null = null;
    // Every emit up to `done` was being taken, which in practice meant the first
    // one — ESPN alone. ESPN carries 144 matches a day against Flashscore's
    // 1077, so for any competition ESPN does not index the answer was reliably
    // an empty list and the Table tab showed the published standings with
    // nothing projected onto them. The whole union is needed, and after
    // data/warm.ts it is normally already built, so waiting for it costs
    // nothing.
    const started = daySectionsStream(new Date(), (feed) => {
      if (!feed.done || done) return;
      done = true;
      const out: Sec['matches'] = [];
      // Country is a tiebreaker, not a filter: providers spell it differently
      // ("England" / "ENG") and a competition that matches on name alone is
      // still the right one when nothing else claims the name.
      const named = feed.sections.filter((s) => sameLeagueName(s.name, leagueName));
      const exact = named.filter((s) => !s.country || !country || s.country === country);
      // The three providers do not agree on what a competition is called, and the
      // detail screen carries whichever of them answered for this fixture: ESPN's
      // "Mexican Liga BBVA MX" against the union's "Liga MX". When the name finds
      // nothing, the fixture itself does — it is in the same section as the rest
      // of its round, whatever that section is called.
      const byClub = named.length ? [] : feed.sections.filter((s) =>
        teams && s.matches.some((m) =>
          findRow([{ name: m.homeName } as LiveTableRow], teams.home) === 0 &&
          findRow([{ name: m.awayName } as LiveTableRow], teams.away) === 0));
      for (const s of (exact.length ? exact : named.length ? named : byClub)) out.push(...s.matches);
      cancel?.();
      resolve(out);
    });
    cancel = started;
    // The synchronous path resolved before `cancel` existed, so the subscription
    // it never got to close is closed here instead.
    if (done) started();
  });
}

// Published table + whatever that competition currently has in play.
export async function liveTableFor(
  published: TableRowVM[], leagueName: string, country: string
): Promise<LiveTable> {
  if (!published.length) return { rows: published, official: published, playing: 0 };
  const live = await liveMatchesFor(leagueName, country);
  return projectLive(published, live);
}
