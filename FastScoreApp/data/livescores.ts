// Live scores for the Home list.
//
// The list itself is a three-source union that takes real work to rebuild — a
// megabyte from Flashscore and a full fuzzy merge — so it cannot be re-run every
// few seconds without the screen stuttering. But a scoreline is four characters,
// and it is the only thing on a match row that changes while the row is on
// screen.
//
// So the rows stay put and only their scores are polled, off the two cheap
// day-wide feeds: FotMob's day list (~30 KB) and ESPN's all-competitions
// scoreboard (~100 KB, and shared with the LIVE tab's own loader).
//
// Those two are not enough on their own. Measured on a live LIVE tab: of 84
// matches in progress, 23 came from ESPN and 19 from FotMob — and 42, exactly
// half, came from Flashscore alone. Those are the lower divisions neither of the
// other two indexes, and polling the day feeds left every one of them frozen at
// whatever score the union was built with. Flashscore's *day* feed is indeed too
// expensive to poll, but its per-match one is 0.2 KB, so those rows are polled
// individually instead — 42 of them costs less per round than one ESPN
// scoreboard call.
//
// A row is found by fixture identity, not by id: the row on screen may have come
// from any of the three providers, so it is matched on kick-off slot plus the two
// club names, the same join the union itself uses (RowLookup in data/day.ts).

import { espnLiveSections, type Sec } from './espn';
import { fmbDaySections } from './fmb';
import { fsPulse, fsLiveSections } from './fs';
import { RowLookup, notStarted } from './day';
import { publish, publishStatus, seed, scoreOf, subscribe } from './goals';

type Row = Sec['matches'][number];

export type LiveScore = {
  homeScore: string;
  awayScore: string;
  homeRedCards?: number;
  awayRedCards?: number;
  timeLabel: string;
  live: boolean;
  // Set for a few seconds after this row's score moved, so the row can light up
  // the side that scored. Null the rest of the time.
  flash: 'home' | 'away' | null;
  /**
   * When that flash was lit, ms. Per row, because the expiry is per row.
   *
   * There used to be one timer for the whole list, reset by every goal anywhere
   * in it — so on a Saturday evening a row lit at 8:01 was still lit at 8:03,
   * because other matches kept pushing the single deadline back, and then every
   * flash on the page went out at once.
   */
  flashAt?: number;
};

// Two cadences, because the sources are three orders of magnitude apart in cost.
//
// The fast one is Flashscore's per-match feed: 0.2 KB a fixture, and measurably
// the first of the three to publish a goal. Ninety of them at 2s is ~9 KB/s,
// which is what it takes to be level with Flashscore's own app rather than a
// poll-interval behind it.
//
// The slow one is the day-wide feeds, which cannot go faster: FotMob's list is
// 30 KB and ESPN's all-competitions scoreboard 100 KB. They are the safety net
// for fixtures Flashscore does not have, not the thing that catches goals first.
//
// The two run as independent loops. They used to be one, with the day feeds
// awaited *before* the per-match calls were even fired — so the fastest source in
// the app was gated behind the slowest, and a goal took the ESPN round-trip plus
// the interval to appear.
export const HOME_PULSE_MS = 2_000;
export const HOME_DAY_MS = 6_000;

// How long a scoring row stays lit.
const FLASH_MS = 12_000;

// A ceiling on the per-match Flashscore polls, so a Saturday evening with 300
// lower-division matches in play cannot turn a 0.2 KB call into 60 KB a round.
// Rows past it still update whenever the union itself refreshes.
const MAX_FS_POLLS = 90;

const num = (v: string | number): number => {
  const n = parseInt(String(v), 10);
  return isFinite(n) ? n : -1;
};

/**
 * Keep the scores of `sections` current. `onPatch` is called with a nav-id →
 * score map every time anything changes, including when a flash expires.
 *
 * Returns a cancel function. The rows themselves are never rebuilt — the caller
 * merges the patch over its own row props.
 */
export function watchScores(
  sections: Sec[],
  onPatch: (patch: Map<string, LiveScore>) => void,
  everyMs = HOME_PULSE_MS,
  dayMs = HOME_DAY_MS
): () => void {
  // Only rows that can still move are worth watching. A finished match keeps
  // whatever the union gave it.
  const targets = new Map<string, Row>();
  const lookup = new RowLookup<string>();
  // Every live row that Flashscore also carries, addressed for the fast poll.
  // Rows Flashscore itself listed give up their id directly (`fs:{day}:{id}`);
  // the rest are resolved against its day feed below, which matters because most
  // of a LIVE tab is owned by ESPN or FotMob and those rows were previously stuck
  // on the slow tier.
  const fast = new Map<string, string>();   // nav id → Flashscore event id

  // A `fs:`-prefixed nav id *is* the Flashscore address, so putting one of those
  // rows on the fast lane costs nothing and needs no day feed. Called both at
  // startup and whenever a slow-lane round reports a row has gone live, so a
  // fixture that kicks off mid-session is on the 2s tier within one slow round
  // instead of waiting up to a minute for the next resolveFast().
  function arm(id: string) {
    if (!id.startsWith('fs:') || fast.has(id) || fast.size >= MAX_FS_POLLS) return;
    const eventId = id.split(':')[2] || '';
    if (eventId) fast.set(id, eventId);
  }

  for (const s of sections) {
    for (const m of s.matches) {
      const nav = m?.nav as { type: string; id?: string } | undefined;
      const id = nav?.id ? String(nav.id) : '';
      if (!id || targets.has(id)) continue;
      targets.set(id, m);
      lookup.set(m, id);
      if (m.live) arm(id);
    }
  }
  if (!targets.size) return () => {};

  // The board is seeded from the rows as they stand, so the first observation of
  // a score establishes a baseline instead of announcing every goal already in
  // the list as though it had just happened.
  for (const [id, m] of targets) seed(id, String(m.homeScore), String(m.awayScore), { homeRedCards: m.homeRedCards, awayRedCards: m.awayRedCards });

  let alive = true;
  let timer: any;
  let dayTimer: any;
  let resolveTimer: any;
  let flashTimer: any;
  const state = new Map<string, LiveScore>();

  const baseline = (id: string): LiveScore => {
    const target = targets.get(id)!;
    const known = scoreOf(id);
    return {
      homeScore: known?.home ?? String(target.homeScore),
      awayScore: known?.away ?? String(target.awayScore),
      homeRedCards: known?.homeRedCards ?? target.homeRedCards,
      awayRedCards: known?.awayRedCards ?? target.awayRedCards,
      timeLabel: String(target.timeLabel ?? ''),
      live: !!target.live,
      flash: null,
    };
  };

  // The flash this row should still be showing. Carrying `before.flash` forward
  // unconditionally is what let a light outlive its own deadline: every later
  // observation of the same fixture copied it over again.
  const carry = (before: LiveScore, now: number): Pick<LiveScore, 'flash' | 'flashAt'> =>
    before.flash && now - (before.flashAt ?? 0) < FLASH_MS
      ? { flash: before.flash, flashAt: before.flashAt }
      : { flash: null, flashAt: undefined };

  // One observation of one fixture's score. `timeLabel` and `live` are optional:
  // the per-match Flashscore poll carries a score but no clock, and must not
  // blank the minute the day feeds put there.
  //
  // The score itself is not decided here — it goes to the shared board
  // (data/goals.ts), which is what the match screen writes to as well. Whoever
  // sees a goal first announces it and everyone else is told; that is what keeps
  // the Home row and an open match screen showing the same number at the same
  // moment.
  const applyTo = (id: string, h: number, a: number, timeLabel: string | null, live: boolean | null, source: string, homeReds?: number, awayReds?: number) => {
    const target = targets.get(id);
    if (!target) return false;

    const before = state.get(id) || baseline(id);
    const side = h >= 0 && a >= 0 ? publish(id, String(h), String(a), { source, homeRedCards: homeReds, awayRedCards: awayReds }) : null;
    // Whether the match is still running goes on the board too — the final
    // whistle on a starred match is worth an alert (data/notify.ts), and "it
    // stopped being live" is the only way any provider announces one.
    if (live !== null) publishStatus(id, live, timeLabel ?? before.timeLabel);
    // A finished fixture is still a slot in the fast lane, and the lane is capped.
    // Giving the slot back is what lets an evening's later kick-offs get onto it
    // at all once ninety matches have been in play.
    if (live === false) fast.delete(id);
    if (live === true) arm(id);
    const known = scoreOf(id);
    const now = Date.now();

    const next: LiveScore = {
      // The board arbitrates: a provider reporting a lower total than the board
      // already holds is lagging or mid-VAR-check, and its number never lands.
      homeScore: known?.home ?? before.homeScore,
      awayScore: known?.away ?? before.awayScore,
      homeRedCards: known?.homeRedCards ?? homeReds ?? before.homeRedCards,
      awayRedCards: known?.awayRedCards ?? awayReds ?? before.awayRedCards,
      timeLabel: timeLabel ?? before.timeLabel,
      live: live ?? before.live,
      ...(side ? { flash: side, flashAt: now } : carry(before, now)),
    };
    const same = next.homeScore === before.homeScore && next.awayScore === before.awayScore
      && next.homeRedCards === before.homeRedCards && next.awayRedCards === before.awayRedCards
      && next.timeLabel === before.timeLabel && next.live === before.live && next.flash === before.flash;
    state.set(id, next);
    if (side) scheduleFlashSweep();
    return !same;
  };

  // A row from one of the day feeds. Its own nav id joins exactly when the same
  // provider listed it, which most of the list is; the fuzzy fixture join catches
  // the rest — a Flashscore-listed row being updated off FotMob's feed. Measured
  // over a live LIVE tab, the two together resolve every row both feeds carry.
  const apply = (row: Row, source: string) => {
    const own = (row?.nav as { id?: string } | undefined)?.id;
    const id = (own && targets.has(String(own)) ? String(own) : undefined) ?? lookup.get(row);
    if (!id) return false;
    // A fixture that has not kicked off has no score to report. ESPN publishes a
    // postponed match in its `post` state carrying a real 0-0, and left alone that
    // 0-0 went onto the board and put a nought back on a row the merge had already
    // blanked to "–". The clock and the status still come through.
    const blank = notStarted(row);
    return applyTo(
      id,
      blank ? -1 : num(row.homeScore),
      blank ? -1 : num(row.awayScore),
      String(row.timeLabel ?? ''), !!row.live, source, row.homeRedCards, row.awayRedCards
    );
  };

  /**
   * Put out the lights that are actually due, and come back for the next one.
   *
   * Still one timer rather than one per row — dozens of goals an hour would be
   * dozens of timers — but it now clears each row on its own deadline and
   * reschedules itself for the earliest flash still burning, instead of clearing
   * the whole page whenever the last goal in the list happened to expire.
   */
  const clearFlashes = () => {
    if (!alive) return;
    const now = Date.now();
    let changed = false;
    for (const [id, v] of state) {
      if (!v.flash) continue;
      if (now - (v.flashAt ?? 0) < FLASH_MS) continue;
      state.set(id, { ...v, flash: null, flashAt: undefined });
      changed = true;
    }
    if (changed) onPatch(new Map(state));
    scheduleFlashSweep();
  };

  const scheduleFlashSweep = () => {
    clearTimeout(flashTimer);
    if (!alive) return;
    const now = Date.now();
    let soonest = Infinity;
    for (const v of state.values()) {
      if (!v.flash) continue;
      soonest = Math.min(soonest, (v.flashAt ?? now) + FLASH_MS - now);
    }
    if (soonest === Infinity) return;
    flashTimer = setTimeout(clearFlashes, Math.max(250, soonest));
  };

  // Which Flashscore fixture each live row is, for the rows Flashscore did not
  // itself list. Its day feed is the expensive one, but it is the same response
  // the Home union already fetched and it is cached, so this is a lookup rather
  // than a download. Re-run occasionally to pick up matches that have since
  // kicked off.
  const resolveFast = async () => {
    if (fast.size >= MAX_FS_POLLS) return;
    try {
      const secs = await fsLiveSections(new Date());
      for (const sec of secs) {
        for (const m of sec.matches) {
          if (fast.size >= MAX_FS_POLLS) return;
          const navId = lookup.get(m);
          if (!navId || fast.has(navId)) continue;
          const eventId = String((m as any).eventId || '');
          if (eventId) fast.set(navId, eventId);
        }
      }
    } catch {}
  };

  // The fast lane: one 0.2 KB call per live fixture, all fired together. Nothing
  // here awaits the day feeds — that gating is what put the app a poll behind
  // Flashscore in the first place.
  const fastRound = async () => {
    if (!fast.size) return;
    const entries = [...fast];
    const pulses = await Promise.allSettled(
      entries.map(([navId, eventId]) =>
        fsPulse(eventId, everyMs / 2).then((p) => ({ navId, p })))
    );
    if (!alive) return;
    let changed = false;
    for (const r of pulses) {
      if (r.status !== 'fulfilled' || !r.value.p) continue;
      const [h, a] = r.value.p.score.split('-');
      // No clock in this feed, so the minute the day feeds put on the row stays.
      if (applyTo(r.value.navId, num(h), num(a), null, null, 'fs', r.value.p.homeRedCards, r.value.p.awayRedCards)) changed = true;
    }
    if (changed) onPatch(new Map(state));
  };

  // The slow lane: the two day-wide feeds. These carry the clock and the
  // live/finished status, and cover whatever Flashscore does not have.
  const dayRound = async () => {
    const now = new Date();
    const feeds = await Promise.allSettled([
      fmbDaySections(now, dayMs / 2),
      // 100 KB a call over two days — it rides a slower tier still and only has
      // to win the race sometimes.
      espnLiveSections(now, Math.max(20_000, dayMs * 3)),
    ]);
    if (!alive) return;
    // The feeds are named so the board can tell them apart — a source that lags
    // must never drag back a score another one has already moved on
    // (data/goals.ts).
    let changed = false;
    const named: [string, typeof feeds[number]][] = [['fmb', feeds[0]], ['espn', feeds[1]]];
    for (const [source, f] of named) {
      if (f.status !== 'fulfilled') continue;
      for (const sec of f.value) for (const m of sec.matches) if (apply(m, source)) changed = true;
    }
    if (changed) onPatch(new Map(state));
  };

  // Anything published from outside this watcher — an open match screen's own
  // per-fixture race, or the starred-match loop — lands on the row immediately
  // rather than waiting for the next round here.
  const unsubscribe = subscribe((id, s) => {
    if (!alive || !targets.has(id)) return;
    const before = state.get(id) || baseline(id);
    const sameScore = before.homeScore === s.home && before.awayScore === s.away;
    const sameReds = before.homeRedCards === s.homeRedCards && before.awayRedCards === s.awayRedCards;
    if (sameScore && sameReds && !s.scored) return;
    const now = Date.now();
    state.set(id, {
      ...before,
      homeScore: s.home,
      awayScore: s.away,
      homeRedCards: s.homeRedCards ?? before.homeRedCards,
      awayRedCards: s.awayRedCards ?? before.awayRedCards,
      ...(s.scored ? { flash: s.scored, flashAt: now } : carry(before, now)),
    });
    scheduleFlashSweep();
    onPatch(new Map(state));
  });

  // Fixed rate, not fixed gap. A round of the fast lane is 90 calls through an
  // 8-deep gate (data/fs.ts), so it takes real time — and sleeping the full
  // interval *after* it finished made the true cadence `round + everyMs`, drifting
  // to four or five seconds exactly when the most matches were live. The elapsed
  // time is subtracted instead, with a floor so a slow round cannot turn into a
  // busy loop.
  const loop = async (run: () => Promise<void>, ms: number, set: (t: any) => void) => {
    const started = Date.now();
    try { await run(); } catch {}
    const wait = Math.max(250, ms - (Date.now() - started));
    if (alive) set(setTimeout(() => void loop(run, ms, set), wait));
  };

  // Not chained: resolving the Flashscore ids may have to wait on that day feed,
  // and the rows Flashscore itself listed are already addressable. The fast lane
  // starts now and widens as the lookup lands.
  void resolveFast();
  void loop(fastRound, everyMs, (t) => { timer = t; });
  void loop(dayRound, dayMs, (t) => { dayTimer = t; });
  // New fixtures kick off all afternoon; without this the ones Flashscore did not
  // itself list would never join the fast lane. Rows that *did* come from
  // Flashscore arm themselves the moment a day feed says they went live (arm()
  // above), which is the cheap majority — this scan is only for the rest, and it
  // stays on a minute because it needs the megabyte day feed.
  resolveTimer = setInterval(() => { void resolveFast(); }, 60_000);

  return () => {
    alive = false;
    unsubscribe();
    clearTimeout(timer); clearTimeout(dayTimer); clearTimeout(flashTimer);
    clearInterval(resolveTimer);
  };
}
