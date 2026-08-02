import { useMemo } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BackButton } from '../components/detail';
import { Card, SectionLabel, go } from '../components/ui';
import Stripe from '../components/Stripe';
import { venueProfile } from '../data/logic';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

export default function VenueScreen() {
  const insets = useSafeAreaInsets();
  const { name } = useLocalSearchParams<{ name: string }>();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const v = venueProfile(String(name));

  return (
    <View style={styles.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 28 }}>
        <View style={styles.banner}>
          <Stripe a="#123B73" b="#154089" step={24} />
          <LinearGradient colors={['rgba(7,26,53,0.55)', 'rgba(7,26,53,0.15)', 'rgba(7,26,53,0.85)']} locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} />
          <View style={[styles.backAbs, { top: insets.top + 6 }]}><BackButton /></View>
          <Text style={[styles.photoTag, { top: insets.top + 12 }]}>stadium photo</Text>
          <View style={styles.bannerBottom}>
            <Text style={styles.eyebrow}>Stadium</Text>
            <Text style={styles.name}>{v.name}</Text>
            <Text style={styles.city}>{v.city} · Home of {v.tenants}</Text>
          </View>
        </View>

        <View style={styles.body}>
          <Card style={styles.factsGrid}>
            {v.facts.map((f: any, i: number) => (
              <View key={i} style={{ width: '50%', paddingRight: 8, marginBottom: 12 }}>
                <Text style={styles.factLabel}>{f.label}</Text>
                <Text style={styles.factValue}>{String(f.value)}</Text>
              </View>
            ))}
          </Card>

          <Card style={{ padding: 16 }}>
            <View style={styles.attHead}>
              <SectionLabel>Average attendance</SectionLabel>
              <Text style={styles.attBig}>{v.avg}</Text>
            </View>
            <View style={styles.attTrack}><View style={[styles.attFill, { width: `${v.fill}%` }]} /></View>
            <View style={styles.attFoot}>
              <Text style={styles.attFootTxt}>{v.fill}% of capacity</Text>
              <Text style={styles.attFootTxt}>Capacity {v.capacity}</Text>
            </View>
          </Card>

          <Card style={{ padding: 16 }}>
            <SectionLabel style={{ marginBottom: 10 }}>Getting there</SectionLabel>
            <View style={styles.getRow}>
              <Text style={styles.getLabel}>Transport</Text>
              <Text style={styles.getValue}>{v.transport}</Text>
            </View>
            <View style={[styles.getRow, { borderBottomWidth: 0 }]}>
              <Text style={styles.getLabel}>Address</Text>
              <Text style={styles.getValue}>{v.address}</Text>
            </View>
          </Card>

          <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
            <SectionLabel style={{ marginBottom: 6 }}>Matches at this venue</SectionLabel>
            {v.matches.map((m: any, i: number) => (
              <Pressable key={i} style={[styles.mRow, i === v.matches.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(m.nav)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.mTitle}>{m.title}</Text>
                  <Text style={styles.meta}>{m.comp}</Text>
                </View>
                <Text style={styles.scoreBig}>{m.score}</Text>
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
  banner: { height: 210, justifyContent: 'flex-end', overflow: 'hidden' },
  backAbs: { position: 'absolute', left: 16 },
  photoTag: { position: 'absolute', right: 16, color: 'rgba(255,255,255,0.55)', fontSize: 9, fontFamily: 'monospace' },
  bannerBottom: { padding: 16 },
  eyebrow: { color: 'rgba(255,255,255,0.6)', fontSize: 10.5, letterSpacing: 1, textTransform: 'uppercase', fontFamily: fonts.medium },
  name: { color: '#fff', fontFamily: fonts.condBold, fontSize: 32, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 33 },
  city: { color: 'rgba(255,255,255,0.7)', fontSize: 12.5, marginTop: 2, fontFamily: fonts.regular },
  body: { padding: 14, gap: 12 },
  factsGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 },
  factLabel: { fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: t.mute, fontFamily: fonts.medium },
  factValue: { fontSize: 13.5, fontFamily: fonts.semibold, color: t.text, marginTop: 1 },
  attHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 },
  attBig: { fontFamily: fonts.condBold, fontSize: 20, color: t.text },
  attTrack: { height: 8, borderRadius: 4, backgroundColor: t.surface, overflow: 'hidden' },
  attFill: { height: '100%', backgroundColor: t.accent },
  attFoot: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  attFootTxt: { fontSize: 10.5, color: t.mute, fontFamily: fonts.regular },
  getRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: t.surface },
  getLabel: { fontSize: 12.5, color: t.mute, fontFamily: fonts.regular },
  getValue: { fontSize: 12.5, fontFamily: fonts.semibold, color: t.text, textAlign: 'right', flexShrink: 1 },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: t.surface },
  mTitle: { fontSize: 12.5, fontFamily: fonts.semibold, color: t.text },
  meta: { fontSize: 10.5, color: t.mute, fontFamily: fonts.regular },
  scoreBig: { fontFamily: fonts.condBold, fontSize: 16, color: t.text },
});
