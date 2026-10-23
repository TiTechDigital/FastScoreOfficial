// The one safe gate to the AdMob SDK.
//
// The SDK calls TurboModuleRegistry.getEnforcing('RNGoogleMobileAdsModule') at
// *import* time, which throws the instant it is required in Expo Go (no native
// binary). NativeModules probes are unreliable on the new architecture — they
// hand back a proxy that reads as "present" and then the enforcing call still
// throws. So the only trustworthy signal is to actually try the require and
// catch: success means a real build is running, failure means Expo Go / no SDK.
//
// Cached, so the throwing require runs at most once.

import { AD_PROVIDER, ADS_ENABLED } from '../../data/ads';

let mod: typeof import('./admob') | null | undefined;

/** The AdMob adapter module, or null when ads are off / the SDK can't load. */
export function admobModule(): typeof import('./admob') | null {
  if (!ADS_ENABLED || AD_PROVIDER !== 'admob') return null;
  if (mod !== undefined) return mod;
  try {
    mod = require('./admob') as typeof import('./admob');
  } catch {
    // Expo Go, or a build without the native module — stay on house fills.
    mod = null;
  }
  return mod;
}

/** True only when real AdMob is loaded and usable. */
export function adsReady(): boolean {
  return admobModule() != null;
}
