// A referee: who they are, this season's numbers in their league set against
// the league average, and the matches they took charge of. From data/referee.ts
// — it replaces a screen that drew a made-up official from data/logic.ts.

import { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from '../components/Pressable';
import PageSkeleton from '../components/PageSkeleton';
import TeamLogo from '../components/TeamLogo';
import { BackButton } from '../components/detail';
import { Card, SectionLabel, BenchFace, Flag, go } from '../components/ui';
import { loadReferee, refereeHasInfo, refereeSeason, type RefereeView, type Season } from '../data/referee';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

const LOGO = 'https://images.fotmob.com/image_resources/logo/teamlogo';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const YELLOW = '#F2C200', RED = '#E0393E';
// Tile captions short enough to sit whole under the number in a quarter width.
const SHORT: Record<string, string> = { matches: 'Matches', yellowCards: 'Yellows/game', redCards: 'Reds', penalties: 'Penalties' };

export default function RefereeScreen() {
  const insets = useSafeAreaInsets();
  const p = useLocalSearchParams<{ name: string; matchId?: string; home?: string; away?: string; at?: string }>();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [r, setR] = useState<RefereeView | null>(null);
  const [failed, setFailed] = useState<'' | 'none' | 'down'>('');
  const [retry, setRetry] = useState(0);
  const [season, setSeason] = useState<Season | null>(null);
  const [prog, setProg] = useState<[number, number]>([0, 0]);

  useEffect(() => {
    let on = true;
    setFailed('');
    loadReferee({ name: String(p.name || ''), matchId: p.matchId, home: p.home, away: p.away, at: Number(p.at) || 0 })
      .then((x) => { if (!on) return; if (refereeHasInfo(x)) setR(x); else setFailed('none'); })
      .catch(() => { if (on) setFailed('down'); });
    return () => { on = false; };
  }, [p.name, p.matchId, retry]);

  // The profile shows at once; this season is read from the league after.
  useEffect(() => {
    if (!r?.id || !r.leagueId) return;
    let on = true;
    setSeason(null);
    setProg([0, 0]);
    refereeSeason(r.id, r.leagueId, (a, b) => { if (on) setProg([a, b]); })
      .then((x) => { if (on) setSeason(x); });
    return () => { on = false; };
  }, [r?.id, r?.leagueId]);

  if (!r) return <PageSkeleton name={p.name ? String(p.name) : undefined} failed={!!failed} failedTitle={failed === 'down' ? 'Unable to load this referee' : 'No details for this referee'} empty={failed === 'down' ? undefined : { icon: 'whistle-outline', sub: 'Stats appear once this referee has matches on record.' }} onRetry={() => setRetry((n) => n + 1)} />;

  const reading = !!(r.id && r.leagueId) && !season;
  const thisSeason = !!season?.stats.length;
  const stats = thisSeason ? season!.stats : reading ? [] : r.stats;
  const matches = season?.matches || [];
  const top = stats.filter((s) => ['matches', 'yellowCards', 'redCards', 'penalties'].includes(s.key));
  const compared = stats.filter((s) => s.avg != null);
  const pct = prog[1] ? prog[0] / prog[1] : 0;

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}>
        <View style={{ paddingTop: insets.top + 4, paddingHorizontal: 16, paddingBottom: 18, backgroundColor: t.header }}>
          <BackButton />
          <View style={styles.idRow}>
            <View style={styles.faceWrap}>
              {r.photo || r.photoAlt ? (
                <BenchFace photo={r.photo} photoAlt={r.photoAlt} color="#2A3B55" size={74} />
              ) : (
                <View style={styles.whistle}><MaterialCommunityIcons name="whistle" size={34} color="#fff" /></View>
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name} numberOfLines={2}>{r.name}</Text>
              <View style={styles.metaRow}>
                {r.flag ? <Flag uri={r.flag} width={16} height={11} /> : null}
                <Text style={styles.meta} numberOfLines={1}>
                  {['Referee', r.country, r.born ? `${new Date().getFullYear() - r.born} yrs` : ''].filter(Boolean).join('  ·  ')}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.body}>
          {reading ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 12 }}>{[r.league, 'This season'].filter(Boolean).join(' · ')}</SectionLabel>
              <View style={styles.tiles}>
                {[0, 1, 2, 3].map((i) => (
                  <View key={i} style={styles.tile}>
                    <View style={[styles.ghost, { width: 16, height: 16, borderRadius: 4 }]} />
                    <View style={[styles.ghost, { width: 30, height: 20, marginTop: 2 }]} />
                    <View style={[styles.ghost, { width: 46, height: 10 }]} />
                  </View>
                ))}
              </View>
              <View style={[styles.track, { height: 4, marginTop: 16 }]}>
                <View style={[styles.fill, { width: `${Math.max(3, pct * 100)}%`, backgroundColor: t.accent }]} />
              </View>
              <Text style={styles.cmpSub}>
                {prog[1] ? `Loading this season · ${prog[0]} of ${prog[1]} matches` : 'Loading this season'}
              </Text>
            </Card>
          ) : null}

          {top.length ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 12 }}>{[r.league, thisSeason ? 'This season' : 'Overall'].filter(Boolean).join(' · ')}</SectionLabel>
              <View style={styles.tiles}>
                {top.map((s) => (
                  <View key={s.key} style={styles.tile}>
                    {s.key === 'yellowCards' || s.key === 'redCards' ? (
                      <View style={[styles.card16, { backgroundColor: s.key === 'yellowCards' ? YELLOW : RED }]} />
                    ) : (
                      <MaterialCommunityIcons name={s.key === 'matches' ? 'whistle-outline' : 'soccer'} size={16} color={t.mute} />
                    )}
                    <Text style={styles.tileVal}>{s.value}</Text>
                    <Text style={styles.tileLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{SHORT[s.key] || s.label}</Text>
                  </View>
                ))}
              </View>
            </Card>
          ) : null}

          {compared.length ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 4 }}>Compared with league average</SectionLabel>
              {compared.map((s, i) => (
                <View key={s.key} style={[styles.cmp, i === compared.length - 1 && { borderBottomWidth: 0 }]}>
                  <View style={styles.cmpHead}>
                    <Text style={styles.cmpLbl}>{s.label}</Text>
                    <Text style={styles.cmpVal}>{s.value}</Text>
                  </View>
                  <View style={styles.track}>
                    <View style={[styles.fill, { width: `${Math.max(4, Math.min(100, s.fill || 0))}%`, backgroundColor: t.accent }]} />
                    <View style={styles.mid} />
                  </View>
                  <Text style={styles.cmpSub}>{s.above == null ? `In line with the league average of ${s.avg}` : `${s.above ? 'Above' : 'Below'} the league average of ${s.avg}`}</Text>
                </View>
              ))}
            </Card>
          ) : null}

          {!reading && !stats.length && !matches.length ? (
            <Text style={styles.none}>Match stats for this referee aren't available right now.</Text>
          ) : null}

          {matches.length ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 4 }}>Matches this season</SectionLabel>
              {matches.map((m, i) => {
                const d = m.at ? new Date(m.at) : null;
                return (
                  <Pressable key={m.id} style={[styles.row, i === matches.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go({ type: 'match', id: `fmb:${m.id}` })}>
                    <View style={styles.mDate}>
                      <Text style={styles.mDay}>{d ? d.getDate() : '–'}</Text>
                      <Text style={styles.mMon}>{d ? MON[d.getMonth()] : ''}</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                      {[[m.home, m.homeId], [m.away, m.awayId]].map(([n, id]) => (
                        <View key={id + n} style={styles.teamLine}>
                          <TeamLogo source={{ uri: `${LOGO}/${id}.png` }} name={n} color={t.accent} label={n.slice(0, 3).toUpperCase()} size={18} fontSize={6} />
                          <Text style={styles.teamTxt} numberOfLines={1}>{n}</Text>
                        </View>
                      ))}
                    </View>
                    <View style={styles.cardsCol}>
                      <View style={styles.cardCount}><View style={[styles.cardIcon, { backgroundColor: YELLOW }]} /><Text style={styles.cardN}>{m.yellow}</Text></View>
                      {m.red ? <View style={styles.cardCount}><View style={[styles.cardIcon, { backgroundColor: RED }]} /><Text style={styles.cardN}>{m.red}</Text></View> : null}
                    </View>
                    <Text style={styles.score}>{m.score.replace(/\s*-\s*/, '–')}</Text>
                  </Pressable>
                );
              })}
            </Card>
          ) : null}
        </View>
      </ScrollView>
      {/* The header scrolls away; the strip behind the clock stays. */}
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: t.header }} />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  none: { color: t.mute, fontSize: 14, lineHeight: 20, fontFamily: fonts.regular, textAlign: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  root: { flex: 1, backgroundColor: t.bg },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 12 },
  faceWrap: { width: 74, height: 74 },
  whistle: { width: 74, height: 74, borderRadius: 37, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  name: { color: '#fff', fontSize: 22, lineHeight: 27, fontFamily: fonts.bold, letterSpacing: -0.3, marginTop: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  meta: { color: 'rgba(255,255,255,0.8)', fontSize: 13, fontFamily: fonts.medium, flexShrink: 1 },
  body: { padding: 14, gap: 12 },
  card: { padding: 16 },
  tiles: { flexDirection: 'row' },
  tile: { flex: 1, alignItems: 'center', gap: 4 },
  card16: { width: 11, height: 15, borderRadius: 2 },
  tileVal: { color: t.text, fontSize: 20, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  ghost: { backgroundColor: t.surface, borderRadius: 5 },
  tileLbl: { color: t.mute, fontSize: 11, fontFamily: fonts.medium },
  cmp: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  cmpHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  cmpLbl: { color: t.text, fontSize: 14, fontFamily: fonts.semibold },
  cmpVal: { color: t.text, fontSize: 15, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  track: { height: 4, borderRadius: 2, backgroundColor: t.surface, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 2 },
  mid: { position: 'absolute', left: '50%', top: -2, bottom: -2, width: 2, backgroundColor: t.mute, opacity: 0.6 },
  cmpSub: { color: t.mute, fontSize: 12, fontFamily: fonts.medium, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  mDate: { width: 30, alignItems: 'center' },
  mDay: { color: t.text, fontSize: 16, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  mMon: { color: t.mute, fontSize: 10, fontFamily: fonts.medium },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  teamTxt: { color: t.text, fontSize: 14, fontFamily: fonts.medium, flexShrink: 1 },
  cardsCol: { gap: 4, alignItems: 'flex-start' },
  cardCount: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  cardIcon: { width: 8, height: 11, borderRadius: 1.5 },
  cardN: { color: t.text, fontSize: 12, fontFamily: fonts.semibold, fontVariant: ['tabular-nums'] },
  score: { color: t.text, fontSize: 15, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], minWidth: 36, textAlign: 'right' },
});
