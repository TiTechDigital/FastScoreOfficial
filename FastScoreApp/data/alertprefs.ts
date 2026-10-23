// Which alerts a watched match is allowed to send.
//
// The set of things worth telling someone about grew from three to seven, and
// seven alerts a match times a full Saturday of starred fixtures is not a
// feature, it is the reason people turn notifications off at the OS level and
// never come back. So every type is switchable, and the ones that fire most
// often are the ones most likely to be switched off.
//
// Defaults are deliberate rather than "all on": goals, kick-off and full time
// are why someone starred a match. Half-time and the restart are chatter for
// most people, so they start off — the user can turn them on, and that is a
// better trade than the user turning everything off.
//
// Module-level like data/starred.ts and for the same reason: data/notify.ts runs
// off timers with no component around it.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'fs.alerts';

export type AlertKind =
  | 'goal'
  | 'red'
  | 'yellow'
  | 'lineup'
  | 'soon'
  | 'kickoff'
  | 'halftime'
  | 'secondhalf'
  | 'sub'
  | 'fulltime'
  | 'abandoned';

/**
 * How each alert is marked, and the tint Android gives it.
 *
 * A notification cannot carry its own icon: the small icon in the status bar is a
 * single build-time image for the whole app (app.json → expo-notifications →
 * `icon`), stated plainly in the SDK 57 docs — "Custom notification icon and
 * colors" are build-time settings. Two things *are* per-notification, so both are
 * used:
 *
 *   • the text, where an emoji reads as an icon on every phone, in the shade, on
 *     the lock screen and in the notification history, with no asset to ship;
 *   • `color`, which on Android tints the small icon and the app name on the
 *     notification itself. So a goal really does arrive green and a sending-off
 *     red, next to the same bolt.
 *
 * The same emoji labels the row in the settings sheet, so what the user switched
 * on looks like what then arrives.
 */
export const ALERT_LABELS: { kind: AlertKind; label: string; hint: string; icon: string; color: string }[] = [
  { kind: 'goal', label: 'Goals', hint: 'Every goal, with the scorer when it is known', icon: '⚽', color: '#1F9D55' },
  { kind: 'red', label: 'Red cards', hint: 'A sending-off in a match you are watching', icon: '🟥', color: '#E0483E' },
  { kind: 'yellow', label: 'Yellow cards', hint: 'Every booking — busy on a bad-tempered night', icon: '🟨', color: '#F5A623' },
  { kind: 'sub', label: 'Substitutions', hint: 'Who came on and who came off', icon: '🔁', color: '#4F8FF0' },
  { kind: 'lineup', label: 'Team sheets', hint: 'The confirmed eleven, about an hour before kick-off', icon: '📋', color: '#1450C4' },
  { kind: 'soon', label: 'Starting soon', hint: 'A reminder 15 minutes before kick-off', icon: '⏰', color: '#1450C4' },
  { kind: 'kickoff', label: 'Kick-off', hint: 'The match has started', icon: '🟢', color: '#1F9D55' },
  { kind: 'halftime', label: 'Half time', hint: 'The score at the break', icon: '⏸️', color: '#8C99AC' },
  { kind: 'secondhalf', label: 'Second half', hint: 'They are back under way', icon: '▶️', color: '#1F9D55' },
  { kind: 'fulltime', label: 'Full time', hint: 'The final score', icon: '🏁', color: '#0B1626' },
  { kind: 'abandoned', label: 'Called off', hint: 'Abandoned, postponed or suspended', icon: '⛔', color: '#E0483E' },
];

const MARKS: Record<AlertKind, { icon: string; color: string }> = ALERT_LABELS.reduce(
  (m, a) => { m[a.kind] = { icon: a.icon, color: a.color }; return m; },
  {} as Record<AlertKind, { icon: string; color: string }>
);

/** The emoji and Android tint for one alert. */
export const markOf = (kind: AlertKind) => MARKS[kind] || { icon: '', color: '#1450C4' };

// On by default: the things someone stars a match *for*. Off by default: the
// things that fire many times a match. A booking-heavy derby is fifteen yellows
// and twelve substitutions, and an app that sends twenty-seven notifications for
// one game gets its notifications switched off at the OS level, where nothing
// this app does can ever turn them back on.
const DEFAULTS: Record<AlertKind, boolean> = {
  goal: true,
  red: true,
  yellow: false,
  sub: false,
  lineup: true,
  soon: true,
  kickoff: true,
  halftime: false,
  secondhalf: false,
  fulltime: true,
  abandoned: true,
};

let prefs: Record<AlertKind, boolean> = { ...DEFAULTS };
const listeners = new Set<() => void>();
let loaded = false;

const emit = () => { for (const fn of listeners) fn(); };

let saveTimer: any = null;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    AsyncStorage.setItem(KEY, JSON.stringify(prefs)).catch(() => {});
  }, 400);
};

/** Is this alert switched on? The answer before hydration is the default. */
export const alertOn = (kind: AlertKind): boolean => prefs[kind] !== false;

export function setAlert(kind: AlertKind, on: boolean) {
  if (prefs[kind] === on) return;
  prefs = { ...prefs, [kind]: on };
  save();
  emit();
}

/** Read the stored switches back. Called once, from data/warm.ts. */
export async function hydrateAlerts(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as Partial<Record<AlertKind, boolean>>;
    // Merged onto the defaults rather than replacing them, so a switch added in a
    // later version arrives at its default instead of as `undefined`.
    const next = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS) as AlertKind[]) {
      if (typeof stored?.[k] === 'boolean') next[k] = stored[k] as boolean;
    }
    prefs = next;
    emit();
  } catch {}
}

export function subscribeAlerts(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The switches, for the settings UI. */
export function useAlertPrefs(): Record<AlertKind, boolean> {
  const [, bump] = useState(0);
  useEffect(() => subscribeAlerts(() => bump((n) => n + 1)), []);
  return prefs;
}
