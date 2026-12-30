import { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import { Card, go } from './ui';
import TeamLogo from './TeamLogo';
import { mono } from '../data/espn';
import { teamNavForName } from '../data/team';
import type { TableRowVM } from '../data/logic';
import type { Nav } from '../data/nav';
import type { Tier } from '../data/tier';
import { fonts } from '../theme';
import { useTheme } from '../store';
import { tableZoneColors, zoneNames } from '../data/zones';
import { tableName } from '../data/look';
import { select } from '../data/haptics';

// The table now shows win/draw/loss totals instead of recent form badges.
const COL = { pos: 28, num: 22, w: 22, d: 22, l: 22, gd: 30, pts: 30 };

// The zone colour on each row is meaningless without a key. ESPN names the zone
// on the entry itself ("Champions League", "Europa Conference League",
// "Relegation"), so the legend is whatever zones this table actually contains,
// in finishing order — no hardcoded competition list to go stale.
function legendFrom(rows: TableRowVM[], colors = zoneColorsOf(rows)) {
  const seen = new Map<string, { color: string; label: string }>();
  const names = zoneNames(rows.map((r) => r.zoneLabel || ''));
  for (const r of rows) {
    if (!r.zone || r.zone === 'transparent' || !r.zoneLabel) continue;
    const key = r.zoneLabel.toLowerCase();
    if (!seen.has(key)) seen.set(key, { color: colors.get(r.zoneLabel) || r.zone, label: names.get(r.zoneLabel) || r.zoneLabel });
  }
  return [...seen.values()];
}

// Each zone's colour for this table, in finishing order (data/zones.ts).
const zoneColorsOf = (rows: TableRowVM[]) =>
  tableZoneColors([...rows].sort((a, b) => (a.pos || 999) - (b.pos || 999)).filter((r) => zoned(r) && r.zoneLabel).map((r) => r.zoneLabel as string));


const zoned = (r: TableRowVM) => !!r.zone && r.zone !== 'transparent';
// White on a dark zone colour, near-black on a light one.
const inkOn = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.62 ? '#0B1626' : '#fff';
};

// Where a standings row leads.
//
// A row's own nav is trusted only when it carries a FotMob club id — that is the
// one the club page is keyed on (data/team.ts). ESPN and Bzzoiro number their
// clubs differently and the synthetic tables use mock ids, so for those the club
// name is both the better identifier and the only real one.
// The squad comes from the table's own competition: a Liga F row saying
// "Barcelona" is the women's club, and resolving that name without saying so
// opened the men's page (data/team.ts).
const navFor = (r: TableRowVM, tier: Tier): Nav => {
  const nav = r.nav as any;
  return nav?.type === 'team' && /^fmb:/.test(String(nav.id || '')) ? nav : teamNavForName(r.name, tier);
};

/**
 * Official | Live, above a table while its competition has matches in play.
 * The official table is the default — it is what the league publishes and what
 * people mean by "where are they" — and Live is the table as it would stand if
 * every match in play ended now.
 */
export function LiveTableSwitch({ playing, live, onChange }: { playing: number; live: boolean; onChange: (live: boolean) => void }) {
  const t = useTheme();
  const Opt = ({ on, label, isLive }: { on: boolean; label: string; isLive?: boolean }) => (
    <Pressable
      onPress={() => { if (!on) select(); onChange(!!isLive); }}
      style={[styles.switchOpt, on && { backgroundColor: t.card }]}
    >
      {isLive ? <View style={[styles.switchDot, { backgroundColor: t.live }]} /> : null}
      <Text style={[styles.switchTxt, { color: on ? t.text : t.mute }]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 6 }}>
      <View style={[styles.switch, { backgroundColor: t.surface }]}>
        <Opt on={!live} label="Official" />
        <Opt on={live} label="Live" isLive />
      </View>
      <Text style={[styles.switchNote, { color: t.mute }]}>
        {live
          ? `As it would stand if ${playing === 1 ? 'the match' : `the ${playing} matches`} in play ended now`
          : `${playing} ${playing === 1 ? 'match' : 'matches'} in play · not counted yet`}
      </Text>
    </View>
  );
}

// A live-projected row (data/table.ts) carries how many places it has moved
// against the published table, and whether the club is on the pitch right now.
type Row = TableRowVM & { playing?: boolean; move?: number };

export default function StandingsTable({ rows, legend = true, pressable = true, tier = 'senior' }: { rows: Row[]; legend?: boolean; pressable?: boolean; tier?: Tier }) {
  const t = useTheme();
  const colors = useMemo(() => zoneColorsOf(rows), [rows]);
  const keys = useMemo(() => legendFrom(rows, colors), [rows, colors]);
  // Always in finishing order. Not every source sends its rows sorted, and a
  // table read top to bottom with 5 above 4 looks broken however right the
  // numbers are.
  const sorted = useMemo(() => [...rows].sort((a, b) => (a.pos || 999) - (b.pos || 999)), [rows]);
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
        <HeadCell w={COL.pts}>Pts</HeadCell>
      </View>
      {sorted.map((r) => {
        const draws = Math.max(0, r.played - r.w - r.l);
        return (
          <Pressable key={`${r.pos}-${r.name}`} disabled={!pressable} onPress={() => go(navFor(r, tier))} style={[styles.row, { borderTopColor: t.surface }, r.highlight && { backgroundColor: t.accentSoft, marginHorizontal: -10, paddingHorizontal: 12 }]}>
            {/* The position in a rounded square filled with its zone's colour —
                the way the big apps mark a table. A place with no zone keeps a
                plain number. */}
            <View style={[styles.posCell, { width: COL.pos }]}>
              {zoned(r) ? (
                <View style={[styles.posBox, { backgroundColor: (colors.get(r.zoneLabel || '') || r.zone) }]}>
                  <Text style={[styles.pos, { color: inkOn((colors.get(r.zoneLabel || '') || r.zone)) }]}>{r.pos}</Text>
                </View>
              ) : (
                <Text style={[styles.pos, { color: t.sub }]}>{r.pos}</Text>
              )}
            </View>
            <View style={styles.teamCell}> 
              {/* The dot sits on the badge, not after the name: a row whose club
                  is playing is the one people look for, and its name was the one
                  being cut to make room. */}
              <View>
                <TeamLogo source={r.logo ? { uri: r.logo } : undefined} name={r.name} color={r.color} label={mono(r.name)} size={20} fontSize={7} />
                {r.playing ? <View style={[styles.playingDot, { backgroundColor: t.live, borderColor: t.card }]} /> : null}
              </View>
              <Text style={[styles.teamName, { color: t.text }]} numberOfLines={1}>{tableName(r.name, r.short)}</Text>
              {r.move ? (
                <Text style={[styles.move, { color: r.move > 0 ? t.green : t.red }]}> 
                  <MaterialCommunityIcons name={r.move > 0 ? 'menu-up' : 'menu-down'} size={13} />{Math.abs(r.move)} 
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
              <Text style={[styles.legendTxt, { color: t.sub }]}>{k.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

/**
 * One key for a competition split into groups or conferences, under the last of
 * them. Each group's own table is drawn with `legend={false}` so the key is not
 * repeated six times — but without this it was not shown at all, and the colour
 * bars on an MLS or group-stage table had nothing to explain them.
 */
export function TableLegend({ groups }: { groups: TableRowVM[][] }) {
  const t = useTheme();
  const keys = useMemo(() => legendFrom(groups.flat()), [groups]);
  if (!keys.length) return null;
  return (
    <Card style={{ paddingHorizontal: 12, paddingVertical: 12 }}>
      <View style={[styles.legend, { borderTopWidth: 0, paddingTop: 0, marginTop: 0 }]}>
        {keys.map((k) => (
          <View key={k.label} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: k.color }]} />
            <Text style={[styles.legendTxt, { color: t.sub }]}>{k.label}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 2, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(127,127,127,0.18)' },
  head: { fontSize: 11, fontFamily: fonts.semibold },
  row: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 40, paddingVertical: 6, paddingHorizontal: 2, borderTopWidth: StyleSheet.hairlineWidth },
  posCell: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  posBox: { minWidth: 22, height: 22, borderRadius: 6, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center' },
  zone: { width: 3, height: 16, borderRadius: 2 },
  // One face, one size, one line height for every number in the row — mixing
  // three faces left the columns sitting at different heights.
  pos: { textAlign: 'center', fontFamily: fonts.rowBold, fontSize: 12, fontVariant: ['tabular-nums'], includeFontPadding: false },
  teamCell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  // Smallest text in a row whose numeric columns were all set larger than it —
  // the club is what the table is read for. Held to 13.5 because the points and
  // played columns beside it are fighting for the same width.
  teamName: { flexShrink: 1, fontSize: 14, fontFamily: fonts.semibold },
  playingDot: { position: 'absolute', top: -3, right: -3, width: 9, height: 9, borderRadius: 4.5, borderWidth: 1.5 },
  move: { fontSize: 10, fontFamily: fonts.bold, fontVariant: ['tabular-nums'] },
  num: { textAlign: 'center', fontSize: 13, lineHeight: 16, fontFamily: fonts.rowRegular, fontVariant: ['tabular-nums'], includeFontPadding: false },
  pts: { textAlign: 'center', fontFamily: fonts.rowBold, fontSize: 14, lineHeight: 17, fontVariant: ['tabular-nums'], includeFontPadding: false },
  switch: { flexDirection: 'row', alignSelf: 'flex-start', borderRadius: 10, padding: 3, gap: 2 },
  switchOpt: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 30, borderRadius: 8 },
  switchDot: { width: 6, height: 6, borderRadius: 3 },
  switchTxt: { fontSize: 13, fontFamily: fonts.semibold },
  switchNote: { fontSize: 12, fontFamily: fonts.regular, paddingHorizontal: 2 },
  legend: { gap: 8, paddingTop: 12, paddingHorizontal: 2, borderTopWidth: StyleSheet.hairlineWidth, marginTop: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  legendDot: { width: 14, height: 14, borderRadius: 4 },
  legendTxt: { flex: 1, fontSize: 12, fontFamily: fonts.medium },
});
