# Ads

The app ships **ad-ready** but runs house-ad fills until a native build carries
the AdMob SDK. One flag turns real ads on; placements and UX caps never change.

## What's already wired

| Slot | Where | Component |
|------|-------|-----------|
| In-feed native card | Home / Live list, every ~7 sections | `AdFeedCard` |
| Anchored banner | Every match-detail screen, foot | `AdBanner` |
| Interstitial | On leaving a match (counter only, until AdMob) | `mayShowInterstitial` |

All timing/spacing/caps live in `data/ads.ts` (`AD_RULES`). Tune monetization
there — not in the components.

## Why not live in Expo Go

`react-native-google-mobile-ads` is a native module. Expo Go can't load it (same
constraint as reanimated here). `activeProvider()` detects the native module at
runtime and stays on house fills whenever it's absent, so the app never crashes
in Expo Go even with `AD_PROVIDER = 'admob'`.

## Status: WIRED (Android)

Everything below is already done — code + config in the repo:

- `react-native-google-mobile-ads` **v17.4.0** installed.
- `app.json` → plugin configured with `androidAppId` `ca-app-pub-9193315226267191~9038199374`.
- `data/ads.ts` → real Android unit ids (banner / interstitial / native) + `AD_PROVIDER = 'admob'`.
- `components/ads/admob.tsx` → `initAds()` (SDK init + UMP consent), `AdMobBanner`,
  `AdMobNative` (in-feed, house card as its loading/no-fill fallback), and an
  imperative interstitial (`showInterstitialIfReady`).
- Wired: `app/_layout.tsx` calls `initAds()`; the feed renders `AdMobNative`; every
  match detail shows `AdMobBanner`; match exit fires `showInterstitialIfReady`.

### iOS — not set up
No iOS AdMob app yet, so iOS unit ids fall back to Google TEST ids and `app.json`
has no `iosAppId`. To add iOS later: create an iOS app in AdMob, put its ids in
`data/ads.ts`, add `iosAppId` to the plugin block, set `ios.bundleIdentifier`.

### All that's left — you build it
Ads **cannot** show in Expo Go (native module). Make a dev build:
```
npm i -g eas-cli
eas login
eas build --profile development --platform android
```
Install that build on a device/emulator → test ads appear immediately; real ads
once the AdMob account is approved. Expo Go keeps showing house fills — expected.

If you don't have an `eas.json` dev profile yet: `eas build:configure`, or run a
local prebuild + native build: `npx expo prebuild -p android && npx expo run:android`.

## Policy warning

AdMob bans apps built on unlicensed content. This app's data and crests
(FotMob / ESPN / Flashscore) are not licensed — serving ads against them risks
an AdMob account ban, not just a takedown. Resolve the data/IP situation before
monetizing. See the Play-readiness audit in memory.
