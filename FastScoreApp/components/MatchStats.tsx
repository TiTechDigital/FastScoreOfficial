// The Stats tab of the match screen, one component for every data source.
//
// The feeds file thirty-odd numbers and all of them used to be drawn at the same
// size, one card after another, so nothing said which ones decided the match.
// The handful people open the tab for come first; the rest are one tap away.

import { useMemo, useState, type ReactNode } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import { Card, SectionLabel, StatBars } from './ui';
import type { EspnStatGroup } from '../data/espn';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

type Row = EspnStatGroup['rows'][number];
type Side = { short: string; color: string };

// In the order they are read. The first row to match each one is taken.
const TOP: RegExp[] = [
  /^expected goals/i, /^(total )?shots( total)?$|^total shots$/i, /^shots on (target|goal)$/i,
  /^big chances( created)?$/i, /^corner/i, /^fouls/i,
];
// Fewer rows than this and there is nothing to fold away.
const SPLIT_FROM = 10;

export default function MatchStats({ groups, possHome, possAway, home, away, children }: {
  groups: EspnStatGroup[];
  possHome: number;
  possAway: number;
  home: Side;
  away: Side;
  /** Drawn between the top stats and the rest: the shot map. */
  children?: ReactNode;
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [all, setAll] = useState(false);

  const rows = groups.flatMap((g) => g.rows);
  const top = TOP.map((re) => rows.find((r) => re.test(r.label))).filter((r): r is Row => !!r);
  const split = rows.length >= SPLIT_FROM && top.length >= 3;

  const list = (xs: Row[]) => (
    <View style={{ gap: 14 }}>
      {xs.map((row, i) => (
        <View key={`${row.label}-${i}`}>
          <View style={styles.line}>
            <Value v={row.homeVal} styles={styles} />
            <Text style={styles.label} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{row.label}</Text>
            <Value v={row.awayVal} right styles={styles} />
          </View>
          <StatBars homePct={row.homePct} awayPct={row.awayPct} homeVal={row.homeVal} awayVal={row.awayVal} homeColor={home.color} awayColor={away.color} />
        </View>
      ))}
    </View>
  );

  return (
    <View style={{ gap: 12 }}>
      <Card style={styles.card}>
        <View style={styles.possLine}>
          <Text style={styles.poss}>{possHome}%</Text>
          <Text style={styles.possLabel}>Ball possession</Text>
          <Text style={[styles.poss, { textAlign: 'right' }]}>{possAway}%</Text>
        </View>
        <View style={styles.possBar}>
          <View style={{ flex: possHome, backgroundColor: home.color }} />
          <View style={{ flex: possAway, backgroundColor: away.color }} />
        </View>
        <View style={styles.names}>
          <Text style={styles.name}>{home.short}</Text>
          <Text style={styles.name}>{away.short}</Text>
        </View>
        {split ? <View style={styles.top}>{list(top)}</View> : null}
      </Card>

      {children}

      {split ? (
        <Pressable onPress={() => setAll((x) => !x)} accessibilityRole="button" accessibilityState={{ expanded: all }}>
          <Card style={styles.more}>
            <Text style={styles.moreTxt}>All stats</Text>
            <Text style={styles.moreCount}>{rows.length}</Text>
            <MaterialCommunityIcons name={all ? 'chevron-up' : 'chevron-down'} size={20} color={t.mute} />
          </Card>
        </Pressable>
      ) : null}

      {split && !all ? null : groups.map((g, i) => (
        <Card key={i} style={styles.card}>
          <SectionLabel style={{ marginBottom: 12 }}>{g.title.replace(/\bDefense\b/, 'Defence')}</SectionLabel>
          {list(g.rows)}
        </Card>
      ))}
    </View>
  );
}

// "81% (410/506)" is a number and its workings: the share is what is compared,
// the count behind it goes small beside it.
function Value({ v, right, styles }: { v: string; right?: boolean; styles: ReturnType<typeof makeStyles> }) {
  const m = /^(\S+)\s*\((.+)\)$/.exec(String(v));
  return (
    <Text style={[styles.val, m && styles.valWide, right && { textAlign: 'right' }]} numberOfLines={1}>
      {right && m ? <Text style={styles.of}>{`${m[2]}  `}</Text> : null}
      {m ? m[1] : v}
      {!right && m ? <Text style={styles.of}>{`  ${m[2]}`}</Text> : null}
    </Text>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  card: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 },
  possLine: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  poss: { width: 90, fontFamily: fonts.rowBold, fontSize: 24, lineHeight: 28, color: t.text, fontVariant: ['tabular-nums'] },
  possLabel: { flex: 1, textAlign: 'center', fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  possBar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', gap: 2 },
  names: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  name: { fontSize: 12, fontFamily: fonts.medium, color: t.mute },
  top: { marginTop: 14, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginBottom: 5 },
  // Both sides of a row are the same width, so its name stays centred, and no
  // wider than its own numbers need, so a long name has the room.
  val: { minWidth: 34, fontFamily: fonts.rowBold, fontSize: 16, color: t.text, fontVariant: ['tabular-nums'] },
  valWide: { minWidth: 92 },
  of: { fontFamily: fonts.rowRegular, fontSize: 12, color: t.mute },
  label: { flex: 1, textAlign: 'center', fontSize: 13, fontFamily: fonts.medium, color: t.sub },
  more: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, height: 48 },
  moreTxt: { flex: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  moreCount: { fontSize: 13, fontFamily: fonts.regular, color: t.mute, fontVariant: ['tabular-nums'] },
});
