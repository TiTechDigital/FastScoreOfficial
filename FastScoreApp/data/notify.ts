// Kick-off, goal and full-time alerts, for watched matches only.
//
// Every goal in world football is roughly one a minute across the LIVE tab, so
// notifying on all of them is not a feature, it is an attack. Two things opt a
// fixture in and nothing else does: the star on its row, and following one of the
// teams playing in it (data/follows.ts, resolved to fixtures by
// data/followwatch.ts). Unstar it or unfollow the team and the alerts stop.
//
// The triggers are the shared boards in data/goals.ts, so an alert fires off
// whichever watcher saw the change first — the Home list's poll or an open match
// screen's three-provider race — rather than each of them having to know about
// notifications.

import * as Notifications from 'expo-notifications';
import { Platform, Linking } from 'react-native';
import { router } from 'expo-router';
import { subscribe, subscribeStatus, scoreOf, type Score } from './goals';
import { isWatched, watchedMatch, subscribeStars, watchedCount, watchedEntries } from './starred';
import { subscribeEvents, startEventWatch, forget, photoFor } from './eventwatch';
import { followCount, subscribeFollows } from './follows';
import { finished as isFinished } from './day';
import { alertOn, markOf, subscribeAlerts, type AlertKind } from './alertprefs';
import { toHref } from './nav';
import { richAvailable, displayRich, initRich } from './richnotify';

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
// Fixtures that have already announced their kick-off, so a match that resumes
// after a stoppage cannot announce a second one.
const kickedOff = new Set<string>();
// Fixtures that have already reported being called off, so a stoppage whose
// label firms up from "INT" to "ABN" does not announce itself twice.
const calledOff = new Set<string>();
// Last red-card count seen per fixture, so only an increase is announced.
const seenReds = new Map<string, { home: number; away: number }>();
// `${navId}|${minute}` for goals whose kind the board already announced, so the
// slower event feed does not repeat "Penalty — X" a minute later.
const announced = new Set<string>();

// Putting a name on a goal alert.
//
// The score boards that see a goal first mostly do not say who scored it — only
// the Flashscore pulse does. FotMob's event feed (data/eventwatch.ts) does, but
// up to 25 seconds later. So a goal alert goes out at once, nameless if need be,
// and is updated in place when the event feed names the scorer. Either can come
// first, so each side waits for the other briefly:
//   • `unnamed`: goal alerts sent without a scorer, waiting for one;
//   • `scorers`: goal events seen before the board's alert, waiting to be used.
const PAIR_MS = 5 * 60_000;
type Unnamed = { ident: string; side: 'home' | 'away'; title: string; who: string; when: string; at: number };
type Scorer = { side: 'home' | 'away'; player: string; own: boolean; penalty: boolean; minute: number; at: number };
const unnamed = new Map<string, Unnamed[]>();
const scorers = new Map<string, Scorer[]>();

const takeFirst = <T extends { side: string; at: number }>(map: Map<string, T[]>, id: string, side: string): T | null => {
  const now = Date.now();
  const list = (map.get(id) || []).filter((x) => now - x.at < PAIR_MS);
  const i = list.findIndex((x) => x.side === side);
  const hit = i >= 0 ? list.splice(i, 1)[0] : null;
  if (list.length) map.set(id, list); else map.delete(id);
  return hit;
};
const keep = <T,>(map: Map<string, T[]>, id: string, item: T) => {
  map.set(id, [...(map.get(id) || []), item]);
};

const goalBody = (who: string, own: boolean, penalty: boolean, player: string, when: string) =>
  `${who}${own ? ' · own goal' : penalty ? ' · penalty' : ''}${player ? ` — ${player}` : ''}${when}`;

// Is the match at a break rather than in play? Every provider that publishes one
// writes it into the clock slot: "HT" on ESPN and Bzzoiro, whatever FotMob's
// liveTime.short says (data/fmb.ts liveLabel), and "PENS" while a shootout runs.
const isBreak = (label: string) => /^(ht|half)/i.test(String(label ?? '').trim());

// The label a provider stopped on, said in words.
const calledOffReason = (label: string): string => {
  const l = String(label ?? '').trim().toLowerCase();
  if (l.startsWith('abn') || l.startsWith('aban')) return 'Match abandoned';
  if (l.startsWith('canc')) return 'Match cancelled';
  if (l.startsWith('post')) return 'Match postponed';
  if (l.startsWith('int') || l.startsWith('susp')) return 'Play suspended';
  return 'Match will not finish as scheduled';
};

// Android 13+ will not even show the permission prompt until the app has a
// channel to post to, and every alert below is posted to this one.
const CHANNEL = 'match-alerts';
let channelReady: Promise<void> | null = null;
const ensureChannel = (): Promise<void> => {
  if (Platform.OS !== 'android') return Promise.resolve();
  channelReady ??= Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Match alerts',
    description: 'Goals, cards, kick-off and full time for the matches and teams you follow',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 220, 120, 220],
    lightColor: '#1450C4',
  }).then(() => {}, () => {});
  return channelReady;
};

export type PermissionState = 'granted' | 'denied' | 'undetermined';
const permListeners = new Set<() => void>();
let lastState: PermissionState = 'undetermined';
let canAskAgain = true;

const record = (p: Notifications.NotificationPermissionsStatus) => {
  granted = p.granted;
  canAskAgain = p.canAskAgain;
  const next: PermissionState = p.granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined';
  if (next !== lastState) {
    lastState = next;
    for (const fn of permListeners) fn();
  }
};

/** What the OS currently allows, as last read. */
export const permissionState = (): PermissionState => lastState;
export const canAskForPermission = (): boolean => canAskAgain;

export function subscribePermission(fn: () => void): () => void {
  permListeners.add(fn);
  return () => { permListeners.delete(fn); };
}

/**
 * Re-read the permission from the OS. The Settings screen calls this whenever
 * it comes into view or the app comes back to the foreground, since the switch
 * that matters lives in the phone's own settings and can change behind the app's
 * back.
 */
export async function refreshPermission(): Promise<PermissionState> {
  try {
    record(await Notifications.getPermissionsAsync());
  } catch {}
  return lastState;
}

/**
 * Ask for permission once. Returns whether alerts can be shown. Safe to call
 * repeatedly — the answer is remembered for the session, and the OS only prompts
 * the first time.
 */
export async function ensurePermission(): Promise<boolean> {
  if (granted !== null) return granted;
  return requestPermission();
}

/**
 * Ask the OS, or — once it has been refused for good and will not show the
 * prompt again — open this app's page in the phone's settings, where it can
 * only be switched on by hand.
 */
export async function requestPermission(): Promise<boolean> {
  await ensureChannel();
  try {
    const current = await Notifications.getPermissionsAsync();
    record(current);
    if (current.granted) return true;
    if (!current.canAskAgain) {
      void Linking.openSettings();
      return false;
    }
    record(await Notifications.requestPermissionsAsync());
  } catch {
    granted = false;
  }
  return !!granted;
}

/** One sample alert, so the user can see what one looks like on this phone. */
export async function sendTestAlert(): Promise<boolean> {
  if (!(await requestPermission())) return false;
  const mark = markOf('goal');
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${mark.icon}  GOAL  FastScore 1 - 0 Test`,
        body: 'This is what an alert looks like',
        color: mark.color,
        ...(Platform.OS === 'android' ? { channelId: CHANNEL } : null),
      },
      trigger: null,
    });
    return true;
  } catch {
    return false;
  }
}

// tapping an alert
//
// An alert carries the match it is about, and tapping one opens that match. A
// tap that launched the app arrives before there is anywhere to navigate to —
// the splash is still up and is about to replace itself with Home — so it is
// held until the splash says the app is ready (appReady below).
let ready = false;
let pending: string | null = null;

const openMatch = (id: string) => {
  if (!id) return;
  if (!ready) { pending = id; return; }
  try { router.push(toHref({ type: 'match', id } as any)); } catch {}
};

const matchOf = (r: Notifications.NotificationResponse | null | undefined): string =>
  String((r?.notification?.request?.content?.data as any)?.matchId || '');

/** Called by the splash once Home is up; opens a match a tap was holding. */
export function appReady() {
  ready = true;
  const id = pending;
  pending = null;
  if (id) openMatch(id);
}

const send = (title: string, body: string, id: string, kind: AlertKind, identifier?: string, largeIcon?: string) => {
  if (granted === false) return;
  // The switch is read at the moment of sending rather than at subscribe time,
  // so turning an alert off silences it immediately — including for a match
  // already under way.
  if (!alertOn(kind)) return;
  const mark = markOf(kind);
  // Rich path (Notifee, Android EAS build): the alert carries the club crest as
  // a round large icon, the way Flashscore and Sofascore show it. Falls through
  // to the plain expo-notifications alert below when Notifee is not in the build
  // (Expo Go) or on iOS — same text, no crest, never a missed notification.
  if (richAvailable()) {
    void displayRich({
      title: mark.icon ? `${mark.icon}  ${title}` : title,
      body,
      matchId: id,
      color: mark.color,
      largeIcon,
      id: identifier,
    });
    return;
  }
  Notifications.scheduleNotificationAsync({
    // Given for a goal, so the alert can be updated in place once the scorer is
    // known — re-posting with the same identifier replaces it.
    ...(identifier ? { identifier } : null),
    content: {
      // The emoji leads the title, so the event is legible from the shade
      // without reading a word of it.
      title: mark.icon ? `${mark.icon}  ${title}` : title,
      body,
      // Android only, and ignored on iOS: tints the small icon and the app name
      // on this one notification. Per-notification is as far as the platform
      // goes — the icon itself is fixed at build time.
      color: mark.color,
      data: { matchId: id },
      ...(Platform.OS === 'android' ? { channelId: CHANNEL } : null),
    },
    // null → immediately. A goal alert that arrives later is not a goal alert.
    trigger: null,
  }).catch(() => {});
};

const scoreLine = (home: string, away: string, h: string, a: string) =>
  `${home} ${h} - ${a} ${away}`;

// The crest to show on an alert: the side that the event belongs to, or the home
// club for a match-wide one (kick-off, full time). Undefined simply means no
// crest — the alert still goes out.
type Crests = { homeLogo?: string; awayLogo?: string };
const crestOf = (m: Crests, side?: 'home' | 'away'): string | undefined =>
  side === 'away' ? m.awayLogo : m.homeLogo;

// "starts in 15 minutes"
//
// The only alert in this file that is not a reaction to something a poll saw.
// Nothing happens at T-15; the match is simply closer. So it is handed to the OS
// as a scheduled notification when the match is starred, which also means it
// arrives with the app closed and the phone asleep — a timer in this process
// would not.
//
// Scheduled ids are kept so unstarring can cancel: a reminder for a match the
// user has dropped is the most annoying notification an app can send.
const REMIND_BEFORE_MS = 15 * 60_000;
const scheduled = new Map<string, string>();
// Fixtures with a schedule call in flight.
//
// `scheduled` cannot be the guard on its own: it is only written once the OS has
// handed back a handle, and the await in between is long enough for a second
// syncReminders to run and pass the same check. Two stars in quick succession
// therefore booked two reminders for one match, and the user got the same
// "starts soon" twice. Caught by the harness in scratchpad/run.js.
const scheduling = new Set<string>();

const cancel = (navId: string) => {
  const handle = scheduled.get(navId);
  if (!handle) return;
  scheduled.delete(navId);
  Notifications.cancelScheduledNotificationAsync(handle).catch(() => {});
};

async function schedule(navId: string, home: string, away: string, kickoff: number) {
  if (scheduled.has(navId) || scheduling.has(navId) || granted === false || !alertOn('soon')) return;
  const when = kickoff - REMIND_BEFORE_MS;
  // A match already inside the window, or already under way, has nothing to
  // remind anyone about — starring it *is* the reminder.
  if (!isFinite(when) || when <= Date.now()) return;
  // Claimed before the await, which is the whole point of this set.
  scheduling.add(navId);
  try {
    const mark = markOf('soon');
    const handle = await Notifications.scheduleNotificationAsync({
      content: {
        title: `${mark.icon}  Starts soon  ${home} v ${away}`,
        body: 'Kick-off in 15 minutes',
        color: mark.color,
        data: { matchId: navId },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(when),
        ...(Platform.OS === 'android' ? { channelId: CHANNEL } : null),
      },
    });
    scheduled.set(navId, handle);
    // Unstarred while the OS was thinking about it: the reminder exists now, so
    // it has to be taken back rather than left to fire for a dropped match.
    if (!isWatched(navId)) cancel(navId);
  } catch { /* an OS that refused to schedule is not worth retrying */ } finally {
    scheduling.delete(navId);
  }
}

// Reconciled against the starred set rather than driven off the toggle itself:
// subscribeStars fires for a star, an unstar and a rehydrate alike, and this has
// to end up in the same state whichever it was.
function syncReminders() {
  const live = new Set<string>();
  // "Starting soon" switched off: every reminder already handed to the OS is
  // taken back, not left to fire. Switched back on, the loop below books them
  // again for whatever is still starred.
  if (!alertOn('soon')) {
    for (const navId of [...scheduled.keys()]) cancel(navId);
  }
  for (const [navId, m] of watchedEntries()) {
    live.add(navId);
    if (m.kickoff) void schedule(navId, m.home, m.away, m.kickoff);
  }
  // One pass, not two: cancel() deletes from `scheduled`, so a second loop over
  // its keys would find nothing left to forget.
  for (const navId of [...scheduled.keys()]) {
    if (live.has(navId)) continue;
    cancel(navId);
    // The event watcher's memory of the fixture goes with the reminder.
    forget(navId);
  }
}

/**
 * Start listening. Called once from data/warm.ts; the listeners are cheap and
 * live for the process, and what they fire on is the starred set.
 */
export function startAlerts() {
  if (started) return;
  started = true;

  // Permission is asked for the moment the first match is starred or the first
  // team followed, not at launch: a permission prompt before the user has
  // expressed any interest is the fastest way to get it denied for good.
  const askIfWanted = () => { if (watchedCount() || followCount()) void ensurePermission(); };
  subscribeStars(askIfWanted);
  subscribeFollows(askIfWanted);
  askIfWanted();

  // Kick-off reminders follow the starred set, in both directions — and the
  // "Starting soon" switch.
  subscribeStars(syncReminders);
  subscribeAlerts(syncReminders);
  syncReminders();

  void ensureChannel();
  void refreshPermission();

  // Notifee delivers taps on its own (crest) notifications; expo delivers taps on
  // the plain ones and the scheduled reminder. Both open the match.
  initRich(openMatch);
  Notifications.addNotificationResponseReceivedListener((r) => openMatch(matchOf(r)));
  // The tap that launched the app, if one did.
  try {
    const id = matchOf(Notifications.getLastNotificationResponse());
    if (id) {
      // Cleared once used, or the next ordinary launch would open it again.
      Notifications.clearLastNotificationResponse();
      openMatch(id);
    }
  } catch {}

  // Named events — substitutions, cards, the published team sheet. A second,
  // slower loop over the same watched set (data/eventwatch.ts).
  startEventWatch();
  subscribeStars(startEventWatch);
  subscribeEvents((w) => {
    const m = watchedMatch(w.id);
    if (!m) return;

    if (w.kind === 'lineup') {
      send(`Team sheet  ${m.home} v ${m.away}`, 'The confirmed eleven is in', w.id, 'lineup', undefined, crestOf(m));
      return;
    }

    const e = w.event;
    const team = e.isHome ? m.home : m.away;
    const when = e.minute ? ` ${e.minute}'` : '';
    if (e.kind === 'sub') {
      send(`Substitution  ${team}`, `${e.on} on for ${e.off}${when}${e.injury ? ' · injury' : ''}`, w.id, 'sub', undefined, photoFor(w.id, e.on, e.isHome ? 'home' : 'away') || crestOf(m, e.isHome ? 'home' : 'away'));
      return;
    }
    if (e.kind === 'card') {
      // The red card alert already fires off the board's own count, which is
      // faster and works on all four providers (see the score listener above).
      // This one is only here for the booking.
      if (e.red) return;
      send(`Yellow card  ${team}`, `${e.player}${when}`, w.id, 'yellow', undefined, photoFor(w.id, e.player, e.isHome ? 'home' : 'away') || crestOf(m, e.isHome ? 'home' : 'away'));
      return;
    }
    if (e.kind === 'goal') {
      const side = e.isHome ? 'home' : 'away';
      // The board's alert for this goal went out without a name: put it on that
      // same notification now.
      const pending = takeFirst(unnamed, w.id, side);
      if (pending) {
        announced.add(`${w.id}|${e.minute}'`);
        send(pending.title, goalBody(pending.who, e.own, e.penalty, e.player, pending.when), w.id, 'goal', pending.ident, photoFor(w.id, e.player, pending.side) || crestOf(m, pending.side));
        return;
      }
      // Seen before the board moved: kept for the board's alert to pick up.
      if (e.player) keep(scorers, w.id, { side, player: e.player, own: e.own, penalty: e.penalty, minute: e.minute, at: Date.now() });
      // A goal the board already announced with its kind said needs nothing more.
      // One it announced plainly gets the penalty / own-goal detail, which is the
      // only thing the event feed adds once the name is already there.
      if (e.penalty || e.own) {
        if (announced.has(`${w.id}|${e.minute}'`) || announced.has(`${w.id}|${e.minute}`)) return;
        send(
          `${e.own ? 'Own goal' : 'Penalty'}  ${m.home} v ${m.away}`,
          `${e.player}${when}`,
          w.id,
          'goal',
          undefined,
          photoFor(w.id, e.player, e.isHome ? 'home' : 'away') || crestOf(m, e.isHome ? 'home' : 'away'),
        );
      }
    }
  });

  subscribe((id, s: Score) => {
    const m = watchedMatch(id);
    if (!m) return;
    const when = s.minute ? ` ${s.minute.replace(/'?$/, "'")}` : '';

    // A sending-off. The board carries the running count per side and emits on a
    // change to it even when the score has not moved (see publish() in
    // data/goals.ts), which is what makes this possible without a second feed.
    //
    // Only ever announced going *up*. Counts arrive from several providers at
    // different rates and a card rescinded on review would otherwise fire an
    // alert saying someone had been sent off.
    const reds = seenReds.get(id);
    const nowReds = { home: s.homeRedCards ?? 0, away: s.awayRedCards ?? 0 };
    seenReds.set(id, nowReds);
    if (reds) {
      const side = nowReds.home > reds.home ? 'home' : nowReds.away > reds.away ? 'away' : null;
      if (side) {
        const team = side === 'home' ? m.home : m.away;
        send(`Red card  ${m.home} v ${m.away}`, `${team} down to ten${when}`, id, 'red', undefined, crestOf(m, side));
      }
    }

    // Only a score that was seen *moving* is a goal. A correction, or the first
    // reading of a match already in progress, is not news.
    if (!s.scored) return;
    const side = s.scored;
    const who = side === 'home' ? m.home : m.away;
    const title = `GOAL  ${scoreLine(m.home, m.away, s.home, s.away)}`;
    const ident = `goal|${id}|${s.home}-${s.away}`;
    // The board's own name first; then one the event feed already reported for
    // this side; otherwise sent nameless and named later (see `unnamed`).
    const early = s.player ? null : takeFirst(scorers, id, side);
    const player = s.player || early?.player || '';
    const own = s.player ? !!s.own : !!early?.own;
    const penalty = s.player ? !!s.penalty : !!early?.penalty;
    if (own || penalty) announced.add(`${id}|${s.minute}`);
    // An own goal is credited to `who` and scored by someone who does not play
    // for them, so the two cannot simply be written next to each other. Said
    // outright instead: "Arsenal · own goal — Gabriel 23'".
    send(title, goalBody(who, own, penalty, player, when), id, 'goal', ident, (player && photoFor(id, player, side)) || crestOf(m, side));
    if (!player) keep(unnamed, id, { ident, side, title, who, when, at: Date.now() });
  });

  subscribeStatus((id, now, was) => {
    if (!isWatched(id)) return;
    const m = watchedMatch(id);
    if (!m) return;

    // Kick-off. Only worth saying for a fixture that was being watched before it
    // started, which is what following a team gives you — and the previous
    // reading is what proves it: without one, this is simply the first time
    // anyone looked at a match that was already under way.
    if (was && !was.live && now.live) {
      // Once per fixture. A match does not only go live at kick-off: an
      // interrupted one (FotMob's "INT" — see haltOf in data/fmb.ts) stops being
      // live and starts again when play resumes, and every resumption was
      // announcing a second kick-off for a match already an hour old.
      if (kickedOff.has(id)) return;
      kickedOff.add(id);
      send(`Kick-off  ${m.home} v ${m.away}`, 'Match has started', id, 'kickoff', undefined, crestOf(m));
      return;
    }

    // Half time, and coming back out for the second.
    //
    // Both are read off the label rather than off `live`, because a match at the
    // break is still live to every provider — which is correct, and is also why
    // neither of these could be noticed before. Flashscore publishes no HT label
    // at all (data/fs.ts derives a running minute instead), so these two fire on
    // ESPN-, FotMob- and Bzzoiro-backed fixtures and stay quiet on Flashscore-only
    // ones rather than guessing.
    if (now.live && was?.live) {
      const wasBreak = isBreak(was.label), nowBreak = isBreak(now.label);
      if (!wasBreak && nowBreak) {
        const s = scoreOf(id);
        const line = s ? scoreLine(m.home, m.away, s.home, s.away) : `${m.home} v ${m.away}`;
        send(`Half time  ${line}`, 'The break', id, 'halftime', undefined, crestOf(m));
        return;
      }
      if (wasBreak && !nowBreak) {
        send(`Second half  ${m.home} v ${m.away}`, 'Back under way', id, 'secondhalf', undefined, crestOf(m));
        return;
      }
    }

    // Full time is a match that was running and has stopped. Without a previous
    // reading there is nothing to compare against — a match that was already
    // over when it was starred must not fire an alert.
    if (!was || !was.live || now.live) return;
    // …and "stopped being live" is not the same as "finished". A fixture that is
    // interrupted, suspended, delayed, abandoned or postponed also drops out of
    // live, and each of those was sending a "Full time" alert for a match that
    // had not reached one. The label is what separates them: data/day.ts holds
    // the list of the ones that mean the match was played (FT, AET, PEN, AWD…).
    if (!isFinished(now.live, now.label)) {
      // Not full time, but not nothing either: a match that stops being live
      // without having been played has been called off, and someone watching it
      // wants to know that more than they wanted the final score. Announced once
      // — the label can move between "INT" and "ABN" as the reason firms up.
      if (calledOff.has(id)) return;
      calledOff.add(id);
      send(`Called off  ${m.home} v ${m.away}`, calledOffReason(now.label), id, 'abandoned', undefined, crestOf(m));
      return;
    }
    const s = scoreOf(id);
    const line = s ? scoreLine(m.home, m.away, s.home, s.away) : `${m.home} v ${m.away}`;
    // The winner's crest on a full-time alert; the home crest on a draw.
    const fh = s ? parseInt(s.home, 10) : NaN, fa = s ? parseInt(s.away, 10) : NaN;
    const winSide: 'home' | 'away' | undefined = isFinite(fh) && isFinite(fa) && fh !== fa ? (fh > fa ? 'home' : 'away') : undefined;
    send(`Full time  ${line}`, result(m.home, m.away, s), id, 'fulltime', undefined, crestOf(m, winSide));
  });
}

const result = (home: string, away: string, s: Score | undefined): string => {
  if (!s) return 'Match finished';
  const h = parseInt(s.home, 10), a = parseInt(s.away, 10);
  if (!isFinite(h) || !isFinite(a)) return 'Match finished';
  if (h === a) return 'Draw';
  return `${h > a ? home : away} win`;
};
