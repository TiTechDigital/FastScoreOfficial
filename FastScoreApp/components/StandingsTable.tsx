import { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Card, go } from './ui';
import TeamLogo from './TeamLogo';
import type { TableRowVM } from '../data/logic';
import { fonts } from '../theme';
import { useTheme } from '../store';

// The table now shows win/draw/loss totals instead of recent form badges.
const COL = { pos: 24, num: 20, w: 24, d: 24, l: 24, gd: 26, pts: 26 };

// The zone colour on each row is meaningless without a key. ESPN names the zone
// on the entry itself ("Champions League", "Europa Conference League",
// "Relegation"), so the legend is whatever zones this table actually contains,
// in finishing order — no hardcoded competition list to go stale.
function legendFrom(rows: TableRowVM[]) {
  const seen = new Map<string, { color: string; label: string }>();
  for (const r of rows) {
    if (!r.zone || r.zone === 'transparent' || !r.zoneLabel) continue;
    const key = r.zone.toLowerCase() + '|' + r.zoneLabel.toLowerCase();
    if (!seen.has(key)) seen.set(key, { color: r.zone, label: r.zoneLabel });
  }
  return [...seen.values()];
}

// A live-projected row (data/table.ts) carries how many places it has moved
// against the published table, and whether the club is on the pitch right now.
type Row = TableRowVM & { playing?: boolean; move?: number };

export default function StandingsTable({ rows, legend = true, pressable = true }: { rows: Row[]; legend?: boolean; pressable?: boolean }) {
  const t = useTheme();
  const keys = useMemo(() => legendFrom(rows), [rows]);
  const HeadCell = ({ children, w, align = 'center' }: { children: string; w: number; align?: 'left' | 'center' | 'right' }) => (
    <Text style={[styles.head, { color: t.mute, width: w, textAlign: align }]}>{children}</Text>
  );
  return (
    <Card style={{ paddingHorizontal: 10, paddingTop: 14, paddingBottom: 12 }}>
      <View style={styles.headerRow}>
        <View style={{ width: COL.pos }}><Text style={[styles.head, { color: t.mute }]}>#</Text></View>
        <Text style={[styles.head, { color: t.mute, flex: 1 }]}>Team</Text>
        <HeadCell w={COL.num}>P</HeadCell>
        <HeadCell w={COL.w}>W</HeadCell>
        <HeadCell w={COL.d}>D</HeadCell>
        <HeadCell w={COL.l}>L</HeadCell>
        <HeadCell w={COL.gd}>GD</HeadCell>
        <HeadCell w={COL.pts}>PTS</HeadCell>
      </View>
      {rows.map((r) => {
        const draws = Math.max(0, r.played - r.w - r.l);
        return (
          <Pressable key={r.pos} disabled={!pressable} onPress={() => go(r.nav)} style={[styles.row, { borderTopColor: t.surface }, r.highlight && { backgroundColor: t.accentSoft, borderRadius: 8 }]}> 
            <View style={[styles.posCell, { width: COL.pos }]}> 
              <View style={[styles.zone, { backgroundColor: r.zone }]} /> 
              <Text style={[styles.pos, { color: t.sub }]}>{r.pos}</Text> 
            </View> 
            <View style={styles.teamCell}> 
              <TeamLogo source={r.logo ? { uri: r.logo } : undefined} color={r.color} size={18} /> 
              <Text style={[styles.teamName, { color: t.text }]} numberOfLines={1}>{r.name}</Text> 
              {/* A dot beside the name is the whole marker — this club's match is
                  being played, which is why its row may not match the published
                  table. */}
              {r.playing ? <View style={[styles.playingDot, { backgroundColor: t.live }]} /> : null}
              {r.move ? (
                <Text style={[styles.move, { color: r.move > 0 ? t.green : t.red }]}> 
                  {r.move > 0 ? '▲' : '▼'}{Math.abs(r.move)} 
                </Text> 
              ) : null}
            </View>
            <Text style={[styles.num, { color: t.sub, width: COL.num }]}>{r.played}</Text>
            <Text style={[styles.num, { color: t.sub, width: COL.w }]}>{r.w}</Text>
            <Text style={[styles.num, { color: t.sub, width: COL.d }]}>{draws}</Text>
            <Text style={[styles.num, { color: t.sub, width: COL.l }]}>{r.l}</Text>
            <Text style={[styles.num, { color: t.sub, width: COL.gd }]}>{r.gd}</Text>
            <Text style={[styles.pts, { color: r.playing ? t.live : t.text, width: COL.pts }]}>{r.pts}</Text>
          </Pressable>
        );
      })}
      {legend && keys.length ? (
        <View style={[styles.legend, { borderTopColor: t.cardBorder }]}>
          {keys.map((k) => (
            <View key={k.label} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: k.color }]} />
              <Text style={[styles.legendTxt, { color: t.mute }]}>{k.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 2, paddingBottom: 8 },
  head: { fontSize: 10, fontFamily: fonts.semibold, letterSpacing: 0.6, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 7, paddingHorizontal: 2, borderTopWidth: 1 },
  posCell: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  zone: { width: 3, height: 16, borderRadius: 2 },
  pos: { fontFamily: fonts.condBold, fontSize: 14 },
  teamCell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  teamName: { flexShrink: 1, fontSize: 12.5, fontFamily: fonts.semibold },
  playingDot: { width: 5, height: 5, borderRadius: 2.5 },
  move: { fontSize: 9, fontFamily: fonts.bold, fontVariant: ['tabular-nums'] },
  num: { textAlign: 'center', fontSize: 12, fontFamily: fonts.regular },
  pts: { textAlign: 'center', fontFamily: fonts.condBold, fontSize: 16 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6, paddingTop: 12, paddingHorizontal: 2, borderTopWidth: 1, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 2 },
  legendTxt: { fontSize: 10.5, fontFamily: fonts.regular },
});
