import { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackButton, DecorCircles, UnderlineTabs } from './detail';
import { Card, SectionLabel, StatBars } from './ui';
import TeamLogo from './TeamLogo';
import Timeline from './Timeline';
import { apiGet, ep } from '../data/api';
import { useApi } from '../data/useApi';
import { teamColor, teamShort, statusOf, timelineFromIncidents, statGroupsFromApi } from '../data/adapt';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

// Real match detail (SofaScore-backed): header + summary timeline + stats.
export default function ApiMatch({ id }: { id: number | string }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [tab, setTab] = useState('summary');

  const { data, loading, error } = useApi(async () => {
    const [ev, inc, st] = await Promise.all([
      apiGet<any>(ep.event(id)),
      apiGet<any>(ep.incidents(id)).catch(() => ({ incidents: [] })),
      apiGet<any>(ep.statistics(id)).catch(() => ({ statistics: [] })),
    ]);
    return { event: ev.event, incidents: inc.incidents || [], stats: st };
  }, [id]);

  if (loading && !data) {
    return <View style={[styles.root, styles.center]}><ActivityIndicator color={t.accent} /></View>;
  }
  if (error || !data?.event) {
    return (
      <View style={[styles.root, styles.center]}>
        <View style={[styles.backFloat, { top: insets.top + 6 }]}><BackButton /></View>
        <Text style={{ color: t.mute, fontFamily: fonts.regular }}>Couldn't load this match.</Text>
      </View>
    );
  }

  const e = data.event;
  const home = e.homeTeam, away = e.awayTeam;
  const hc = teamColor(home), ac = teamColor(away);
  const s = statusOf(e);
  const comp = e.tournament?.name || '';
  const country = e.tournament?.category?.name || '';
  const round = e.roundInfo?.round ? `Round ${e.roundInfo.round}` : (e.status?.description || '');
  const timeline = timelineFromIncidents(data.incidents, hc, ac);
  const statGroups = statGroupsFromApi(data.stats);
  const poss = statGroups[0]?.rows.find((r) => /possession/i.test(r.label));
  const possHome = poss ? poss.homePct : 50, possAway = poss ? poss.awayPct : 50;

  const tabs = [{ id: 'summary', label: 'Summary' }, { id: 'stats', label: 'Stats' }];

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={StyleSheet.absoluteFill}>
          <View style={{ flex: 1, backgroundColor: '#0B1626' }} />
        </View>
        <DecorCircles />
        <View style={styles.compRow}>
          <BackButton />
          <View style={{ flex: 1 }}>
            <Text style={styles.compName}>{comp}</Text>
            <Text style={styles.compMeta}>{country}{round ? ' · ' + round : ''}</Text>
          </View>
        </View>
        <View style={styles.scoreGrid}>
          <View style={styles.teamCol}>
            <TeamLogo id={home.id} color={hc} label={teamShort(home)} size={54} fontSize={13} ring />
            <Text style={styles.teamName} numberOfLines={2}>{home.name}</Text>
          </View>
          <View style={styles.centerCol}>
            <View style={[styles.statusPill, { backgroundColor: s.live ? t.live : 'rgba(255,255,255,0.16)' }]}>
              <Text style={styles.statusTxt}>{s.live ? (e.status?.description || 'LIVE') : s.status === 'FT' ? 'FULL TIME' : s.label}</Text>
            </View>
            <Text style={styles.score}>{s.status === 'SCHED' ? '–  –' : `${e.homeScore?.current ?? 0} : ${e.awayScore?.current ?? 0}`}</Text>
          </View>
          <View style={styles.teamCol}>
            <TeamLogo id={away.id} color={ac} label={teamShort(away)} size={54} fontSize={13} ring />
            <Text style={styles.teamName} numberOfLines={2}>{away.name}</Text>
          </View>
        </View>
      </View>

      <UnderlineTabs tabs={tabs} active={tab} onSelect={setTab} />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        {tab === 'summary' ? (
          timeline.length ? (
            <Card style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 6 }}>
              <SectionLabel style={{ marginBottom: 6 }}>Key moments</SectionLabel>
              <Timeline rows={timeline} />
            </Card>
          ) : <Text style={styles.none}>No key moments yet.</Text>
        ) : null}

        {tab === 'stats' ? (
          statGroups.length ? (
            <View style={{ gap: 12 }}>
              <Card style={styles.possCard}>
                <View style={{ alignItems: 'center' }}>
                  <Text style={[styles.possBig, { color: hc }]}>{possHome}%</Text>
                  <Text style={styles.possShort}>{teamShort(home)}</Text>
                </View>
                <View style={{ alignItems: 'center' }}>
                  <Text style={styles.possLabel}>Possession</Text>
                  <View style={styles.possBar}>
                    <View style={{ height: '100%', backgroundColor: hc, width: `${possHome}%` }} />
                    <View style={{ height: '100%', backgroundColor: ac, width: `${possAway}%` }} />
                  </View>
                </View>
                <View style={{ alignItems: 'center' }}>
                  <Text style={[styles.possBig, { color: ac }]}>{possAway}%</Text>
                  <Text style={styles.possShort}>{teamShort(away)}</Text>
                </View>
              </Card>
              {statGroups.map((g, gi) => (
                <Card key={gi} style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 }}>
                  <SectionLabel style={{ marginBottom: 12 }}>{g.title}</SectionLabel>
                  <View style={{ gap: 13 }}>
                    {g.rows.map((row, ri) => (
                      <View key={ri}>
                        <View style={styles.statTop}>
                          <Text style={styles.statVal}>{row.homeVal}</Text>
                          <Text style={styles.statLabel}>{row.label}</Text>
                          <Text style={styles.statVal}>{row.awayVal}</Text>
                        </View>
                        <StatBars homePct={row.homePct} awayPct={row.awayPct} homeColor={hc} awayColor={ac} />
                      </View>
                    ))}
                  </View>
                </Card>
              ))}
            </View>
          ) : <Text style={styles.none}>No stats available.</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
  backFloat: { position: 'absolute', left: 16 },
  header: { paddingHorizontal: 16, paddingBottom: 12, backgroundColor: '#0B1626', overflow: 'hidden' },
  compRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 18 },
  compName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  compMeta: { color: 'rgba(255,255,255,0.55)', fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase', fontFamily: fonts.medium },
  scoreGrid: { flexDirection: 'row', alignItems: 'center' },
  teamCol: { flex: 1, alignItems: 'center', gap: 9 },
  teamName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold, textAlign: 'center', lineHeight: 16 },
  centerCol: { alignItems: 'center', gap: 8, minWidth: 116 },
  statusPill: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 20 },
  statusTxt: { color: '#fff', fontSize: 11, fontFamily: fonts.bold, letterSpacing: 0.6 },
  score: { color: '#fff', fontFamily: fonts.condBold, fontSize: 46, lineHeight: 46, letterSpacing: 1 },
  body: { padding: 14, paddingBottom: 28 },
  none: { textAlign: 'center', color: t.mute, fontSize: 13, paddingVertical: 40, fontFamily: fonts.regular },
  possCard: { padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  possBig: { fontFamily: fonts.condBold, fontSize: 30, lineHeight: 31 },
  possShort: { fontSize: 10.5, color: t.mute, letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: fonts.medium },
  possLabel: { fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 1.1, textTransform: 'uppercase', color: t.mute, marginBottom: 8 },
  possBar: { width: 110, height: 8, borderRadius: 4, backgroundColor: t.surface, overflow: 'hidden', flexDirection: 'row' },
  statTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5 },
  statVal: { fontFamily: fonts.condBold, fontSize: 17, color: t.text },
  statLabel: { fontSize: 12, color: t.sub, fontFamily: fonts.medium },
});
