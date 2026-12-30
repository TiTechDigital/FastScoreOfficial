import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing } from 'react-native';
import Pressable from '../../components/Pressable';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { HomeIcon, StarMenu, LiveIcon, NewsIcon, SearchIcon, SettingsIcon } from '../../components/icons';
import { useTheme } from '../../store';
import { fonts } from '../../theme';
import { tap } from '../../data/haptics';
import Tour from '../../components/Tour';
import { tourRef } from '../../data/tour';

const ALL_ITEMS: { name: string; label: string; icon: (c: string) => React.ReactNode; hidden?: boolean }[] = [
  { name: 'home', label: 'Home', icon: (c) => <HomeIcon color={c} /> },
  { name: 'live', label: 'Live', icon: (c) => <LiveIcon color={c} /> },
  { name: 'favorites', label: 'Favourites', icon: (c) => <StarMenu size={20} color={c} /> },
  // Hidden for now, not removed — the screen and its route stay in place.
  // Drop `hidden` to bring the tab back.
  { name: 'news', label: 'News', icon: (c) => <NewsIcon color={c} />, hidden: true },
  { name: 'search', label: 'Search', icon: (c) => <SearchIcon size={20} color={c} strokeWidth={1.9} /> },
  { name: 'settings', label: 'Settings', icon: (c) => <SettingsIcon color={c} /> },
];

const ITEMS = ALL_ITEMS.filter((i) => !i.hidden);

// Liquid Glass is iOS 26 and up (expo-glass-effect). Everywhere else — Android,
// older iOS — GlassView renders as a plain View, which on its own would leave the
// bar transparent over the scrolling list. So the fallback carries its own opaque
// surface, and only the glass build goes see-through.
//
// Resolved once at module load rather than per render: the answer cannot change
// while the app is running.
const GLASS = isLiquidGlassAvailable();

// Two bars, one per platform idiom. On Liquid Glass it is the floating pill iOS
// itself draws there, overlaying the content: glass with nothing passing under it
// is just a grey rectangle. Everywhere else a floating pill is nobody's tab bar,
// so it is docked — full width, down to the bottom edge, a hairline on top.
// Screens make room for either with useTabBarInset().
const BAR_HEIGHT = 58;
const DOCK_HEIGHT = 56;
const BAR_SIDE = 12;   // gap to the screen edges
const BAR_PAD = 6;     // gap between the pill and the items inside it

// How far the pill sits off the bottom. Deliberately tighter than the safe-area
// inset — the home indicator is a thin line and clearing it completely pushes
// the bar visibly high up the screen.
const bottomGap = (inset: number) => Math.max(inset - 10, 6);

/**
 * How much bottom padding a tab screen's scroll content needs to clear the
 * bar. Every screen under (tabs) adds this to its own contentContainer
 * padding — without it the last row sits permanently behind the bar.
 */
export function useTabBarInset() {
  const insets = useSafeAreaInsets();
  return GLASS ? BAR_HEIGHT + bottomGap(insets.bottom) + BAR_SIDE : DOCK_HEIGHT + insets.bottom + 12;
}

function BottomNav({ state, emitter, navigateToTab }: { state: any; emitter: any; navigateToTab: (routeKey: string) => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();

  // The pill's width is only known after layout, so the selection capsule is
  // measured rather than assumed — the bar is inset from both screen edges and
  // the screen width alone does not give its inner width.
  const [barW, setBarW] = useState(0);
  const itemW = barW ? (barW - BAR_PAD * 2) / ITEMS.length : 0;

  // Driven by state.index rather than by the press handler, so the capsule also
  // follows a tab change that came from somewhere else — a deep link, or the
  // back gesture returning to a different tab.
  // Position among the visible items, not the route index — the two differ
  // whenever a tab is hidden.
  const visibleIndex = Math.max(0, ITEMS.findIndex((i) => i.name === state.routes[state.index]?.name));
  const slide = useRef(new Animated.Value(visibleIndex)).current;
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      // No opening animation: on mount the capsule belongs under the tab that is
      // already selected, not sliding in from Home.
      first.current = false;
      slide.setValue(visibleIndex);
      return;
    }
    Animated.spring(slide, {
      toValue: visibleIndex,
      // Tuned to settle just behind the screen transition rather than racing it.
      speed: 16,
      bounciness: 0,
      useNativeDriver: true,
    }).start();
  }, [visibleIndex, slide]);

  const body = (
    <>
      {/* Behind the items, so the icons and labels read on top of it. Part of the
          glass bar only: a docked bar marks its tab by colour. */}
      {GLASS && itemW > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.capsule,
            {
              width: itemW,
              backgroundColor: t.accentSoft,
              transform: [{
                translateX: slide.interpolate({
                  inputRange: ITEMS.map((_, i) => i),
                  outputRange: ITEMS.map((_, i) => BAR_PAD + i * itemW),
                }),
              }],
            },
          ]}
        />
      )}

      {ITEMS.map((item) => {
        const routeIndex = state.routes.findIndex((r: any) => r.name === item.name);
        const active = state.index === routeIndex;
        return (
          <TabItem
            key={item.name}
            item={item}
            active={active}
            color={active ? t.accent : t.mute}
            onPress={() => {
              const ev = emitter.emit({ type: 'tabPress', target: state.routes[routeIndex].key, canPreventDefault: true });
              // The buzz is only for a change of screen. Re-tapping the tab you
              // are on is answered by the screen itself, through the event above:
              // its list scrolls back to the top (useScrollToTop).
              if (!active && !ev.defaultPrevented) { tap(); navigateToTab(state.routes[routeIndex].key); }
            }}
          />
        );
      })}
    </>
  );

  if (GLASS) {
    return (
      // `isInteractive` is what makes the material track touches the way the
      // system bars do; `colorScheme` follows the app's own light/dark toggle
      // rather than the phone's, which the user can set independently.
      <GlassView
        style={[styles.bar, { bottom: bottomGap(insets.bottom) }]}
        glassEffectStyle="regular"
        isInteractive
        colorScheme={t.mode}
        onLayout={(e) => setBarW(e.nativeEvent.layout.width)}
      >
        {body}
      </GlassView>
    );
  }

  return (
    <View
      style={[styles.dock, { height: DOCK_HEIGHT + insets.bottom, paddingBottom: insets.bottom, backgroundColor: t.card, borderTopColor: t.divider }]}
    >
      {body}
    </View>
  );
}

// Split out so each tab owns the Animated.Value driving its own press response —
// one shared value would pop every icon at once.
function TabItem({ item, active, color, onPress }: {
  item: (typeof ITEMS)[number];
  active: boolean;
  color: string;
  onPress: () => void;
}) {
  const press = useRef(new Animated.Value(0)).current;

  // A dip on touch-down and a release back up, rather than a fire-and-forget
  // bounce: the icon stays down for as long as the finger is actually there.
  const to = (v: number) =>
    Animated.timing(press, { toValue: v, duration: 110, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();

  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.88] });

  return (
    <Pressable
      ref={tourRef(`tab.${item.name}`)}
      // A function style opts out of the shared dim (components/Pressable.tsx):
      // the icon's own press-in scale is this bar's feedback.
      style={() => styles.item}
      android_ripple={{ color: 'rgba(127,127,127,0.2)', borderless: true, radius: 40 }}
      onPressIn={() => to(1)}
      onPressOut={() => to(0)}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={item.label}
    >
      <Animated.View style={[styles.itemInner, { transform: [{ scale }] }]}>
        {item.icon(color)}
        <Text style={[styles.label, { color }]} numberOfLines={1}>{item.label}</Text>
      </Animated.View>
    </Pressable>
  );
}

export default function TabsLayout() {
  return (
    // The Home tour sits over everything here, the tab bar included, so it can
    // point at the tabs as well as at the screen.
    <View style={{ flex: 1 }}>
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <BottomNav {...props} />}>
      <Tabs.Screen name="home" />
      <Tabs.Screen name="live" />
      <Tabs.Screen name="favorites" />
      <Tabs.Screen name="news" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="settings" />
    </Tabs>
    <Tour />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: BAR_SIDE,
    right: BAR_SIDE,
    height: BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: BAR_PAD,
    borderRadius: BAR_HEIGHT / 2,
    // Keeps the sliding capsule inside the pill at both ends.
    overflow: 'hidden',
  },
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  capsule: {
    position: 'absolute',
    left: 0,
    height: BAR_HEIGHT - BAR_PAD * 2,
    borderRadius: (BAR_HEIGHT - BAR_PAD * 2) / 2,
  },
  item: { flex: 1, alignSelf: 'stretch', justifyContent: 'center' },
  itemInner: { alignItems: 'center', gap: 4 },
  label: { fontSize: 11, fontFamily: fonts.semibold },
});
