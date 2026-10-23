import { memo, useEffect, useRef } from 'react';
import { Animated, View, StyleSheet, Easing } from 'react-native';
import { useTheme } from '../store';

// The shape of the list before the list exists.
//
// A spinner says "something is happening"; this says "matches are coming, and
// here is where they will be" — the page does not jump when the rows land,
// because the rows land exactly where the grey bars already were. Geometry is
// copied from MatchRow deliberately: same 44pt time column, same 20pt crest,
// same two lines with a 6pt gap, same 11/14 padding. If that row's metrics
// change, these must change with it or the swap will visibly twitch.
//
// Core RN Animated, like every other animation in this app — reanimated v4
// crashes Expo Go at startup.

const Bar = memo(function Bar({ w, h = 10, style }: { w: number | string; h?: number; style?: any }) {
  const t = useTheme();
  return <View style={[{ width: w as any, height: h, borderRadius: h / 2, backgroundColor: t.surface }, style]} />;
});

function SkeletonRow({ pulse, last }: { pulse: Animated.Value; last?: boolean }) {
  const t = useTheme();
  return (
    <Animated.View
      style={[
        styles.row,
        { borderBottomColor: t.surface, opacity: pulse },
        last && { borderBottomWidth: 0 },
      ]}
    >
      <View style={styles.timeCol}><Bar w={26} h={9} /></View>
      <Bar w={15} h={15} style={{ borderRadius: 4 }} />
      <View style={styles.teams}>
        <View style={styles.teamLine}>
          <Bar w={20} h={20} style={{ borderRadius: 10 }} />
          <Bar w="52%" h={10} />
          <View style={{ flex: 1 }} />
          <Bar w={11} h={13} style={{ borderRadius: 3 }} />
        </View>
        <View style={styles.teamLine}>
          <Bar w={20} h={20} style={{ borderRadius: 10 }} />
          <Bar w="43%" h={10} />
          <View style={{ flex: 1 }} />
          <Bar w={11} h={13} style={{ borderRadius: 3 }} />
        </View>
      </View>
    </Animated.View>
  );
}

/**
 * `count` rows of it. One shared Animated.Value drives every row rather than one
 * per row: a dozen independent loops on the JS thread is how a loading state
 * ends up jankier than the content it stands in for.
 */
export default function SkeletonRows({ count = 8 }: { count?: number }) {
  const pulse = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 760, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 760, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View>
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonRow key={i} pulse={pulse} last={i === count - 1} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Mirrors MatchRow.styles.row / .time / .teams / .teamLine.
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  timeCol: { width: 44, alignItems: 'center' },
  teams: { flex: 1, gap: 6 },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
});
