// Haptics, kept behind one module so the rest of the app never imports the
// native one directly.
//
// Three reasons for the wrapper rather than calling expo-haptics inline:
//
//   • It must never throw. A phone with the motor disabled, a simulator, a web
//     build and an Android below API 31 all fail in their own way, and none of
//     them is a reason for a star to stop toggling. Every call is fire-and-forget
//     and every failure is swallowed.
//   • Web is skipped. expo-haptics does support it (SDK 57 implements it on the
//     Web Vibration API), but it needs vibration hardware and a permission, and
//     on a desktop browser it is a no-op that some browsers warn about. Guarded
//     once, here, rather than at each call site.
//   • Vocabulary. Three named events — `tap`, `toggle`, `goal` — instead of
//     scattered impact styles, so the whole app buzzes consistently and the
//     feel can be retuned in one place.
//
// expo-haptics ships inside Expo Go, so none of this needs a development build.

import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

const off = Platform.OS === 'web';

// Fire-and-forget: these return promises that reject on a device without a
// motor, and an unhandled rejection in RN is a yellow box for something the
// reader is not meant to notice in the first place.
const fire = (run: () => Promise<void>) => {
  if (off) return;
  try { run().catch(() => {}); } catch { /* no motor, no problem */ }
};

/** A light tick for navigation — a tab, a row, a chip. */
export const tap = () => fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));

/** Something turned on or off and the state is now different. */
export const toggle = (on: boolean) =>
  fire(() =>
    on
      ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  );

/** The one moment in this app worth a heavy knock. */
export const goal = () => fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy));

/** The softest tick: a selection moved — a tab, a segment, a date. */
export const select = () => fire(() => Haptics.selectionAsync());
