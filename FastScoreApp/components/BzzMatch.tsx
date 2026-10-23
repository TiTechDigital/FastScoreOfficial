import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, StyleSheet, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import type { ScrollViewInstance } from 'react-native';
import { leagueNavForName } from '../data/league';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackButton, UnderlineTabs, InfoRow } from './detail';
import PageSkeleton from './PageSkeleton';
import { Card, SectionLabel, StatBars, Avatar, BenchFace, go } from './ui';
import Timeline from './Timeline';
import VenueCard, { useVenue, venueNav } from './VenueCard';
import Pitch from './Pitch';
import { bzzMatch, type BzzMatchView } from '../data/bzz';
import { fmbSupplement, fmbFind, asPitch, asBench, ratingColor, type FmbSupplement } from '../data/fmb';
import { rowTier, displayTeamName } from '../data/tier';
import { calledOff } from '../data/day';
import { coachPhotoFor, sameCoach } from '../data/coach';
import { finalLabel } from '../data/status';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

const HOME_COLOR = '#1D3A6E', AWAY_COLOR = '#8E1B45';
const POLL_MS = 1_000;

function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

// Detail page for a fixture ESPN doesn't carry, served entirely by Bzzoiro.
// Same layout as the ESPN screen so the two feel identical to use.
export default function BzzMatch({ id }: { id: string }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const { width } = useWindowDimensions();
  const pagerRef = useRef<ScrollViewInstance>(null);
  const isProgrammaticScroll = useRef(false);

  const [v, setV] = useState<BzzMatchView | null>(null);
  const [faces, setFaces] = useState<FmbSupplement | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState('summary');
  const alive = useRef(true);
  const liveRef = useRef(true);

  useEffect(() => {
    alive.current = true;
    let timer: any;
    const load = async () => {
      try {
        const data = await bzzMatch(id);
        if (!alive.current) return;
        liveRef.current = data.live;
        setV(data);
        setErr(false);
      } catch {
        if (alive.current) setErr(true);
      }
      if (alive.current && liveRef.current) timer = setTimeout(load, POLL_MS);
    };
    load();
    return () => { alive.current = false; clearTimeout(timer); };
  }, [id]);

  // Bzzoiro has no player images or nationalities, and often no lineup at all
  // for these smaller competitions — FotMob fills all three.
  const teams = v ? `${v.home.name}|${v.away.name}` : '';
  useEffect(() => {
    if (!v) return;
    let on = true;
    fmbSupplement(v.home.name, v.away.name, v.kickoff ? new Date(v.kickoff) : null)
      .then((s) => { if (on && s) setFaces(s); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teams]);

  // Bzzoiro names the coaches but has no faces. FotMob's match sheet gives one
  // when it names the same man; otherwise the club's current coach does, when
  // the names agree (see coachPhotoFor).
  const [coachFaces, setCoachFaces] = useState<{ home: string; away: string }>({ home: '', away: '' });
  useEffect(() => {
    if (!v) return;
    let on = true;
    const faceOf = (side: 'home' | 'away') => {
      const name = side === 'home' ? v.coachHome : v.coachAway;
      const fmb = faces?.[side];
      if (fmb?.coachPhoto && (!name || sameCoach(name, fmb.coach))) return Promise.resolve(fmb.coachPhoto);
      return name ? coachPhotoFor(side === 'home' ? v.home.name : v.away.name, name) : Promise.resolve('');
    };
    Promise.all([faceOf('home'), faceOf('away')])
      .then(([home, away]) => { if (on) setCoachFaces({ home, away }); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teams, v?.coachHome, v?.coachAway, faces?.home?.coachPhoto, faces?.away?.coachPhoto]);

  const hasLineups = v ? (v.hasLineups || !!(faces?.home?.xi.length || faces?.away?.xi.length)) : false;
  const tabDefs = v ? [
    { id: 'summary', label: 'Summary' },
    ...(v.hasStats ? [{ id: 'stats', label: 'Stats' }] : []),
    ...(hasLineups ? [{ id: 'lineups', label: 'Lineups' }] : []),
  ] : [];
  const tabIds = tabDefs.map((x) => x.id);
  const updateTabFromOffset = (x: number) => {
    const i = Math.round(x / width);
    const tid = tabIds[i];
    if (tid && tid !== tab) setTab(tid);
  };
  const goToTab = (tid: string) => {
    const i = tabIds.indexOf(tid);
    if (i < 0) return;
    isProgrammaticScroll.current = true;
    setTab(tid);
    pagerRef.current?.scrollTo({ x: i * width, animated: true });
  };
  const onPageScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (isProgrammaticScroll.current) return;
    updateTabFromOffset(e.nativeEvent.contentOffset.x);
  };
  const onPageScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    isProgrammaticScroll.current = false;
    updateTabFromOffset(e.nativeEvent.contentOffset.x);
  };

  const stadiumName = v?.info.find((r) => r.label === 'Stadium')?.value || faces?.venue?.name || '';
  const ground$ = useVenue(stadiumName, v?.home.name || '');
  const refNav = (name: string) => ({
    type: 'referee' as const,
    name,
    matchId: String(id).startsWith('fmb:') ? String(id).slice(4) : '',
    home: v?.home.name || '',
    away: v?.away.name || '',
    at: v?.kickoff ? Date.parse(String(v.kickoff)) || 0 : 0,
  });

  if (!v) return <PageSkeleton variant="match" failed={!!err} failedTitle="Couldn't load this match" />;

  // Postponed / abandoned / suspended, named the same way the list and the ESPN
  // screen name it. See calledOff() in data/day.ts.
  const off = calledOff(v.statusLabel || '');
  const offScoreless = !!off && !(Number(v.home.score) > 0 || Number(v.away.score) > 0);

  // Photos and nationality are FotMob-only; its rating is the fallback for the
  // odd player Bzzoiro has no rating for. Matched on shirt number, surname next.
  const withFaces = <T extends { num: number | string; name: string; rating?: string }>(
    list: T[], side: 'home' | 'away'
  ): T[] => {
    const from = faces?.[side];
    if (!from) return list;
    return list.map((p) => {
      const m = fmbFind(from, p.num, p.name);
      if (!m) return p;
      const rating = p.rating && p.rating !== '–' ? p.rating : m.rating;
      return {
        ...p, photo: m.photo || undefined, flag: m.flag, country: m.country,
        ...(rating ? { rating, ratingBg: ratingColor(rating) } : {}),
      };
    });
  };
  // Bzzoiro publishes no lineup for plenty of these fixtures — use FotMob's whole.
  const fallbackXI = !v.hasLineups && (faces?.home?.xi.length || faces?.away?.xi.length);
  const homeXI = fallbackXI ? asPitch(faces?.home) : withFaces(v.homeLineup, 'home');
  const awayXI = fallbackXI ? asPitch(faces?.away) : withFaces(v.awayLineup, 'away');
  const benchHome = fallbackXI ? asBench(faces?.home) : withFaces(v.benchHome, 'home');
  const benchAway = fallbackXI ? asBench(faces?.away) : withFaces(v.benchAway, 'away');
  const formationHome = v.formationHome || faces?.home?.formation || '';
  const formationAway = v.formationAway || faces?.away?.formation || '';
  // Substitutions carry names only, so a face is looked up on the surname key
  // the FotMob join already uses.
  const faceFor = (name: string, isHome: boolean) => {
    const m = fmbFind(faces?.[isHome ? 'home' : 'away'], '', name);
    return { photo: m?.photo, flag: m?.flag };
  };

  const coachHome = v.coachHome || faces?.home?.coach || '';
  const coachAway = v.coachAway || faces?.away?.coach || '';

  return (
    <View style={styles.root}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: '#0B1626', overflow: 'hidden' }}>
        <LinearGradient colors={[hexA(HOME_COLOR, 0.45), hexA(HOME_COLOR, 0)]} start={{ x: 0, y: 0 }} end={{ x: 0.85, y: 0.9 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={[hexA(AWAY_COLOR, 0), hexA(AWAY_COLOR, 0.45)]} start={{ x: 0.15, y: 0.1 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(11,22,38,0.30)' }]} />

        <View style={styles.compRow}>
          <BackButton />
          {/* The competition opens its own page, the same way it does on the
              other match screens. */}
          <Pressable style={{ flex: 1 }} disabled={!v.league} onPress={() => go(leagueNavForName(v.league, v.country))}>
            <Text style={styles.compName}>{v.league}</Text>
            <Text style={styles.compMeta}>{v.country}</Text>
          </Pressable>
        </View>

        <View style={styles.scoreGrid}>
          <View style={styles.teamCol}>
            <Avatar size={58} color={HOME_COLOR} label={v.home.short} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{displayTeamName(v.home.name, rowTier(v.home.name, v.league))}</Text>
          </View>
          <View style={styles.centerCol}>
            <View style={[styles.statusPill, v.live ? { backgroundColor: t.live } : off ? { backgroundColor: off.final ? t.red : t.amber } : { backgroundColor: 'rgba(255,255,255,0.16)' }]}>
              <Text style={styles.statusTxt}>{off ? off.label.toUpperCase() : v.live ? v.statusLabel : finalLabel(v.statusLabel).main}</Text>
            </View>
            <Text style={styles.score} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{v.sched || offScoreless ? '–  –' : `${v.home.score} - ${v.away.score}`}</Text>
            {off ? (
              <Text style={styles.offNote}>
                {off.final
                  ? (offScoreless ? 'This match was not played' : `Abandoned at ${v.home.score}-${v.away.score}`)
                  : 'Play is expected to resume'}
              </Text>
            ) : null}
          </View>
          <View style={styles.teamCol}>
            <Avatar size={58} color={AWAY_COLOR} label={v.away.short} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{displayTeamName(v.away.name, rowTier(v.away.name, v.league))}</Text>
          </View>
        </View>

        {v.live ? <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${v.progress}%` }]} /></View> : null}
      </View>

      <UnderlineTabs tabs={tabDefs} active={tab} onSelect={goToTab} />

      <ScrollView
        ref={pagerRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onPageScroll}
        onMomentumScrollEnd={onPageScrollEnd}
        onScrollEndDrag={onPageScrollEnd}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {tabDefs.map((pageTab) => (
          <ScrollView key={pageTab.id} style={{ width }} showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>

                {pageTab.id === 'summary' ? (
              <View style={{ gap: 12 }}>
                {v.timeline.length ? (
                <Card style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 }}>
                  <SectionLabel style={{ marginBottom: 6, marginLeft: 6 }}>Key moments</SectionLabel>
                  {v.timeline.length
                    ? <Timeline rows={v.timeline} liveMinute={v.live ? v.minute : null} homeName={v.home.name} awayName={v.away.name} />
                    : <Text style={styles.note}>{'No key moments yet.'}</Text>}
                </Card>
                ) : null}
                {v.info.length ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Match info</SectionLabel>
                    {v.info.map((r, i) => {
                      const toGround = r.label === 'Stadium' && ground$.venue;
                      return <InfoRow key={i} label={r.label} value={r.value} last={i === v.info.length - 1} chevron={!!toGround || r.label === 'Referee'} onPress={toGround ? () => go(venueNav(stadiumName, ground$.teamId)) : r.label === 'Referee' ? () => go(refNav(r.value)) : undefined} />;
                    })}
                  </Card>
                ) : null}
                {ground$.venue ? <VenueCard venue={ground$.venue} teamId={ground$.teamId} name={stadiumName} /> : null}
              </View>
            ) : null}

            {pageTab.id === 'stats' ? (
              <View style={{ gap: 12 }}>
                <Card style={styles.possCard}>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={[styles.possBig, { color: t.text }]}>{v.possHome}%</Text>
                    <Text style={styles.possShort}>{v.home.short}</Text>
                  </View>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={styles.possLabel}>Ball possession</Text>
                    <View style={styles.possBar}>
                      <View style={{ height: '100%', backgroundColor: HOME_COLOR, width: `${v.possHome}%` }} />
                      <View style={{ height: '100%', backgroundColor: AWAY_COLOR, width: `${v.possAway}%` }} />
                    </View>
                  </View>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={[styles.possBig, { color: t.text }]}>{v.possAway}%</Text>
                    <Text style={styles.possShort}>{v.away.short}</Text>
                  </View>
                </Card>
                {v.statGroups.map((grp, gi) => (
                  <Card key={gi} style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 }}>
                    <SectionLabel style={{ marginBottom: 12 }}>{grp.title}</SectionLabel>
                    <View style={{ gap: 13 }}>
                      {grp.rows.map((row, ri) => (
                        <View key={ri}>
                          <View style={styles.statTop}>
                            <Text style={styles.statVal}>{row.homeVal}</Text>
                            <Text style={styles.statLabel}>{row.label}</Text>
                            <Text style={styles.statVal}>{row.awayVal}</Text>
                          </View>
                          <StatBars homePct={row.homePct} awayPct={row.awayPct} homeColor={HOME_COLOR} awayColor={AWAY_COLOR} />
                        </View>
                      ))}
                    </View>
                  </Card>
                ))}
              </View>
            ) : null}

                {pageTab.id === 'lineups' ? (
                  <View style={{ gap: 12 }}>
                    <Card style={{ padding: 16 }}>
                      <View style={styles.lineHead}>
                        <View style={styles.lineTeam}>
                          <View style={[styles.lineDot, { backgroundColor: HOME_COLOR }]} />
                          <View>
                            <Text style={styles.lineShort}>{v.home.short}</Text>
                            <Text style={styles.lineForm}>{formationHome}</Text>
                          </View>
                        </View>
                        <View style={{ alignItems: 'center' }}>
                          <Text style={styles.lineXI}>Starting XI</Text>
                        </View>
                        <View style={[styles.lineTeam, { flexDirection: 'row-reverse' }]}>
                          <View style={[styles.lineDot, { backgroundColor: AWAY_COLOR }]} />
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={styles.lineShort}>{v.away.short}</Text>
                            <Text style={styles.lineForm}>{formationAway}</Text>
                          </View>
                        </View>
                      </View>
                      <Pitch home={homeXI as any} away={awayXI as any} homeColor={HOME_COLOR} awayColor={AWAY_COLOR} />
                    </Card>

                    {v.substitutions.length ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Substitutions</SectionLabel>
                    {/* One column per side — a merged list hides who changed what. */}
                    <View style={styles.subGrid}>
                      {([true, false] as const).map((isHome) => {
                        const side = v.substitutions.filter((s) => s.isHome === isHome);
                        const team = isHome ? v.home : v.away;
                        const color = isHome ? HOME_COLOR : AWAY_COLOR;
                        // The away column mirrors on every axis so its rows read
                        // from the far right edge, the way the bench card does.
                        const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                        return (
                          <View key={String(isHome)} style={styles.subCol}>
                            <View style={[styles.subTeamHead, rev]}>
                              <View style={[styles.subTeamDot, { backgroundColor: color }]} />
                              <Text style={styles.subTeamTxt}>{team.short}</Text>
                            </View>
                            {side.length ? side.map((s, i) => {
                              const on = faceFor(s.on, isHome);
                              const off = faceFor(s.off, isHome);
                              return (
                                <View key={i} style={[styles.subRow, rev, i === side.length - 1 && { borderBottomWidth: 0 }]}>
                                  <View style={[styles.subBar, { backgroundColor: s.color }]} />
                                  <View style={styles.subMinBox}><Text style={[styles.subMinTxt, !isHome && { textAlign: 'right' }]}>{s.min}′</Text></View>
                                  <View style={{ flex: 1 }}>
                                    <View style={[styles.subLine, rev]}>
                                      <BenchFace photo={on.photo} flag={on.flag} color={color} size={22} />
                                      <MaterialCommunityIcons name="arrow-up-bold" style={styles.subArrowIn} />
                                      <Text style={[styles.subOn, !isHome && { textAlign: 'right' }]} numberOfLines={1}>{s.on}</Text>
                                    </View>
                                    <View style={[styles.subLine, rev]}>
                                      <BenchFace photo={off.photo} flag={off.flag} color={color} size={22} />
                                      <MaterialCommunityIcons name="arrow-down-bold" style={styles.subArrowOut} />
                                      <Text style={[styles.subOff, !isHome && { textAlign: 'right' }]} numberOfLines={1}>{s.off}</Text>
                                    </View>
                                  </View>
                                </View>
                              );
                            }) : <Text style={[styles.subNone, !isHome && { textAlign: 'right' }]}>No changes</Text>}
                          </View>
                        );
                      })}
                    </View>
                  </Card>
                ) : null}

                    {benchHome.length || benchAway.length ? (
                      <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                        <SectionLabel style={{ marginBottom: 10 }}>Bench</SectionLabel>
                        <View style={styles.benchGrid}>
                          <View style={styles.benchCol}>
                            <View style={styles.subTeamHead}>
                              <View style={[styles.subTeamDot, { backgroundColor: HOME_COLOR }]} />
                              <Text style={styles.subTeamTxt}>{v.home.short}</Text>
                            </View>
                            {benchHome.map((b, i) => (
                              <View key={i} style={styles.benchRow}>
                                <Text style={styles.benchNum}>{b.num}</Text>
                                <BenchFace photo={b.photo} flag={b.flag} color={HOME_COLOR} size={26} />
                                <Text style={styles.benchName} numberOfLines={1}>{b.name}</Text>
                                {b.subOn ? <Text style={styles.benchSubOn}>↑{b.subMin ?? ''}′</Text> : null}
                              </View>
                            ))}
                          </View>
                          <View style={styles.benchCol}>
                            <View style={[styles.subTeamHead, { flexDirection: 'row-reverse' }]}>
                              <View style={[styles.subTeamDot, { backgroundColor: AWAY_COLOR }]} />
                              <Text style={styles.subTeamTxt}>{v.away.short}</Text>
                            </View>
                            {benchAway.map((b, i) => (
                              <View key={i} style={[styles.benchRow, { flexDirection: 'row-reverse' }]}> 
                                <Text style={[styles.benchNum, { textAlign: 'right' }]}>{b.num}</Text>
                                <BenchFace photo={b.photo} flag={b.flag} color={AWAY_COLOR} size={26} />
                                <Text style={[styles.benchName, { textAlign: 'right' }]} numberOfLines={1}>{b.name}</Text>
                                {b.subOn ? <Text style={styles.benchSubOn}>↑{b.subMin ?? ''}′</Text> : null}
                              </View>
                            ))}
                          </View>
                        </View>
                        {coachHome || coachAway ? (
                          <View style={styles.coachRow}>
                            <Text style={styles.coachTxt} numberOfLines={1}>{coachHome ? `Coach · ${coachHome}` : ''}</Text>
                            <Text style={styles.coachTxt} numberOfLines={1}>{coachAway ? `Coach · ${coachAway}` : ''}</Text>
                          </View>
                        ) : null}
                      </Card>
                    ) : null}
                  </View>
                ) : null}
          </ScrollView>
        ))}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  compRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 18 },
  compName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  compMeta: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontFamily: fonts.medium, marginTop: 1 },
  scoreGrid: { flexDirection: 'row', alignItems: 'center' },
  teamCol: { flex: 1, alignItems: 'center', gap: 9 },
  // Matches the EspnMatch header: the two clubs are the subject of this screen
  // and were set under the caption text on it.
  teamName: { color: '#fff', fontSize: 15, fontFamily: fonts.semibold, textAlign: 'center', lineHeight: 18 },
  centerCol: { alignItems: 'center', gap: 8, minWidth: 120, flexShrink: 0 },
  statusPill: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 20 },
  statusTxt: { color: '#fff', fontSize: 11, fontFamily: fonts.bold, letterSpacing: 0.8 },
  offNote: { color: 'rgba(255,255,255,0.82)', fontSize: 12, fontFamily: fonts.semibold, letterSpacing: 0.2, marginTop: 3, textAlign: 'center' },
  score: { color: '#fff', fontFamily: fonts.rowBold, fontSize: 40, lineHeight: 47, letterSpacing: -0.5, fontVariant: ['tabular-nums'], includeFontPadding: false },
  progressTrack: { marginTop: 16, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#7FB2FF' },
  body: { padding: 14, paddingBottom: 28 },
  note: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center', paddingVertical: 16, paddingHorizontal: 20 },
  possCard: { padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  possBig: { fontFamily: fonts.rowBold, fontSize: 30, lineHeight: 31 },
  possShort: { fontSize: 12, color: t.mute, letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: fonts.medium },
  possLabel: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, color: t.text, marginBottom: 8 },
  possBar: { width: 110, height: 8, borderRadius: 4, backgroundColor: t.surface, overflow: 'hidden', flexDirection: 'row' },
  statTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5 },
  statVal: { fontFamily: fonts.rowBold, fontSize: 18, color: t.text },
  statLabel: { fontSize: 14, color: t.sub, fontFamily: fonts.medium, flex: 1, textAlign: 'center' },
  lineHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  lineTeam: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineDot: { width: 26, height: 26, borderRadius: 13 },
  lineShort: { fontSize: 15, fontFamily: fonts.semibold, color: t.text },
  lineForm: { fontSize: 12, color: t.mute, letterSpacing: 0.5, fontFamily: fonts.regular },
  lineXI: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, color: t.text },
  lineHint: { fontSize: 11, color: '#A7B2C2', marginTop: 2, fontFamily: fonts.regular },
  subGrid: { flexDirection: 'row', gap: 10 },
  subCol: { flex: 1 },
  subTeamHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  subTeamDot: { width: 12, height: 12, borderRadius: 6 },
  subTeamTxt: { fontSize: 13, fontFamily: fonts.semibold, color: t.sub, letterSpacing: 0.4, textTransform: 'uppercase' },
  coachRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.surface, marginTop: 12, paddingTop: 10 },
  coachTxt: { fontSize: 13, color: t.mute, fontFamily: fonts.regular, flexShrink: 1 },
  subNone: { fontSize: 13, color: t.mute, fontFamily: fonts.regular, paddingVertical: 8 },
  benchGrid: { flexDirection: 'row', gap: 14 },
  benchCol: { flex: 1, gap: 11 },
  benchRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  benchNum: { width: 22, fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 16, color: t.mute, fontVariant: ['tabular-nums'], includeFontPadding: false },
  benchName: { flex: 1, fontSize: 14, color: t.text, fontFamily: fonts.medium },
  benchSubOn: { fontSize: 12, fontFamily: fonts.bold, color: t.green, fontVariant: ['tabular-nums'] },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  subBar: { width: 3, alignSelf: 'stretch', borderRadius: 1.5, marginVertical: 2 },
  subMinBox: { width: 30 },
  subMinTxt: { fontFamily: fonts.rowBold, fontSize: 14, lineHeight: 17, color: t.sub, fontVariant: ['tabular-nums'], includeFontPadding: false },
  subLine: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 1.5 },
  subArrowIn: { color: t.green, fontSize: 14, fontFamily: fonts.bold, width: 12 },
  subArrowOut: { color: t.red, fontSize: 14, fontFamily: fonts.bold, width: 12 },
  subOn: { fontSize: 14, fontFamily: fonts.semibold, color: t.text, flexShrink: 1 },
  subOff: { fontSize: 13, fontFamily: fonts.regular, color: t.mute, flexShrink: 1 },
});
