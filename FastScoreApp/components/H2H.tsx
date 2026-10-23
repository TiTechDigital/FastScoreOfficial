// The H2H tab of the match screen.
//
// Laid out the way Flashscore does it, because that is the layout people read
// this kind of list in without thinking: the tally, then every meeting as a two-line row — both clubs with
// their crests, the winner in bold, the score beside each — and each side's own
// recent results underneath.

import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Pressable from './Pressable';
import { Card, go } from './ui';
import TeamLogo from './TeamLogo';
import { colorFor, mono } from '../data/espn';
import { findMatch } from '../data/fmb';
import type { FsH2H, FsH2HMatch, FsH2HTab } from '../data/fs';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

const PAGE = 10;
const FORM_PAGE = 5;

// A past fixture is opened through FotMob: Flashscore can only open a match
// from inside its own day feed, and that window is a few days wide.
const open = (m: FsH2HMatch) => {
  void findMatch(m.home, m.away, new Date(m.at))
    .then((id) => { if (id) go({ type: 'match', id: `fmb:${id}` } as any); })
    .catch(() => {});
};

const dateOf = (at: number) => {
  const d = new Date(at);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${String(d.getFullYear()).slice(2)}`;
};

function Row({ m, last, badge: showBadge, t, styles }: { m: FsH2HMatch; last: boolean; badge: boolean; t: Theme; styles: ReturnType<typeof makeStyles> }) {
  const badge = m.result === 'W' ? t.green : m.result === 'L' ? t.red : t.amber;
  const Side = ({ name, logo, score, won }: { name: string; logo: string; score: number; won: boolean }) => (
    <View style={styles.side}>
      <TeamLogo source={logo ? { uri: logo } : undefined} name={name} color={colorFor(name)} label={mono(name)} size={16} fontSize={7} />
      <Text style={[styles.sideName, won && styles.won]} numberOfLines={1}>{name}</Text>
      <Text style={[styles.sideScore, won && styles.won]}>{score}</Text>
    </View>
  );
  return (
    <Pressable onPress={() => open(m)} style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider }]}>
      <View style={styles.when}>
        <Text style={styles.date}>{dateOf(m.at)}</Text>
        <Text style={styles.comp} numberOfLines={1}>{m.comp}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Side name={m.home} logo={m.homeLogo} score={m.homeScore} won={m.winner === 'home'} />
        <Side name={m.away} logo={m.awayLogo} score={m.awayScore} won={m.winner === 'away'} />
        {m.pens || m.extra ? (
          <Text style={styles.after}>{m.pens ? `Penalties ${m.pens}` : 'After extra time'}</Text>
        ) : null}
      </View>
      {/* Only on a team's own results, where W/L/D is that team's. Between the
          two clubs the bold side already says who won. */}
      {showBadge ? (
        <View style={[styles.badge, { backgroundColor: badge }]}>
          <Text style={styles.badgeTxt}>{m.result}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function List({ title, rows, page, badge = true, t, styles }: { title: string; rows: FsH2HMatch[]; page: number; badge?: boolean; t: Theme; styles: ReturnType<typeof makeStyles> }) {
  const [shown, setShown] = useState(page);
  if (!rows.length) return null;
  const list = rows.slice(0, shown);
  return (
    <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 }}>
      <Text style={styles.listTitle}>{title}</Text>
      {list.map((m, i) => (
        <Row key={`${m.id}-${i}`} m={m} last={i === list.length - 1 && shown >= rows.length} badge={badge} t={t} styles={styles} />
      ))}
      {shown < rows.length ? (
        <Pressable style={styles.more} onPress={() => setShown((n) => n + page * 2)}>
          <Text style={styles.moreTxt}>Show more</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

export default function H2H({ data, home, away }: {
  data: FsH2H;
  home: { name: string; logo?: string; color: string };
  away: { name: string; logo?: string; color: string };
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const tab: FsH2HTab = data.overall;

  const tally = useMemo(() => {
    const w = tab.h2h.filter((m) => m.result === 'W').length;
    const d = tab.h2h.filter((m) => m.result === 'D').length;
    const l = tab.h2h.filter((m) => m.result === 'L').length;
    return { w, d, l };
  }, [tab]);


  const total = tally.w + tally.d + tally.l;

  return (
    <View style={{ gap: 12 }}>

      {total ? (
        <Card style={{ padding: 16 }}>
          <View style={styles.tallyRow}>
            <View style={styles.tallySide}>
              <TeamLogo source={home.logo ? { uri: home.logo } : undefined} name={home.name} color={home.color} label={mono(home.name)} size={34} />
              <Text style={styles.tallyName} numberOfLines={1}>{home.name}</Text>
            </View>
            <View style={styles.tallyNums}>
              <View style={styles.tallyCell}>
                <Text style={[styles.tallyNum, { color: t.text }]}>{tally.w}</Text>
                <Text style={styles.tallyLbl}>Wins</Text>
              </View>
              <View style={styles.tallyCell}>
                <Text style={[styles.tallyNum, { color: t.mute }]}>{tally.d}</Text>
                <Text style={styles.tallyLbl}>Draws</Text>
              </View>
              <View style={styles.tallyCell}>
                <Text style={[styles.tallyNum, { color: t.text }]}>{tally.l}</Text>
                <Text style={styles.tallyLbl}>Wins</Text>
              </View>
            </View>
            <View style={styles.tallySide}>
              <TeamLogo source={away.logo ? { uri: away.logo } : undefined} name={away.name} color={away.color} label={mono(away.name)} size={34} />
              <Text style={styles.tallyName} numberOfLines={1}>{away.name}</Text>
            </View>
          </View>
          <View style={styles.bar}>
            {tally.w ? <View style={{ flex: tally.w, backgroundColor: home.color || t.accent }} /> : null}
            {tally.d ? <View style={{ flex: tally.d, backgroundColor: t.dark ? '#3A4556' : '#C7D0DD' }} /> : null}
            {tally.l ? <View style={{ flex: tally.l, backgroundColor: away.color || t.red }} /> : null}
          </View>
          <Text style={styles.tallyFoot}>{`${total} ${total === 1 ? 'meeting' : 'meetings'}`}</Text>
        </Card>
      ) : null}

      <List title="Head-to-head" rows={tab.h2h} page={PAGE} badge={false} t={t} styles={styles} />
      <List title={`Last matches: ${home.name}`} rows={tab.lastHome} page={FORM_PAGE} t={t} styles={styles} />
      <List title={`Last matches: ${away.name}`} rows={tab.lastAway} page={FORM_PAGE} t={t} styles={styles} />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  tallyRow: { flexDirection: 'row', alignItems: 'center' },
  tallySide: { width: 76, alignItems: 'center', gap: 6 },
  tallyName: { fontSize: 12, color: t.sub, fontFamily: fonts.semibold, textAlign: 'center' },
  tallyNums: { flex: 1, flexDirection: 'row' },
  tallyCell: { flex: 1, alignItems: 'center' },
  tallyNum: { fontFamily: fonts.rowBold, fontSize: 26, lineHeight: 32, fontVariant: ['tabular-nums'], includeFontPadding: false },
  tallyLbl: { fontSize: 10, color: t.mute, letterSpacing: 0.6, textTransform: 'uppercase', fontFamily: fonts.medium },
  bar: { flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', gap: 2, marginTop: 14 },
  tallyFoot: { fontSize: 12, color: t.mute, textAlign: 'center', marginTop: 8, fontFamily: fonts.regular },

  listTitle: { fontSize: 14, color: t.text, letterSpacing: -0.1, fontFamily: fonts.bold, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  when: { width: 62 },
  date: { fontSize: 12, color: t.sub, fontFamily: fonts.medium, fontVariant: ['tabular-nums'] },
  comp: { fontSize: 10, color: t.mute, fontFamily: fonts.regular, marginTop: 2 },
  side: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  sideName: { flex: 1, fontSize: 13, color: t.sub, fontFamily: fonts.regular },
  sideScore: { fontSize: 14, color: t.sub, fontFamily: fonts.semibold, minWidth: 16, textAlign: 'right', fontVariant: ['tabular-nums'] },
  won: { color: t.text, fontFamily: fonts.bold },
  after: { fontSize: 11, color: t.mute, fontFamily: fonts.regular },
  badge: { width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  badgeTxt: { color: '#fff', fontSize: 11, fontFamily: fonts.bold },
  more: { height: 40, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
  moreTxt: { fontSize: 13, color: t.accent, fontFamily: fonts.semibold },
});
