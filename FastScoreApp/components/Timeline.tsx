import { View, Text, Pressable, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { go } from './ui';
import { VarIcon } from './icons';
import { formatMinuteLabel, type TimelineRow } from '../data/logic';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

const minStr = (m: string | number | null | undefined) => {
  const norm = formatMinuteLabel(m);
  if (!norm) return '—';
  if (norm.includes('+')) return norm;
  return norm.replace(/'$/g, '′');
};
const scoreStr = (s: string) => s.replace(/-/g, '–');

// Substitution arrows: player in (green, up) over player out (red, down).
function SubIcon({ size = 18 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M8 15L8 4M8 4L4.5 7.5M8 4L11.5 7.5" stroke="#1F9D55" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M16 9L16 20M16 20L19.5 16.5M16 20L12.5 16.5" stroke="#E0483E" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

// Fixed-width wrapper so the icon never shrinks or shifts the name column.
function EventIcon({ type, ink }: { type: string; ink: string }) {
  const inner =
    type === 'goal' ? <MaterialCommunityIcons name="soccer" size={16} color={ink} />
    : type === 'goal-cancelled' ? <VarIcon size={17} color={ink} />
    : type === 'yellow' ? <View style={[styles.card, { backgroundColor: '#F2C230' }]} />
    : type === 'red' ? <View style={[styles.card, { backgroundColor: '#E0483E' }]} />
    : <SubIcon size={17} />;
  return <View style={styles.iconWrap}>{inner}</View>;
}

// Secondary line under the scorer/sub. `name` (when set) is the tappable player
// on the same team — the assister, or the player subbed off.
function secondaryInfo(e: Extract<TimelineRow, { kind: 'event' }>): { text: string; name: string | null } | null {
  if (e.isGoal && e.assist) return { text: 'Assist · ' + e.assist, name: e.assist };
  if (e.eventType === 'sub' && e.detail) {
    const off = e.detail.replace(/^for\s+/i, '').trim();
    return { text: e.detail, name: off || null };
  }
  return e.detail ? { text: e.detail, name: null } : null;
}

function Chip({ e, align, t }: { e: Extract<TimelineRow, { kind: 'event' }>; align: 'left' | 'right'; t: Theme }) {
  const isGoalLike = e.isGoal || e.eventType === 'goal-cancelled';
  const showScore = e.isGoal;
  const sec = secondaryInfo(e);
  const right = align === 'right';
  const scoreChip = <View style={styles.scoreChip}><Text style={styles.scoreChipTxt}>{scoreStr(e.scoreAfter)}</Text></View>;
  const name = <Text style={[styles.player, { color: t.text }]} numberOfLines={1}>{e.player}</Text>;
  const icon = <EventIcon type={e.eventType} ink={t.text} />;
  return (
    <View style={[styles.chipRow, right && { flexDirection: 'row-reverse' }]}>
      <View style={[styles.accentLine, { backgroundColor: e.accent }]} />
      <View style={[styles.chipBase, isGoalLike && [styles.chipGoal, { backgroundColor: t.card, borderColor: t.cardBorder }], { alignItems: right ? 'flex-end' as const : 'flex-start' as const }]}>
        {/* alignSelf:stretch keeps the inner row bounded by the chip, so a long
            name truncates instead of pushing out of the card. */}
        <Pressable style={styles.stretch} onPress={() => go({ type: 'player', name: e.player, teamId: e.side })}>
          <View style={[styles.chipInner, right && { flexDirection: 'row-reverse' }]}>
            {icon}{name}
          </View>
        </Pressable>
        {/* Score badge and assist/sub line share row two — keeping the badge off
            the name row leaves the name enough width to render in full. */}
        {showScore || sec ? (
          <View style={[styles.metaRow, right && { flexDirection: 'row-reverse' }]}>
            {showScore ? scoreChip : null}
            {sec ? (
              sec.name ? (
                <Pressable style={styles.shrink} hitSlop={6} onPress={() => go({ type: 'player', name: sec.name!, teamId: e.side })}>
                  <Text style={[styles.detail, { color: t.mute, textAlign: right ? 'right' : 'left' }]} numberOfLines={e.eventType === 'goal-cancelled' ? 2 : 1}>{sec.text}</Text>
                </Pressable>
              ) : (
                <Text style={[styles.detail, styles.shrink, { color: t.mute, textAlign: right ? 'right' : 'left' }]} numberOfLines={e.eventType === 'goal-cancelled' ? 2 : 1}>{sec.text}</Text>
              )
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

export default function Timeline({ rows }: { rows: TimelineRow[]; liveMinute?: number | null }) {
  const t = useTheme();
  return (
    <View>
      {rows.map((r, i) => {
        if (r.kind === 'divider') {
          return (
            <View key={i} style={styles.divider}>
              <View style={[styles.dividerLine, { backgroundColor: t.cardBorder }]} />
              <Text style={[styles.dividerLabel, { color: t.mute }]}>{r.label}</Text>
              <View style={[styles.dividerLine, { backgroundColor: t.cardBorder }]} />
            </View>
          );
        }
        const goal = r.isGoal;
        return (
          <View key={i} style={styles.eventRow}>
            <View style={styles.sideCellRight}>{r.isHome ? <Chip e={r} align="right" t={t} /> : null}</View>
            <View style={styles.markerCell}>
              <View style={[styles.rail, { backgroundColor: t.divider }]} />
              <View style={[styles.marker, goal ? styles.markerGoal : { backgroundColor: t.card, borderColor: t.cardBorder }]}>
                <Text style={[styles.markerTxt, { color: goal ? '#fff' : t.sub }]}>{minStr(r.minute)}</Text>
              </View>
            </View>
            <View style={styles.sideCellLeft}>{!r.isHome ? <Chip e={r} align="left" t={t} /> : null}</View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  divider: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#EDF1F7' },
  dividerLabel: { fontSize: 10, fontFamily: fonts.semibold, letterSpacing: 1.2, textTransform: 'uppercase', color: '#A7B2C2' },
  eventRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5 },
  // minWidth:0 lets these columns shrink below their content width, which is
  // what allows the chip inside to truncate rather than overflow the card.
  sideCellRight: { flex: 1, minWidth: 0, alignItems: 'flex-end' },
  sideCellLeft: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  markerCell: { width: 42, alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch' },
  rail: { position: 'absolute', top: 0, bottom: 0, left: '50%', marginLeft: -1, width: 2, backgroundColor: '#F0F4FA' },
  marker: { minWidth: 34, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, borderWidth: 1 },
  markerGoal: { backgroundColor: '#0B1626', borderColor: '#0B1626' },
  markerPlain: { backgroundColor: '#fff', borderColor: '#E6EDF7' },
  markerTxt: { fontFamily: fonts.condBold, fontSize: 13.5, fontVariant: ['tabular-nums'] },
  chipRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8, flexShrink: 1, minWidth: 0 },
  accentLine: { width: 3, borderRadius: 1.5, flexShrink: 0 },
  chipBase: { paddingVertical: 6, paddingHorizontal: 2, flexShrink: 1, minWidth: 0 },
  chipGoal: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E6EDF7', borderRadius: 12, paddingVertical: 9, paddingHorizontal: 10, shadowColor: '#0B1626', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  stretch: { alignSelf: 'stretch' },
  iconWrap: { width: 17, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3, alignSelf: 'stretch', minWidth: 0 },
  chipInner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  player: { fontSize: 13, fontFamily: fonts.semibold, flexShrink: 1, minWidth: 0 },
  detail: { fontSize: 10.5, fontFamily: fonts.regular },
  scoreChip: { backgroundColor: '#0B1626', borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1, flexShrink: 0 },
  scoreChipTxt: { fontFamily: fonts.condBold, fontSize: 14, color: '#fff', fontVariant: ['tabular-nums'] },
  card: { width: 11, height: 15, borderRadius: 2.5, flexShrink: 0 },
});
