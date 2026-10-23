// A native bottom sheet: the background dims, the sheet slides up from the
// bottom edge, and it goes away with a tap outside, the back button, or a
// swipe down on its handle. What every sheet in the app used to do was fade in
// whole in the middle of a dimmed screen — a web modal, not a phone sheet.
//
// Core Animated on the native driver throughout (reanimated crashes Expo Go).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View, Modal, StyleSheet, Animated, Easing, PanResponder, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Pressable from './Pressable';
import { useTheme } from '../store';

export default function BottomSheet({ visible, onClose, children, maxHeightRatio = 0.86 }: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  maxHeightRatio?: number;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // Kept mounted through the closing slide, then taken down.
  const [mounted, setMounted] = useState(visible);
  const shade = useRef(new Animated.Value(0)).current;
  const slide = useRef(new Animated.Value(height)).current;
  const drag = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      drag.setValue(0);
      slide.setValue(height);
      Animated.parallel([
        Animated.timing(shade, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.spring(slide, { toValue: 0, damping: 26, stiffness: 260, mass: 0.9, useNativeDriver: true }),
      ]).start();
    } else if (mounted) {
      Animated.parallel([
        Animated.timing(shade, { toValue: 0, duration: 200, useNativeDriver: true }),
        Animated.timing(slide, { toValue: height, duration: 220, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
      ]).start(() => setMounted(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Drag down on the handle area to dismiss; let go early and it springs back.
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => {
        if (g.dy > 110 || g.vy > 1.1) onClose();
        else Animated.spring(drag, { toValue: 0, damping: 22, stiffness: 300, useNativeDriver: true }).start();
      },
    })
  ).current;

  if (!mounted) return null;

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.shade, { opacity: shade }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View
        style={[
          styles.sheet,
          {
            backgroundColor: t.card,
            maxHeight: height * maxHeightRatio,
            paddingBottom: Math.max(insets.bottom, 16),
            transform: [{ translateY: Animated.add(slide, drag) }],
          },
        ]}
      >
        <View {...pan.panHandlers} style={styles.grabArea}>
          <View style={[styles.grabber, { backgroundColor: t.divider }]} />
        </View>
        {children}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 20,
  },
  grabArea: { alignItems: 'center', paddingTop: 8, paddingBottom: 10 },
  grabber: { width: 38, height: 5, borderRadius: 3 },
});
