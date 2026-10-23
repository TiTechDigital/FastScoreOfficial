// Whether the follow screen (app/follow.tsx) has been through once. It is the
// first thing a new install sees after the splash; from then on the app opens
// straight on Home. Teams are still followed and unfollowed from Favourites and
// from a club's own page.

import AsyncStorage from '@react-native-async-storage/async-storage';

// Bumped again (v6 → v7) so already-onboarded phones replay the tutorial once.
const KEY = 'fs.onboarded.v7';

export async function isOnboarded(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return false;
  }
}

export function markOnboarded(): void {
  AsyncStorage.setItem(KEY, '1').catch(() => {});
}
