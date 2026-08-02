import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BackButton, DecorCircles, FavStar, UnderlineTabs } from '../../components/detail';
import { Card, SectionLabel, Avatar, Pill, go } from '../../components/ui';
import MatchRow from '../../components/MatchRow';
import StandingsTable from '../../components/StandingsTable';
import { useStore, useTheme } from '../../store';
import { compView } from '../../data/logic';
import { liveTableFor } from '../../data/table';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';

const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'matches', label: 'Matches' }, { id: 'table', label: 'Table' }, { id: 'scorers', label: 'Top Scorers' }];

export default function CompetitionScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { favCompIds, toggleFavComp } = useStore();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [tab, setTab] = useState('overview');
  const [sub, setSub] = useState<'fixtures' | 'results'>('fixtures');
  const [liveTable, setLiveTable] = useState<{ rows: any[]; playing: number } | null>(null);
  const c = compView(String(id), favCompIds);
  const list = sub === 'fixtures' ? c.fixtures : c.results;

  useEffect(() => {
    let on = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const load = async () => {
      if (!c.fullTable.length) {
        if (on) setLiveTable(null);
        return;
      }
      const projected = await liveTableFor(c.fullTable, c.name, c.country);
      if (on) setLiveTable(projected);
    };
    void load();
    timer = setInterval(() => { void load(); }, 1_000);
    return () => { on = false; if (timer) clearInterval(timer); };
  }, [id, c.name, c.country]);

  const tableRows = liveTable?.rows ?? c.fullTable;
  const tablePlaying = liveTable?.playing ?? 0;

  return (
    <View style={styles.root}>
      <LinearGradient colors={c.shade} locations={[0, 0.6, 1]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 10, paddingHorizontal: 16, paddingBottom: 22 }}>
        <DecorCircles />
        <View style={styles.topRow}>
          <BackButton />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{c.name}</Text>
            <Text style={styles.sub}>{c.country} · Season 25/26</Text>
          </View>
          <FavStar faved={c.faved} onPress={() => toggleFavComp(String(id))} size={24} />
        </View>
      </LinearGradient>

      <UnderlineTabs tabs={TABS} active={tab} onSelect={setTab} />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        {tab === 'overview' ? (
          <View style={{ gap: 16 }}>
            <View>
              <SectionLabel style={{ marginBottom: 8 }}>Next match</SectionLabel>
              {c.nextMatch ? (
                <Pressable onPress={() => go(c.nextMatch!.nav)}>
                  <Card style={styles.nextCard}>
                    <Text style={styles.nextTeam}>{c.nextMatch.homeName}</Text>
                    <Text style={styles.nextTime}>{c.nextMatch.time}</Text>
                    <Text style={[styles.nextTeam, { textAlign: 'right' }]}>{c.nextMatch.awayName}</Text>
                  </Card>
                </Pressable>
              ) : null}
            </View>

            <View>
              <View style={styles.rowBetween}>
                <SectionLabel>Standings</SectionLabel>
                <Pressable onPress={() => setTab('table')}><Text style={styles.link}>Full table →</Text></Pressable>
              </View>
              <Card style={{ paddingHorizontal: 14, paddingVertical: 2 }}>
                {c.standingsTop.map((r) => (
                  <View key={r.pos} style={styles.stRow}>
                    <Text style={styles.stPos}>{r.pos}</Text>
                    <View style={[styles.stDot, { backgroundColor: r.color }]} />
                    <Text style={styles.stName}>{r.name}</Text>
                    <Text style={styles.stPts}>{r.pts}</Text>
                  </View>
                ))}
              </Card>
            </View>

            <View>
              <SectionLabel style={{ marginBottom: 8 }}>Top scorers</SectionLabel>
              <Card style={{ paddingHorizontal: 14, paddingVertical: 2 }}>
                {c.scorersTop.map((s, i) => (
                  <View key={i} style={styles.scRow}>
                    <Text style={styles.scName}>{s.name}</Text>
                    <Text style={styles.scTeam}>{s.team}</Text>
                    <Text style={styles.scGoals}>{s.goals}</Text>
                  </View>
                ))}
              </Card>
            </View>
          </View>
        ) : null}

        {tab === 'matches' ? (
          <View>
            <View style={styles.toggleRow}>
              <Pill active={sub === 'fixtures'} label="Fixtures" onPress={() => setSub('fixtures')} />
              <Pill active={sub === 'results'} label="Results" onPress={() => setSub('results')} />
            </View>
            {list.map((m, i) => (
              <Card key={i} style={{ marginBottom: 8 }}>
                <MatchRow {...m} last onPress={() => go(m.nav)} />
              </Card>
            ))}
          </View>
        ) : null}

        {tab === 'table' ? (
          <View style={{ gap: 10 }}>
            {tablePlaying ? (
              <View style={styles.liveTableNote}>
                <View style={[styles.liveDot, { backgroundColor: t.live }]} />
                <Text style={styles.liveTableTxt}>Live table · {tablePlaying} {tablePlaying === 1 ? 'match' : 'matches'} in play</Text>
              </View>
            ) : null}
            <StandingsTable rows={tableRows} pressable={false} />
          </View>
        ) : null}

        {tab === 'scorers' ? (
          <Card style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
            {c.scorersFull.map((s) => (
              <Pressable key={s.rank} style={styles.sfRow} onPress={() => go(s.nav)}>
                <Text style={styles.sfRank}>{s.rank}</Text>
                <Avatar size={28} color={s.color} label={s.short} fontSize={9.5} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.sfName}>{s.name}</Text>
                  <Text style={styles.sfTeam}>{s.team}</Text>
                </View>
                <Text style={styles.sfGoals}>{s.goals}</Text>
              </Pressable>
            ))}
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { color: '#fff', fontFamily: fonts.condBold, fontSize: 26, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 27 },
  sub: { color: 'rgba(255,255,255,0.6)', fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', fontFamily: fonts.medium },
  body: { padding: 14, paddingBottom: 28 },
  nextCard: { padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  nextTeam: { flex: 1, fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  nextTime: { fontFamily: fonts.condBold, fontSize: 16, color: t.accent },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  link: { fontSize: 12, color: t.accent, fontFamily: fonts.semibold },
  stRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.surface },
  stPos: { width: 14, fontFamily: fonts.condBold, fontSize: 14, color: t.mute },
  stDot: { width: 16, height: 16, borderRadius: 8 },
  stName: { flex: 1, fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  stPts: { fontFamily: fonts.condBold, fontSize: 16, color: t.text },
  scRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.surface },
  scName: { flex: 1, fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  scTeam: { fontSize: 11, color: t.mute, fontFamily: fonts.regular },
  scGoals: { fontFamily: fonts.condBold, fontSize: 16, color: t.accent },
  toggleRow: { flexDirection: 'row', gap: 6, marginBottom: 14 },
  sfRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: t.surface },
  sfRank: { width: 16, fontFamily: fonts.condBold, fontSize: 14, color: t.mute },
  sfName: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  sfTeam: { fontSize: 11, color: t.mute, fontFamily: fonts.regular },
  sfGoals: { fontFamily: fonts.condBold, fontSize: 20, color: t.accent },
  liveTableNote: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  liveDot: { width: 7, height: 7, borderRadius: 3.5 },
  liveTableTxt: { color: t.live, fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 0.6, textTransform: 'uppercase' },
});
