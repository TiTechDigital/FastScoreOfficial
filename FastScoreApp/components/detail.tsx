import { ReactNode, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import IconButton from './IconButton';
import type { ScrollViewInstance } from 'react-native';
import { router } from 'expo-router';
import { colors, fonts } from '../theme';
import { useTheme } from '../store';
import { ChevronLeft, ChevronRight, Star } from './icons';
import { select } from '../data/haptics';

/**
 * Back, with the platform's own mark: a chevron on iOS, an arrow on Android.
 * Bare on a header. `backed` puts a dark disc behind it, for the places it sits
 * on a photograph or on the page itself and white alone could vanish.
 */
export function BackButton({ onPress, backed }: { onPress?: () => void; backed?: boolean }) {
  return (
    <IconButton onPress={onPress ?? (() => router.back())} style={backed ? styles.backBacked : styles.back} accessibilityLabel="Back">
      {Platform.OS === 'android'
        ? <MaterialCommunityIcons name="arrow-left" size={24} color="#fff" />
        : <ChevronLeft size={backed ? 17 : 20} color="#fff" strokeWidth={1.8} />}
    </IconButton>
  );
}

export function FavStar({ faved, onPress, size = 22 }: { faved: boolean; onPress: () => void; size?: number }) {
  return (
    <Pressable onPress={onPress} hitSlop={8}>
      {faved ? <Star size={size} fill={colors.amber} /> : <Star size={size} color="rgba(255,255,255,0.8)" />}
    </Pressable>
  );
}

// A strip that scrolls sideways, every label written out in full. Squeezed into
// equal shares of the screen width, six or seven tabs cut "Summary" and
// "Commentary" down to "Summ…"; here each tab takes the width its label needs,
// and the selected one is brought into view whenever it changes — including
// when the pages below are swiped.
export function UnderlineTabs({ tabs, active, onSelect }: { tabs: { id: string; label: string }[]; active: string; onSelect: (id: string) => void }) {
  const th = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const spots = useRef(new Map<string, { x: number; w: number }>());
  const [stripW, setStripW] = useState(0);

  useEffect(() => {
    const s = spots.current.get(active);
    if (!s || !stripW) return;
    scroll.current?.scrollTo({ x: Math.max(0, s.x - (stripW - s.w) / 2), animated: true });
  }, [active, stripW]);

  return (
    <View style={[styles.tabsWrap, { backgroundColor: th.card, borderBottomColor: th.cardBorder }]} onLayout={(e) => setStripW(e.nativeEvent.layout.width)}>
      <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
        {tabs.map((t) => {
          const on = active === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => { if (!on) select(); onSelect(t.id); }}
              onLayout={(e) => {
                const { x, width } = e.nativeEvent.layout;
                spots.current.set(t.id, { x, w: width });
                if (on && stripW) scroll.current?.scrollTo({ x: Math.max(0, x - (stripW - width) / 2), animated: false });
              }}
              style={[styles.tab, { borderBottomColor: on ? th.accent : 'transparent' }]}
            >
              <Text style={[styles.tabTxt, { color: on ? th.text : th.mute }]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

// A generic titled info list row (label left, value right, optional chevron).
export function InfoRow({ label, value, valueColor, chevron, last, onPress }: { label: string; value: string; valueColor?: string; chevron?: boolean; last?: boolean; onPress?: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[styles.infoRow, { borderBottomColor: t.surface }, last && { borderBottomWidth: 0 }]}>
      <Text style={[styles.infoLabel, { color: t.mute }]}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, justifyContent: 'flex-end' }}>
        <Text style={[styles.infoValue, { color: valueColor ?? t.text }]} numberOfLines={1}>{value}</Text>
        {chevron ? <ChevronRight size={10} color={t.accent} strokeWidth={2} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Pulled left so the glyph itself, not the target around it, lines up with
  // the text below.
  back: { marginLeft: -14 },
  backBacked: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.45)' },
  tabsWrap: { backgroundColor: colors.white, borderBottomWidth: StyleSheet.hairlineWidth },
  tabsRow: { paddingHorizontal: 8, gap: 4 },
  tab: { alignItems: 'center', paddingHorizontal: 12, paddingTop: 13, paddingBottom: 11, borderBottomWidth: 2 },
  tabTxt: { fontSize: 13, fontFamily: fonts.semibold },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.surface },
  infoLabel: { fontSize: 13, color: colors.grey, fontFamily: fonts.regular, flexShrink: 0 },
  // Shrinks rather than pushing the row wide: a long value — a competition
  // named "UEFA Champions League · Europe", a club named Paris Saint-Germain
  // — otherwise takes its intrinsic width and runs past the card edge.
  infoValue: { fontSize: 13, fontFamily: fonts.semibold, flexShrink: 1 },
});
