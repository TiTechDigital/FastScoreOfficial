import { useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackButton, DecorCircles } from './detail';
import { Card, SectionLabel } from './ui';
import TeamLogo from './TeamLogo';
import { getSdbMatch } from '../data/adapt';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

// Real match page from the cached /live event (no extra API call).
export default function SdbMatch({ id }: { id: string }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const m = getSdbMatch(id);

  if (!m) {
    return (
      <View style={[styles.root, { alignItems: 'center', justifyContent: 'center' }]}>
        <View style={{ position: 'absolute', top: insets.top + 6, left: 16 }}><BackButton /></View>
        <Text style={{ color: t.mute, fontFamily: fonts.regular, paddingHorizontal: 40, textAlign: 'center' }}>
          Open this match from the Live list to see details.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <DecorCircles />
        <View style={styles.compRow}>
          <BackButton />
          <View style={{ flex: 1 }}>
            <Text style={styles.compName}>{m.league}</Text>
            <Text style={styles.compMeta}>Live</Text>
          </View>
        </View>
        <View style={styles.scoreGrid}>
          <View style={styles.teamCol}>
            <TeamLogo source={m.homeLogo ? { uri: m.homeLogo } : undefined} color="#5B7290" label={m.homeShort} size={56} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{m.homeName}</Text>
          </View>
          <View style={styles.centerCol}>
            <View style={[styles.statusPill, { backgroundColor: m.live ? t.live : 'rgba(255,255,255,0.16)' }]}>
              <Text style={styles.statusTxt}>{m.label}</Text>
            </View>
            <Text style={styles.score}>{m.homeScore} : {m.awayScore}</Text>
          </View>
          <View style={styles.teamCol}>
            <TeamLogo source={m.awayLogo ? { uri: m.awayLogo } : undefined} color="#5B7290" label={m.awayShort} size={56} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{m.awayName}</Text>
          </View>
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 }}>
          <SectionLabel style={{ marginBottom: 8 }}>Match info</SectionLabel>
          <Row t={t} label="Competition" value={m.league} />
          <Row t={t} label="Status" value={m.live ? 'Live · ' + m.label : m.label} last />
        </Card>
        <Text style={styles.note}>Live score from Flashscore. Full stats & lineups coming from this source next.</Text>
      </ScrollView>
    </View>
  );
}

function Row({ t, label, value, last }: { t: Theme; label: string; value: string; last?: boolean }) {
  return (
    <View style={[{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.surface }, last && { borderBottomWidth: 0 }]}>
      <Text style={{ fontSize: 12.5, color: t.mute, fontFamily: fonts.regular }}>{label}</Text>
      <Text style={{ fontSize: 12.5, color: t.text, fontFamily: fonts.semibold, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  header: { paddingHorizontal: 16, paddingBottom: 14, backgroundColor: '#0B1626', overflow: 'hidden' },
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
  note: { color: t.mute, fontSize: 11.5, fontFamily: fonts.regular, textAlign: 'center', marginTop: 14, paddingHorizontal: 20 },
});
