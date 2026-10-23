// Rich match alerts via Notifee — a goal, card or full-time notification that
// carries the club crest, the way Flashscore and Sofascore do.
//
// expo-notifications cannot put a per-notification image on an Android local
// notification (see data/alertprefs.ts), so Notifee drives the display. Notifee
// is a native module: present in an EAS / Play build, NOT in Expo Go. Everything
// here is wrapped so that when the native side is missing it reports unavailable
// and data/notify.ts quietly falls back to its plain expo-notifications alert —
// no crest, but no crash and no missed notification.

import { Platform } from 'react-native';

let notifee: any = null;
let EventType: any = {};
let AndroidImportance: any = {};
let ok = false;
try {
  const mod = require('@notifee/react-native');
  notifee = mod.default;
  EventType = mod.EventType;
  AndroidImportance = mod.AndroidImportance;
  ok = !!notifee;
} catch {
  ok = false;
}

// Rich notifications are an Android concern here — iOS shows the app icon and
// gets the text alert, which is fine. `ok` also guards Expo Go, where the native
// module is absent and every call below would throw.
export const richAvailable = (): boolean => ok && Platform.OS === 'android';

const CHANNEL = 'match-alerts';
let channelReady: Promise<string> | null = null;
function channel(): Promise<string> {
  channelReady ??= notifee.createChannel({
    id: CHANNEL,
    name: 'Match alerts',
    description: 'Goals, cards, kick-off and full time for the matches and teams you follow',
    importance: AndroidImportance.HIGH,
    vibration: true,
    vibrationPattern: [220, 120, 220, 120],
  });
  return channelReady!;
}

export type RichAlert = {
  title: string;
  body: string;
  matchId: string;
  color?: string;
  /** Club crest URL — shown as the round large icon, like the big score apps. */
  largeIcon?: string;
  /** Replace key: re-displaying with the same id updates the notification in place. */
  id?: string;
};

/** Show a rich alert. Returns false if Notifee is unavailable so the caller can fall back. */
export async function displayRich(a: RichAlert): Promise<boolean> {
  if (!richAvailable()) return false;
  try {
    const channelId = await channel();
    await notifee.displayNotification({
      ...(a.id ? { id: a.id } : null),
      title: a.title,
      body: a.body,
      data: { matchId: a.matchId },
      android: {
        channelId,
        // The silhouette the expo-notifications config plugin generates from
        // app.json → expo-notifications → icon. Notifee falls back to the app
        // icon if the resource is missing.
        smallIcon: 'notification_icon',
        color: a.color,
        ...(a.largeIcon ? { largeIcon: a.largeIcon, circularLargeIcon: true } : null),
        pressAction: { id: 'default', launchActivity: 'default' },
        showTimestamp: true,
      },
    });
    return true;
  } catch {
    return false;
  }
}

// Tap handling. The crest alerts are Notifee's own, so Notifee — not
// expo-notifications — delivers their taps.
export function initRich(open: (id: string) => void) {
  if (!richAvailable()) return;
  const idOf = (ev: any): string => String(ev?.detail?.notification?.data?.matchId || '');
  try {
    notifee.onForegroundEvent((ev: any) => {
      if (ev?.type === EventType.PRESS) {
        const id = idOf(ev);
        if (id) open(id);
      }
    });
    // A tap that cold-launched the app.
    notifee.getInitialNotification()
      .then((init: any) => {
        const id = String(init?.notification?.data?.matchId || '');
        if (id) open(id);
      })
      .catch(() => {});
  } catch {}
}

// A background-tap handler has to exist or Notifee warns; navigation for a
// background/quit tap is picked up by getInitialNotification on next foreground,
// so this is a no-op. Registered at module load, which is early enough here.
try {
  if (richAvailable()) notifee.onBackgroundEvent(async () => {});
} catch {}
