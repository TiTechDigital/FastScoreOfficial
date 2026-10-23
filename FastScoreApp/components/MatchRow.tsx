import { memo, useCallback, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Animated, Easing } from 'react-native';
import Pressable from './Pressable';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { fonts } from '../theme';
import { useTheme } from '../store';
import TeamLogo from './TeamLogo';
import { go } from './ui';
import { Star } from './icons';
import { useStar, toggleStar } from '../data/starred';
import { toggle as hapticToggle } from '../data/haptics';
import { finished } from '../data/day';
import { useReducedMotion } from '../data/a11y';
import { finalLabel } from '../data/status';
import { seed as seedScore } from '../data/goals';
import { displayTeamName, type Tier } from '../data/tier';
import type { Nav } from '../data/nav';

type Props = {
  nav?: Nav;
  timeLabel?: string | number;
  live?: boolean;
  /**
   * The fixture's kick-off as its feed published it (ISO). Already arrives here —
   * every list spreads the whole row into this component — and is carried into
   * the star so the alerts have a real match time to work from.
   */
  kickoff?: string;
  homeName: string; homeColor: string; homeScore: string | number; homeId?: number | string | null; homeShort?: string; homeLogo?: any; homeRedCards?: number; homeShootout?: string;
  awayName: string; awayColor: string; awayScore: string | number; awayId?: number | string | null; awayShort?: string; awayLogo?: any; awayRedCards?: number; awayShootout?: string;
  /**
   * Which squad each side is, when the caller already knows (it usually has
   * the competition name in scope one level up, at the section or match this
   * row belongs to). Defaults to 'senior' — the same reading every existing
   * caller already got, since most of them still pass no tier — so the name
   * only gains a " W" where a caller has actually been updated to say which
   * squad it is.
   */
  homeTier?: Tier; awayTier?: Tier;
  /** Which club went through, on a two-legged tie that has been decided. */
  advanced?: '' | 'home' | 'away';
  /**
   * How they went through — "Fenerbahce through 3-2 on aggregate". Carried on
   * the row but not drawn here: the list has room for the mark, not the wording.
   */
  advanceNote?: string;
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
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    // Reduce Motion: a steady soft light instead of a breathing one.
    if (reduced) { pulse.setValue(1); return; }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 620, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 620, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);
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
  const reduced = useReducedMotion();
  const pop = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    // Reduce Motion: the ball simply appears, at rest, no pop-in and no spin.
    if (reduced) { pop.setValue(1); return; }
    Animated.spring(pop, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [pop, spin, reduced]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        transform: [
          { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.2, 1] }) },
          { rotate: reduced ? '0deg' : spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
        ],
      }}
    >
      <MaterialCommunityIcons name="soccer" size={14} color={color} />
    </Animated.View>
  );
});

/**
 * Who won, on a match that is over. Null for a draw, for anything still running
 * and for anything not played — a list of a thousand rows is read by scanning
 * it, and a mark that also appeared on live rows would be a mark that changed
 * its mind.
 *
 * Penalties decide it when the ninety do not: the scoreline of a tie settled on
 * spot kicks is level, and the side with the shootout is the side that won.
 */
function winnerOf(
  homeScore: string | number, awayScore: string | number,
  homeShootout?: string, awayShootout?: string,
): 'home' | 'away' | null {
  const h = parseInt(String(homeScore), 10), a = parseInt(String(awayScore), 10);
  if (!isFinite(h) || !isFinite(a)) return null;
  if (h !== a) return h > a ? 'home' : 'away';
  const ph = parseInt(String(homeShootout ?? ''), 10), pa = parseInt(String(awayShootout ?? ''), 10);
  if (isFinite(ph) && isFinite(pa) && ph !== pa) return ph > pa ? 'home' : 'away';
  return null;
}

// Two-line match row: time column + home/away rows. Shows real crest when a logo
// source or id is present, else a colour dot.
//
// Memoised, and it navigates off its own `nav` when no `onPress` is given: a
// list of a thousand rows re-rendered every one of them whenever anything above
// it changed, because each row was handed a freshly-built arrow function.
function MatchRow({ nav, timeLabel, live, kickoff, homeName, homeColor, homeScore, homeId, homeShort, homeLogo, homeRedCards, homeShootout, awayName, awayColor, awayScore, awayId, awayShort, awayLogo, awayRedCards, awayShootout, homeTier, awayTier, advanced, onPress, last, flash }: Props) {
  const t = useTheme();
  const press = useCallback(() => { if (onPress) onPress(); else if (nav) go(nav); }, [onPress, nav]);
  const navId = (nav as { id?: string } | undefined)?.id || '';
  const starred = useStar(navId);
  // A finished row says who won: the winner keeps the full-strength name and
  // score, the loser is dropped to the muted text colour. Two lines of identical
  // weight made every result on the page look like a draw until the two numbers
  // had been read and compared.
  const done = finished(!!live, String(timeLabel ?? ''));
  const fin = done ? finalLabel(timeLabel) : { main: String(timeLabel ?? ''), sub: '' };
  const won = done
    ? winnerOf(homeScore, awayScore, homeShootout, awayShootout)
    : null;
  const lostHome = won === 'away', lostAway = won === 'home';
  // Real crest when an id/logo exists; otherwise a coloured monogram badge.
  // The name goes with it so a 30×30 Flashscore badge can be swapped for a sharp
  // one (data/crest.ts) — most of a full day's rows are Flashscore-only.
  const badge = (id: number | string | null | undefined, logo: any, color: string, short?: string, name?: string) =>
    // 20, not 18: the crest is read against the club name beside it, and that
    // name is two points larger than it was.
    <TeamLogo id={id} source={logo} name={name} color={color} label={short} size={20} fontSize={7.5} />;
  return (
    // Native list behaviour rather than a web link: the row darkens under the
    // finger (a ripple on Android), and rows are split by an inset hairline that
    // starts at the clubs, not by a full-width rule.
    <Pressable
      onPress={press}
      android_ripple={{ color: t.surface }}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surface }]}
    >
      {/* A live match is marked down its whole edge, not only by a red minute —
          the thing being looked for in a long list. */}
      {live ? <View style={[styles.liveEdge, { backgroundColor: t.live }]} /> : null}

      <View style={styles.timeCol}>
        <Text
          style={[styles.time, { color: live ? t.live : done ? t.mute : t.text, fontFamily: live ? fonts.rowBold : fonts.rowRegular }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {fin.main}
        </Text>
        {/* How it ended, under the FT: a shootout or extra time. */}
        {fin.sub ? <Text style={[styles.timeSub, { color: t.mute }]}>{fin.sub}</Text> : null}
      </View>
      <View style={[styles.vRule, { backgroundColor: t.divider }]} />

      <View style={styles.teams}>
        <View style={styles.teamLine}>
          {flash === 'home' ? <GoalLight color={t.green} /> : null}
          {badge(homeId, homeLogo, homeColor, homeShort, homeName)}
          <View style={styles.nameWrap}>
            {/* The club that went through is named in bold with a green caret.
                A second leg's own scoreline is a result, not an outcome — "Lyon
                1-2 Fenerbahce" does not say who is in the next round — and the
                mark is the whole of what this row has room to say about it. The
                full wording is on the match screen. */}
            <Text
              style={[styles.name, lostHome && { color: t.mute, fontFamily: fonts.medium }, !lostHome && { color: t.text }, (advanced === 'home' || won === 'home') && styles.through]}
              numberOfLines={1}
            >
              {displayTeamName(homeName, homeTier || 'senior')}
            </Text>
            {advanced === 'home' ? <MaterialCommunityIcons name="menu-up" style={[styles.caret, { color: t.green }]} /> : null}
            {Number(homeRedCards) > 0 ? (
              <View style={styles.redCardBox}>
                <View style={styles.redCard} />
                {Number(homeRedCards) > 1 ? <Text style={styles.redCardCount}>{homeRedCards}</Text> : null}
              </View>
            ) : null}
          </View>
          {flash === 'home' ? <GoalBall color={t.green} /> : null}
          {/* A live score is red, the same red the minute beside it is: it is the
              number on the row that is still moving, and the one an eye scanning
              a thousand rows is looking for. A goal outranks it for the few
              seconds the row stays lit. */}
          {/* "0 (4)" — the convention for a shootout score. */}
          {homeShootout ? <Text style={[styles.pens, { color: t.mute }]}>{`(${homeShootout})`}</Text> : null}
          <Text style={[styles.score, { color: flash === 'home' ? t.green : live ? t.live : lostHome ? t.mute : t.text }]}>{/^[–—-]$/.test(String(homeScore).trim()) ? '' : homeScore}</Text>
        </View>
        <View style={styles.teamLine}>
          {flash === 'away' ? <GoalLight color={t.green} /> : null}
          {badge(awayId, awayLogo, awayColor, awayShort, awayName)}
          <View style={styles.nameWrap}>
            <Text
              style={[styles.name, lostAway && { color: t.mute, fontFamily: fonts.medium }, !lostAway && { color: t.text }, (advanced === 'away' || won === 'away') && styles.through]}
              numberOfLines={1}
            >
              {displayTeamName(awayName, awayTier || 'senior')}
            </Text>
            {advanced === 'away' ? <MaterialCommunityIcons name="menu-up" style={[styles.caret, { color: t.green }]} /> : null}
            {Number(awayRedCards) > 0 ? (
              <View style={styles.redCardBox}>
                <View style={styles.redCard} />
                {Number(awayRedCards) > 1 ? <Text style={styles.redCardCount}>{awayRedCards}</Text> : null}
              </View>
            ) : null}
          </View>
          {flash === 'away' ? <GoalBall color={t.green} /> : null}
          {awayShootout ? <Text style={[styles.pens, { color: t.mute }]}>{`(${awayShootout})`}</Text> : null}
          <Text style={[styles.score, { color: flash === 'away' ? t.green : live ? t.live : lostAway ? t.mute : t.text }]}>{/^[–—-]$/.test(String(awayScore).trim()) ? '' : awayScore}</Text>
        </View>
      </View>

      <View style={[styles.vRule, { backgroundColor: t.divider }]} />
      {/* The star is the entire opt-in for notifications: a starred match sends
          its goals and its final score, an unstarred one sends nothing. At the
          far edge, behind its own divider and with a full-height target, so
          starring never opens the match by accident. */}
      <Pressable
        onPress={() => {
          // The score on screen becomes the baseline, so starring a 2-1 does not
          // announce three goals a moment later.
          seedScore(navId, String(homeScore), String(awayScore));
          // Fired before the state moves, off the value it is moving to: the
          // star is a switch with no confirmation, and the knock is what says
          // the tap landed on it rather than on the row behind it.
          hapticToggle(!starred);
          toggleStar(
            navId, homeName, awayName,
            { home: homeLogo, away: awayLogo },
            kickoff ? Date.parse(kickoff) || undefined : undefined
          );
        }}
        hitSlop={{ top: 10, bottom: 10, right: 6 }}
        disabled={!navId}
        style={styles.star}
        accessibilityRole="button"
        accessibilityLabel={starred ? 'Unstar match' : 'Star match'}
      >
        <Star size={18} color={starred ? t.amber : t.mute} fill={starred ? t.amber : 'none'} strokeWidth={1.7} />
      </Pressable>

      {last ? null : <View style={[styles.sep, { backgroundColor: t.divider }]} />}
    </Pressable>
  );
}

export default memo(MatchRow);

const styles = StyleSheet.create({
  // Type scale, in the order the eye needs them. The sizes came off the HTML
  // mockup, where they were picked at desktop width, and arrived on a 390pt
  // phone with the hierarchy upside down: the kick-off time (15) was set larger
  // than the club (13), which is the one thing a reader is actually scanning a
  // thousand rows for. Club leads, score sits just above it because it is two
  // glyphs doing the work of a sentence, and the time drops back to a caption.
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 62, paddingVertical: 10, paddingLeft: 6 },
  liveEdge: { position: 'absolute', left: 0, top: 10, bottom: 10, width: 3, borderTopRightRadius: 2, borderBottomRightRadius: 2 },
  // Holds "22:45" and a stoppage-time clock ("90+4'"); anything longer
  // ("Postp.") shrinks to fit rather than wrapping.
  timeCol: { width: 48, alignItems: 'center', justifyContent: 'center' },
  time: { fontSize: 13, lineHeight: 16, includeFontPadding: false, textAlign: 'center', fontVariant: ['tabular-nums'] },
  timeSub: { fontSize: 9, lineHeight: 11, fontFamily: fonts.rowBold, letterSpacing: 0.4, marginTop: 1, includeFontPadding: false },
  // The thin column rules that give the row its structure: time | match | star.
  vRule: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', marginVertical: 4 },
  star: { width: 46, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', marginVertical: -10 },
  // Inset to where the clubs start, the way native lists draw it.
  sep: { position: 'absolute', left: 54, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
  teams: { flex: 1, gap: 7, paddingLeft: 12, paddingRight: 12 },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  dot: { width: 16, height: 16, borderRadius: 8 },
  nameWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  name: { flexShrink: 1, fontSize: 14, letterSpacing: -0.15, fontFamily: fonts.semibold },
  redCardBox: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  redCard: { width: 8, height: 11, borderRadius: 1.5, backgroundColor: '#E0483E' },
  redCardCount: { fontSize: 10, fontFamily: fonts.bold, color: '#E0483E', fontVariant: ['tabular-nums'] },
  // Tabular on purpose, like the two counters below it: a live column of
  // proportional digits shifts its own width the moment a score reaches 10, and
  // every row under it steps sideways with it.
  // A fixed column, so every score in the list sits on the same right edge.
  // Roboto bold, the FotMob figure: plain and sharp, the weight carrying it.
  score: { fontFamily: fonts.rowBold, fontSize: 16, lineHeight: 19, fontVariant: ['tabular-nums'], minWidth: 20, textAlign: 'right', includeFontPadding: false },
  pens: { fontFamily: fonts.rowMedium, fontSize: 11, fontVariant: ['tabular-nums'] },
  through: { fontFamily: fonts.bold },
  caret: { fontSize: 9, marginLeft: -1 },
  // Sits behind the team line it belongs to, bleeding a little past it so the
  // light reads as the whole row rather than a box around the name.
  light: { position: 'absolute', left: -8, right: -6, top: -4, bottom: -4, borderRadius: 8 },
});
