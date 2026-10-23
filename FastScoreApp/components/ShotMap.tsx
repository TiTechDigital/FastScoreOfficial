// The shot map, the way Sofascore and FotMob draw it: every attempt in the match
// placed on one pitch, home shooting into the right-hand goal and away into the
// left, each dot sized by how good a chance it was (its xG) and coloured by what
// came of it — a goal, a save, or off target. Above it, the two sides' xG totals,
// which is the one number a shot map is really read for: who should have scored.
//
// The coordinates are FotMob's shot map (FmbShot, data/fmb.ts): metres on a
// 105×68 pitch measured toward the goal the shooter is attacking (x = 105), so an
// away shot is turned round to the left goal — the same frame the goal cards use
// (components/GoalDetail.tsx). Plain react-native-svg, no charting library, like
// the pitch and the momentum graph.

import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect, Line, Circle, Path, G } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import { Card, SectionLabel } from './ui';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { FmbShot, ShotOutcome } from '../data/fmb';
import type { Theme } from '../theme/theme';

// The pitch in metres, with a margin round the touchlines for the goals — the
// same dimensions the goal cards draw on, so the two read as one pitch.
const L = 105, Wd = 68, M = 3;
const VB = `${-M} ${-M} ${L + M * 2} ${Wd + M * 2}`;

const OUTCOME_LABEL: Record<ShotOutcome, string> = {
  goal: 'Goal', saved: 'Saved', missed: 'Off target', blocked: 'Blocked', post: 'Woodwork',
};
const SITUATION: Record<string, string> = {
  RegularPlay: 'Open play', FastBreak: 'Counter', FromCorner: 'Corner',
  SetPiece: 'Set piece', FreeKick: 'Free kick', Penalty: 'Penalty', ThrowInSetPiece: 'Throw-in',
};
const words = (s: string) => s.replace(/[-_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase());

// A dot's radius from its chance quality. A header on the line is a near-certain
// goal and a shot from distance is a long one, and the size is the quickest read
// of which was which. Metres on the drawn pitch; clamped so a 0.02 xG pot-shot is
// still a visible dot and a penalty is not a crater.
const R_MIN = 1.15, R_MAX = 3.3;
const radiusFor = (xg: number | null) => R_MIN + Math.min(1, Math.max(0, (xg ?? 0.04) / 0.5)) * (R_MAX - R_MIN);

// A team colour that would vanish on the grass falls back to white, so a dark
// navy or near-black kit still reads against the pitch.
function onGrass(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#FFFFFF';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum < 0.16 ? '#E8ECF2' : '#' + m[1];
}

export default function ShotMap({ shots, home, away }: {
  shots: FmbShot[];
  home: { short: string; color: string };
  away: { short: string; color: string };
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [sel, setSel] = useState<number | null>(null);

  // Real attempts only. An own goal is filed on the scorer's team but belongs at
  // the end they were defending, so it is left out of the map rather than drawn
  // as one side shooting into its own net — the header counts it for the other
  // side, which is where the goal actually went.
  const plotted = useMemo(() => shots.filter((s) => !s.ownGoal), [shots]);
  if (plotted.length < 2) return null;

  const homeCol = onGrass(home.color);
  const awayCol = onGrass(away.color);
  const grassA = t.dark ? '#1E5A2C' : '#3E8E4A';
  const grassB = t.dark ? '#1B5228' : '#398544';
  const chalk = 'rgba(255,255,255,0.42)';

  // Totals: xG per side, and the goal count, counting own goals for the side
  // they benefited (an own goal by a home player is an away "goal").
  const tally = useMemo(() => {
    const z = { home: { xg: 0, shots: 0, on: 0, goals: 0 }, away: { xg: 0, shots: 0, on: 0, goals: 0 } };
    for (const s of shots) {
      if (s.ownGoal) { (s.isHome ? z.away : z.home).goals += 1; continue; }
      const side = s.isHome ? z.home : z.away;
      side.xg += s.xg ?? 0;
      side.shots += 1;
      if (s.onTarget) side.on += 1;
      if (s.outcome === 'goal') side.goals += 1;
    }
    return z;
  }, [shots]);

  const totalXg = tally.home.xg + tally.away.xg;
  const homeXgPct = totalXg > 0 ? (tally.home.xg / totalXg) * 100 : 50;
  const fmtXg = (n: number) => n.toFixed(2);

  // Home attacks the right goal (x = 105); away is measured toward its own
  // attacked goal, so it is turned round to the left.
  const place = (s: FmbShot) => (s.isHome ? { x: s.x, y: s.y } : { x: L - s.x, y: Wd - s.y });

  // Goals drawn last so a solid goal dot sits over the hollow attempts around it.
  const order = useMemo(
    () => plotted.map((s, i) => i).sort((a, b) => Number(plotted[a].outcome === 'goal') - Number(plotted[b].outcome === 'goal')),
    [plotted]
  );
  const selected = sel != null ? plotted[sel] : null;

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <SectionLabel>Shot map</SectionLabel>
        <Text style={styles.headHint}>{`${plotted.length} shots`}</Text>
      </View>

      {/* xG totals: the headline the map exists to give. The bar is the split, in
          each side's colour — the same read as the possession bar on the stats
          tab. */}
      <View style={styles.xgRow}>
        <View style={styles.xgSide}>
          <Text style={[styles.xgNum, { color: t.text }]}>{fmtXg(tally.home.xg)}</Text>
          <Text style={styles.xgShort}>{home.short}</Text>
        </View>
        <View style={styles.xgMid}>
          <Text style={styles.xgLabel}>Expected goals (xG)</Text>
          <View style={styles.xgBar}>
            <View style={{ height: '100%', width: `${homeXgPct}%`, backgroundColor: homeCol }} />
            <View style={{ height: '100%', width: `${100 - homeXgPct}%`, backgroundColor: awayCol }} />
          </View>
        </View>
        <View style={styles.xgSide}>
          <Text style={[styles.xgNum, { color: t.text }]}>{fmtXg(tally.away.xg)}</Text>
          <Text style={styles.xgShort}>{away.short}</Text>
        </View>
      </View>

      {/* The selected shot's line, held above the pitch so tapping a dot never
          moves the pitch under the finger. Blank until a dot is tapped. */}
      <View style={styles.selRow}>
        {selected ? (
          <Text style={[styles.selTxt, { color: selected.isHome ? homeCol : awayCol }]} numberOfLines={1}>
            <Text style={styles.selStrong}>{selected.player || (selected.isHome ? home.short : away.short)}</Text>
            {`  ${selected.min}${selected.minAdded ? `+${selected.minAdded}` : ''}'  ·  ${OUTCOME_LABEL[selected.outcome]}`}
            {selected.situation ? `  ·  ${SITUATION[selected.situation] || words(selected.situation)}` : ''}
            {selected.xg != null ? `  ·  ${fmtXg(selected.xg)} xG` : ''}
          </Text>
        ) : (
          <Text style={styles.selHint}>Tap a shot for detail</Text>
        )}
      </View>

      <View style={styles.pitch}>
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

          {/* The shots. A goal is a solid disc ringed in white; a shot on target
              that was kept out is the same colour filled soft; anything off
              target is an outline only — the three states a shot map is scanned
              for. The one tapped is lifted with a wider white ring. */}
          {order.map((i) => {
            const s = plotted[i];
            const p = place(s);
            const col = s.isHome ? homeCol : awayCol;
            const r = radiusFor(s.xg);
            const goal = s.outcome === 'goal';
            const on = s.onTarget;
            const active = sel === i;
            return (
              <G key={i} onPress={() => setSel(active ? null : i)}>
                {/* A fat invisible disc so the dot is tappable at a fingertip,
                    not at its drawn radius. */}
                <Circle cx={p.x} cy={p.y} r={Math.max(r + 2.4, 4)} fill="transparent" />
                {active ? <Circle cx={p.x} cy={p.y} r={r + 1.5} fill="none" stroke="#fff" strokeWidth={0.7} /> : null}
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={on ? col : 'none'}
                  fillOpacity={goal ? 1 : 0.55}
                  stroke={goal ? '#fff' : col}
                  strokeWidth={goal ? 0.7 : 0.9}
                  strokeOpacity={on ? 1 : 0.95}
                />
              </G>
            );
          })}
        </Svg>
      </View>

      {/* Which end is whose, and the key to the three dot states. */}
      <View style={styles.ends}>
        <View style={styles.endItem}><View style={[styles.endDot, { backgroundColor: homeCol }]} /><Text style={styles.endTxt}>{home.short}</Text></View>
        <Text style={styles.endArrow}>← shooting →</Text>
        <View style={styles.endItem}><Text style={styles.endTxt}>{away.short}</Text><View style={[styles.endDot, { backgroundColor: awayCol }]} /></View>
      </View>

      <View style={styles.legend}>
        <View style={styles.legItem}>
          <View style={[styles.legDot, { backgroundColor: t.sub, borderColor: '#fff', borderWidth: 1 }]} />
          <Text style={styles.legTxt}>Goal</Text>
        </View>
        <View style={styles.legItem}>
          <View style={[styles.legDot, { backgroundColor: t.sub, opacity: 0.55 }]} />
          <Text style={styles.legTxt}>On target</Text>
        </View>
        <View style={styles.legItem}>
          <View style={[styles.legDot, { borderColor: t.sub, borderWidth: 1.2 }]} />
          <Text style={styles.legTxt}>Off target</Text>
        </View>
        <View style={styles.legItem}>
          <MaterialCommunityIcons name="circle-outline" size={12} color={t.mute} />
          <Text style={styles.legTxt}>Size = xG</Text>
        </View>
      </View>
    </Card>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  card: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headHint: { fontSize: 11, fontFamily: fonts.bold, color: t.mute, letterSpacing: 0.3 },
  xgRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  xgSide: { alignItems: 'center', width: 54 },
  xgNum: { fontSize: 20, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  xgShort: { fontSize: 11, color: t.mute, letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: fonts.medium, marginTop: 1 },
  xgMid: { flex: 1, alignItems: 'center', paddingHorizontal: 10 },
  xgLabel: { fontSize: 12, fontFamily: fonts.semibold, color: t.sub, marginBottom: 6 },
  xgBar: { flexDirection: 'row', width: '100%', height: 7, borderRadius: 4, overflow: 'hidden', backgroundColor: t.surface },
  selRow: { height: 18, justifyContent: 'center', marginTop: 12 },
  selTxt: { fontSize: 12, fontFamily: fonts.medium },
  selStrong: { fontFamily: fonts.bold },
  selHint: { fontSize: 12, fontFamily: fonts.regular, color: t.mute },
  pitch: { width: '100%', aspectRatio: (L + M * 2) / (Wd + M * 2), borderRadius: 10, overflow: 'hidden', marginTop: 6 },
  ends: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  endItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  endDot: { width: 9, height: 9, borderRadius: 4.5 },
  endTxt: { fontSize: 11, fontFamily: fonts.bold, color: t.sub, letterSpacing: 0.4 },
  endArrow: { fontSize: 10, fontFamily: fonts.medium, color: t.mute, letterSpacing: 0.5 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16, rowGap: 6, marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
  legItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legDot: { width: 12, height: 12, borderRadius: 6 },
  legTxt: { fontSize: 11, fontFamily: fonts.medium, color: t.mute },
});
