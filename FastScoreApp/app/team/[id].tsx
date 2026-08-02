import { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BackButton, DecorCircles, FavStar, UnderlineTabs } from '../../components/detail';
import { Card, SectionLabel, Avatar, FormBadge, RatingChip, go } from '../../components/ui';
import { ChevronRight } from '../../components/icons';
import StatCards from '../../components/StatCards';
import StandingsTable from '../../components/StandingsTable';
import { useStore, useTheme } from '../../store';
import { teamProfile } from '../../data/logic';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';

// #RRGGBB → rgba(r,g,b,a)
function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

const TABS = [{ id: 'results', label: 'Results' }, { id: 'fixtures', label: 'Fixtures' }, { id: 'standings', label: 'Standings' }, { id: 'squad', label: 'Squad' }, { id: 'transfers', label: 'Transfers' }];

export default function TeamScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { favTeamIds, toggleFavTeam } = useStore();
  const th = useTheme();
  const styles = useMemo(() => makeStyles(th), [th]);
  const [tab, setTab] = useState('results');
  const t = teamProfile(String(id), favTeamIds);

  return (
    <View style={styles.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 28 }}>
        <View style={{ paddingTop: insets.top + 10, paddingHorizontal: 16, paddingBottom: 20, backgroundColor: '#0B1626', overflow: 'hidden' }}>
          <LinearGradient colors={[hexA(t.color, 0.92), hexA(t.color, 0.14)]} start={{ x: 0.1, y: 0 }} end={{ x: 0.95, y: 1 }} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(11,22,38,0.30)' }]} />
          <DecorCircles />
          <View style={styles.topRow}>
            <BackButton />
            <Text style={styles.eyebrow}>Team profile</Text>
            <FavStar faved={t.faved} onPress={() => toggleFavTeam(String(id))} />
          </View>
          <View style={styles.idRow}>
            <Avatar size={70} color={t.color} label={t.short} fontSize={17} ring />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{t.name}</Text>
              {t.compId ? (
                <Pressable onPress={() => go(t.compNav)}><Text style={styles.compLink}>{t.compName}</Text></Pressable>
              ) : <Text style={styles.compLink}>{t.compName}</Text>}
              <Text style={styles.coach}>Coach · {t.coach}</Text>
            </View>
          </View>
          <View style={styles.formRow}>
            <Text style={styles.formLabel}>Form</Text>
            {t.form.map((f: any, i: number) => <FormBadge key={i} letter={f.letter} color={f.color} />)}
          </View>
        </View>

        <View style={styles.body}>
          <StatCards cards={t.cards as any} />

          <Card style={styles.infoGrid}>
            <Info label="Country" value={String(t.country)} />
            <Info label="Founded" value={String(t.founded)} />
            <Info label="Stadium" value={String(t.venue)} />
            <Info label="Capacity" value={String(t.capacity)} />
          </Card>
        </View>

        <UnderlineTabs tabs={TABS} active={tab} onSelect={setTab} />

        <View style={[styles.body, { paddingTop: 14 }]}>
          {tab === 'results' ? (
            <Card style={styles.listCard}>
              <SectionLabel style={{ marginBottom: 8 }}>Last results</SectionLabel>
              {t.results.map((m: any, i: number) => (
                <Pressable key={i} style={[styles.resRow, i === t.results.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(m.nav)}>
                  <View style={[styles.resBadge, { backgroundColor: m.live ? th.live : m.resultColor }]}><Text style={styles.resBadgeTxt}>{m.result}</Text></View>
                  <Avatar size={26} color={m.oppColor} label={m.oppShort} fontSize={8} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.oppName} numberOfLines={1}>{m.oppName}</Text>
                    <Text style={styles.meta}>{m.comp} · {m.date}</Text>
                  </View>
                  <Text style={styles.scoreBig}>{m.score}</Text>
                </Pressable>
              ))}
            </Card>
          ) : null}

          {tab === 'fixtures' ? (
            <Card style={styles.listCard}>
              <SectionLabel style={{ marginBottom: 10 }}>Upcoming calendar</SectionLabel>
              {t.fixtures.map((m: any, i: number) => (
                <Pressable key={i} style={[styles.fixRow, i === t.fixtures.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(m.nav)}>
                  <View style={styles.calChip}>
                    <Text style={styles.calMon}>{m.cal.mon || '—'}</Text>
                    <Text style={styles.calDay}>{m.cal.day && m.cal.day !== 'today' ? m.cal.day : '•'}</Text>
                    <Text style={styles.calDow}>{m.cal.dow || 'TBD'}</Text>
                  </View>
                  <Avatar size={30} color={m.oppColor} label={m.oppShort} fontSize={9} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.fixTop}>
                      <View style={[styles.haBadge, { backgroundColor: m.isHome ? '#E7F0FF' : '#F1F4F9' }]}>
                        <Text style={[styles.haTxt, { color: m.isHome ? th.accent : th.mute }]}>{m.venueTag}</Text>
                      </View>
                      <Text style={styles.fixOpp} numberOfLines={1}>{m.oppName}</Text>
                    </View>
                    <Text style={styles.meta}>{m.comp}</Text>
                  </View>
                  <View style={styles.fixKickWrap}>
                    <Text style={styles.fixKick}>{m.kickoff}</Text>
                    <ChevronRight size={11} color="#C7D0DD" />
                  </View>
                </Pressable>
              ))}
            </Card>
          ) : null}

          {tab === 'standings' ? (
            t.hasStandings ? <StandingsTable rows={t.standings} /> : <Text style={styles.none}>No standings available.</Text>
          ) : null}

          {tab === 'squad' ? (
            <Card style={styles.listCard}>
              <View style={styles.squadHead}>
                <SectionLabel>Squad</SectionLabel>
                <Text style={styles.squadHint}>avg rating</Text>
              </View>
              {t.squadRows.map((p: any, i: number) => (
                <Pressable key={i} style={[styles.squadRow, i === t.squadRows.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(p.nav)}>
                  <Text style={styles.squadNum}>{p.num}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.oppName}>{p.name}</Text>
                    {p.pos ? <Text style={styles.meta}>{p.pos}</Text> : null}
                  </View>
                  <RatingChip value={p.rating} bg={p.ratingBg} fontSize={12} />
                </Pressable>
              ))}
            </Card>
          ) : null}

          {tab === 'transfers' ? (
            t.hasTransfers ? (
              <Card style={styles.listCard}>
                <SectionLabel style={{ marginBottom: 8 }}>Transfer activity</SectionLabel>
                {t.transfers.map((tr: any, i: number) => (
                  <Pressable key={i} style={[styles.trRow, i === t.transfers.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(tr.nav)}>
                    <View style={[styles.trDir, { backgroundColor: tr.dir === 'in' ? '#E7F5EC' : '#FBEAEA' }]}>
                      <Text style={[styles.trArrow, { color: tr.dir === 'in' ? th.green : th.red }]}>{tr.dir === 'in' ? '↓' : '↑'}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.oppName}>{tr.name}</Text>
                      <Text style={styles.meta}>{tr.dir === 'in' ? 'From ' : 'To '}{tr.club} · {tr.window}</Text>
                    </View>
                    <Text style={styles.trFee}>{tr.fee}</Text>
                  </Pressable>
                ))}
              </Card>
            ) : <Text style={styles.none}>No transfer activity.</Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  const th = useTheme();
  return (
    <View style={{ width: '50%', paddingRight: 8, marginBottom: 12 }}>
      <Text style={{ fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: th.mute, fontFamily: fonts.medium }}>{label}</Text>
      <Text style={{ fontSize: 13.5, fontFamily: fonts.semibold, color: th.text, marginTop: 1 }}>{value}</Text>
    </View>
  );
}

const makeStyles = (th: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: th.bg },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  eyebrow: { flex: 1, color: 'rgba(255,255,255,0.6)', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', fontFamily: fonts.medium },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { color: '#fff', fontFamily: fonts.condBold, fontSize: 30, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 31 },
  compLink: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, fontFamily: fonts.semibold, marginTop: 5, textDecorationLine: 'underline' },
  coach: { color: 'rgba(255,255,255,0.6)', fontSize: 11.5, marginTop: 3, fontFamily: fonts.regular },
  formRow: { flexDirection: 'row', gap: 5, marginTop: 16, alignItems: 'center' },
  formLabel: { color: 'rgba(255,255,255,0.5)', fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', marginRight: 4, fontFamily: fonts.medium },
  body: { padding: 14, gap: 12 },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 },
  infoLabel: { fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: th.mute, fontFamily: fonts.medium },
  infoValue: { fontSize: 13.5, fontFamily: fonts.semibold, color: th.text, marginTop: 1 },
  listCard: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  resRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: th.surface },
  resBadge: { minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  resBadgeTxt: { color: '#fff', fontSize: 10.5, fontFamily: fonts.bold },
  oppName: { fontSize: 12.5, fontFamily: fonts.semibold, color: th.text },
  meta: { fontSize: 10.5, color: th.mute, fontFamily: fonts.regular },
  scoreBig: { fontFamily: fonts.condBold, fontSize: 18, color: th.text },
  fixRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: th.surface },
  calChip: { width: 44, borderRadius: 10, backgroundColor: th.surface, paddingVertical: 6, alignItems: 'center' },
  calMon: { fontSize: 9, fontFamily: fonts.bold, letterSpacing: 0.6, textTransform: 'uppercase', color: th.accent },
  calDay: { fontFamily: fonts.condBold, fontSize: 20, color: th.text, lineHeight: 22 },
  calDow: { fontSize: 9, fontFamily: fonts.medium, letterSpacing: 0.4, textTransform: 'uppercase', color: th.mute },
  fixTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  haBadge: { width: 16, height: 16, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  haTxt: { fontSize: 9.5, fontFamily: fonts.bold },
  fixOpp: { flex: 1, fontSize: 13, fontFamily: fonts.semibold, color: th.text },
  fixKickWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  fixKick: { fontFamily: fonts.condBold, fontSize: 15, color: th.accent },
  trRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: th.surface },
  trDir: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  trArrow: { fontSize: 15, fontFamily: fonts.bold, lineHeight: 18 },
  trFee: { fontFamily: fonts.condBold, fontSize: 15, color: th.text },
  squadHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 },
  squadHint: { fontSize: 10, color: '#A7B2C2', fontFamily: fonts.regular },
  squadRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: th.surface },
  squadNum: { width: 22, textAlign: 'center', fontFamily: fonts.condBold, fontSize: 15, color: th.mute },
  none: { textAlign: 'center', color: th.mute, fontSize: 13, paddingVertical: 30, fontFamily: fonts.regular },
});
