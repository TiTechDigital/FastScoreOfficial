// Player profiles, fetched before they are tapped.
//
// A profile is expensive in a way a match detail is not. Measured 2026-08-24 over
// real lineups: 9.2 requests and 3.6 seconds each, because it crosses five
// directories — FotMob search, FotMob profile, TheSportsDB search, its former
// teams, Wikidata, Wikipedia, then Transfermarkt search, profile, transfers and
// market value.
//
// Twenty-two of those is ~200 requests for one match. Today's 243 fixtures would
// be ~49,000 requests and better than five hours of work. So this is not a sweep
// of the day; it is a queue ordered by what someone is actually about to open:
//
//   1. the match whose screen is in front of them, the moment it opens
//   2. matches they starred or teams they follow
//   3. whatever is live
//
// Everything else stays on demand. The queue runs one at a time with a real
// pause between players so it never competes with the score polling nor trips the
// directories' rate limits, and it stops at a session cap rather than grinding
// through a Saturday.

import { playerByName, rememberProfile, cachedProfile, profileKey, profileIsComplete } from './player';
import { cachedDetail } from './prefetch';
import { watchedEntries } from './starred';

// One at a time, with a real pause between players.
//
// This is speculative work behind a screen someone is reading, so it must not
// make the scores stutter — but the harder constraint is the directories. Two
// concurrent profiles is twenty requests in flight across five hosts, and
// Transfermarkt's public instance starts refusing under exactly that. A refused
// profile is a profile with no fees and no loan labels, which is worse than not
// warming it at all, so this deliberately trickles.
const MAX_ACTIVE = 1;
const REST_MS = 1_500;

// A session ceiling. Roughly fifteen matches' worth of squads, which is far more
// than anyone opens in a sitting, and about 3,000 requests at the measured rate.
const MAX_PLAYERS = 330;

type Job = { name: string; club: string; full: string; pid: string };

const queued = new Set<string>();
let urgent: Job[] = [];
let normal: Job[] = [];
let active = 0;
let started = 0;
let running = false;

// When the background queue is allowed to resume.
//
// The warmer and a tapped profile pull on the same five hosts, and two of them —
// Transfermarkt's public instance and TheSportsDB's shared key — refuse under
// modest load. A refusal is not a slow profile, it is a profile with no career,
// no fees and no photo, which is what "opens and shows nothing" looks like.
//
// So the queue stands down whenever someone actually asks for a player. Warming
// is speculative work; it has no business competing with the page in front of
// them.
let pausedUntil = 0;

/** Hold the background queue — called the moment a profile is opened. */
export function pausePlayerWarm(ms = 15_000) {
  pausedUntil = Math.max(pausedUntil, Date.now() + ms);
}

const keyOf = (j: Job) => profileKey(j.name, j.club, j.pid);

function enqueue(jobs: Job[], first: boolean) {
  if (started >= MAX_PLAYERS) return;
  for (const j of jobs) {
    if (!j.name) continue;
    const k = keyOf(j);
    if (queued.has(k) || cachedProfile(k)) continue;
    queued.add(k);
    (first ? urgent : normal).push(j);
  }
  pump();
}

function pump() {
  if (running && Date.now() < pausedUntil) {
    // Come back when the foreground is done rather than dropping the queue.
    setTimeout(pump, Math.max(500, pausedUntil - Date.now()));
    return;
  }
  while (running && active < MAX_ACTIVE && started < MAX_PLAYERS && (urgent.length || normal.length)) {
    const job = (urgent.shift() || normal.shift())!;
    active++;
    started++;
    playerByName(job.name, job.club, job.full || undefined, job.pid || undefined, { name: job.name, club: job.club })
      .then((v) => {
        // Only a complete profile is worth keeping from a background pass. A
        // partial one would be served instantly and look like data loss.
        if (v && profileIsComplete(v)) rememberProfile(keyOf(job), v);
      })
      .catch(() => {
        // A profile that fails to warm simply loads when opened. Nothing here is
        // allowed to surface as an error.
      })
      .finally(() => {
        active--;
        // A pause, not a tight loop: this is background work.
        setTimeout(pump, REST_MS);
      });
  }
}

/** The players of one fixture, from the detail already warmed for it. */
function squadOf(matchId: string): Job[] {
  const v = cachedDetail(matchId);
  if (!v) return [];
  const out: Job[] = [];
  const add = (list: any[], club: string) => {
    for (const p of list || []) {
      if (!p?.name) continue;
      out.push({
        name: String(p.name),
        club,
        full: String(p?.nav?.full || ''),
        pid: String(p?.nav?.pid || ''),
      });
    }
  };
  add(v.homeLineup as any[], v.home.name);
  add(v.awayLineup as any[], v.away.name);
  // The bench is left out on purpose. It doubles the cost for the players least
  // likely to be tapped, and they warm on demand like everyone else.
  return out;
}

/**
 * Warm this fixture's starting elevens. Called when a match screen opens, so by
 * the time a name is tapped the profile is already there.
 */
export function warmPlayersOf(matchId: string, first = true) {
  if (!matchId) return;
  enqueue(squadOf(matchId), first);
}

/**
 * Warm an explicit list of players. Used by the Lineups tab, which draws its
 * eleven from whichever of the three sources answered (Flashscore's sheet,
 * FotMob's, or the merged detail) — so the names on screen are not always the
 * ones in the cached detail that warmPlayersOf() reads.
 */
export function warmPlayerList(
  people: { name: string; club: string; full?: string; pid?: string }[],
  first = true
) {
  enqueue(
    people.map((p) => ({
      name: String(p.name || ''),
      club: String(p.club || ''),
      full: String(p.full || ''),
      pid: String(p.pid || ''),
    })),
    first
  );
}

/** Begin. Called once from data/warm.ts. */
export function startPlayerWarm() {
  running = true;
  pump();
}

/** Squads of the fixtures the user has said they care about, plus anything live. */
export function warmWatchedSquads(liveIds: string[] = []) {
  if (!running) return;
  for (const [id] of watchedEntries()) warmPlayersOf(id, true);
  for (const id of liveIds.slice(0, 6)) warmPlayersOf(id, false);
}

export const playerWarmProgress = () => ({ done: started, pending: urgent.length + normal.length, active });
