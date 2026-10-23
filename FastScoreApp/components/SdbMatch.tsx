import { useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Pressable from './Pressable';
import { leagueNavForName } from '../data/league';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackButton } from './detail';
import { Card, SectionLabel, go } from './ui';
import TeamLogo from './TeamLogo';
import { getSdbMatch } from '../data/adapt';
import { rowTier, displayTeamName } from '../data/tier';
import { calledOff } from '../data/day';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

// Real match page from the cached /live event (no extra API call).
export default function SdbMatch({ id }: { id: string }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const m = getSdbMatch(id);

  // Postponed / abandoned / suspended, named the same way the list and the ESPN
  // screen name it. See calledOff() in data/day.ts.
  const off = calledOff(m?.label || '');
  const offScoreless = !!off && !(Number(m?.homeScore) > 0 || Number(m?.awayScore) > 0);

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
        <View style={styles.compRow}>
          <BackButton />
          {/* The competition opens its own page, the same way it does on the
              other match screens. */}
          <Pressable style={{ flex: 1 }} disabled={!m.league} onPress={() => go(leagueNavForName(m.league))}>
            <Text style={styles.compName}>{m.league}</Text>
            <Text style={styles.compMeta}>Live</Text>
          </Pressable>
        </View>
        <View style={styles.scoreGrid}>
          <View style={styles.teamCol}>
            <TeamLogo source={m.homeLogo ? { uri: m.homeLogo } : undefined} name={m.homeName} color="#5B7290" label={m.homeShort} size={56} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{displayTeamName(m.homeName, rowTier(m.homeName, m.league))}</Text>
          </View>
          <View style={styles.centerCol}>
            <View style={[styles.statusPill, { backgroundColor: m.live ? t.live : off ? (off.final ? t.red : t.amber) : 'rgba(255,255,255,0.16)' }]}>
              <Text style={styles.statusTxt}>{off ? off.label.toUpperCase() : m.label}</Text>
            </View>
            <Text style={styles.score} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{offScoreless ? '–  –' : `${m.homeScore} - ${m.awayScore}`}</Text>
            {off ? (
              <Text style={styles.offNote}>
                {off.final
                  ? (offScoreless ? 'This match was not played' : `Abandoned at ${m.homeScore}-${m.awayScore}`)
                  : 'Play is expected to resume'}
              </Text>
            ) : null}
          </View>
          <View style={styles.teamCol}>
            <TeamLogo source={m.awayLogo ? { uri: m.awayLogo } : undefined} name={m.awayName} color="#5B7290" label={m.awayShort} size={56} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{displayTeamName(m.awayName, rowTier(m.awayName, m.league))}</Text>
          </View>
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 }}>
          <SectionLabel style={{ marginBottom: 8 }}>Match info</SectionLabel>
          <Row t={t} label="Competition" value={m.league} />
          <Row t={t} label="Status" value={m.live ? 'Live · ' + m.label : m.label} last />
        </Card>
      </ScrollView>
    </View>
  );
}

function Row({ t, label, value, last }: { t: Theme; label: string; value: string; last?: boolean }) {
  return (
    <View style={[{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface }, last && { borderBottomWidth: 0 }]}>
      <Text style={{ fontSize: 13, color: t.mute, fontFamily: fonts.regular }}>{label}</Text>
      <Text style={{ fontSize: 13, color: t.text, fontFamily: fonts.semibold, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  header: { paddingHorizontal: 16, paddingBottom: 14, backgroundColor: '#0B1626', overflow: 'hidden' },
  compRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 18 },
  compName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  compMeta: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontFamily: fonts.medium, marginTop: 1 },
  scoreGrid: { flexDirection: 'row', alignItems: 'center' },
  teamCol: { flex: 1, alignItems: 'center', gap: 9 },
  // Matches the EspnMatch header: the two clubs are the subject of this screen
  // and were set under the caption text on it.
  teamName: { color: '#fff', fontSize: 15, fontFamily: fonts.semibold, textAlign: 'center', lineHeight: 18 },
  centerCol: { alignItems: 'center', gap: 8, minWidth: 116, flexShrink: 0 },
  statusPill: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 20 },
  statusTxt: { color: '#fff', fontSize: 11, fontFamily: fonts.bold, letterSpacing: 0.6 },
  offNote: { color: 'rgba(255,255,255,0.82)', fontSize: 12, fontFamily: fonts.semibold, letterSpacing: 0.2, marginTop: 3, textAlign: 'center' },
  score: { color: '#fff', fontFamily: fonts.rowBold, fontSize: 40, lineHeight: 47, letterSpacing: -0.5, fontVariant: ['tabular-nums'], includeFontPadding: false },
  body: { padding: 14, paddingBottom: 28 },
  note: { color: t.mute, fontSize: 12, fontFamily: fonts.regular, textAlign: 'center', marginTop: 14, paddingHorizontal: 20 },
});
