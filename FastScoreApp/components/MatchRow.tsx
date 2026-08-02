import { memo, useCallback, useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, Animated, Easing } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { fonts } from '../theme';
import { useTheme } from '../store';
import TeamLogo from './TeamLogo';
import { go } from './ui';
import { Star } from './icons';
import { useStar, toggleStar } from '../data/starred';
import { seed as seedScore } from '../data/goals';
import type { Nav } from '../data/nav';

type Props = {
  nav?: Nav;
  timeLabel?: string | number;
  live?: boolean;
  homeName: string; homeColor: string; homeScore: string | number; homeId?: number | string | null; homeShort?: string; homeLogo?: any; homeRedCards?: number;
  awayName: string; awayColor: string; awayScore: string | number; awayId?: number | string | null; awayShort?: string; awayLogo?: any; awayRedCards?: number;
  onPress?: () => void;
  last?: boolean;
  // Set for a few seconds after this fixture's score moved, naming the side that
  // scored (data/livescores.ts). The row lights that team up.
  flash?: 'home' | 'away' | null;
};

// The goal light: a soft pulse behind the team line that scored, plus a ball that
// pops in beside its name. Core RN Animated on purpose — reanimated v4 crashes
// Expo Go at startup, so nothing in this app may use it.
const GoalLight = memo(function GoalLight({ color }: { color: string }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 620, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 620, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.light,
        { backgroundColor: color, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.10, 0.30] }) },
      ]}
    />
  );
});

// The ball itself: it drops in with a bounce the moment the goal lands, then
// keeps spinning gently for as long as the row stays lit, so a goal is visible
// from across the list rather than being a colour change on two digits.
const GoalBall = memo(function GoalBall({ color }: { color: string }) {
  const pop = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(pop, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [pop, spin]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        transform: [
          { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.2, 1] }) },
          { rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
        ],
      }}
    >
      <MaterialCommunityIcons name="soccer" size={14} color={color} />
    </Animated.View>
  );
});

// Two-line match row: time column + home/away rows. Shows real crest when a logo
// source or id is present, else a colour dot.
//
// Memoised, and it navigates off its own `nav` when no `onPress` is given: a
// list of a thousand rows re-rendered every one of them whenever anything above
// it changed, because each row was handed a freshly-built arrow function.
function MatchRow({ nav, timeLabel, live, homeName, homeColor, homeScore, homeId, homeShort, homeLogo, homeRedCards, awayName, awayColor, awayScore, awayId, awayShort, awayLogo, awayRedCards, onPress, last, flash }: Props) {
  const t = useTheme();
  const press = useCallback(() => { if (onPress) onPress(); else if (nav) go(nav); }, [onPress, nav]);
  const navId = (nav as { id?: string } | undefined)?.id || '';
  const starred = useStar(navId);
  // Real crest when an id/logo exists; otherwise a coloured monogram badge.
  const badge = (id: number | string | null | undefined, logo: any, color: string, short?: string) =>
    <TeamLogo id={id} source={logo} color={color} label={short} size={18} fontSize={7} />;
  return (
    <Pressable onPress={press} style={[styles.row, { borderBottomColor: t.surface }, last && { borderBottomWidth: 0 }]}>
      <Text style={[styles.time, { color: live ? t.live : t.mute, fontFamily: live ? fonts.condBold : fonts.condSemibold }]}>{timeLabel}</Text>
      {/* The star is the entire opt-in for notifications: a starred match sends
          its goals and its final score, an unstarred one sends nothing. Its own
          Pressable, with a hit slop wide enough that starring never navigates
          into the match by accident. */}
      <Pressable
        onPress={() => {
          // The score on screen becomes the baseline, so starring a 2-1 does not
          // announce three goals a moment later.
          seedScore(navId, String(homeScore), String(awayScore));
          toggleStar(navId, homeName, awayName);
        }}
        hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}
        disabled={!navId}
        style={styles.star}
      >
        <Star size={17} color={starred ? t.amber : t.mute} fill={starred ? t.amber : 'none'} strokeWidth={1.8} />
      </Pressable>
      <View style={styles.teams}>
        <View style={styles.teamLine}>
          {flash === 'home' ? <GoalLight color={t.green} /> : null}
          {badge(homeId, homeLogo, homeColor, homeShort)}
          <View style={styles.nameWrap}>
            <Text style={[styles.name, { color: t.text }]} numberOfLines={1}>{homeName}</Text>
            {Number(homeRedCards) > 0 ? (
              <View style={styles.redCardBox}>
                <View style={styles.redCard} />
                {Number(homeRedCards) > 1 ? <Text style={styles.redCardCount}>{homeRedCards}</Text> : null}
              </View>
            ) : null}
          </View>
          {flash === 'home' ? <GoalBall color={t.green} /> : null}
          <Text style={[styles.score, { color: flash === 'home' ? t.green : t.text }]}>{homeScore}</Text>
        </View>
        <View style={styles.teamLine}>
          {flash === 'away' ? <GoalLight color={t.green} /> : null}
          {badge(awayId, awayLogo, awayColor, awayShort)}
          <View style={styles.nameWrap}>
            <Text style={[styles.name, { color: t.text }]} numberOfLines={1}>{awayName}</Text>
            {Number(awayRedCards) > 0 ? (
              <View style={styles.redCardBox}>
                <View style={styles.redCard} />
                {Number(awayRedCards) > 1 ? <Text style={styles.redCardCount}>{awayRedCards}</Text> : null}
              </View>
            ) : null}
          </View>
          {flash === 'away' ? <GoalBall color={t.green} /> : null}
          <Text style={[styles.score, { color: flash === 'away' ? t.green : t.text }]}>{awayScore}</Text>
        </View>
      </View>
    </Pressable>
  );
}

export default memo(MatchRow);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1 },
  time: { width: 38, fontSize: 15 },
  star: { paddingVertical: 2 },
  teams: { flex: 1, gap: 6 },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 16, height: 16, borderRadius: 8 },
  nameWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  name: { flexShrink: 1, fontSize: 13, fontFamily: fonts.semibold },
  redCardBox: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  redCard: { width: 8, height: 11, borderRadius: 1.5, backgroundColor: '#E0483E' },
  redCardCount: { fontSize: 10, fontFamily: fonts.bold, color: '#E0483E', fontVariant: ['tabular-nums'] },
  score: { fontFamily: fonts.condBold, fontSize: 16 },
  // Sits behind the team line it belongs to, bleeding a little past it so the
  // light reads as the whole row rather than a box around the name.
  light: { position: 'absolute', left: -8, right: -6, top: -4, bottom: -4, borderRadius: 8 },
});
