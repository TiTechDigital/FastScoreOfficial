import { useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BackButton, DecorCircles, UnderlineTabs } from '../components/detail';
import { Card, SectionLabel, Avatar, RatingChip, go } from '../components/ui';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Star, AssistBoot } from '../components/icons';
import Stripe from '../components/Stripe';
import StatCards from '../components/StatCards';
import { playerProfile } from '../data/logic';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

export default function PlayerScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ name: string; teamId: string; num?: string; pos?: string }>();
  const slot = { num: params.num ? parseInt(String(params.num)) : null, pos: params.pos ? String(params.pos) : null };
  const p = playerProfile(String(params.name), String(params.teamId), slot);
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);

  const { width } = useWindowDimensions();
  const pagerRef = useRef<ScrollView>(null);
  const [tab, setTab] = useState('overview');

  const tabDefs = [{ id: 'overview', label: 'Overview' }];
  if (p.hasCareer) tabDefs.push({ id: 'career', label: 'Career' });
  if (p.transferHistory.length) tabDefs.push({ id: 'transfers', label: 'Transfers' });
  const tabIds = tabDefs.map((tb) => tb.id);

  const goToTab = (id: string) => {
    const i = tabIds.indexOf(id);
    if (i < 0) return;
    setTab(id);
    pagerRef.current?.scrollTo({ x: i * width, animated: true });
  };
  const onPageScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    const id = tabIds[i];
    if (id && id !== tab) setTab(id);
  };

  const renderTab = (id: string) => {
    if (id === 'overview') {
      return (
        <>
          <Card style={styles.infoGrid}>
            <Info label="Age" value={String(p.age)} />
            <Info label="Nationality" value={String(p.nat)} />
            <Info label="Height" value={String(p.height)} />
            <Info label={String(p.factALabel)} value={String(p.factAValue)} />
            <Info label={String(p.factBLabel)} value={String(p.factBValue)} />
            <Info label="Avg rating" value={String(p.rating)} valueColor={t.green} valueFont={fonts.condBold} valueSize={18} />
          </Card>

          <View>
            <SectionLabel style={{ marginBottom: 8 }}>Season 25/26</SectionLabel>
            <StatCards cards={p.cards as any} />
          </View>

          <Card style={styles.listCard}>
            <SectionLabel style={{ marginBottom: 6 }}>Last matches</SectionLabel>
            {p.recent.map((r: any, i: number) => (
              <Pressable key={i} style={[styles.recRow, i === p.recent.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(r.nav)}>
                <Avatar size={26} color={r.oppColor} label={r.oppShort} fontSize={8} />
                <View style={{ flex: 1 }}>
                  <View style={styles.recTop}>
                    <Text style={styles.oppName}>{r.opp}</Text>
                    {r.motm ? <View style={styles.starMan}><Text style={styles.starManTxt}>Star man</Text></View> : null}
                  </View>
                  <Text style={styles.meta}>{r.comp} · {r.minutes}</Text>
                  {r.hasMarks ? (
                    <View style={styles.marks}>
                      {r.marks.map((mk: any, j: number) => (
                        <View key={j} style={styles.mark}>
                          {mk.kind === 'goal' ? (
                            <MaterialCommunityIcons name="soccer" size={13} color="#0B1626" />
                          ) : mk.kind === 'assist' ? (
                            <AssistBoot size={15} />
                          ) : (
                            <View style={[mk.shape === 'card' ? styles.markCard : styles.markDot, { backgroundColor: mk.color }]} />
                          )}
                          <Text style={styles.markLabel}>{mk.label}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {r.quiet ? <Text style={styles.quiet}>No goal involvement</Text> : null}
                </View>
                <Text style={styles.scoreBig}>{r.score}</Text>
                <RatingChip value={r.rating} bg={r.ratingBg} fontSize={15} />
              </Pressable>
            ))}
          </Card>
        </>
      );
    }
    if (id === 'career') {
      return (
        <Card style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 }}>
          <SectionLabel style={{ marginBottom: 10 }}>Career history</SectionLabel>
          <View style={styles.seasonHead}>
            <Text style={[styles.seasonHeadCell, { flex: 1 }]}>Season</Text>
            {p.seasonCols.map((c: string) => <Text key={c} style={[styles.seasonHeadCell, styles.seasonCell]}>{c}</Text>)}
          </View>
          {p.seasons.map((s: any, i: number) => (
            <View key={i} style={[styles.seasonRow, i === p.seasons.length - 1 && { borderBottomWidth: 0 }]}>
              <View style={styles.seasonLeft}>
                <Avatar size={22} color={s.clubColor} label={s.clubShort} fontSize={7.5} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.seasonYearRow}>
                    <Text style={styles.seasonYear}>{s.year}</Text>
                    {s.current ? <View style={styles.nowDot} /> : null}
                  </View>
                  <Text style={styles.seasonClub} numberOfLines={1}>{s.club}</Text>
                </View>
              </View>
              {s.cells.map((v: any, j: number) => (
                <Text
                  key={j}
                  style={[
                    styles.seasonVal, styles.seasonCell,
                    j === 1 && { color: t.accent },
                    j === 3 && v > 0 && { color: '#D9A400' },
                    j === 4 && v > 0 && { color: '#E0483E' },
                  ]}
                >{v}</Text>
              ))}
            </View>
          ))}
        </Card>
      );
    }
    if (id === 'transfers') {
      return (
        <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
          <SectionLabel style={{ marginBottom: 8 }}>Transfer history</SectionLabel>
          {p.transferHistory.map((tr: any, i: number) => (
            <View key={i} style={[styles.trRow, i === p.transferHistory.length - 1 && { borderBottomWidth: 0 }]}>
              <Text style={styles.trYear}>{tr.year}</Text>
              <View style={styles.trMove}>
                <Text style={styles.trFrom} numberOfLines={1}>{tr.from}</Text>
                <Text style={styles.trArrow}>→</Text>
                <Text style={styles.trTo} numberOfLines={1}>{tr.to}</Text>
              </View>
              <Text style={styles.trFee}>{tr.fee}</Text>
            </View>
          ))}
        </Card>
      );
    }
    return null;
  };

  return (
    <View style={styles.root}>
      <LinearGradient colors={[t.headerA, t.headerB, t.headerB]} locations={[0, 0.6, 1]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 10, paddingHorizontal: 16, paddingBottom: 20 }}>
        <DecorCircles />
        <View style={styles.topRow}>
          <BackButton />
          <Text style={styles.eyebrow}>Player profile</Text>
          <Star size={22} color="rgba(255,255,255,0.8)" />
        </View>
        <View style={styles.idRow}>
          <View style={styles.photo}><Stripe a="rgba(255,255,255,0.18)" b="rgba(255,255,255,0.08)" step={12} label="photo" labelColor="rgba(255,255,255,0.7)" /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{p.name}</Text>
            <Pressable style={styles.teamRow} onPress={() => go(p.teamNav)}>
              <Avatar size={20} color={p.teamColor} label={p.teamShort} fontSize={7} />
              <Text style={styles.teamName}>{p.teamName}</Text>
              <Text style={styles.num}>· #{p.num}</Text>
            </Pressable>
            <Text style={styles.pos}>{p.pos}</Text>
          </View>
        </View>
      </LinearGradient>

      <UnderlineTabs tabs={tabDefs} active={tab} onSelect={goToTab} />

      <ScrollView
        ref={pagerRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onPageScroll}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {tabDefs.map((tb) => (
          <ScrollView key={tb.id} style={{ width }} showsVerticalScrollIndicator={false} contentContainerStyle={[styles.body, { paddingBottom: 28 }]}>
            {renderTab(tb.id)}
          </ScrollView>
        ))}
      </ScrollView>
    </View>
  );
}

function Info({ label, value, valueColor, valueFont, valueSize }: { label: string; value: string; valueColor?: string; valueFont?: string; valueSize?: number }) {
  const t = useTheme();
  return (
    <View style={{ width: '50%', paddingRight: 8, marginBottom: 12 }}>
      <Text style={{ fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: t.mute, fontFamily: fonts.medium }}>{label}</Text>
      <Text style={[{ fontSize: 13.5, fontFamily: fonts.semibold, color: valueColor ?? t.text, marginTop: 1 }, valueFont ? { fontFamily: valueFont } : null, valueSize ? { fontSize: valueSize } : null]}>{value}</Text>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  eyebrow: { flex: 1, color: 'rgba(255,255,255,0.6)', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', fontFamily: fonts.medium },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  photo: { width: 76, height: 76, borderRadius: 38, overflow: 'hidden', borderWidth: 3, borderColor: 'rgba(255,255,255,0.14)' },
  name: { color: '#fff', fontFamily: fonts.condBold, fontSize: 30, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 31 },
  teamRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 6 },
  teamName: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, fontFamily: fonts.semibold },
  num: { color: 'rgba(255,255,255,0.45)', fontSize: 12, fontFamily: fonts.regular },
  pos: { color: 'rgba(255,255,255,0.6)', fontSize: 11.5, marginTop: 3, fontFamily: fonts.regular },
  body: { padding: 14, gap: 12 },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 },
  infoLabel: { fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: t.mute, fontFamily: fonts.medium },
  infoValue: { fontSize: 13.5, fontFamily: fonts.semibold, color: t.text, marginTop: 1 },
  attrTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 5 },
  attrLabel: { fontSize: 12, color: t.sub, fontFamily: fonts.regular },
  attrVal: { fontFamily: fonts.condBold, fontSize: 15, color: t.text },
  attrTrack: { height: 6, borderRadius: 3, backgroundColor: '#F1F4F9', overflow: 'hidden' },
  attrFill: { height: '100%', borderRadius: 3, backgroundColor: t.accent },
  listCard: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  recRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: t.surface },
  recTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  oppName: { fontSize: 12.5, fontFamily: fonts.semibold, color: t.text },
  starMan: { backgroundColor: '#FDF3D6', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4 },
  starManTxt: { color: '#8A6100', fontSize: 8.5, fontFamily: fonts.bold, letterSpacing: 0.4, textTransform: 'uppercase' },
  meta: { fontSize: 10.5, color: t.mute, fontFamily: fonts.regular },
  marks: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 5 },
  mark: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  markDot: { width: 9, height: 9, borderRadius: 4.5 },
  markCard: { width: 7, height: 10, borderRadius: 2 },
  markLabel: { fontSize: 10.5, fontFamily: fonts.semibold, color: t.sub },
  quiet: { fontSize: 10.5, color: '#C0C8D4', marginTop: 4, fontFamily: fonts.regular },
  scoreBig: { fontFamily: fonts.condBold, fontSize: 16, color: t.text },
  seasonHead: { flexDirection: 'row', alignItems: 'center', paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#F0F3F8' },
  seasonHeadCell: { fontSize: 10, fontFamily: fonts.semibold, letterSpacing: 0.3, textTransform: 'uppercase', color: t.mute },
  seasonCell: { width: 30, textAlign: 'center' },
  seasonLeft: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  seasonRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: t.surface },
  seasonYearRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  seasonYear: { fontSize: 13, fontFamily: fonts.semibold, color: t.text, fontVariant: ['tabular-nums'] },
  nowDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.green },
  seasonClub: { fontSize: 10.5, color: t.mute, fontFamily: fonts.regular, marginTop: 1 },
  seasonVal: { fontFamily: fonts.condBold, fontSize: 15, color: t.text, fontVariant: ['tabular-nums'] },
  trRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.surface },
  trYear: { width: 34, fontSize: 12.5, fontFamily: fonts.bold, color: t.mute, fontVariant: ['tabular-nums'] },
  trMove: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  trFrom: { flexShrink: 1, fontSize: 12.5, fontFamily: fonts.medium, color: t.sub },
  trArrow: { fontSize: 13, color: t.mute },
  trTo: { flexShrink: 1, fontSize: 12.5, fontFamily: fonts.semibold, color: t.text },
  trFee: { fontFamily: fonts.condBold, fontSize: 14, color: t.accent },
});
