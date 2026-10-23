// The goal card under a goal in the commentary, drawn the way Sofascore draws
// it: the whole pitch, the build-up played out on it — every pass, the assist,
// the finish — the ball into the net, and round again on a loop. Beneath it,
// where the ball crossed the line and how good a chance it was.
//
// The build-up is Sofascore's own (SofaGoal, data/sofa.ts), on Sofascore's
// fixed orientation: the home side attacks the right-hand goal, the away side
// the left, in both halves. The goal-mouth position and the shot numbers are
// FotMob's shot map (FmbGoalShot, data/fmb.ts) where it has them.
//
// Performance: nothing here is animated on the JS thread. The pitch is one
// static SVG; everything that moves — the ball, each pass appearing, the
// players, the net flashing — is a native-driven transform or opacity on a
// layer above it. The first version animated SVG props, which redraws the SVG
// from JS every frame for every card on screen, and that is what made the
// commentary tab stall under the finger.

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing } from 'react-native';
import Svg, { Rect, Line, Circle, Path, G, Text as SvgText } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { FmbGoalShot } from '../data/fmb';
import type { SofaGoal, SofaMove } from '../data/sofa';

const BODY: Record<string, string> = {
  LeftFoot: 'Left foot', RightFoot: 'Right foot', Header: 'Header', OtherBodyParts: 'Other',
  'left-foot': 'Left foot', 'right-foot': 'Right foot', head: 'Header', other: 'Other',
};
const SITUATION: Record<string, string> = {
  RegularPlay: 'Open play', FastBreak: 'Counter attack', FromCorner: 'From corner',
  SetPiece: 'Set piece', FreeKick: 'Free kick', Penalty: 'Penalty', ThrowInSetPiece: 'From throw-in',
  regular: 'Open play', assisted: 'Open play', 'fast-break': 'Counter attack', corner: 'From corner',
  'set-piece': 'Set piece', 'free-kick': 'Free kick', penalty: 'Penalty', 'throw-in-set-piece': 'From throw-in',
};
const words = (s: string) => s.replace(/[-_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase());

// The pitch in metres, with a margin round the touchlines for the goals.
const L = 105, Wd = 68, M = 3;
const VB = `${-M} ${-M} ${L + M * 2} ${Wd + M * 2}`;

const SPEED = 42;        // metres of ball travel per second
const NET_MS = 650;      // the ball in the net
const HOLD_MS = 1600;    // the finished picture, before it plays again

// A team colour that would vanish on the grass falls back to the app's blue.
function discColor(hex: string | undefined, fallback: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum < 0.12 || (g > r * 1.15 && g > b * 1.15) ? fallback : '#' + m[1];
}

function GoalDetail({ shot, goal, color, assist }: { shot?: FmbGoalShot; goal?: SofaGoal; color?: string; assist?: string | null }) {
  const t = useTheme();
  const own = !!shot?.ownGoal;
  const home = goal?.isHome ?? shot?.isHome ?? true;
  const disc = discColor(color, t.accent);
  const grassA = t.dark ? '#1E5A2C' : '#3E8E4A';
  const grassB = t.dark ? '#1B5228' : '#398544';
  const chalk = 'rgba(255,255,255,0.42)';

  // The touches to play out, in pitch metres. Sofascore's build-up as given;
  // without one, the finish alone from FotMob's shot — FotMob measures toward
  // the attacked goal at x = 105, so an away shot is turned round to the left.
  const moves: SofaMove[] = useMemo(() => {
    if (goal?.moves.length) return goal.moves;
    if (!shot || own) return [];
    const intoY = shot.goalY != null ? 30.34 + shot.goalY * 7.32 : 34;
    const at = (x: number, y: number) => (home ? { x, y } : { x: L - x, y: Wd - y });
    return [{ kind: 'goal', player: shot.player, shirt: '', from: at(shot.x, shot.y), to: at(L, intoY), isAssist: false }];
  }, [goal, shot, own, home]);
  const n = moves.length;

  // Where it went in, as fractions of the goal from the left post as the keeper
  // sees it, and from the ground.
  const mouth = useMemo(() => {
    if (shot?.goalY != null && shot.goalZ != null) return { across: 1 - shot.goalY, up: shot.goalZ };
    const fin = moves[n - 1];
    if (fin?.kind !== 'goal') return null;
    const f = Math.min(0.95, Math.max(0.05, (fin.to.y - 30.34) / 7.32));
    return { across: home ? f : 1 - f, up: 0.35 };
  }, [shot, moves, n, home]);

  // The pitch's drawn width, for placing the native layers in pixels.
  const [w, setW] = useState(0);
  const k = w / (L + M * 2);
  const px = (x: number) => (x + M) * k;
  const py = (y: number) => (y + M) * k;

  // The ball's whole journey: each pass from where it was struck to where it
  // was received, then the receiver's run with it (a carry) to where they
  // played it on — the gap the first versions left as passes that floated
  // apart. Measured in metres so the ball moves at one speed throughout, and
  // each pass, carry and player is timed to the moment the ball reaches it.
  const path = useMemo(() => {
    const pts: { x: number; y: number }[] = [];
    const push = (q: { x: number; y: number }) => {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 0.3) pts.push(q);
    };
    const startAt: number[] = [];
    const carries: { a: { x: number; y: number }; b: { x: number; y: number }; at: number }[] = [];
    moves.forEach((m, i) => {
      if (i > 0) {
        const a = moves[i - 1].to;
        if (Math.hypot(m.from.x - a.x, m.from.y - a.y) > 1.2) carries.push({ a, b: m.from, at: pts.length - 1 });
      }
      push(m.from);
      startAt.push(pts.length - 1);
      push(m.to);
    });
    const d = [0];
    for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const total = Math.max(1, d[d.length - 1]);
    return { pts, frac: d.map((v) => v / total), startAt, carries, total };
  }, [moves]);

  // 0 → 1: the ball along the whole move. 1 → 2: into the net. Then a hold,
  // and round again for as long as the card is on screen — all native.
  const travelMs = Math.min(4800, Math.max(1600, (path.total / SPEED) * 1000));
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!n || !w) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(p, { toValue: 0, duration: 0, useNativeDriver: true }),
        Animated.delay(350),
        Animated.timing(p, { toValue: 1, duration: travelMs, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(p, { toValue: 2, duration: NET_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.delay(HOLD_MS),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [p, n, w, travelMs]);

  if (!n && !shot) return null;

  const BALL = 9;
  const fr = path.frac;
  const ballX = w && n && fr.length > 1 ? p.interpolate({ inputRange: fr, outputRange: path.pts.map((q) => px(q.x) - BALL / 2), extrapolate: 'clamp' }) : 0;
  const ballY = w && n && fr.length > 1 ? p.interpolate({ inputRange: fr, outputRange: path.pts.map((q) => py(q.y) - BALL / 2), extrapolate: 'clamp' }) : 0;
  // Visible from the moment the ball reaches fraction `f` of its journey.
  const from = (f: number, to = 1) => p.interpolate({ inputRange: [Math.max(0, f - 0.015), f + 0.015], outputRange: [0, to], extrapolate: 'clamp' });
  const flash = p.interpolate({ inputRange: [1, 1.25, 2], outputRange: [0, 0.85, 0], extrapolate: 'clamp' });
  const pop = p.interpolate({ inputRange: [1, 1.4, 2], outputRange: [0.2, 1.5, 1], extrapolate: 'clamp' });

  // Stats: FotMob's numbers where it has them, Sofascore's otherwise.
  const xg = shot?.xg ?? goal?.xg ?? null;
  const xgot = shot?.xgot ?? goal?.xgot ?? null;
  const body = shot?.shotType || goal?.bodyPart || '';
  const sit = shot?.situation || goal?.situation || '';
  const fin = moves[n - 1];
  const metres = fin ? Math.round(Math.hypot(fin.from.x - (home ? L : 0), fin.from.y - Wd / 2)) : null;
  const stats: { label: string; value: string }[] = [];
  if (own) stats.push({ label: 'Type', value: 'Own goal' });
  if (xg != null) stats.push({ label: 'xG', value: xg.toFixed(2) });
  if (xgot != null) stats.push({ label: 'xGOT', value: xgot.toFixed(2) });
  if (body) stats.push({ label: 'Body part', value: BODY[body] || words(body) });
  if (sit) stats.push({ label: 'Situation', value: SITUATION[sit] || words(sit) });
  if (metres != null && !own) stats.push({ label: 'Distance', value: `${metres} m` });

  // Sofascore's name where it has the build-up; FotMob's otherwise, so a card
  // drawn from the shot alone still says who made it.
  const assister = goal?.assist || moves.find((m) => m.isAssist)?.player || assist || null;
  const scorer = goal?.scorer || shot?.player || '';
  const goalX = home ? L : -1.8;

  return (
    <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.cardBorder }]}>
      {n ? (
        <View style={styles.pitch} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {/* The pitch itself: drawn once, never touched by the animation. */}
          <Svg width="100%" height="100%" viewBox={VB} style={StyleSheet.absoluteFill}>
            <Rect x={-M} y={-M} width={L + M * 2} height={Wd + M * 2} fill={grassB} />
            {Array.from({ length: 10 }, (_, i) => (
              <Rect key={i} x={i * 10.5} y={0} width={5.25} height={Wd} fill={grassA} />
            ))}
            <Rect x={0} y={0} width={L} height={Wd} stroke={chalk} strokeWidth={0.4} fill="none" />
            <Line x1={L / 2} y1={0} x2={L / 2} y2={Wd} stroke={chalk} strokeWidth={0.4} />
            <Circle cx={L / 2} cy={Wd / 2} r={9.15} stroke={chalk} strokeWidth={0.4} fill="none" />
            <Circle cx={L / 2} cy={Wd / 2} r={0.5} fill={chalk} />
            {[0, 1].map((side) => {
              const gx = side ? L : 0, dir = side ? -1 : 1;
              return (
                <G key={side}>
                  <Rect x={side ? L - 16.5 : 0} y={13.84} width={16.5} height={40.32} stroke={chalk} strokeWidth={0.4} fill="none" />
                  <Rect x={side ? L - 5.5 : 0} y={24.84} width={5.5} height={18.32} stroke={chalk} strokeWidth={0.4} fill="none" />
                  <Circle cx={gx + dir * 11} cy={Wd / 2} r={0.45} fill={chalk} />
                  <Path d={`M ${gx + dir * 16.5} ${Wd / 2 - 7.3} A 9.15 9.15 0 0 ${side ? 0 : 1} ${gx + dir * 16.5} ${Wd / 2 + 7.3}`} stroke={chalk} strokeWidth={0.4} fill="none" />
                  <Rect x={side ? L : -1.8} y={30.34} width={1.8} height={7.32} stroke={chalk} strokeWidth={0.4} fill="rgba(255,255,255,0.12)" />
                </G>
              );
            })}
          </Svg>

          {w ? (
            <>
              {/* The net lighting up as the ball goes in. */}
              <Animated.View
                pointerEvents="none"
                style={[styles.abs, { left: px(goalX), top: py(30.34), width: 1.8 * k, height: 7.32 * k, backgroundColor: '#fff', opacity: flash }]}
              />

              {/* Each run with the ball: a trail of dots, lit one by one as the
                  ball goes past them. */}
              {path.carries.map((c, i) => {
                const f0 = fr[c.at], f1 = fr[Math.min(fr.length - 1, c.at + 1)];
                const len = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
                const dots = Math.max(2, Math.round(len / 1.6));
                return Array.from({ length: dots }, (_, j) => {
                  const t1 = (j + 0.5) / dots;
                  const x = c.a.x + (c.b.x - c.a.x) * t1, y = c.a.y + (c.b.y - c.a.y) * t1;
                  return (
                    <Animated.View
                      key={`c${i}-${j}`}
                      pointerEvents="none"
                      style={[styles.dot, { left: px(x) - 1.5, top: py(y) - 1.5, opacity: from(f0 + (f1 - f0) * t1, 0.55) }]}
                    />
                  );
                });
              })}

              {/* Each pass drawn behind the ball as it travels — a native view
                  laid along the pass and grown from the passer's end. The finish
                  is the same in yellow, with a glow. */}
              {moves.map((m, i) => {
                const si = path.startAt[i];
                if (si + 1 >= fr.length) return null;
                const f0 = fr[si], f1 = fr[si + 1];
                const ax = px(m.from.x), ay = py(m.from.y), bx = px(m.to.x), by = py(m.to.y);
                const len = Math.hypot(bx - ax, by - ay);
                if (len < 1) return null;
                const rot = `${Math.atan2(by - ay, bx - ax)}rad`;
                const grow = p.interpolate({ inputRange: [f0, f1], outputRange: [0.001, 1], extrapolate: 'clamp' });
                const finish = m.kind === 'goal';
                const bar = (h: number, color: string, op: number) => (
                  <Animated.View
                    pointerEvents="none"
                    style={[styles.abs, {
                      left: ax, top: ay - h / 2, width: len, height: h, borderRadius: h / 2,
                      backgroundColor: color, opacity: op,
                      transformOrigin: 'left center',
                      transform: [{ rotate: rot }, { scaleX: grow }],
                    }]}
                  />
                );
                const ang = (Math.atan2(m.to.y - m.from.y, m.to.x - m.from.x) * 180) / Math.PI;
                return (
                  <View key={`l${i}`} pointerEvents="none" style={StyleSheet.absoluteFill}>
                    {finish ? bar(9, '#FFE14D', 0.28) : null}
                    {bar(finish ? 3 : 2.2, finish ? '#FFE14D' : '#FFFFFF', finish ? 1 : 0.9)}
                    {finish ? null : (
                      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: from(f1) }]}>
                        <Svg width="100%" height="100%" viewBox={VB}>
                          <Path d="M -2.2 -1.5 L 0 0 L -2.2 1.5" stroke="#fff" strokeOpacity={0.95} strokeWidth={0.6} fill="none" strokeLinecap="round" strokeLinejoin="round" transform={`translate(${m.to.x} ${m.to.y}) rotate(${ang})`} />
                        </Svg>
                      </Animated.View>
                    )}
                  </View>
                );
              })}

              {/* The players: a numbered disc each, named only for the two that
                  matter — the assist, and the scorer ringed in yellow. */}
              {/* Native views, not SVG: a disc and its number at a fixed, readable
                  size on any width. Drawn in pitch units they shrank with the
                  pitch, to numbers a few pixels high on a phone. */}
              {moves.map((m, i) => {
                const finish = m.kind === 'goal';
                const named = finish || m.isAssist;
                const cx = px(m.from.x), cy = py(m.from.y);
                const D = finish ? 20 : 18;
                // The name sits above the disc, or below it near the top edge;
                // kept inside the pitch on both sides.
                const above = cy > 30;
                const show = from(Math.max(0, fr[path.startAt[i]] - 0.03));
                return (
                  <Animated.View key={`p${i}`} pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: show }]}>
                    {finish ? <View style={[styles.ringGoal, { left: cx - 14, top: cy - 14 }]} /> : null}
                    <View style={[styles.disc, { left: cx - D / 2, top: cy - D / 2, width: D, height: D, borderRadius: D / 2, backgroundColor: disc }]}>
                      {m.shirt ? <Text style={styles.discTxt} allowFontScaling={false}>{m.shirt}</Text> : null}
                    </View>
                    {named && m.player ? (
                      <View style={[styles.tagWrap, { top: above ? cy - D / 2 - 22 : cy + D / 2 + 4, left: Math.min(w - 120, Math.max(0, cx - 60)) }]}>
                        <View style={[styles.tag, finish ? styles.tagGoal : styles.tagAssist]}>
                          <Text style={[styles.tagTxt, { color: finish ? '#111' : '#fff' }]} numberOfLines={1} allowFontScaling={false}>{m.player}</Text>
                        </View>
                      </View>
                    ) : null}
                  </Animated.View>
                );
              })}

              <Animated.View
                pointerEvents="none"
                style={[styles.ball, { width: BALL, height: BALL, borderRadius: BALL / 2, transform: [{ translateX: ballX as any }, { translateY: ballY as any }] }]}
              />
            </>
          ) : null}
        </View>
      ) : null}

      <View style={styles.names}>
        <View style={styles.nameRow}>
          <MaterialCommunityIcons name="soccer" size={14} color={t.text} />
          <Text style={[styles.nameTxt, { color: t.text }]} numberOfLines={1}>{scorer}</Text>
        </View>
        {assister ? (
          <View style={styles.nameRow}>
            <MaterialCommunityIcons name="shoe-cleat" size={14} color={t.mute} />
            <Text style={[styles.assistTxt, { color: t.sub }]} numberOfLines={1}>{assister}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.bottom}>
        {mouth ? (
          <View style={styles.goalWrap}>
            <Svg width="100%" height="100%" viewBox="-0.5 -0.5 8.32 3.2">
              {Array.from({ length: 8 }, (_, i) => (
                <Line key={`v${i}`} x1={i * 1.046} y1={0} x2={i * 1.046} y2={2.44} stroke={t.divider} strokeWidth={0.03} />
              ))}
              {Array.from({ length: 4 }, (_, i) => (
                <Line key={`h${i}`} x1={0} y1={i * 0.61} x2={7.32} y2={i * 0.61} stroke={t.divider} strokeWidth={0.03} />
              ))}
              <Path d="M 0 2.44 L 0 0 L 7.32 0 L 7.32 2.44" stroke={t.text} strokeWidth={0.12} fill="none" strokeLinejoin="round" />
              <Line x1={-0.4} y1={2.44} x2={7.72} y2={2.44} stroke={t.divider} strokeWidth={0.05} />
              <Circle cx={mouth.across * 7.32} cy={2.44 * (1 - mouth.up)} r={0.2} fill="#fff" stroke="#111" strokeWidth={0.05} />
            </Svg>
            {/* The ring round the spot pops each time the ball goes in. */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.ring,
                { left: `${((mouth.across * 7.32 + 0.5) / 8.32) * 100}%`, top: `${((2.44 * (1 - mouth.up) + 0.5) / 3.2) * 100}%`, transform: [{ translateX: -9 }, { translateY: -9 }, { scale: pop }] },
              ]}
            />
          </View>
        ) : null}
        <View style={styles.stats}>
          {stats.map((s) => (
            <View key={s.label} style={styles.stat}>
              <Text style={[styles.statLabel, { color: t.mute }]}>{s.label}</Text>
              <Text style={[styles.statValue, { color: t.text }]}>{s.value}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

export default memo(GoalDetail);

const styles = StyleSheet.create({
  card: { marginTop: 10, borderRadius: 12, borderWidth: 1, padding: 10, gap: 10, overflow: 'hidden' },
  pitch: { width: '100%', aspectRatio: (L + M * 2) / (Wd + M * 2), borderRadius: 10, overflow: 'hidden' },
  abs: { position: 'absolute' },
  dot: { position: 'absolute', width: 3, height: 3, borderRadius: 1.5, backgroundColor: '#fff' },
  disc: { position: 'absolute', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#fff' },
  discTxt: { color: '#fff', fontSize: 10, fontFamily: fonts.rowBold, includeFontPadding: false },
  ringGoal: { position: 'absolute', width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: '#FFE14D' },
  tagWrap: { position: 'absolute', width: 120, alignItems: 'center' },
  tag: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 999 },
  tagGoal: { backgroundColor: '#FFE14D' },
  tagAssist: { backgroundColor: 'rgba(10,14,20,0.8)' },
  tagTxt: { fontSize: 11, fontFamily: fonts.bold, includeFontPadding: false },
  ball: { position: 'absolute', left: 0, top: 0, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#111' },
  names: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16, rowGap: 4, paddingHorizontal: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nameTxt: { fontSize: 14, fontFamily: fonts.bold },
  assistTxt: { fontSize: 13, fontFamily: fonts.medium },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  goalWrap: { width: '42%', aspectRatio: 8.32 / 3.2 },
  ring: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: 'rgba(255,225,77,0.35)' },
  stats: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  stat: { width: '50%', gap: 1 },
  statLabel: { fontSize: 10, fontFamily: fonts.medium, letterSpacing: 0.3, textTransform: 'uppercase' },
  statValue: { fontSize: 13, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
});
