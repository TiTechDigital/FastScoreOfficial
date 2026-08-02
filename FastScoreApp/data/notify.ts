// Goal and full-time alerts, for starred matches only.
//
// Every goal in world football is roughly one a minute across the LIVE tab, so
// notifying on all of them is not a feature, it is an attack. The star on a match
// row is the whole opt-in: star it and its goals and its final score arrive,
// unstar it and they stop.
//
// The triggers are the shared boards in data/goals.ts, so an alert fires off
// whichever watcher saw the change first — the Home list's poll or an open match
// screen's three-provider race — rather than each of them having to know about
// notifications.

import * as Notifications from 'expo-notifications';
import { subscribe, subscribeStatus, scoreOf, type Score } from './goals';
import { isStarred, starredMatch, subscribeStars, starredCount } from './starred';

// Alerts are shown even with the app in the foreground: the point is a match the
// user is not currently looking at, and on Android a foreground alert is
// otherwise swallowed silently.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

let granted: boolean | null = null;
let started = false;

/**
 * Ask for permission once. Returns whether alerts can be shown. Safe to call
 * repeatedly — the answer is remembered for the session, and the OS only prompts
 * the first time.
 */
export async function ensurePermission(): Promise<boolean> {
  if (granted !== null) return granted;
  try {
    const current = await Notifications.getPermissionsAsync();
    granted = current.granted || (await Notifications.requestPermissionsAsync()).granted;
  } catch {
    granted = false;
  }
  return granted;
}

const send = (title: string, body: string, id: string) => {
  if (granted === false) return;
  Notifications.scheduleNotificationAsync({
    content: { title, body, data: { matchId: id } },
    // null → immediately. A goal alert that arrives later is not a goal alert.
    trigger: null,
  }).catch(() => {});
};

const scoreLine = (home: string, away: string, h: string, a: string) =>
  `${home} ${h} - ${a} ${away}`;

/**
 * Start listening. Called once from data/warm.ts; the listeners are cheap and
 * live for the process, and what they fire on is the starred set.
 */
export function startAlerts() {
  if (started) return;
  started = true;

  // Permission is asked for the moment the first match is starred, not at
  // launch: a permission prompt before the user has expressed any interest is
  // the fastest way to get it denied for good.
  subscribeStars(() => { if (starredCount()) void ensurePermission(); });
  if (starredCount()) void ensurePermission();

  subscribe((id, s: Score) => {
    // Only a score that was seen *moving* is a goal. A correction, or the first
    // reading of a match already in progress, is not news.
    if (!s.scored) return;
    const m = starredMatch(id);
    if (!m) return;
    const who = s.scored === 'home' ? m.home : m.away;
    const when = s.minute ? ` ${s.minute.replace(/'?$/, "'")}` : '';
    const scorer = s.player ? ` — ${s.player}` : '';
    send(`GOAL  ${scoreLine(m.home, m.away, s.home, s.away)}`, `${who}${when}${scorer}`, id);
  });

  subscribeStatus((id, now, was) => {
    // Full time is a match that was running and has stopped. Without a previous
    // reading there is nothing to compare against — a match that was already
    // over when it was starred must not fire an alert.
    if (!was || !was.live || now.live || !isStarred(id)) return;
    const m = starredMatch(id);
    if (!m) return;
    const s = scoreOf(id);
    const line = s ? scoreLine(m.home, m.away, s.home, s.away) : `${m.home} v ${m.away}`;
    send(`Full time  ${line}`, result(m.home, m.away, s), id);
  });
}

const result = (home: string, away: string, s: Score | undefined): string => {
  if (!s) return 'Match finished';
  const h = parseInt(s.home, 10), a = parseInt(s.away, 10);
  if (!isFinite(h) || !isFinite(a)) return 'Match finished';
  if (h === a) return 'Draw';
  return `${h > a ? home : away} win`;
};
