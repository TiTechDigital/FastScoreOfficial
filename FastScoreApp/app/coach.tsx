// A coach: who they are, the record at the current club, every job before it,
// the trophies won from the dugout and the playing career. From data/coach.ts.

import { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from '../components/Pressable';
import PageSkeleton from '../components/PageSkeleton';
import TeamLogo from '../components/TeamLogo';
import { BackButton } from '../components/detail';
import { Card, SectionLabel, BenchFace, Flag, go } from '../components/ui';
import { loadCoach, cachedCoach, type CoachView, type CoachSpell } from '../data/coach';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';
import { shortDate, clockText, monthYear } from '../data/status';

const LOGO = 'https://images.fotmob.com/image_resources/logo/teamlogo';
const W = '#21B866', D = '#8C99AC', L = '#E0393E';
const yr = (ms: number) => (ms ? String(new Date(ms).getFullYear()) : '');
const span = (from: number, to: number, current: boolean) => {
  const a = yr(from), b = current ? 'Present' : yr(to);
  return a && b ? (a === b ? a : `${a} – ${b}`) : a ? `Since ${a}` : b === 'Present' ? 'Current' : b;
};

export default function CoachScreen() {
  const insets = useSafeAreaInsets();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [c, setC] = useState<CoachView | null>(() => cachedCoach(String(id || '')) || null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let on = true;
    setFailed(false);
    loadCoach(String(id || ''))
      .then((x) => { if (!on) return; if (x) setC(x); else setFailed(true); })
      .catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [id, retry]);

  if (!c) return <PageSkeleton failed={failed} failedTitle={`Couldn't load ${name || 'this coach'}`} onRetry={() => setRetry((n) => n + 1)} />;

  const cur = c.current;
  const teamColor = c.team?.color || t.accent;

  const record = (s: { matches: number; wins: number; draws: number; losses: number }) => {
    if (!s.matches) return null;
    const pct = (n: number) => `${(n / s.matches) * 100}%` as const;
    return (
      <View style={styles.bar}>
        <View style={{ width: pct(s.wins), backgroundColor: W }} />
        <View style={{ width: pct(s.draws), backgroundColor: D }} />
        <View style={{ width: pct(s.losses), backgroundColor: L }} />
      </View>
    );
  };

  const spellRow = (s: CoachSpell, i: number, last: boolean) => (
    <Pressable key={s.teamId + i} style={[styles.row, last && { borderBottomWidth: 0 }]} onPress={() => go({ type: 'team', id: `fmb:${s.teamId}` })}>
      <TeamLogo source={s.crest ? { uri: s.crest } : undefined} name={s.team} color={s.color || t.accent} label={s.team.slice(0, 3).toUpperCase()} size={30} fontSize={9} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.rowTitle} numberOfLines={1}>{s.team}</Text>
        <Text style={styles.rowSub} numberOfLines={1}>
          {[span(s.from, s.to, s.current), s.matches ? `${s.matches} matches` : ''].filter(Boolean).join(' · ')}
        </Text>
      </View>
      {s.matches ? (
        <View style={{ alignItems: 'flex-end', gap: 3 }}>
          <View style={styles.wdl}>
            <Text style={[styles.wdlN, { color: W }]}>{`${s.wins}W`}</Text>
            <Text style={[styles.wdlN, { color: D }]}>{`${s.draws}D`}</Text>
            <Text style={[styles.wdlN, { color: L }]}>{`${s.losses}L`}</Text>
          </View>
          <Text style={styles.ppg}>{s.ppg.toFixed(2)} PPG</Text>
        </View>
      ) : null}
    </Pressable>
  );

  return (
    <View style={styles.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}>
        <LinearGradient colors={[t.headerA, t.headerB]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 10, paddingHorizontal: 16, paddingBottom: 20 }}>
          <BackButton />
          <View style={styles.idRow}>
            <BenchFace photo={c.photo} color={teamColor} size={78} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.eyebrow}>Coach</Text>
              <Text style={styles.name} numberOfLines={2}>{c.name}</Text>
              <View style={styles.metaRow}>
                {c.flag ? <Flag uri={c.flag} width={16} height={11} /> : null}
                <Text style={styles.meta} numberOfLines={1}>
                  {[c.country, c.age ? `${c.age} years` : ''].filter(Boolean).join('  ·  ')}
                </Text>
              </View>
            </View>
          </View>
          {c.team ? (
            <Pressable style={styles.teamChip} onPress={() => go({ type: 'team', id: `fmb:${c.team!.id}` })}>
              <TeamLogo source={{ uri: c.team.crest }} name={c.team.name} color={teamColor} label={c.team.name.slice(0, 3).toUpperCase()} size={22} fontSize={7} />
              <Text style={styles.teamChipTxt} numberOfLines={1}>{c.team.name}</Text>
              {c.since ? <Text style={styles.teamChipSub}>since {monthYear(new Date(c.since))}</Text> : null}
              <MaterialCommunityIcons name="chevron-right" size={16} color="rgba(255,255,255,0.7)" />
            </Pressable>
          ) : null}
        </LinearGradient>

        <View style={styles.body}>
          {cur && cur.matches ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 12 }}>{`At ${cur.team}`}</SectionLabel>
              <View style={styles.tiles}>
                {[
                  { v: String(cur.matches), l: 'Matches' },
                  { v: String(cur.wins), l: 'Wins', c: W },
                  { v: String(cur.draws), l: 'Draws', c: D },
                  { v: String(cur.losses), l: 'Losses', c: L },
                  { v: cur.ppg.toFixed(2), l: 'PPG' },
                ].map((x) => (
                  <View key={x.l} style={styles.tile}>
                    <Text style={[styles.tileVal, x.c ? { color: x.c } : null]}>{x.v}</Text>
                    <Text style={styles.tileLbl}>{x.l}</Text>
                  </View>
                ))}
              </View>
              {record(cur)}
              <Text style={styles.winPct}>{Math.round((cur.wins / cur.matches) * 100)}% wins</Text>
            </Card>
          ) : null}

          {c.next ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 12 }}>Next match</SectionLabel>
              <Pressable style={styles.next} onPress={() => go({ type: 'match', id: `fmb:${c.next!.id}` })}>
                <View style={styles.nextSide}>
                  <TeamLogo source={{ uri: `${LOGO}/${c.next.homeId}.png` }} name={c.next.home} color={t.accent} label={c.next.home.slice(0, 3).toUpperCase()} size={40} fontSize={11} />
                  <Text style={styles.nextName} numberOfLines={2}>{c.next.home}</Text>
                </View>
                <View style={styles.nextMid}>
                  <Text style={styles.nextTime}>{c.next.at ? clockText(new Date(c.next.at)) : '–'}</Text>
                  <Text style={styles.nextWhen}>{c.next.at ? shortDate(new Date(c.next.at)) : ''}</Text>
                  <Text style={styles.nextWhen} numberOfLines={1}>{c.next.league}</Text>
                </View>
                <View style={styles.nextSide}>
                  <TeamLogo source={{ uri: `${LOGO}/${c.next.awayId}.png` }} name={c.next.away} color={t.accent} label={c.next.away.slice(0, 3).toUpperCase()} size={40} fontSize={11} />
                  <Text style={styles.nextName} numberOfLines={2}>{c.next.away}</Text>
                </View>
              </Pressable>
            </Card>
          ) : null}

          {c.totals.matches ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 12 }}>Career record</SectionLabel>
              <View style={styles.tiles}>
                {[
                  { v: String(c.totals.matches), l: 'Matches' },
                  { v: String(c.totals.wins), l: 'Wins', c: W },
                  { v: String(c.totals.draws), l: 'Draws', c: D },
                  { v: String(c.totals.losses), l: 'Losses', c: L },
                  { v: c.totals.ppg.toFixed(2), l: 'PPG' },
                ].map((x) => (
                  <View key={x.l} style={styles.tile}>
                    <Text style={[styles.tileVal, x.c ? { color: x.c } : null]}>{x.v}</Text>
                    <Text style={styles.tileLbl}>{x.l}</Text>
                  </View>
                ))}
              </View>
              {record(c.totals)}
            </Card>
          ) : null}

          {c.spells.length ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 4 }}>Managerial career</SectionLabel>
              {c.spells.map((s, i, a) => spellRow(s, i, i === a.length - 1))}
            </Card>
          ) : null}

          {c.trophies.length ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 4 }}>Trophies</SectionLabel>
              {c.trophies.map((tr, i, a) => (
                <View key={tr.competition + tr.teamId + i} style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}>
                  <View style={styles.trophy}><MaterialCommunityIcons name="trophy" size={17} color="#E3B341" /></View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{tr.competition}</Text>
                    <Text style={styles.rowSub} numberOfLines={2}>{`${tr.team} · ${tr.won.join(', ')}`}</Text>
                  </View>
                  <Text style={styles.trophyN}>{tr.won.length}×</Text>
                </View>
              ))}
            </Card>
          ) : null}

          {c.playing.length ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 4 }}>Playing career</SectionLabel>
              {c.playing.map((p, i, a) => (
                <Pressable key={p.teamId + i} style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go({ type: 'team', id: `fmb:${p.teamId}` })}>
                  <TeamLogo source={{ uri: `${LOGO}/${p.teamId}.png` }} name={p.team} color={t.accent} label={p.team.slice(0, 3).toUpperCase()} size={26} fontSize={8} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{p.team}</Text>
                    <Text style={styles.rowSub}>{span(p.from, p.to, false)}</Text>
                  </View>
                  {p.apps ? (
                    <View style={styles.wdl}>
                      <Text style={styles.playN}>{p.apps}</Text>
                      <Text style={styles.playL}>apps</Text>
                      <Text style={styles.playN}>{p.goals || 0}</Text>
                      <Text style={styles.playL}>goals</Text>
                    </View>
                  ) : null}
                </Pressable>
              ))}
            </Card>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 12 },
  eyebrow: { color: 'rgba(255,255,255,0.6)', fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 0.4, textTransform: 'uppercase' },
  name: { color: '#fff', fontSize: 22, lineHeight: 27, fontFamily: fonts.bold, letterSpacing: -0.3, marginTop: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  meta: { color: 'rgba(255,255,255,0.8)', fontSize: 13, fontFamily: fonts.medium, flexShrink: 1 },
  teamChip: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16, alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 20, paddingLeft: 6, paddingRight: 8, paddingVertical: 5, maxWidth: '100%' },
  teamChipTxt: { color: '#fff', fontSize: 14, fontFamily: fonts.semibold, flexShrink: 1 },
  teamChipSub: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontFamily: fonts.medium },
  body: { padding: 14, gap: 12 },
  card: { padding: 16 },
  tiles: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
  tile: { alignItems: 'center', flex: 1 },
  tileVal: { color: t.text, fontSize: 20, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  tileLbl: { color: t.mute, fontSize: 12, fontFamily: fonts.medium, marginTop: 2 },
  bar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: t.surface },
  winPct: { color: t.mute, fontSize: 12, fontFamily: fonts.medium, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  rowTitle: { color: t.text, fontSize: 15, fontFamily: fonts.semibold },
  rowSub: { color: t.mute, fontSize: 12, fontFamily: fonts.regular, marginTop: 2 },
  wdl: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  wdlN: { fontSize: 14, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], minWidth: 18, textAlign: 'right' },
  ppg: { color: t.mute, fontSize: 11, fontFamily: fonts.medium },
  playN: { color: t.text, fontSize: 14, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  playL: { color: t.mute, fontSize: 11, fontFamily: fonts.medium, marginRight: 4 },
  trophy: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(227,179,65,0.15)' },
  trophyN: { color: t.text, fontSize: 15, fontFamily: fonts.rowBold },
  next: { flexDirection: 'row', alignItems: 'flex-start' },
  nextSide: { flex: 1, alignItems: 'center', gap: 8 },
  nextName: { color: t.text, fontSize: 14, fontFamily: fonts.semibold, textAlign: 'center' },
  nextMid: { width: 100, alignItems: 'center', paddingTop: 4, gap: 3 },
  nextTime: { color: t.text, fontSize: 22, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  nextWhen: { color: t.mute, fontSize: 12, fontFamily: fonts.medium },
});
