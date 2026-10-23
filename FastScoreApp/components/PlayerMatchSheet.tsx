// A player's own match, opened by tapping him on the lineup — the sheet
// Sofascore and Flashscore show before the full profile. His rating for the
// game, the headline numbers, then every stat FotMob files for him in this
// match, grouped as FotMob groups them. "View full profile" goes on to the
// player page.
//
// The numbers are FotMob's (FmbMatchPlayer, data/fmb.ts). A player FotMob has
// no sheet for still gets the header, what the lineup knew (rating, goals,
// assists) and the way through to his profile.

import { useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import BottomSheet from './BottomSheet';
import Pressable from './Pressable';
import TeamLogo from './TeamLogo';
import { BenchFace, RatingChip } from './ui';
import { AssistBoot } from './icons';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';
import { nationalFlag, type FmbMatchPlayer, type FmbStatItem } from '../data/fmb';

export type SheetPlayer = {
  name: string;
  num?: number | string | null;
  photo?: string; photoAlt?: string; flag?: string; crest?: string;
  rating?: string; ratingBg?: string;
  goals?: number; assists?: number; potm?: boolean;
  team: { name: string; short: string; color: string; logo?: string };
};

const fmt = (it: FmbStatItem) => {
  const v = it.value ?? 0;
  if (it.kind === 'fractionWithPercentage' && it.total != null) return `${v}/${it.total}`;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};
const pctOf = (it: FmbStatItem) =>
  it.kind === 'fractionWithPercentage' && it.total ? Math.round(((it.value ?? 0) / it.total) * 100) : null;

// What made the rating
//
// The actions behind a rating, split into what lifted it and what cost him —
// a green + and a red − per line, the way Flashscore explains a player's
// number. FotMob publishes the rating and the stats but not the model's
// weights, so this reads the stats against the thresholds that move a rating
// in every public model: a goal, a big chance, a tackle won lift it; losing
// the ball, a foul, being dribbled past, a goal conceded cost it. Ordered by
// how much each one typically weighs, strongest first.
type Line = { text: string; w: number };

function breakdown(stats: FmbMatchPlayer): { plus: Line[]; minus: Line[] } {
  const all = new Map<string, FmbStatItem>();
  for (const g of stats.groups) for (const it of g.items) if (!all.has(it.label.toLowerCase())) all.set(it.label.toLowerCase(), it);
  const v = (k: string) => all.get(k)?.value ?? 0;
  const tot = (k: string) => all.get(k)?.total ?? 0;
  const pct = (k: string) => (tot(k) ? Math.round((v(k) / tot(k)) * 100) : 0);
  const n = (x: number, one: string, many = one + 's') => `${x} ${x === 1 ? one : many}`;
  const plus: Line[] = [], minus: Line[] = [];
  const add = (list: Line[], cond: boolean, text: string, w: number) => { if (cond) list.push({ text, w }); };

  add(plus, v('goals') > 0, v('goals') === 1 ? 'Scored a goal' : `Scored ${v('goals')} goals`, 10);
  add(plus, v('assists') > 0, v('assists') === 1 ? 'Provided an assist' : `Provided ${v('assists')} assists`, 8);
  add(plus, v('big chances created') > 0, n(v('big chances created'), 'big chance created', 'big chances created'), 6);
  add(plus, v('goals prevented') > 0.3, `Prevented ${v('goals prevented').toFixed(1)} goals`, 6);
  add(plus, v('saves') > 0, n(v('saves'), 'save'), 5);
  add(plus, v('chances created') > 0, n(v('chances created'), 'chance created', 'chances created'), 4);
  add(plus, v('shots on target') > 0 && v('goals') === 0, n(v('shots on target'), 'shot on target', 'shots on target'), 3);
  add(plus, v('hit woodwork') > 0, 'Hit the woodwork', 3);
  add(plus, v('successful dribbles') > 0, `${v('successful dribbles')}/${tot('successful dribbles')} dribbles completed`, 3);
  add(plus, v('tackles') > 0, n(v('tackles'), 'tackle'), 3);
  add(plus, v('interceptions') > 0, n(v('interceptions'), 'interception'), 3);
  add(plus, v('blocks') > 0, n(v('blocks'), 'block'), 2);
  add(plus, v('clearances') >= 3, n(v('clearances'), 'clearance'), 2);
  add(plus, v('aerial duels won') >= 2 && pct('aerial duels won') >= 50, `Won ${v('aerial duels won')}/${tot('aerial duels won')} aerial duels`, 2);
  add(plus, v('ground duels won') >= 2 && pct('ground duels won') >= 50, `Won ${v('ground duels won')}/${tot('ground duels won')} ground duels`, 2);
  add(plus, tot('accurate passes') >= 15 && pct('accurate passes') >= 85, `${pct('accurate passes')}% pass accuracy`, 2);
  add(plus, v('accurate long balls') >= 3, n(v('accurate long balls'), 'accurate long ball'), 1.5);
  add(plus, v('accurate crosses') > 0, n(v('accurate crosses'), 'accurate cross', 'accurate crosses'), 1.5);
  add(plus, v('recoveries') >= 5, n(v('recoveries'), 'ball recovery', 'ball recoveries'), 1.5);
  add(plus, v('passes into final third') >= 5, `${v('passes into final third')} passes into the final third`, 1);
  add(plus, v('was fouled') >= 2, `Fouled ${v('was fouled')} times`, 1);
  add(plus, v('high claim') > 0, n(v('high claim'), 'high claim'), 1);
  add(plus, v('last man tackle') > 0, n(v('last man tackle'), 'last-man tackle'), 4);

  // What sinks a rating hardest goes first: a goal into his own net, a mistake
  // that gave one away. A 3.7 explained only by "2 blocks, 3 clearances" reads
  // as nonsense.
  add(minus, v('own goal') > 0, v('own goal') === 1 ? 'Scored an own goal' : `Scored ${v('own goal')} own goals`, 12);
  add(minus, v('error led to goal') > 0, v('error led to goal') === 1 ? 'Error led to a goal' : `${v('error led to goal')} errors led to goals`, 11);

  add(minus, v('goals conceded') > 0, v('goals conceded') === 1 ? 'Conceded a goal' : `Conceded ${v('goals conceded')} goals`, 6);
  add(minus, v('big chances missed') > 0, n(v('big chances missed'), 'big chance missed', 'big chances missed'), 6);
  add(minus, v('dispossessed') > 0, `Lost possession ${v('dispossessed')} ${v('dispossessed') === 1 ? 'time' : 'times'}`, 3);
  add(minus, v('dribbled past') > 0, `Dribbled past ${v('dribbled past')} ${v('dribbled past') === 1 ? 'time' : 'times'}`, 3);
  add(minus, v('fouls committed') > 0, n(v('fouls committed'), 'foul committed', 'fouls committed'), 2.5);
  add(minus, v('shots off target') >= 2, n(v('shots off target'), 'shot off target', 'shots off target'), 2);
  add(minus, v('duels lost') > v('duels won') && v('duels lost') >= 3, `Lost ${v('duels lost')} of ${v('duels lost') + v('duels won')} duels`, 2);
  add(minus, tot('accurate passes') >= 10 && pct('accurate passes') < 70, `Only ${pct('accurate passes')}% pass accuracy`, 2);
  add(minus, v('offsides') > 0, `Caught offside ${v('offsides')} ${v('offsides') === 1 ? 'time' : 'times'}`, 1.5);
  add(minus, tot('accurate crosses') >= 3 && v('accurate crosses') === 0, `0/${tot('accurate crosses')} crosses completed`, 1);

  const order = (a: Line, b: Line) => b.w - a.w;
  return { plus: plus.sort(order).slice(0, 6), minus: minus.sort(order).slice(0, 6) };
}

export default function PlayerMatchSheet({ player, stats, onClose, onProfile }: {
  player: SheetPlayer | null;
  stats: FmbMatchPlayer | null;
  onClose: () => void;
  onProfile: () => void;
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const p = player;

  // The headline row: minutes, goals, assists — from his sheet where there is
  // one, from the lineup otherwise.
  const top = stats?.groups[0]?.items || [];
  const pick = (re: RegExp) => top.find((i) => re.test(i.label))?.value ?? null;
  const minutes = pick(/^minutes/i);
  const goals = pick(/^goals$/i) ?? p?.goals ?? 0;
  const assists = pick(/^assists$/i) ?? p?.assists ?? 0;
  const ownGoals = pick(/^own goal/i) ?? 0;
  // The sheet's full name over the lineup's "Coufal V.".
  const fullName = stats?.name && stats.name.length > (p?.name || '').length ? stats.name : p?.name || '';
  // A national side's crest is already the flag: a second one on the face says nothing.
  const faceFlag = p && nationalFlag(p.team.name) ? undefined : p?.flag;
  const rating = stats?.rating != null ? stats.rating.toFixed(1) : p?.rating && p.rating !== '–' ? p.rating : '';

  return (
    <BottomSheet visible={!!p} onClose={onClose}>
      {p ? (
        <>
          <View style={styles.head}>
            <BenchFace photo={p.photo} photoAlt={p.photoAlt} flag={faceFlag} crest={p.crest} color={p.team.color} size={58} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name} numberOfLines={2}>{fullName}</Text>
              <View style={styles.teamRow}>
                <TeamLogo source={p.team.logo ? { uri: p.team.logo } : undefined} name={p.team.name} color={p.team.color} label={p.team.short} size={16} fontSize={6} />
                <Text style={styles.team} numberOfLines={1}>{p.team.name}</Text>
                {p.num != null && p.num !== '' ? <Text style={styles.shirt}>{`#${p.num}`}</Text> : null}
              </View>
            </View>
            {rating ? (
              <View style={{ alignItems: 'center', gap: 3 }}>
                <RatingChip value={rating} bg={p.ratingBg || t.accent} fontSize={17} potm={p.potm} />
                <Text style={styles.ratingCap}>Rating</Text>
              </View>
            ) : null}
          </View>

          <View style={[styles.keyRow, { backgroundColor: t.surface }]}>
            <View style={styles.key}>
              <MaterialCommunityIcons name="timer-outline" size={16} color={t.mute} />
              <Text style={styles.keyVal}>{minutes != null ? `${minutes}′` : '–'}</Text>
              <Text style={styles.keyCap}>Minutes</Text>
            </View>
            <View style={[styles.keyDiv, { backgroundColor: t.divider }]} />
            <View style={styles.key}>
              <MaterialCommunityIcons name="soccer" size={16} color={t.mute} />
              <Text style={styles.keyVal}>{goals}</Text>
              <Text style={styles.keyCap}>Goals</Text>
            </View>
            <View style={[styles.keyDiv, { backgroundColor: t.divider }]} />
            <View style={styles.key}>
              <AssistBoot size={17} color={t.mute} centered />
              <Text style={styles.keyVal}>{assists}</Text>
              <Text style={styles.keyCap}>Assists</Text>
            </View>
            {ownGoals > 0 ? (
              <>
                <View style={[styles.keyDiv, { backgroundColor: t.divider }]} />
                <View style={styles.key}>
                  <MaterialCommunityIcons name="soccer" size={16} color={t.red} />
                  <Text style={[styles.keyVal, { color: t.red }]}>{ownGoals}</Text>
                  <Text style={styles.keyCap}>Own goal</Text>
                </View>
              </>
            ) : null}
          </View>

          <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            {stats ? (() => {
              const b = breakdown(stats);
              if (!b.plus.length && !b.minus.length) return null;
              const line = (l: Line, up: boolean, i: number) => (
                <View key={(up ? 'p' : 'm') + i} style={styles.bdRow}>
                  <View style={[styles.bdSign, { backgroundColor: up ? t.green : t.red }]}>
                    <MaterialCommunityIcons name={up ? 'plus' : 'minus'} size={12} color="#fff" />
                  </View>
                  <Text style={styles.bdTxt} numberOfLines={1}>{l.text}</Text>
                </View>
              );
              return (
                <View style={styles.group}>
                  <Text style={styles.groupTitle}>Rating breakdown</Text>
                  {b.plus.map((l, i) => line(l, true, i))}
                  {b.minus.map((l, i) => line(l, false, i))}
                </View>
              );
            })() : null}
            {stats ? (
              stats.groups.map((g, gi) => {
                // The headline three are already shown above.
                const items = gi === 0 ? g.items.filter((i) => !/^(minutes played|goals|assists)$/i.test(i.label)) : g.items;
                if (!items.length) return null;
                return (
                  <View key={g.title + gi} style={styles.group}>
                    <Text style={styles.groupTitle}>{g.title}</Text>
                    {items.map((it, i) => {
                      const pct = pctOf(it);
                      return (
                        <View key={it.label + i} style={[styles.row, i === items.length - 1 && { borderBottomWidth: 0 }]}>
                          <Text style={styles.label} numberOfLines={1}>{it.label}</Text>
                          <View style={styles.valWrap}>
                            {pct != null ? (
                              <View style={[styles.bar, { backgroundColor: t.surface }]}>
                                <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: t.accent }]} />
                              </View>
                            ) : null}
                            <Text style={styles.val}>{fmt(it)}</Text>
                            {pct != null ? <Text style={styles.pct}>{`${pct}%`}</Text> : null}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                );
              })
            ) : (
              <Text style={styles.none}>Detailed stats aren't available for this match.</Text>
            )}
          </ScrollView>

          <Pressable onPress={onProfile} style={[styles.cta, { backgroundColor: t.accent }]}>
            <Text style={[styles.ctaTxt, { color: t.onAccent }]}>View full profile</Text>
            <MaterialCommunityIcons name="chevron-right" size={18} color={t.onAccent} />
          </Pressable>
        </>
      ) : null}
    </BottomSheet>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 14 },
  name: { color: t.text, fontSize: 19, lineHeight: 23, fontFamily: fonts.bold },
  teamRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  team: { color: t.sub, fontSize: 13, fontFamily: fonts.medium, flexShrink: 1 },
  shirt: { color: t.mute, fontSize: 13, fontFamily: fonts.rowMedium, fontVariant: ['tabular-nums'] },
  ratingCap: { color: t.mute, fontSize: 11, fontFamily: fonts.medium, letterSpacing: 0.3, textTransform: 'uppercase' },
  keyRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingVertical: 12, marginBottom: 6 },
  key: { flex: 1, alignItems: 'center', gap: 3 },
  keyDiv: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch' },
  keyVal: { color: t.text, fontSize: 18, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  keyCap: { color: t.mute, fontSize: 11, fontFamily: fonts.medium },
  group: { paddingTop: 14 },
  groupTitle: { color: t.text, fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  label: { flex: 1, color: t.sub, fontSize: 14, fontFamily: fonts.regular },
  valWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bar: { width: 54, height: 5, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  val: { color: t.text, fontSize: 14, fontFamily: fonts.bold, fontVariant: ['tabular-nums'], minWidth: 34, textAlign: 'right' },
  pct: { color: t.mute, fontSize: 12, fontFamily: fonts.rowMedium, fontVariant: ['tabular-nums'], width: 36, textAlign: 'right' },
  bdRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
  bdSign: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  bdTxt: { flex: 1, color: t.text, fontSize: 14, fontFamily: fonts.medium },
  none: { color: t.mute, fontSize: 14, fontFamily: fonts.regular, textAlign: 'center', paddingVertical: 24 },
  cta: { marginTop: 14, height: 48, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  ctaTxt: { fontSize: 15, fontFamily: fonts.semibold },
});
