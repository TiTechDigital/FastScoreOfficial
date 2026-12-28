// Ad engine — one place that decides what ad shows, where, and how often.
//
// The whole app runs in Expo Go today, where a native ad SDK cannot load (the
// same reason reanimated is banned here). So this module is provider-agnostic:
//   • 'house'  — self-promo / placeholder fills, pure JS, works in Expo Go now.
//   • 'admob'  — real Google ads, only after an EAS/dev build with the native
//                module installed (see components/ads/README.md).
//
// Flip AD_PROVIDER once the build carries the SDK. Nothing else changes: the
// placements, the frequency caps and the UX guardrails below are the same on
// both, so the free app's feel is decided here, not by the network.

import { NativeModules, Platform } from 'react-native';

export type AdProviderKind = 'house' | 'admob';

// The one switch. 'admob' is live — but adMobAvailable() keeps the app on house
// fills until a build actually carries the native module, so Expo Go is safe.
export const AD_PROVIDER: AdProviderKind = 'admob';

// Master off-switch, for a clean build with no ads at all.
export const ADS_ENABLED = false;

// Is the AdMob native module actually present? Importing the JS package is safe,
// but calling it in Expo Go throws — so even with AD_PROVIDER='admob' set by
// mistake, this keeps the app on house fills until a real build is running.
// react-native-google-mobile-ads registers RNGoogleMobileAdsModule natively.
export function adMobAvailable(): boolean {
  return !!(NativeModules as any)?.RNGoogleMobileAdsModule;
}

// The provider actually in force right now, after the capability check.
export function activeProvider(): AdProviderKind {
  if (!ADS_ENABLED) return 'house';
  if (AD_PROVIDER === 'admob' && adMobAvailable()) return 'admob';
  return 'house';
}

// ── Ad unit ids ────────────────────────────────────────────────────────────
// Real FastScore AdMob units (Android app ca-app-pub-9193315226267191~9038199374).
// iOS not set up yet — those fall back to Google's public TEST ids so an iOS
// build still runs without serving (or risking) live iOS ads. The appId itself
// lives in app.json (plugin androidAppId), not here.
export const ADMOB_UNITS = {
  banner: Platform.select({
    ios: 'ca-app-pub-3940256099942544/2934735716',
    android: 'ca-app-pub-9193315226267191/9922412342',
    default: 'ca-app-pub-9193315226267191/9922412342',
  })!,
  interstitial: Platform.select({
    ios: 'ca-app-pub-3940256099942544/4411468910',
    android: 'ca-app-pub-9193315226267191/7136466905',
    default: 'ca-app-pub-9193315226267191/7136466905',
  })!,
  // Native advanced — the in-feed card, styled by us to match a competition block.
  native: Platform.select({
    ios: 'ca-app-pub-3940256099942544/3986624511',
    android: 'ca-app-pub-9193315226267191/2378964242',
    default: 'ca-app-pub-9193315226267191/2378964242',
  })!,
};

// ── UX guardrails ────────────────────────────────────────────────────────────
// Max monetization *without* killing the feel. A livescore app is scanned fast
// and often; the rules that keep it usable:
//   • the feed never opens on an ad — real content first, always;
//   • native cards are spaced far enough apart that a flick never hits two;
//   • interstitials are rare, never cold-start, never over a live match;
//   • nothing ever covers a score that is still moving.
export const AD_RULES = {
  // In-feed native cards.
  listFirstAfterSections: 4,   // no ad before the user has seen real sections
  listEverySections: 7,        // then one card per ~7 competition sections
  listMaxPerScreen: 6,         // hard ceiling on a thousand-row Saturday

  // Interstitial (full screen). Shown on a *natural* break — returning from a
  // match detail to the list — never on the way in, so it never delays content.
  interCooldownMs: 4 * 60_000,     // at most one per 4 minutes
  interEveryNOpens: 4,             // and no sooner than every 4th match opened
  interColdStartMs: 90_000,        // silence for the first 90s of a session
  interSkipLive: true,             // never interrupt while a live match is open
};

// ── Interstitial controller ──────────────────────────────────────────────────
// Pure timing logic, provider-independent. The component layer asks "may I?" and
// this answers from the caps above; the actual show() lives in the AdMob adapter
// and no-ops under 'house' (a house interstitial is all cost, no revenue).
const session = { startedAt: Date.now(), opens: 0, lastInterAt: 0 };

/** Call when a match detail is opened. Returns nothing; just advances counters. */
export function noteMatchOpen() { session.opens += 1; }

/**
 * May an interstitial show right now? `liveOpen` is true when the match being
 * left was in play. Records the show when it returns true, so the caller must
 * only ask when it is actually about to present one.
 */
export function mayShowInterstitial(liveOpen: boolean): boolean {
  // Only ever called from the AdMob adapter (real build) — the provider gate is
  // the guarded require in components/ads/provider.ts, not a NativeModules probe.
  const now = Date.now();
  if (AD_RULES.interSkipLive && liveOpen) return false;
  if (now - session.startedAt < AD_RULES.interColdStartMs) return false;
  if (now - session.lastInterAt < AD_RULES.interCooldownMs) return false;
  if (session.opens < AD_RULES.interEveryNOpens) return false;
  if (session.opens % AD_RULES.interEveryNOpens !== 0) return false;
  session.lastInterAt = now;
  return true;
}

// ── In-feed injection ────────────────────────────────────────────────────────
// A sentinel row the list recognises and renders as an ad card. Carries a stable
// key so the virtualised list keeps it mounted across re-renders.
export type AdSlot = { __ad: true; key: string };
export const isAdSlot = (x: any): x is AdSlot => !!x && x.__ad === true;

/**
 * Space ad slots through a section list without ever putting one first. Returns
 * the indices (into the section array) *after* which an ad section should sit.
 */
export function adSectionBreaks(sectionCount: number): Set<number> {
  const out = new Set<number>();
  if (!ADS_ENABLED || sectionCount <= AD_RULES.listFirstAfterSections) return out;
  let placed = 0;
  for (let i = AD_RULES.listFirstAfterSections; i < sectionCount; i += AD_RULES.listEverySections) {
    if (placed >= AD_RULES.listMaxPerScreen) break;
    out.add(i);
    placed += 1;
  }
  return out;
}
