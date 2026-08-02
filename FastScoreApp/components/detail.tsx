import { ReactNode } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { colors, fonts } from '../theme';
import { useTheme } from '../store';
import { ChevronLeft, ChevronRight, Star } from './icons';

export function BackButton({ onPress }: { onPress?: () => void }) {
  return (
    <Pressable onPress={onPress ?? (() => router.back())} style={styles.backBtn} hitSlop={8}>
      <ChevronLeft size={14} color="#fff" />
    </Pressable>
  );
}

// Faint decorative circles used across the gradient detail headers.
export function DecorCircles() {
  return (
    <>
      <View style={styles.decorA} pointerEvents="none" />
      <View style={styles.decorB} pointerEvents="none" />
    </>
  );
}

export function FavStar({ faved, onPress, size = 22 }: { faved: boolean; onPress: () => void; size?: number }) {
  return (
    <Pressable onPress={onPress} hitSlop={8}>
      {faved ? <Star size={size} fill={colors.amber} /> : <Star size={size} color="rgba(255,255,255,0.8)" />}
    </Pressable>
  );
}

export function UnderlineTabs({ tabs, active, onSelect }: { tabs: { id: string; label: string }[]; active: string; onSelect: (id: string) => void }) {
  const th = useTheme();
  return (
    <View style={[styles.tabsWrap, { backgroundColor: th.card, borderBottomColor: th.cardBorder }]}>
      {tabs.map((t) => {
        const on = active === t.id;
        return (
          <Pressable key={t.id} onPress={() => onSelect(t.id)} style={[styles.tab, { borderBottomColor: on ? th.accent : 'transparent' }]}>
            <Text style={[styles.tabTxt, { color: on ? th.text : th.mute }]} numberOfLines={1}>{t.label}</Text>
          </Pressable>
        );
      })}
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
  backBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  decorA: { position: 'absolute', top: -65, right: -50, width: 210, height: 210, borderRadius: 105, backgroundColor: 'rgba(255,255,255,0.05)' },
  decorB: { position: 'absolute', bottom: -80, left: -60, width: 180, height: 180, borderRadius: 90, backgroundColor: 'rgba(255,255,255,0.04)' },
  tabsWrap: { flexDirection: 'row', backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: '#E9EEF5', paddingHorizontal: 4 },
  tab: { flex: 1, alignItems: 'center', paddingHorizontal: 4, paddingTop: 13, paddingBottom: 11, borderBottomWidth: 2 },
  tabTxt: { fontSize: 13, fontFamily: fonts.semibold },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.surface },
  infoLabel: { fontSize: 12.5, color: colors.grey, fontFamily: fonts.regular },
  infoValue: { fontSize: 12.5, fontFamily: fonts.semibold },
});
