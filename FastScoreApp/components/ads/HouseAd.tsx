// House ads — the fill shown wherever a real ad will later sit.
//
// Two jobs: prove the ad slots look right inside the app (so turning on AdMob
// changes revenue, not layout), and make the placeholder actually useful rather
// than a grey box — each house card promotes a real app feature and deep-links
// to it. They are labelled honestly ("FastScore", not "Ad"); only a real
// network creative wears the "Ad" badge.
//
// When activeProvider() is 'admob' these components are replaced by the AdMob
// adapter (components/ads/README.md) — the wiring points are marked below.

import { useMemo, useRef, useState, useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from '../Pressable';
import { router } from 'expo-router';
import { useTheme } from '../../store';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';
import { admobModule } from './provider';

type House = {
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  title: string;
  body: string;
  cta: string;
  href: string;
};

// The self-promo inventory. Picked to point at the features a new user most
// often misses — starring, favourites, notifications, search.
const HOUSE: House[] = [
  { icon: 'star', title: 'Never miss a goal', body: 'Star a match to get its goals and final score as they happen.', cta: 'Pick matches', href: '/search' },
  { icon: 'heart', title: 'Your teams, up top', body: 'Follow your clubs and leagues — their fixtures lead every day.', cta: 'Add favourites', href: '/follow' },
  { icon: 'bell-ring', title: 'Goal alerts', body: 'Turn on notifications for the sides you follow.', cta: 'Set up alerts', href: { pathname: '/settings', params: { open: 'notifications' } } as any },
  { icon: 'magnify', title: 'Find any match', body: 'Thousands of games a day across every league — search for one.', cta: 'Search', href: '/search' },
];

// Rotates per mount so the same card is not on screen twice in one feed.
let houseCursor = 0;
function nextHouse(): House {
  const h = HOUSE[houseCursor % HOUSE.length];
  houseCursor += 1;
  return h;
}

/**
 * The in-feed ad card. Sized and framed like a competition block so it reads as
 * part of the list, not a banner dropped on top of it. Under 'admob' this is
 * where a NativeAd renders instead (same outer card, network asset inside).
 */
export function AdFeedCard() {
  // Real native ad when the build carries AdMob; the house card is its fallback
  // while the ad loads or on a no-fill, so the slot is never an empty gap.
  const m = admobModule();
  if (m) return <m.AdMobNative fallback={<HouseFeedCard />} />;
  return <HouseFeedCard />;
}

function HouseFeedCard() {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const ad = useRef(nextHouse()).current;
  return (
    <Pressable
      onPress={() => router.push(ad.href as any)}
      android_ripple={{ color: t.surface }}
      style={[styles.card, t.shadow1]}
    >
      <View style={[styles.iconWrap, { backgroundColor: t.accentSoft }]}>
        <MaterialCommunityIcons name={ad.icon} size={22} color={t.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>{ad.title}</Text>
          <View style={[styles.tag, { borderColor: t.cardBorder }]}>
            <Text style={styles.tagTxt}>FastScore</Text>
          </View>
        </View>
        <Text style={styles.body} numberOfLines={2}>{ad.body}</Text>
      </View>
      <View style={[styles.cta, { backgroundColor: t.accent }]}>
        <Text style={[styles.ctaTxt, { color: t.onAccent }]}>{ad.cta}</Text>
      </View>
    </Pressable>
  );
}

/**
 * A slim anchored banner for a detail screen's foot. House fill is a one-line
 * promo strip; under 'admob' this is a BannerAd (adaptive, 50–90pt tall).
 */
export function AdBanner({ style }: { style?: any }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const ad = useRef(nextHouse()).current;
  const [hidden, setHidden] = useState(false);
  // Real banners can fail to fill; keep the layout from reserving a dead strip.
  useEffect(() => { setHidden(false); }, []);
  if (hidden) return null;

  // Real AdMob banner on a build; collapses to nothing if it fails to fill.
  const m = admobModule();
  if (m) {
    return (
      <View style={[styles.banner, { backgroundColor: t.card, borderTopColor: t.cardBorder, justifyContent: 'center' }, style]}>
        <m.AdMobBanner onFail={() => setHidden(true)} />
      </View>
    );
  }

  return (
    <Pressable
      onPress={() => router.push(ad.href as any)}
      style={[styles.banner, { backgroundColor: t.card, borderTopColor: t.cardBorder }, style]}
    >
      <MaterialCommunityIcons name={ad.icon} size={18} color={t.accent} />
      <Text style={styles.bannerTxt} numberOfLines={1}>{ad.title} · <Text style={{ color: t.accent }}>{ad.cta}</Text></Text>
      <View style={[styles.tag, { borderColor: t.cardBorder }]}>
        <Text style={styles.tagTxt}>FastScore</Text>
      </View>
    </Pressable>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: t.card, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: t.cardBorder,
    paddingVertical: 12, paddingHorizontal: 12, marginBottom: 16,
  },
  iconWrap: { width: 42, height: 42, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flexShrink: 1, fontSize: 14, fontFamily: fonts.bold, color: t.text, letterSpacing: -0.1 },
  tag: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 },
  tagTxt: { fontSize: 9, fontFamily: fonts.bold, color: t.mute, letterSpacing: 0.4, textTransform: 'uppercase' },
  body: { fontSize: 12, fontFamily: fonts.regular, color: t.sub, marginTop: 2, lineHeight: 16 },
  cta: { paddingHorizontal: 12, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  ctaTxt: { fontSize: 12, fontFamily: fonts.semibold },
  banner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    minHeight: 52, paddingHorizontal: 14, borderTopWidth: StyleSheet.hairlineWidth,
  },
  bannerTxt: { flex: 1, fontSize: 13, fontFamily: fonts.semibold, color: t.text },
});
