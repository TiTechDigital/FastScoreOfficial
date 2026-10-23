// Followed teams → matches worth watching.
//
// A star on a match row is one fixture, named. A followed team is a standing
// instruction, and the fixtures it resolves to change every day — so this is the
// piece in between: it reads the day's union (data/teamfeed.ts, free — the Home
// list has already fetched it) and hands data/starred.ts the set of fixtures a
// followed team is about to play, is playing, or has just finished.
//
// From there nothing else has to know that follows exist. data/starwatch.ts
// polls whatever is watched and data/notify.ts alerts on it, exactly as they
// already did for stars.

import { seed } from './goals';
import { followCount, followedTeams, subscribeFollows } from './follows';
import { setAutoWatch, type StarredMatch } from './starred';
import { rowsForTeams, type FeedRow } from './teamfeed';

// The union underneath only changes every 20s (data/warm.ts), so scanning it
// faster than that would find the same rows. What this interval really controls
// is how soon after kick-off a followed team starts being polled.
const EVERY_MS = 10_000;

// The window a fixture is watched for. Early enough that the kick-off alert is
// not the first thing anyone hears about it, and long enough after to cover
// stoppages, extra time and penalties — but bounded, because a team followed for
// a season would otherwise leave every fixture it has ever played in the poller.
const BEFORE_MS = 30 * 60_000;
const AFTER_MS = 4 * 60 * 60_000;

let timer: any = null;
let running = false;

function watchable(row: FeedRow, now: number): boolean {
  const r = row as any;
  // Live beats the clock: a match that kicked off late, or that a provider has
  // the wrong kick-off for, is still a match in progress.
  if (r.live) return true;
  const ko = Date.parse(r.kickoff);
  if (!isFinite(ko)) return false;
  return now >= ko - BEFORE_MS && now <= ko + AFTER_MS;
}

function scan() {
  if (!followCount()) { setAutoWatch(new Map()); return; }
  const now = Date.now();
  const next = new Map<string, StarredMatch>();
  for (const row of rowsForTeams(followedTeams())) {
    const r = row as any;
    const id = String(r.nav?.id || '');
    if (!id || next.has(id) || !watchable(row, now)) continue;
    // The score the feed is already showing becomes the baseline, so a team
    // followed at half time does not announce the goals from the first half.
    // seed() ignores a fixture the board already knows and a score that is not a
    // number, which is what an unstarted match carries — so a match picked up
    // before kick-off is watched from 0-0 with nothing to un-announce.
    seed(id, String(r.homeScore), String(r.awayScore));
    // `at` is the kick-off rather than the moment it was picked up: it is what
    // data/starwatch.ts asks FotMob for the right day's fixture list with.
    const ko = Date.parse(r.kickoff);
    const crest = (logo: any) => (typeof logo === 'string' ? logo : logo?.uri) || undefined;
    next.set(id, {
      home: String(r.homeName),
      away: String(r.awayName),
      homeLogo: crest(r.homeLogo),
      awayLogo: crest(r.awayLogo),
      at: isFinite(ko) ? ko : now,
    });
  }
  setAutoWatch(next);
}

function loop() {
  if (!running) return;
  scan();
  timer = setTimeout(loop, EVERY_MS);
}

function sync() {
  if (!followCount()) {
    running = false;
    clearTimeout(timer);
    timer = null;
    setAutoWatch(new Map());
    return;
  }
  if (running) { scan(); return; }
  running = true;
  loop();
}

/** Begin resolving follows to fixtures. Called once, from data/warm.ts. */
export function startFollowWatch() {
  subscribeFollows(sync);
  sync();
}
