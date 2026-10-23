import { useEffect, useRef } from 'react';
import { Animated, View, StyleSheet } from 'react-native';
import { colors } from '../theme';
import { useReducedMotion } from '../data/a11y';

// Three bouncing dots — matches @keyframes fsBounce in the design.
function Dot({ delay, color }: { delay: number; color: string }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(v, { toValue: 1, duration: 440, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 660, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [v, delay]);

  return (
    <Animated.View
      style={[
        styles.dot,
        {
          backgroundColor: color,
          opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
          // Reduce Motion: keep the soft fade (an opacity cue is fine) but drop
          // the vertical bounce.
          transform: reduced ? [] : [
            { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -6] }) },
          ],
        },
      ]}
    />
  );
}

export default function LoadingDots({ color = colors.blueBright }: { color?: string }) {
  return (
    <View style={styles.row}>
      <Dot delay={0} color={color} />
      <Dot delay={150} color={color} />
      <Dot delay={300} color={color} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6, marginTop: 6 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
});
