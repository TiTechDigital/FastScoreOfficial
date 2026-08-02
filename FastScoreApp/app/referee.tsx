import { useMemo } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BackButton, DecorCircles } from '../components/detail';
import { Card, SectionLabel, go } from '../components/ui';
import Stripe from '../components/Stripe';
import StatCards from '../components/StatCards';
import { refereeProfile } from '../data/logic';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

export default function RefereeScreen() {
  const insets = useSafeAreaInsets();
  const { name } = useLocalSearchParams<{ name: string }>();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const r = refereeProfile(String(name));

  return (
    <View style={styles.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 28 }}>
        <LinearGradient colors={[t.headerA, t.headerB]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 10, paddingHorizontal: 16, paddingBottom: 22 }}>
          <DecorCircles />
          <View style={styles.topRow}>
            <BackButton />
            <Text style={styles.eyebrow}>Match official</Text>
          </View>
          <View style={styles.idRow}>
            <View style={styles.photo}><Stripe a="rgba(255,255,255,0.18)" b="rgba(255,255,255,0.08)" step={12} label="photo" labelColor="rgba(255,255,255,0.7)" /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{r.name}</Text>
              <Text style={styles.sub}>{r.country} · Referee since {r.since}</Text>
              <View style={styles.levelPill}><Text style={styles.levelTxt}>{r.level}</Text></View>
            </View>
          </View>
        </LinearGradient>

        <View style={styles.body}>
          <StatCards cards={[
            { label: 'Matches', value: r.matches, color: t.text },
            { label: 'Yellow', value: r.yellow, color: '#D9A400' },
            { label: 'Red', value: r.red, color: '#E0483E' },
            { label: 'Pens', value: r.pens, color: '#1450C4' },
          ]} />

          <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 }}>
            <SectionLabel style={{ marginBottom: 4 }}>Officiating crew</SectionLabel>
            {r.crew.map((c: any, i: number) => (
              <View key={i} style={styles.crewRow}>
                <Text style={styles.crewRole}>{c.role}</Text>
                <Text style={styles.crewPerson}>{c.person}</Text>
              </View>
            ))}
            <View style={[styles.crewRow, { borderBottomWidth: 0 }]}>
              <Text style={styles.crewRole}>Cards per match</Text>
              <Text style={styles.crewAvg}>{r.avg}</Text>
            </View>
          </Card>

          <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
            <SectionLabel style={{ marginBottom: 6 }}>Recently officiated</SectionLabel>
            {r.officiated.map((o: any, i: number) => (
              <Pressable key={i} style={[styles.offRow, i === r.officiated.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(o.nav)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.offTitle}>{o.title}</Text>
                  <Text style={styles.meta}>{o.comp}</Text>
                </View>
                <Text style={styles.scoreBig}>{o.score}</Text>
              </Pressable>
            ))}
          </Card>
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  eyebrow: { flex: 1, color: 'rgba(255,255,255,0.6)', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', fontFamily: fonts.medium },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  photo: { width: 64, height: 64, borderRadius: 32, overflow: 'hidden' },
  name: { color: '#fff', fontFamily: fonts.condBold, fontSize: 28, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 29 },
  sub: { color: 'rgba(255,255,255,0.65)', fontSize: 12, marginTop: 2, fontFamily: fonts.regular },
  levelPill: { alignSelf: 'flex-start', marginTop: 7, backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 20 },
  levelTxt: { color: '#fff', fontSize: 10.5, fontFamily: fonts.semibold, letterSpacing: 0.4 },
  body: { padding: 14, gap: 12 },
  crewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.surface },
  crewRole: { fontSize: 11.5, color: t.mute, fontFamily: fonts.regular },
  crewPerson: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  crewAvg: { fontFamily: fonts.condBold, fontSize: 17, color: t.text },
  offRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: t.surface },
  offTitle: { fontSize: 12.5, fontFamily: fonts.semibold, color: t.text },
  meta: { fontSize: 10.5, color: t.mute, fontFamily: fonts.regular },
  scoreBig: { fontFamily: fonts.condBold, fontSize: 16, color: t.text },
});
