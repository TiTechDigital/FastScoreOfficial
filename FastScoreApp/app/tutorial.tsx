// First-launch walkthrough: five swipeable slides between the splash and the
// follow screen (app/follow.tsx). It is shown only to installs that have not been
// through onboarding yet — app/index.tsx sends those here, and both Skip and the
// last slide carry on to the follow screen, which is what marks onboarding done.
//
// The pictures are small mock-ups drawn with the app's own colours rather than
// screenshots, so they follow the theme and stay sharp on every screen size.

import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, useWindowDimensions } from 'react-native';
import Pressable from '../components/Pressable';
import type { ScrollViewInstance } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Wordmark from '../components/Wordmark';
import TeamLogo from '../components/TeamLogo';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Button from '../components/Button';
import { Image } from 'expo-image';
import { Star, LiveIcon } from '../components/icons';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';
import { tap } from '../data/haptics';

// Real clubs with their FotMob crests, so the onboarding mock-ups show actual
// badges rather than coloured initials. TeamLogo loads the crest and falls back
// to the coloured monogram while it arrives / if it fails, so first launch on a
// cold network still looks right.
const CREST = 'https://images.fotmob.com/image_resources/logo/teamlogo';
type Club = { id: number; name: string; short: string; c: string };
const CLUB: Record<string, Club> = {
  arsenal: { id: 9825, name: 'Arsenal', short: 'ARS', c: '#EF0107' },
  chelsea: { id: 8455, name: 'Chelsea', short: 'CHE', c: '#034694' },
  real: { id: 8633, name: 'Real Madrid', short: 'RMA', c: '#FEBE10' },
  sevilla: { id: 8302, name: 'Sevilla', short: 'SEV', c: '#D9001B' },
  inter: { id: 8636, name: 'Inter', short: 'INT', c: '#0B1560' },
  napoli: { id: 9875, name: 'Napoli', short: 'NAP', c: '#12A0D7' },
  barca: { id: 8634, name: 'Barcelona', short: 'BAR', c: '#A50044' },
  bayern: { id: 9823, name: 'Bayern München', short: 'FCB', c: '#DC052D' },
  juve: { id: 9885, name: 'Juventus', short: 'JUV', c: '#1B1B1B' },
};
const Crest = ({ club, size }: { club: Club; size: number }) => (
  <TeamLogo source={{ uri: `${CREST}/${club.id}.png` }} name={club.name} color={club.c} label={club.short} size={size} fontSize={size * 0.32} />
);

type Slide = { key: string; title: string; body: string; art: (t: Theme) => React.ReactNode };

const SLIDES: Slide[] = [
  {
    key: 'welcome',
    title: 'Every goal,\nthe moment it happens',
    body: 'Scores from more than a thousand matches a day, across hundreds of competitions worldwide.',
    art: (t) => <WelcomeArt t={t} />,
  },
  {
    key: 'live',
    title: 'Live, one tap away',
    body: 'The Live tab shows only the matches being played right now, with scores and minutes updating as they happen.',
    art: (t) => <LiveArt t={t} />,
  },
  {
    key: 'match',
    title: 'Inside every match',
    body: 'Goals, cards and VAR calls as they happen, line-ups on the pitch and the stats that decided it.',
    art: (t) => <MatchArt t={t} />,
  },
  {
    key: 'follow',
    title: 'Follow your teams',
    body: 'Star a club and its matches come first in Favourites. Do it from any team page, any time.',
    art: (t) => <FollowArt t={t} />,
  },
  {
    key: 'alerts',
    title: 'Never miss a goal',
    body: 'Kick-off, goal and full-time alerts for the teams you follow, straight to your lock screen.',
    art: (t) => <AlertArt t={t} />,
  },
];

export default function Tutorial() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(t), [t]);

  const scrollRef = useRef<ScrollViewInstance>(null);
  const x = useRef(new Animated.Value(0)).current;
  const [page, setPage] = useState(0);
  const last = page === SLIDES.length - 1;

  const finish = () => {
    tap();
    router.replace('/follow');
  };

  const next = () => {
    if (last) return finish();
    tap();
    scrollRef.current?.scrollTo({ x: (page + 1) * width, animated: true });
  };

  return (
    <LinearGradient colors={[t.headerA, t.bg]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.75 }} style={styles.root}>
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <View style={styles.brand}>
          <Wordmark size={20} />
        </View>
        {/* Gone on the last slide, where the main button already does the same. */}
        <Pressable onPress={finish} hitSlop={12} style={{ opacity: last ? 0 : 1 }} disabled={last}>
          <Text style={styles.skip}>Skip</Text>
        </Pressable>
      </View>

      <Animated.ScrollView
        ref={scrollRef as any}
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x } } }], { useNativeDriver: true })}
        onMomentumScrollEnd={(e) => {
          const p = Math.round(e.nativeEvent.contentOffset.x / width);
          if (p !== page) setPage(p);
        }}
        style={{ flex: 1 }}
      >
        {SLIDES.map((s, i) => {
          // The picture drifts slower than the page and fades at the edges, so a
          // swipe reads as depth rather than a flat slide.
          const range = [(i - 1) * width, i * width, (i + 1) * width];
          const artShift = x.interpolate({ inputRange: range, outputRange: [width * 0.35, 0, -width * 0.35], extrapolate: 'clamp' });
          const fade = x.interpolate({ inputRange: range, outputRange: [0, 1, 0], extrapolate: 'clamp' });
          const titleShift = x.interpolate({ inputRange: range, outputRange: [width * 0.12, 0, -width * 0.12], extrapolate: 'clamp' });
          const bodyShift = x.interpolate({ inputRange: range, outputRange: [width * 0.22, 0, -width * 0.22], extrapolate: 'clamp' });
          return (
            <View key={s.key} style={[styles.slide, { width }]}>
              <Animated.View style={[styles.artWrap, { opacity: fade, transform: [{ translateX: artShift }] }]}>
                {s.art(t)}
              </Animated.View>
              <Animated.View style={[styles.copy, { opacity: fade }]}>
                <Animated.Text style={[styles.title, { transform: [{ translateX: titleShift }] }]}>{s.title}</Animated.Text>
                <Animated.Text style={[styles.body, { transform: [{ translateX: bodyShift }] }]}>{s.body}</Animated.Text>
              </Animated.View>
            </View>
          );
        })}
      </Animated.ScrollView>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.dots}>
          {SLIDES.map((s, i) => {
            const range = [(i - 1) * width, i * width, (i + 1) * width];
            const grow = x.interpolate({ inputRange: range, outputRange: [1, 3.2, 1], extrapolate: 'clamp' });
            const on = x.interpolate({ inputRange: range, outputRange: [0.3, 1, 0.3], extrapolate: 'clamp' });
            return (
              <Animated.View
                key={s.key}
                style={[styles.dot, { backgroundColor: t.accent, opacity: on, transform: [{ scaleX: grow }] }]}
              />
            );
          })}
        </View>
        <Button label={last ? 'Get started' : 'Next'} onPress={next} style={styles.cta} />
      </View>
    </LinearGradient>
  );
}

// Pictures

function WelcomeArt({ t }: { t: Theme }) {
  // A goal landing on a real score card, on a loop: the home score ticks 0 → 1
  // with the ball, holds, resets. On-brand with the rest of the app rather than
  // an abstract glow.
  const v = useLoop(3000, false);
  const zero = v.interpolate({ inputRange: [0, 0.25, 0.34], outputRange: [1, 1, 0], extrapolate: 'clamp' });
  const one = v.interpolate({ inputRange: [0.26, 0.4], outputRange: [0, 1], extrapolate: 'clamp' });
  const pop = v.interpolate({ inputRange: [0.26, 0.4, 0.5], outputRange: [0.4, 1.35, 1], extrapolate: 'clamp' });
  const goal = v.interpolate({ inputRange: [0, 0.26, 0.4, 0.9, 1], outputRange: [0, 0, 1, 1, 0], extrapolate: 'clamp' });
  return (
    <View style={art.center}>
      <View style={[art.card, { backgroundColor: t.card, borderColor: t.cardBorder, paddingVertical: 18 }]}>
        <View style={art.wMinRow}>
          <LiveDot color={t.live} />
          <Text style={[art.wMin, { color: t.live }]}>67'</Text>
        </View>
        <View style={art.wRow}>
          <View style={art.wSide}>
            <Crest club={CLUB.arsenal} size={46} />
            <Text style={[art.wTeam, { color: t.text }]} numberOfLines={1}>Arsenal</Text>
          </View>
          <View style={art.wScore}>
            <View style={art.wNumWrap}>
              <Animated.Text style={[art.wNum, { color: t.text, position: 'absolute', opacity: zero }]}>0</Animated.Text>
              <Animated.Text style={[art.wNum, { color: t.text, opacity: one, transform: [{ scale: pop }] }]}>1</Animated.Text>
            </View>
            <Text style={[art.wDash, { color: t.mute }]}>-</Text>
            <View style={art.wNumWrap}><Text style={[art.wNum, { color: t.text }]}>0</Text></View>
          </View>
          <View style={art.wSide}>
            <Crest club={CLUB.chelsea} size={46} />
            <Text style={[art.wTeam, { color: t.text }]} numberOfLines={1}>Chelsea</Text>
          </View>
        </View>
        <Animated.View style={[art.wGoal, { opacity: goal }]}>
          <MaterialCommunityIcons name="soccer" size={13} color={t.text} />
          <Text style={[art.wGoalTxt, { color: t.sub }]}>GOAL · Saka 67'</Text>
        </Animated.View>
      </View>
    </View>
  );
}

function LiveArt({ t }: { t: Theme }) {
  const rows = [
    { min: "67'", home: CLUB.arsenal, away: CLUB.chelsea, hs: 2, as: 1 },
    { min: "34'", home: CLUB.real, away: CLUB.sevilla, hs: 0, as: 0 },
    { min: "88'", home: CLUB.inter, away: CLUB.napoli, hs: 1, as: 2 },
  ];
  return (
    <View style={art.center}>
      <View style={[art.card, { backgroundColor: t.card, borderColor: t.cardBorder }]}>
        <View style={art.cardHead}>
          <LiveIcon size={16} color={t.live} />
          <Text style={[art.cardHeadTxt, { color: t.live }]}>LIVE NOW</Text>
        </View>
        {rows.map((r, i) => (
          <View key={r.home.name} style={[art.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider }]}>
            <View style={art.minCol}>
              <LiveDot color={t.live} />
              <Text style={[art.min, { color: t.live }]}>{r.min}</Text>
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <View style={art.teamLine}><Crest club={r.home} size={18} /><Text style={[art.team, { color: t.text }]} numberOfLines={1}>{r.home.name}</Text></View>
              <View style={art.teamLine}><Crest club={r.away} size={18} /><Text style={[art.team, { color: t.text }]} numberOfLines={1}>{r.away.name}</Text></View>
            </View>
            <View style={{ gap: 6, alignItems: 'flex-end' }}>
              <Text style={[art.score, { color: t.text }]}>{r.hs}</Text>
              <Text style={[art.score, { color: t.text }]}>{r.as}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function MatchArt({ t }: { t: Theme }) {
  // A goal line slides into the timeline on a loop; the stat bars fill to match.
  const v = useLoop(3200, false);
  const goalIn = v.interpolate({ inputRange: [0, 0.15, 0.85, 1], outputRange: [0, 1, 1, 0] });
  const goalX = v.interpolate({ inputRange: [0, 0.15, 1], outputRange: [-24, 0, 0] });
  const bars = [
    { label: 'Possession', l: 58, r: 42 },
    { label: 'Shots on target', l: 6, r: 3 },
    { label: 'Expected goals', l: 1.84, r: 0.71 },
  ];
  return (
    <View style={art.center}>
      <View style={[art.card, { backgroundColor: t.card, borderColor: t.cardBorder, paddingVertical: 12 }]}>
        <View style={art.scoreRow}>
          <Crest club={CLUB.arsenal} size={34} />
          <Text style={[art.bigScore, { color: t.text }]}>2 – 1</Text>
          <Crest club={CLUB.chelsea} size={34} />
        </View>
        <View style={[art.event, { borderTopColor: t.divider }]}>
          <Text style={[art.evMin, { color: t.mute }]}>{"23'"}</Text>
          <View style={[art.yellow]} />
          <Text style={[art.evTxt, { color: t.text }]}>Caicedo</Text>
        </View>
        <Animated.View style={[art.event, { borderTopColor: t.divider, opacity: goalIn, transform: [{ translateX: goalX }] }]}>
          <Text style={[art.evMin, { color: t.mute }]}>{"67'"}</Text>
          <MaterialCommunityIcons name="soccer" size={14} color={t.text} />
          <Text style={[art.evTxt, { color: t.text, fontFamily: fonts.bold }]}>Saka</Text>
          <Text style={[art.evSub, { color: t.mute }]}>2 – 1</Text>
        </Animated.View>
        <View style={{ gap: 10, marginTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider, paddingTop: 12 }}>
          {bars.map((b) => {
            const lp = b.l / (b.l + b.r);
            return (
              <View key={b.label}>
                <View style={art.barHead}>
                  <Text style={[art.barVal, { color: t.text }]}>{b.l}</Text>
                  <Text style={[art.barLbl, { color: t.mute }]}>{b.label}</Text>
                  <Text style={[art.barVal, { color: t.text }]}>{b.r}</Text>
                </View>
                <View style={art.barTrack}>
                  <View style={{ flex: lp, height: 5, borderRadius: 3, backgroundColor: t.accent }} />
                  <View style={{ flex: 1 - lp, height: 5, borderRadius: 3, backgroundColor: t.surface }} />
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

function FollowArt({ t }: { t: Theme }) {
  const teams = [
    { club: CLUB.arsenal, on: true },
    { club: CLUB.barca, on: true },
    { club: CLUB.bayern, on: false },
    { club: CLUB.juve, on: false },
  ];
  // The third star fills itself in, on a loop, to show what tapping does.
  const pop = useLoop(1600);
  const starScale = pop.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 1.25, 1] });
  return (
    <View style={art.center}>
      <View style={[art.card, { backgroundColor: t.card, borderColor: t.cardBorder }]}>
        {teams.map((tm, i) => {
          const demo = i === 2;
          return (
            <View key={tm.club.name} style={[art.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider }]}>
              <Crest club={tm.club} size={34} />
              <Text style={[art.team, { flex: 1, color: t.text }]} numberOfLines={1}>{tm.club.name}</Text>
              <Animated.View style={demo ? { transform: [{ scale: starScale }] } : null}>
                <Star size={20} color={tm.on || demo ? t.amber : t.mute} fill={tm.on || demo ? t.amber : 'none'} />
              </Animated.View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function AlertArt({ t }: { t: Theme }) {
  // The alert drops in from above, holds, and goes again.
  const drop = useLoop(2600, false);
  const y = drop.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [-30, 0, 0, -30] });
  const o = drop.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [0, 1, 1, 0] });
  return (
    <View style={art.center}>
      <View style={[art.phone, { borderColor: t.cardBorder, backgroundColor: t.surface }]}>
        <Text style={[art.clock, { color: t.text }]}>21:47</Text>
        <Animated.View style={[art.notif, { backgroundColor: t.card, borderColor: t.cardBorder, opacity: o, transform: [{ translateY: y }] }]}>
          {/* The scorer's photo, exactly as the real goal alert now shows it. */}
          <View style={[art.notifFace, { backgroundColor: t.surface, borderColor: t.cardBorder }]}>
            <Image source={{ uri: 'https://images.fotmob.com/image_resources/playerimages/961995.png' }} style={art.notifFaceImg} contentFit="cover" transition={150} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={art.notifTitleRow}>
              <MaterialCommunityIcons name="soccer" size={13} color={t.text} />
              <Text style={[art.notifTitle, { color: t.text }]} numberOfLines={1}>GOAL  Arsenal 2-1 Chelsea</Text>
            </View>
            <Text style={[art.notifBody, { color: t.sub }]} numberOfLines={1}>Arsenal · Saka 67'</Text>
          </View>
        </Animated.View>
      </View>
    </View>
  );
}

function LiveDot({ color }: { color: string }) {
  const v = useLoop(1000);
  const o = v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.25] });
  return <Animated.View style={[art.liveDot, { backgroundColor: color, opacity: o }]} />;
}

/** 0→1 driven forever; `bounce` runs it back down instead of jumping to 0. */
function useLoop(ms: number, bounce = true) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const ease = Easing.inOut(Easing.quad);
    const anim = Animated.loop(
      bounce
        ? Animated.sequence([
            Animated.timing(v, { toValue: 1, duration: ms / 2, easing: ease, useNativeDriver: true }),
            Animated.timing(v, { toValue: 0, duration: ms / 2, easing: ease, useNativeDriver: true }),
          ])
        : Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: true })
    );
    anim.start();
    return () => anim.stop();
  }, [v, ms, bounce]);
  return v;
}

// Styles

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  skip: { color: t.sub, fontFamily: fonts.semibold, fontSize: 15 },
  slide: { flex: 1, paddingHorizontal: 28 },
  artWrap: { flex: 1, justifyContent: 'center' },
  copy: { paddingBottom: 12 },
  title: { color: t.text, fontFamily: fonts.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.3 },
  body: { color: t.sub, fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, marginTop: 12 },
  bottom: { paddingHorizontal: 28, paddingTop: 16, gap: 22 },
  dots: { flexDirection: 'row', gap: 16, paddingLeft: 8 },
  dot: { width: 8, height: 8, borderRadius: 2 },
  cta: { alignSelf: 'stretch' },
});

const art = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  wMinRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 16 },
  wMin: { fontFamily: fonts.bold, fontSize: 13, letterSpacing: 0.5 },
  wRow: { flexDirection: 'row', alignItems: 'flex-start' },
  wSide: { flex: 1, alignItems: 'center', gap: 8 },
  wTeam: { fontFamily: fonts.semibold, fontSize: 14, textAlign: 'center' },
  wScore: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: 10 },
  wNumWrap: { minWidth: 26, alignItems: 'center', justifyContent: 'center' },
  wNum: { fontFamily: fonts.rowBold, fontSize: 34, lineHeight: 38, includeFontPadding: false },
  wDash: { fontFamily: fonts.rowBold, fontSize: 26 },
  wGoal: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 16 },
  wGoalTxt: { fontFamily: fonts.bold, fontSize: 12.5, letterSpacing: 0.3 },
  card: { alignSelf: 'stretch', borderRadius: 18, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 6 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 10 },
  cardHeadTxt: { fontFamily: fonts.bold, fontSize: 12, letterSpacing: 1.2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  minCol: { width: 42, flexDirection: 'row', alignItems: 'center', gap: 5 },
  min: { fontFamily: fonts.bold, fontSize: 13 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  team: { fontFamily: fonts.semibold, fontSize: 15 },
  score: { fontFamily: fonts.bold, fontSize: 15 },
  crest: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  crestTxt: { color: '#fff', fontFamily: fonts.bold, fontSize: 11, letterSpacing: 0.5 },
  phone: { width: 250, height: 250, borderRadius: 32, borderWidth: 1, alignItems: 'center', paddingTop: 34, paddingHorizontal: 12, overflow: 'hidden' },
  clock: { fontFamily: fonts.rowRegular, fontSize: 56, letterSpacing: 1, marginBottom: 18 },
  notif: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, borderWidth: 1, padding: 11 },
  notifFace: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, overflow: 'hidden' },
  notifFaceImg: { width: 38, height: 38 },
  notifTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  notifTitle: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5 },
  notifBody: { fontFamily: fonts.regular, fontSize: 12, marginTop: 2 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, paddingVertical: 8 },
  bigScore: { fontFamily: fonts.rowBold, fontSize: 30, letterSpacing: 1 },
  event: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth },
  evMin: { width: 28, fontFamily: fonts.semibold, fontSize: 13 },
  evTxt: { fontFamily: fonts.semibold, fontSize: 14 },
  evSub: { fontFamily: fonts.medium, fontSize: 12, marginLeft: 'auto' },
  yellow: { width: 9, height: 12, borderRadius: 2, backgroundColor: '#F2C200' },
  barHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 },
  barVal: { fontFamily: fonts.bold, fontSize: 13, minWidth: 30 },
  barLbl: { fontFamily: fonts.medium, fontSize: 12 },
  barTrack: { flexDirection: 'row', gap: 4 },
});
