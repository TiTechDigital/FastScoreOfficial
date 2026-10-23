// The launch animation's shell: what plays, when it can be skipped, and what
// someone who has asked the system for less motion gets instead.
//
// The animation itself is components/BrandIntro.tsx Ã¢â‚¬â€ the shot, the angle, and
// the badge it turns into. Everything about timing and staging lives there; this
// file only decides whether it runs at all.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Animated, Easing, AccessibilityInfo } from 'react-native';
import Pressable from './Pressable';
import BrandIntro from './BrandIntro';
import Wordmark from './Wordmark';
import { fonts } from '../theme';

// How long the still badge holds when the animation is skipped for reduced
// motion, and the ceiling on this screen either way Ã¢â‚¬â€ nothing here may strand
// the app on a splash.
const BRAND_MS = 620;
const MAX_MS = 4200;

type Props = { onDone: () => void; onSkip?: () => void };

function GoalIntro({ onDone, onSkip }: Props) {
  const [reduced, setReduced] = useState<boolean | null>(null);
  const brand = useRef(new Animated.Value(0)).current;
  const done = useRef(false);

  const finish = useMemo(() => () => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  useEffect(() => {
    let on = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((r) => { if (on) setReduced(r); })
      .catch(() => { if (on) setReduced(false); });
    const cap = setTimeout(finish, MAX_MS);
    return () => { on = false; clearTimeout(cap); };
  }, [finish]);

  // Reduce motion: the badge, arriving quietly, and no shot at all.
  const showBrand = useCallback(() => {
    Animated.timing(brand, {
      toValue: 1,
      duration: BRAND_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => { if (finished) finish(); });
  }, [brand, finish]);

  useEffect(() => {
    if (reduced === true) showBrand();
  }, [reduced, showBrand]);

  const wordRise = brand.interpolate({ inputRange: [0.35, 0.8], outputRange: [16, 0], extrapolate: 'clamp' });
  const wordFade = brand.interpolate({ inputRange: [0.35, 0.8], outputRange: [0, 1], extrapolate: 'clamp' });
  const tagFade = brand.interpolate({ inputRange: [0.7, 1], outputRange: [0, 1], extrapolate: 'clamp' });

  const skip = () => { onSkip?.(); finish(); };

  return (
    <Pressable style={StyleSheet.absoluteFill} onPress={skip} accessibilityLabel="Skip intro">
      {reduced === false ? <BrandIntro onDone={finish} /> : null}

      {reduced === true ? (
        <View style={styles.brand} pointerEvents="none">
          <Animated.View style={{ opacity: wordFade, transform: [{ translateY: wordRise }] }}>
            <Wordmark size={56} />
          </Animated.View>
          <Animated.Text style={[styles.tag, { opacity: tagFade }]}>Live scores, the moment they happen</Animated.Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export default memo(GoalIntro);

const styles = StyleSheet.create({
  brand: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 40 },
  tag: { color: 'rgba(255,255,255,0.62)', fontSize: 13, fontFamily: fonts.medium, letterSpacing: 0.2 },
});
