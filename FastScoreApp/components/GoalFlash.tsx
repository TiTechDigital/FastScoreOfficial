import { useEffect, useRef } from 'react';
import { Animated, Easing, View, Text, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { fonts } from '../theme';
import type { GoalEvent } from '../data/pulse';
import { goal as hapticGoal } from '../data/haptics';
import { useReducedMotion } from '../data/a11y';

// Shown the instant any of the three providers reports the score moving — which
// is usually before the full match reload has fetched the scorer, so every field
// past the team name is optional and the badge must read fine without them.
//
// Core Animated, not Reanimated: Reanimated v4 crashes this app under Expo Go.
export default function GoalFlash({ goal, home, away }: { goal: GoalEvent; home: string; away: string }) {
  const reduced = useReducedMotion();
  const anim = useRef(new Animated.Value(0)).current;

  // Keyed on the event itself, so a second goal re-plays the entrance rather than
  // sitting there already faded in.
  useEffect(() => {
    // Keyed on goal.at like the animation itself, so it knocks once per goal and
    // twice for two goals — never on a re-render of the same one.
    hapticGoal();
    anim.setValue(0);
    // Reduce Motion: a plain fade in/out, no back-ease pop or slide (the scale and
    // translate are dropped from the transform below too).
    Animated.sequence([
      Animated.timing(anim, { toValue: 1, duration: reduced ? 200 : 260, easing: reduced ? Easing.out(Easing.quad) : Easing.out(Easing.back(2)), useNativeDriver: true }),
      Animated.delay(6_400),
      Animated.timing(anim, { toValue: 0.001, duration: 420, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start();
  }, [goal.at, anim, reduced]);

  const team = goal.isHome == null ? '' : goal.isHome ? home : away;
  // `goal.player` is the scorer and `team` is the side it counted for, which on
  // an own goal are not the same club. Labelled rather than juxtaposed.
  const kind = goal.own ? 'own goal' : goal.penalty ? 'penalty' : '';
  const parts = [goal.minute, kind, goal.player].filter(Boolean).join(' · ');

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.wrap,
        {
          opacity: anim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
          transform: reduced ? [] : [
            { scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) },
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
          ],
        },
      ]}
    >
      <MaterialCommunityIcons name="soccer" size={13} color="#0B1626" />
      <Text style={styles.txt} numberOfLines={1}>
        {`GOAL${team ? ` · ${team}` : ''}`}
        {parts ? <Text style={styles.sub}>{`  ${parts}`}</Text> : null}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6,
    paddingVertical: 4, paddingHorizontal: 9, borderRadius: 12,
    backgroundColor: '#FFFFFF', maxWidth: 190,
  },
  txt: { flexShrink: 1, fontSize: 11, fontFamily: fonts.bold, color: '#0B1626', letterSpacing: 0.4 },
  sub: { fontFamily: fonts.medium, color: '#5B6B82', letterSpacing: 0 },
});
