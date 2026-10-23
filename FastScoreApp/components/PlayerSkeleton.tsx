// The player profile, before it has arrived.
//
// A spinner says "something is happening"; this says "here is the page, the
// numbers are on their way" — the blocks sit exactly where the photo, the facts
// grid, the season tiles and the match rows will be, so nothing jumps when the
// real content replaces them.
//
// Worth the effort here because a profile is the slowest page in the app: five
// directories, ~9 requests. Even warmed on tap it can be a second or two.
//
// Core RN Animated on purpose — reanimated v4 crashes Expo Go at startup, so
// nothing in this app may use it.

import { memo, useEffect, useRef } from 'react';
import { View, Animated, StyleSheet, Easing } from 'react-native';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

// One shared pulse drives every block. Twenty-odd independent loops would each
// hold their own timer for the same effect.
function usePulse() {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return v;
}

const Block = memo(function Block({
  w, h, r = 6, pulse, style,
}: { w: number | string; h: number; r?: number; pulse: Animated.Value; style?: any }) {
  const t = useTheme();
  return (
    <Animated.View
      style={[
        { width: w as any, height: h, borderRadius: r, backgroundColor: t.surface,
          opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) },
        style,
      ]}
    />
  );
});

export default function PlayerSkeleton() {
  const t = useTheme();
  const styles = makeStyles(t);
  const pulse = usePulse();

  return (
    <View style={styles.body}>
      {/* the facts grid */}
      <View style={styles.card}>
        <View style={styles.grid}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <View key={i} style={styles.cell}>
              <Block w={54} h={8} r={4} pulse={pulse} />
              <Block w={i % 2 ? 84 : 66} h={13} pulse={pulse} style={{ marginTop: 7 }} />
            </View>
          ))}
        </View>
      </View>

      {/* the season tiles */}
      <Block w={120} h={10} r={5} pulse={pulse} />
      <View style={styles.tiles}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={styles.tile}>
            <Block w={34} h={22} pulse={pulse} />
            <Block w={40} h={8} r={4} pulse={pulse} style={{ marginTop: 8 }} />
          </View>
        ))}
      </View>

      {/* last matches */}
      <View style={styles.card}>
        <Block w={92} h={10} r={5} pulse={pulse} style={{ marginBottom: 14 }} />
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={[styles.row, i === 3 && { borderBottomWidth: 0 }]}>
            <Block w={20} h={20} r={10} pulse={pulse} />
            <Block w={24} h={24} r={12} pulse={pulse} />
            <View style={{ flex: 1, gap: 6 }}>
              <Block w={i % 2 ? '62%' : '48%'} h={11} pulse={pulse} />
              <Block w={i % 2 ? '38%' : '52%'} h={8} r={4} pulse={pulse} />
            </View>
            <Block w={30} h={18} pulse={pulse} />
          </View>
        ))}
      </View>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  body: { padding: 14, gap: 14 },
  card: { backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.cardBorder, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '50%', paddingRight: 8, marginBottom: 14 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.cardBorder, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
});
