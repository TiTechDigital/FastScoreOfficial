// Ads are removed from this build: no ad SDK is installed, so there is nothing to
// load. Kept as a stub so existing call sites (initAds / interstitials) compile
// and simply do nothing.

export type AdModule = {
  initAds: () => void;
  showInterstitialIfReady: (wasLive: boolean) => void;
};

/** Always null: the AdMob adapter is not part of this build. */
export function admobModule(): AdModule | null {
  return null;
}

/** Always false while ads are removed. */
export function adsReady(): boolean {
  return false;
}
