// The Home tour's overlay (data/tour.ts). The screen dims except for a lit box
// around one real control, a tip card points at it, and Next walks the box on to
// the next control — it glides there rather than jumping, so the eye follows.
//
// The dim is four plain rectangles around the box, not a mask: it costs nothing
// to draw and needs no native module, and the box edge stays pixel-sharp.

import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, useWindowDimensions } from 'react-native';
import Pressable from './Pressable';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';
import { tap } from '../data/haptics';
import { TOUR_STEPS, useTourStep, setTourStep, endTour, measureTarget, type Rect } from '../data/tour';

const PAD = 6;          // room between the control and the box around it
const DIM = 'rgba(4,10,20,0.72)';
const ARROW = 12;
const RING = 2000;      // the dim's border width; far past any screen edge
const RADIUS = 12;

export default function Tour() {
  const step = useTourStep();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const { width: W, height: H } = useWindowDimensions();
  const root = useRef<any>(null);

  const [rect, setRect] = useState<Rect | null>(null);
  const [shown, setShown] = useState(-1);
  const x = useRef(new Animated.Value(0)).current;
  const y = useRef(new Animated.Value(0)).current;
  const w = useRef(new Animated.Value(0)).current;
  const h = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const card = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (step < 0) {
      Animated.timing(fade, { toValue: 0, duration: 180, useNativeDriver: false }).start(() => { setRect(null); setShown(-1); });
      return;
    }
    let on = true;
    (async () => {
      const target = await measureTarget(TOUR_STEPS[step].key);
      if (!on) return;
      // Not on screen (a hidden tab, a screen still loading): on to the next.
      if (!target) { setTourStep(step + 1); return; }
      const origin = await new Promise<{ x: number; y: number }>((res) => {
        if (!root.current) return res({ x: 0, y: 0 });
        root.current.measureInWindow((ox: number, oy: number) => res({ x: ox || 0, y: oy || 0 }));
      });
      if (!on) return;
      const r = { x: target.x - origin.x - PAD, y: target.y - origin.y - PAD, w: target.w + PAD * 2, h: target.h + PAD * 2 };
      // Keep the box on screen when the control runs off an edge (the date strip).
      r.x = Math.max(4, r.x);
      r.w = Math.min(W - 4 - r.x, r.w);
      const first = shown < 0;
      card.setValue(0);
      if (first) {
        // Opens from the whole screen closing in on the first control.
        x.setValue(r.x - 40); y.setValue(r.y - 40); w.setValue(r.w + 80); h.setValue(r.h + 80);
        fade.setValue(0);
        Animated.timing(fade, { toValue: 1, duration: 260, useNativeDriver: false }).start();
      }
      const ease = Easing.out(Easing.cubic);
      Animated.parallel([
        Animated.timing(x, { toValue: r.x, duration: 380, easing: ease, useNativeDriver: false }),
        Animated.timing(y, { toValue: r.y, duration: 380, easing: ease, useNativeDriver: false }),
        Animated.timing(w, { toValue: r.w, duration: 380, easing: ease, useNativeDriver: false }),
        Animated.timing(h, { toValue: r.h, duration: 380, easing: ease, useNativeDriver: false }),
      ]).start();
      setRect(r);
      setShown(step);
      Animated.timing(card, { toValue: 1, duration: 260, delay: 240, easing: ease, useNativeDriver: false }).start();
    })();
    return () => { on = false; };
  }, [step]);

  if (step < 0 && !rect) return null;

  const s = TOUR_STEPS[Math.max(0, shown)];
  const below = rect ? rect.y + rect.h / 2 < H * 0.55 : true;
  const cardW = Math.min(W - 32, 340);
  const cardLeft = rect ? Math.max(16, Math.min(W - 16 - cardW, rect.x + rect.w / 2 - cardW / 2)) : 16;
  const arrowLeft = rect ? Math.max(18, Math.min(cardW - 18 - ARROW, rect.x + rect.w / 2 - cardLeft - ARROW / 2)) : 20;
  const last = shown === TOUR_STEPS.length - 1;
  const next = () => { tap(); setTourStep(shown + 1); };
  const skip = () => { tap(); endTour(); };

  const cardShift = card.interpolate({ inputRange: [0, 1], outputRange: [below ? -10 : 10, 0] });

  return (
    <Animated.View ref={root as any} style={[StyleSheet.absoluteFill, { opacity: fade }]} pointerEvents={step < 0 ? 'none' : 'auto'}>
      {/* Tapping anywhere on the dim moves on, like the Next button. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={next} accessibilityLabel="Next tip">
        {/* One view with a border far wider than the screen: its inside edge is
            the cut-out, and the border radius rounds that edge like the box. */}
        <Animated.View
          style={[styles.dim, {
            left: Animated.add(x, -RING), top: Animated.add(y, -RING),
            width: Animated.add(w, RING * 2), height: Animated.add(h, RING * 2),
          }]}
        />
      </Pressable>

      {/* The lit box. */}
      <Animated.View pointerEvents="none" style={[styles.box, { left: x, top: y, width: w, height: h, borderColor: '#fff' }]} />

      {rect ? (
        <Animated.View
          style={[
            styles.card,
            { width: cardW, left: cardLeft, opacity: card, transform: [{ translateY: cardShift }] },
            below ? { top: rect.y + rect.h + ARROW + 4 } : { bottom: H - rect.y + ARROW + 4 },
          ]}
        >
          <View style={[styles.arrow, { left: arrowLeft }, below ? { top: -ARROW / 2 } : { bottom: -ARROW / 2 }]} />
          <Text style={styles.title}>{s.title}</Text>
          <Text style={styles.body}>{s.body}</Text>
          <View style={styles.actions}>
            <Text style={styles.count}>{`${shown + 1} of ${TOUR_STEPS.length}`}</Text>
            {last ? null : (
              <Pressable onPress={skip} hitSlop={10}>
                <Text style={styles.skip}>Skip</Text>
              </Pressable>
            )}
            <Pressable onPress={next} style={[styles.next, { backgroundColor: t.accent }]}>
              <Text style={[styles.nextTxt, { color: t.onAccent }]}>{last ? 'Got it' : 'Next'}</Text>
            </Pressable>
          </View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  dim: { position: 'absolute', borderWidth: RING, borderColor: DIM, borderRadius: RING + RADIUS },
  box: { position: 'absolute', borderWidth: 2, borderRadius: RADIUS },
  card: {
    position: 'absolute', backgroundColor: t.card, borderRadius: 14,
    paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12,
  },
  arrow: {
    position: 'absolute', width: ARROW, height: ARROW, backgroundColor: t.card, transform: [{ rotate: '45deg' }],
  },
  count: { flex: 1, color: t.mute, fontSize: 13, fontFamily: fonts.regular },
  title: { color: t.text, fontSize: 17, fontFamily: fonts.bold },
  body: { color: t.sub, fontSize: 14, lineHeight: 20, fontFamily: fonts.regular, marginTop: 4 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 14 },
  skip: { color: t.mute, fontSize: 14, fontFamily: fonts.semibold },
  next: { paddingHorizontal: 20, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  nextTxt: { fontSize: 14, fontFamily: fonts.semibold },
});
