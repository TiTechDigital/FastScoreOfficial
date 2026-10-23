import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect, Line } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Card, SectionLabel } from './ui';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { MomentumSeries } from '../data/momentum';
import type { Theme } from '../theme/theme';

export type MomentumGoal = { minute: number; isHome: boolean };

// The momentum graph: one bar a minute, home above the line in the home colour,
// away below it in the away colour. The reading is the *shape* — a block of bars
// on one side is a spell of pressure, an alternating comb is an open match — so
// the bars are drawn plain and unlabelled, and the only annotations are the ones
// that anchor them to the match: the goals, half time, and where the clock is
// now.
//
// Plain react-native-svg, like the pitch and the market-value chart. No charting
// library.
const H = 92;          // drawing height, centre line at H/2
const MIN_BAR = 1.5;   // a bar thin enough to vanish is worse than no bar
// The goal badge, in the white-on-navy ball this app marks a goal with
// everywhere else — the pitch, the lineup rows, the substitutions card. A plain
// coloured dot here was the one place a goal did not look like a goal.
const BALL = 17;

const rgbOf = (c: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const near = (a: string, b: string): boolean => {
  const x = rgbOf(a), y = rgbOf(b);
  if (!x || !y) return a === b;
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 90;
};

export default function Momentum({ series, home, away, goals = [], liveMinute }: {
  series: MomentumSeries;
  home: { short: string; color: string };
  away: { short: string; color: string };
  goals?: MomentumGoal[];
  /** Minutes played, for the live edge. Null when the match is not running. */
  liveMinute?: number | null;
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [w, setW] = useState(0);
  // Two sides drawn in one colour cannot be told apart, and the club colours
  // are a name hash that collides (England and Czechia both came out teal).
  // When they are too close the away side takes a contrasting colour.
  away = near(home.color, away.color) ? { ...away, color: near(home.color, '#E8833A') ? '#8E6CF0' : '#E8833A' } : away;

  const pts = series.points;
  if (!pts.length) return null;

  const first = pts[0].minute;
  const last = pts[pts.length - 1].minute;
  // Never squash the match into the minutes played so far: a graph whose x axis
  // grows under the reader redraws every bar on every poll and makes 20' look
  // like 90'. The full ninety is always on screen, and stoppage extends it.
  //
  // Rounded up, because FotMob samples sub-minute in stoppage — its last few
  // readings are 90, 90.5, 90.75 — and the axis under the chart was printing one
  // of those verbatim, so a match that ran four minutes over was labelled
  // "90.75'". The minutes are the label's unit; the fractions still plot.
  // The axis also stretches to the latest goal, so a stoppage-time goal (90+3,
  // minute 93) is inside the plot and its badge actually shows — the momentum
  // bars themselves stop where the data does, but the goal must never fall off
  // the right edge.
  const latestGoal = goals.reduce((m, g) => Math.max(m, g.minute), 0);
  const end = Math.max(90, Math.ceil(last), Math.ceil(liveMinute || 0), Math.ceil(latestGoal));
  const span = Math.max(1, end - first);
  const x = (minute: number) => ((minute - first) / span) * w;
  const step = Math.max(MIN_BAR, w / (span + 1) - 0.8);
  const mid = H / 2;

  // Who is on top right now, in words. The bars say it, but a live viewer
  // reading the screen for two seconds gets it from the line first.
  const latest = pts[pts.length - 1].value;
  const lead = latest >= 30 ? home : latest <= -30 ? away : null;
  const state = lead ? `${lead.short} on top` : 'Evenly matched';

  const shownGoals = goals.filter((g) => g.minute >= first && g.minute <= end);

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <SectionLabel>Momentum</SectionLabel>
        <Text style={[styles.state, lead ? { color: lead.color } : null]}>{state}</Text>
      </View>

      <View style={styles.legend}>
        <View style={[styles.dot, { backgroundColor: home.color }]} />
        <Text style={styles.legendText}>{home.short}</Text>
        <View style={[styles.dot, { backgroundColor: away.color, marginLeft: 12 }]} />
        <Text style={styles.legendText}>{away.short}</Text>
      </View>

      {/* The goal badges sit clear of the chart at both edges — a goal minute is
          the tallest bar there is, and a badge on the edge would cover exactly
          the bar it belongs to — so the row is padded to make room for them. */}
      <View style={styles.plot} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {w > 0 ? (
          <Svg width={w} height={H}>
            {/* Half time, and the end of normal time when the match has run past it. */}
            {end > 45 ? (
              <Line x1={x(45)} y1={2} x2={x(45)} y2={H - 2} stroke={t.divider} strokeWidth={1} strokeDasharray="3 3" />
            ) : null}
            {end > 90 ? (
              <Line x1={x(90)} y1={2} x2={x(90)} y2={H - 2} stroke={t.divider} strokeWidth={1} strokeDasharray="3 3" />
            ) : null}

            {pts.map((p, i) => {
              const mag = Math.min(100, Math.abs(p.value)) / 100;
              const h = mag * (mid - 6);
              if (h < 0.5) return null;
              const isHome = p.value > 0;
              return (
                <Rect
                  key={i}
                  x={x(p.minute) - step / 2}
                  y={isHome ? mid - h : mid}
                  width={step}
                  height={h}
                  rx={Math.min(1.5, step / 2)}
                  fill={isHome ? home.color : away.color}
                  // Faint at the edges, solid at a real spell. Uniform bars made
                  // a run of nothing look like a run of something.
                  fillOpacity={0.35 + 0.6 * mag}
                />
              );
            })}

            {/* The centre line sits over the bars, so both sides read from it. */}
            <Line x1={0} y1={mid} x2={w} y2={mid} stroke={t.divider} strokeWidth={1} />

            {/* Where the clock is now. Only while it is running — on a finished
                match every bar is already in the past and a "now" line is a lie. */}
            {liveMinute != null && liveMinute > first ? (
              <Line
                x1={x(Math.min(liveMinute, end))} y1={0}
                x2={x(Math.min(liveMinute, end))} y2={H}
                stroke={t.live} strokeWidth={1.5} strokeOpacity={0.75}
              />
            ) : null}
          </Svg>
        ) : (
          <View style={{ height: H }} />
        )}

        {/* Drawn over the chart rather than in it: this is the same badge the
            rest of the app uses for a goal, and it is an icon font, not a path.
            Home goals ride the top edge, away goals the bottom, so the side that
            scored is the side of the line the ball sits on. */}
        {w > 0 ? shownGoals.map((g, i) => (
          <View
            key={`g${i}`}
            pointerEvents="none"
            style={[
              styles.ball,
              { borderColor: g.isHome ? home.color : away.color },
              { left: Math.max(0, Math.min(w - BALL, x(g.minute) - BALL / 2)) },
              g.isHome ? { top: -(BALL + 1) } : { top: H + 1 },
            ]}
          >
            <MaterialCommunityIcons name="soccer" size={11} color="#0B1626" />
          </View>
        )) : null}
      </View>

      <View style={styles.axis}>
        <Text style={styles.tick}>0'</Text>
        <Text style={styles.tick}>45'</Text>
        <Text style={styles.tick}>{end > 90 ? `${end}'` : "90'"}</Text>
      </View>
    </Card>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    card: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    state: { fontSize: 11, fontFamily: fonts.bold, color: t.sub, letterSpacing: 0.3 },
    legend: { flexDirection: 'row', alignItems: 'center', marginTop: 8, marginBottom: 2 },
    dot: { width: 8, height: 8, borderRadius: 4, marginRight: 5 },
    legendText: { fontSize: 11, fontFamily: fonts.bold, color: t.mute },
    plot: { marginTop: BALL + 1, marginBottom: BALL + 1 },
    ball: {
      position: 'absolute', width: BALL, height: BALL, borderRadius: BALL / 2,
      alignItems: 'center', justifyContent: 'center',
      backgroundColor: '#fff', borderWidth: 1.2,
    },
    axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
    tick: { fontSize: 10, fontFamily: fonts.medium, color: t.mute, fontVariant: ['tabular-nums'] },
  });
}
