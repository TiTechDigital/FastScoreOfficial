// Match detail, fetched before it is asked for.
//
// The Home list paints instantly (data/warm.ts, data/disk.ts) but opening a row
// still started from nothing: loadMatchDetail resolves the fixture in the other
// providers by name and kick-off, then loads two or three summaries. That is a
// second or two of empty tabs on every tap.
//
// So the whole day is warmed, not just what is on screen. Measured 2026-08-24:
// 243 fixtures across 108 competitions, about four requests each, which is ~970
// requests — two minutes of background trickle at four at a time. A heavy
// Saturday runs to ~1200 fixtures and takes proportionally longer, and that is
// fine: it is progressive, it is ordered by what someone is most likely to open,
// and nothing waits on it.
//
// What is deliberately NOT preloaded is player profiles. Twenty-two players a
// fixture is 5,346 people today, four directories each — twenty-one thousand
// requests. That is not a warm-up, it is a denial-of-service on five APIs. Those
// stay on demand and are cached per session once opened.

import { loadMatchDetail, type DetailView } from './detail';
import { bzzMatch } from './bzz';

// Four at a time. The list's own score polling (data/livescores.ts) runs on the
// same connection at 2s and must stay ahead of anything speculative, so this is
// deliberately short of what the device could manage.
const MAX_ACTIVE = 4;

// A ceiling on the session. High enough to cover a full day twice over, low
// enough that a phone left open for hours cannot spiral.
const MAX_TOTAL = 3_000;

// A resolved view is worth keeping: a finished match never changes, and a
// scheduled one changes slowly. The screen paints from this on the first frame
// and refreshes behind it, which is what turns a tap into an instant open rather
// than a spinner — the provider-level caches underneath expire in minutes, so
// without this a fixture warmed ten minutes ago was warmed for nothing.
const VIEW_TTL_MS = 30 * 60_000;
const LIVE_VIEW_TTL_MS = 8_000;

type Held = { at: number; view: DetailView };
const views = new Map<string, Held>();

const done = new Set<string>();
let queue: string[] = [];      // normal priority — the rest of the day
let urgent: string[] = [];     // on screen, live, starred or followed
let active = 0;
let total = 0;

/**
 * The last resolved view for this fixture, if it is still fresh. The match screen
 * paints from this immediately and re-fetches behind it.
 */
export function cachedDetail(id: string): DetailView | undefined {
  const hit = views.get(id);
  if (!hit) return undefined;
  const ttl = hit.view.live ? LIVE_VIEW_TTL_MS : VIEW_TTL_MS;
  if (Date.now() - hit.at > ttl) { views.delete(id); return undefined; }
  return hit.view;
}

/** Record a view the match screen loaded itself, so going back and forward is free. */
export function rememberDetail(id: string, view: DetailView) {
  if (!id || !view) return;
  if (views.size > 400) views.clear();
  views.set(id, { at: Date.now(), view });
}

function pump() {
  while (active < MAX_ACTIVE && (urgent.length || queue.length)) {
    const id = (urgent.shift() || queue.shift())!;
    if (done.has(id)) continue;
    done.add(id);
    active++;
    total++;
    // Bzzoiro rows render through their own screen (app/match/[id].tsx) and are
    // not routable through data/detail.ts, so they are warmed at their own door.
    //
    // `live: false` on the rest is on purpose. It only picks the cache TTL, and a
    // speculative load wants the long one — a fixture opened later gets its own
    // fresh poll from the screen.
    const load = id.startsWith('bzz:')
      ? bzzMatch(id.slice(4)).then(() => undefined)
      : loadMatchDetail(id, false).then((v) => { rememberDetail(id, v); });
    load
      .catch(() => {
        // A fixture that fails to preload is not an error anyone should see; it
        // simply loads normally when opened. It stays in `done` either way, so a
        // provider that is down cannot be retried a hundred times over.
      })
      .finally(() => { active--; pump(); });
  }
}

const routable = (id: string) => /^(espn|fmb|fs|bzz):/.test(id);

/**
 * Warm these fixtures.
 *
 * `urgentFirst` puts them at the head of the queue — the Home list calls it that
 * way with the rows currently on screen, so a scroll always outranks the
 * background sweep of the rest of the day without discarding it.
 */
export function prefetchMatches(ids: (string | undefined)[], urgentFirst = false) {
  if (total >= MAX_TOTAL) return;
  const lane = urgentFirst ? urgent : queue;
  if (urgentFirst) urgent = [];
  for (const raw of ids) {
    const id = String(raw || '');
    if (!id || done.has(id) || !routable(id)) continue;
    if (urgent.includes(id) || queue.includes(id)) continue;
    lane.push(id);
  }
  pump();
}

/** Everything else on the day, behind whatever is already queued. */
export function prefetchRest(ids: (string | undefined)[]) {
  prefetchMatches(ids, false);
}

export const prefetchProgress = () => ({ done: done.size, pending: urgent.length + queue.length, active });
