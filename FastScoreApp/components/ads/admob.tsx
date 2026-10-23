// Real Google AdMob adapter. Imported statically (the package is installed), but
// every component here only *renders* when activeProvider() === 'admob', which is
// false in Expo Go (no native module). So in Expo Go this file loads as inert JS
// and the house fills show instead; on an EAS/dev build it serves real ads.
//
// All SDK calls are wrapped so a network/consent failure degrades to the house
// fallback rather than throwing into a screen.

import { useMemo } from 'react';
import type { ReactElement } from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import mobileAds, {
  AdsConsent,
  BannerAd,
  BannerAdSize,
  InterstitialAd,
  AdEventType,
  useNativeAd,
  NativeAdView,
  NativeAsset,
  NativeAssetType,
} from 'react-native-google-mobile-ads';
import { useTheme } from '../../store';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';
import { ADMOB_UNITS, mayShowInterstitial } from '../../data/ads';

// ── init + consent ───────────────────────────────────────────────────────────
let started = false;

/** Once, at app start: EU consent (UMP), then SDK init, then prime the first
 *  interstitial. Safe to call in Expo Go — it no-ops when native is absent. */
export async function initAds() {
  if (started) return;
  started = true;
  // Gather consent first — AdMob policy requires it before the first request in
  // the EEA/UK. gatherConsent requests the info and shows the form if required.
  try { await AdsConsent.gatherConsent(); } catch {}
  try { await mobileAds().initialize(); } catch { started = false; return; }
  primeInterstitial();
}

// ── interstitial (imperative singleton, shown on match exit) ──────────────────
let inter: InterstitialAd | null = null;
let interLoaded = false;

function primeInterstitial() {
  try {
    inter = InterstitialAd.createForAdRequest(ADMOB_UNITS.interstitial);
    interLoaded = false;
    inter.addAdEventListener(AdEventType.LOADED, () => { interLoaded = true; });
    inter.addAdEventListener(AdEventType.CLOSED, () => { interLoaded = false; inter?.load(); });
    inter.addAdEventListener(AdEventType.ERROR, () => { interLoaded = false; });
    inter.load();
  } catch { inter = null; interLoaded = false; }
}

/** Show the interstitial iff one is loaded *and* the frequency caps allow it.
 *  Checks loaded first so a capped slot is not "spent" while no ad is ready. */
export function showInterstitialIfReady(wasLive: boolean) {
  if (!inter || !interLoaded) return;
  if (!mayShowInterstitial(wasLive)) return;
  try { inter.show().catch(() => {}); } catch {}
}

// ── banner ────────────────────────────────────────────────────────────────────
export function AdMobBanner({ onFail }: { onFail?: () => void }) {
  return (
    <BannerAd
      unitId={ADMOB_UNITS.banner}
      size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
      onAdFailedToLoad={() => onFail?.()}
    />
  );
}

// ── native advanced (in-feed card) ────────────────────────────────────────────
// While loading or on no-fill, the house card is shown instead of a gap.
export function AdMobNative({ fallback }: { fallback: ReactElement }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const { status, nativeAd } = useNativeAd({ adUnitId: ADMOB_UNITS.native });

  if (status !== 'loaded' || !nativeAd) return fallback;

  return (
    <NativeAdView nativeAd={nativeAd} style={[styles.card, t.shadow1]}>
      {nativeAd.icon?.url ? (
        <NativeAsset assetType={NativeAssetType.ICON}>
          <Image source={{ uri: nativeAd.icon.url }} style={styles.icon} />
        </NativeAsset>
      ) : (
        <View style={[styles.icon, { backgroundColor: t.accentSoft }]} />
      )}
      <View style={{ flex: 1 }}>
        <View style={styles.titleRow}>
          <NativeAsset assetType={NativeAssetType.HEADLINE}>
            <Text style={styles.title} numberOfLines={1}>{nativeAd.headline}</Text>
          </NativeAsset>
          {/* Required attribution — native ads must be labelled. */}
          <View style={styles.adBadge}><Text style={styles.adBadgeTxt}>Ad</Text></View>
        </View>
        {nativeAd.body ? (
          <NativeAsset assetType={NativeAssetType.BODY}>
            <Text style={styles.body} numberOfLines={2}>{nativeAd.body}</Text>
          </NativeAsset>
        ) : null}
      </View>
      {nativeAd.callToAction ? (
        <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
          <View style={[styles.cta, { backgroundColor: t.accent }]}>
            <Text style={[styles.ctaTxt, { color: t.onAccent }]} numberOfLines={1}>{nativeAd.callToAction}</Text>
          </View>
        </NativeAsset>
      ) : null}
    </NativeAdView>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: t.card, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: t.cardBorder,
    paddingVertical: 12, paddingHorizontal: 12, marginBottom: 16,
  },
  icon: { width: 42, height: 42, borderRadius: 11 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flexShrink: 1, fontSize: 14, fontFamily: fonts.bold, color: t.text, letterSpacing: -0.1 },
  adBadge: { backgroundColor: t.amber, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 },
  adBadgeTxt: { fontSize: 9, fontFamily: fonts.bold, color: '#1A1205', letterSpacing: 0.4 },
  body: { fontSize: 12, fontFamily: fonts.regular, color: t.sub, marginTop: 2, lineHeight: 16 },
  cta: { paddingHorizontal: 12, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', maxWidth: 110 },
  ctaTxt: { fontSize: 12, fontFamily: fonts.semibold },
});
