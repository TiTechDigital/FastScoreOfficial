// A stadium: its photo, the facts on it, the crowds it has drawn this season and
// the home matches played there. Built from data/venue.ts — FotMob for the ground
// and the club's matches, Wikipedia and Wikidata for the photo and the dates.

import { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Linking, Platform } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Rect, Line, Circle } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from '../components/Pressable';
import PageSkeleton from '../components/PageSkeleton';
import TeamLogo from '../components/TeamLogo';
import { BackButton } from '../components/detail';
import { Card, SectionLabel, go } from '../components/ui';
import { loadVenue, cachedVenue, venueHasInfo, type VenueView } from '../data/venue';
import { grouped } from '../data/team';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

const LOGO = 'https://images.fotmob.com/image_resources/logo/teamlogo';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// When a ground has no photo, this stands in for it: a stylised pitch in the
// app's header colour — halfway line, centre circle, mown stripes — with a stadium
// mark set into it, rather than a flat gradient. A designed empty state, so a
// missing photo still looks intentional instead of blank.
function StadiumBackdrop({ color }: { color: string }) {
  const chalk = 'rgba(255,255,255,0.12)';
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: color }]}>
      <Svg width="100%" height="100%" viewBox="0 0 100 70" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill}>
        {Array.from({ length: 7 }, (_, i) => (i % 2 ? null : <Rect key={i} x={0} y={i * 10} width={100} height={10} fill="rgba(255,255,255,0.03)" />))}
        <Line x1={0} y1={35} x2={100} y2={35} stroke={chalk} strokeWidth={0.5} />
        <Circle cx={50} cy={35} r={11} stroke={chalk} strokeWidth={0.5} fill="none" />
        <Circle cx={50} cy={35} r={0.9} fill={chalk} />
        <Rect x={32} y={-0.5} width={36} height={10} stroke={chalk} strokeWidth={0.5} fill="none" />
        <Rect x={32} y={60.5} width={36} height={10} stroke={chalk} strokeWidth={0.5} fill="none" />
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        <MaterialCommunityIcons name="stadium-variant" size={66} color="rgba(255,255,255,0.22)" />
      </View>
    </View>
  );
}

export default function VenueScreen() {
  const insets = useSafeAreaInsets();
  const { name, teamId } = useLocalSearchParams<{ name: string; teamId?: string }>();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [v, setV] = useState<VenueView | null>(() => cachedVenue(String(name || ''), String(teamId || '')) || null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pastHero, setPastHero] = useState(false);

  useEffect(() => {
    let on = true;
    setFailed(false);
    loadVenue(String(name || ''), String(teamId || ''))
      .then((x) => { if (!on) return; if (venueHasInfo(x)) setV(x); else setFailed(true); })
      .catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [name, teamId, retry]);

  if (!v) return <PageSkeleton failed={failed} failedTitle="No details for this stadium" empty={{ icon: 'stadium-variant', sub: 'There is no information about this stadium yet.' }} onRetry={() => setRetry((n) => n + 1)} />;

  const fill = v.capacity && v.avgAttendance ? Math.min(100, Math.round((v.avgAttendance / v.capacity) * 100)) : 0;
  const facts = [
    v.capacity ? { icon: 'seat-outline', label: 'Capacity', value: grouped(v.capacity) } : null,
    v.opened ? { icon: 'calendar-blank-outline', label: 'Opened', value: String(v.opened) } : null,
    v.founded && v.club ? { icon: 'shield-outline', label: `${v.club.name} founded`, value: String(v.founded) } : null,
    v.surface ? { icon: 'grass', label: 'Surface', value: v.surface } : null,
  ].filter(Boolean) as { icon: any; label: string; value: string }[];

  const openMap = () => {
    const q = encodeURIComponent(v.name + (v.city ? `, ${v.city}` : ''));
    const url = v.lat && v.lon
      ? Platform.OS === 'ios' ? `maps:0,0?q=${q}&ll=${v.lat},${v.lon}` : `geo:${v.lat},${v.lon}?q=${v.lat},${v.lon}(${q})`
      : `https://www.google.com/maps/search/?api=1&query=${q}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${q}`));
  };

  return (
    <View style={styles.root}>
      <ScrollView onScroll={(e) => setPastHero(e.nativeEvent.contentOffset.y > 250)} scrollEventThrottle={32} contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}>
        <View style={[styles.hero, { height: 250 + insets.top }]}>
          {v.photo ? (
            <Image source={{ uri: v.photo }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} cachePolicy="memory-disk" />
          ) : (
            <StadiumBackdrop color={t.header} />
          )}
          <LinearGradient colors={['rgba(0,0,0,0.45)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.85)']} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} />
          <View style={[styles.back, { top: insets.top + 8 }]}><BackButton backed /></View>
          <View style={styles.heroBottom}>
            <Text style={styles.name} numberOfLines={2}>{v.name}</Text>
            {v.city || v.about ? (
              <View style={styles.cityRow}>
                <MaterialCommunityIcons name="map-marker-outline" size={14} color="rgba(255,255,255,0.75)" />
                <Text style={styles.city} numberOfLines={1}>{v.city || v.about}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.body}>
          {v.club ? (
            <Pressable style={styles.clubCard} onPress={() => go({ type: 'team', id: `fmb:${v.club!.id}` })}>
              <TeamLogo source={{ uri: v.club.crest }} name={v.club.name} color={v.club.color || t.accent} label={v.club.name.slice(0, 3).toUpperCase()} size={34} fontSize={10} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.clubLbl}>Home of</Text>
                <Text style={styles.clubName} numberOfLines={1}>{v.club.name}</Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={20} color={t.mute} />
            </Pressable>
          ) : null}

          {facts.length ? (
            <Card style={styles.factsCard}>
              {facts.map((f, i) => (
                <View key={f.label} style={[styles.fact, i % 2 === 0 && facts.length > 1 && styles.factLeft, i >= 2 && styles.factTop]}>
                  <MaterialCommunityIcons name={f.icon} size={18} color={t.mute} />
                  <Text style={styles.factVal}>{f.value}</Text>
                  <Text style={styles.factLbl} numberOfLines={1}>{f.label}</Text>
                </View>
              ))}
            </Card>
          ) : null}

          {v.avgAttendance ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 12 }}>Attendance</SectionLabel>
              <View style={styles.attRow}>
                <View>
                  <Text style={styles.attBig}>{grouped(v.avgAttendance)}</Text>
                  <Text style={styles.attLbl}>Average, last {v.matches.filter((m) => m.attendance).length} home matches</Text>
                </View>
                {fill ? <Text style={styles.attPct}>{fill}%</Text> : null}
              </View>
              {fill ? (
                <View style={styles.track}><View style={[styles.trackFill, { width: `${fill}%` }]} /></View>
              ) : null}
              <View style={styles.attFoot}>
                <Text style={styles.attFootTxt}>Highest {grouped(v.highAttendance)}</Text>
                {v.capacity ? <Text style={styles.attFootTxt}>Capacity {grouped(v.capacity)}</Text> : null}
              </View>
            </Card>
          ) : null}

          {v.matches.length ? (
            <Card style={styles.card}>
              <SectionLabel style={{ marginBottom: 4 }}>Recent matches here</SectionLabel>
              {v.matches.map((m, i) => {
                const d = m.at ? new Date(m.at) : null;
                return (
                  <Pressable key={m.id} style={[styles.mRow, i === v.matches.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go({ type: 'match', id: `fmb:${m.id}` })}>
                    <View style={styles.mDate}>
                      <Text style={styles.mDay}>{d ? d.getDate() : '–'}</Text>
                      <Text style={styles.mMon}>{d ? MON[d.getMonth()] : ''}</Text>
                    </View>
                    <TeamLogo source={{ uri: `${LOGO}/${m.awayId}.png` }} name={m.away} color={t.accent} label={m.away.slice(0, 3).toUpperCase()} size={26} fontSize={8} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.mOpp} numberOfLines={1}>vs {m.away}</Text>
                      <Text style={styles.mSub} numberOfLines={1}>
                        {[m.competition, m.attendance ? `${grouped(m.attendance)} fans` : ''].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <Text style={styles.mScore}>{m.score.replace(/\s*-\s*/, '–')}</Text>
                  </Pressable>
                );
              })}
            </Card>
          ) : null}

          <Pressable style={styles.mapBtn} onPress={openMap}>
            <MaterialCommunityIcons name="map-outline" size={18} color={t.accent} />
            <Text style={[styles.mapTxt, { color: t.accent }]}>Open in Maps</Text>
          </Pressable>
        </View>
      </ScrollView>
      {/* Once the photo has gone, something dark has to stay behind the clock. */}
      {pastHero ? <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: t.header }} /> : null}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  hero: { justifyContent: 'flex-end', overflow: 'hidden', backgroundColor: t.header },
  back: { position: 'absolute', left: 16 },
  heroBottom: { paddingHorizontal: 16, paddingBottom: 18 },
  name: { color: '#fff', fontFamily: fonts.bold, fontSize: 26, lineHeight: 31 },
  cityRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  city: { color: 'rgba(255,255,255,0.8)', fontSize: 14, fontFamily: fonts.medium, flexShrink: 1 },
  body: { padding: 14, gap: 12 },
  card: { padding: 16 },
  clubCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: t.card, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  clubLbl: { color: t.mute, fontSize: 12, fontFamily: fonts.medium },
  clubName: { color: t.text, fontSize: 15, fontFamily: fonts.semibold, marginTop: 1 },
  factsCard: { flexDirection: 'row', flexWrap: 'wrap', padding: 0, overflow: 'hidden' },
  fact: { width: '50%', flexGrow: 1, paddingVertical: 14, paddingHorizontal: 16, gap: 3 },
  factLeft: { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: t.surface },
  factTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.surface },
  factVal: { color: t.text, fontSize: 18, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], marginTop: 4 },
  factLbl: { color: t.mute, fontSize: 12, fontFamily: fonts.medium },
  attRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 10 },
  attBig: { color: t.text, fontSize: 28, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  attLbl: { color: t.mute, fontSize: 12, fontFamily: fonts.medium, marginTop: 2 },
  attPct: { color: t.accent, fontSize: 18, fontFamily: fonts.rowBold },
  track: { height: 8, borderRadius: 4, backgroundColor: t.surface, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 4, backgroundColor: t.accent },
  attFoot: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  attFootTxt: { color: t.mute, fontSize: 12, fontFamily: fonts.medium },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  mDate: { width: 30, alignItems: 'center' },
  mDay: { color: t.text, fontSize: 16, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  mMon: { color: t.mute, fontSize: 10, fontFamily: fonts.medium },
  mOpp: { color: t.text, fontSize: 15, fontFamily: fonts.semibold },
  mSub: { color: t.mute, fontSize: 12, fontFamily: fonts.regular, marginTop: 2 },
  mScore: { color: t.text, fontSize: 15, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  mapBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: t.card, borderRadius: 12, paddingVertical: 14 },
  mapTxt: { fontSize: 15, fontFamily: fonts.semibold },
});
