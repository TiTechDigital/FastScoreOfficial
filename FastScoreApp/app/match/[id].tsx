import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from '../../components/Pressable';
import type { ScrollViewInstance } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BackButton, UnderlineTabs, InfoRow } from '../../components/detail';
import { Card, SectionLabel, Avatar, RatingChip, StatBars, go } from '../../components/ui';
import { Star } from '../../components/icons';
import Timeline from '../../components/Timeline';
import Pitch from '../../components/Pitch';
import StandingsTable from '../../components/StandingsTable';
import { useStore, useTheme } from '../../store';
import { matchById, matchView } from '../../data/logic';
import ApiMatch from '../../components/ApiMatch';
import SdbMatch from '../../components/SdbMatch';
import EspnMatch from '../../components/EspnMatch';
import BzzMatch from '../../components/BzzMatch';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';
import { AdBanner } from '../../components/ads/HouseAd';
import { ADS_ENABLED, noteMatchOpen } from '../../data/ads';
import { admobModule } from '../../components/ads/provider';

// Every match detail sits over a bottom-anchored ad. The provider screen keeps
// flex:1 and the banner takes its own height under it — a detail screen has no
// floating tab bar, so the foot of the screen is free for it.
function MatchWithBanner({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // Advances the counter on open; on the way *out* (back to the list) an
  // interstitial may show — capped hard in data/ads.ts, and a no-op under house.
  useEffect(() => {
    noteMatchOpen();
    return () => { admobModule()?.showInterstitialIfReady(false); };
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ flex: 1 }}>{children}</View>
      {ADS_ENABLED ? <AdBanner style={{ paddingBottom: Math.max(insets.bottom, 6) }} /> : null}
    </View>
  );
}

// #RRGGBB → rgba(r,g,b,a)
function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

export default function MatchScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { favCompIds } = useStore();
  const m = matchById(String(id));
  const [tab, setTab] = useState('summary');

  const { width } = useWindowDimensions();
  const pagerRef = useRef<ScrollViewInstance>(null);
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);

  // Real matches carry a source-prefixed id → dedicated screen. The three feeds
  // behind the Home list — `espn:{leagueSlug}:{eventId}`, `fmb:{id}`, `fs:{id}` —
  // all render through the same screen, which starts at the named provider and
  // fills its gaps from the other two (see data/detail.ts).
  const rawId = String(id);
  if (rawId.startsWith('espn:') || rawId.startsWith('fmb:') || rawId.startsWith('fs:')) {
    return <MatchWithBanner><EspnMatch id={rawId} /></MatchWithBanner>;
  }
  if (rawId.startsWith('bzz:')) return <MatchWithBanner><BzzMatch id={rawId.slice(4)} /></MatchWithBanner>;
  if (rawId.startsWith('api:')) return <MatchWithBanner><ApiMatch id={rawId.slice(4)} /></MatchWithBanner>;
  if (rawId.startsWith('sdb:')) return <MatchWithBanner><SdbMatch id={rawId.slice(4)} /></MatchWithBanner>;

  if (!m) return <View style={styles.root} />;
  const v = matchView(m, favCompIds);
  const tabIds = v.tabDefs.map((t) => t.id);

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

  return (
    <View style={styles.root}>
        {/* Header (fixed) — blended team colours */}
        <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: '#0B1626', overflow: 'hidden' }}>
          <LinearGradient colors={[hexA(v.homeColor, 0.45), hexA(v.homeColor, 0)]} start={{ x: 0, y: 0 }} end={{ x: 0.85, y: 0.9 }} style={StyleSheet.absoluteFill} />
          <LinearGradient colors={[hexA(v.awayColor, 0), hexA(v.awayColor, 0.45)]} start={{ x: 0.15, y: 0.1 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(11,22,38,0.30)' }]} />
          <View style={styles.compRow}>
            <BackButton />
            <Pressable style={{ flex: 1 }} onPress={() => go(v.compNav)}>
              <Text style={styles.compName}>{v.comp.name}</Text>
              <Text style={styles.compMeta}>{v.comp.country} · {v.comp.round}</Text>
            </Pressable>
            <View style={styles.starBtn}><Star size={17} color="#fff" /></View>
          </View>

          <View style={styles.scoreGrid}>
            <Pressable style={styles.teamCol} onPress={() => go(v.homeNav)}>
              <Avatar size={58} color={v.homeColor} label={v.home.short} fontSize={14} ring />
              <Text style={styles.teamName}>{v.home.name}</Text>
            </Pressable>
            <View style={styles.centerCol}>
              <View style={[styles.statusPill, v.live ? { backgroundColor: t.live } : { backgroundColor: 'rgba(255,255,255,0.16)' }]}>
                <Text style={styles.statusTxt}>{v.statusLabel}</Text>
              </View>
              <Text style={styles.score} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{v.scoreText}</Text>
              <Text style={styles.subScore}>{v.subScore}</Text>
            </View>
            <Pressable style={styles.teamCol} onPress={() => go(v.awayNav)}>
              <Avatar size={58} color={v.awayColor} label={v.away.short} fontSize={14} ring />
              <Text style={styles.teamName}>{v.away.name}</Text>
            </Pressable>
          </View>

          {v.isFootball ? (
            <View style={styles.scorersRow}>
              <View style={styles.scorersLeft}>
                {v.homeScorers.map((g, i) => (
                  <Pressable key={i} onPress={() => go(g.nav)}><Text style={styles.scorerTxt}>{g.label}</Text></Pressable>
                ))}
              </View>
              <View style={styles.scorerDotWrap}><View style={styles.scorerDot} /></View>
              <View style={styles.scorersRight}>
                {v.awayScorers.map((g, i) => (
                  <Pressable key={i} onPress={() => go(g.nav)}><Text style={styles.scorerTxt}>{g.label}</Text></Pressable>
                ))}
              </View>
            </View>
          ) : (
            <View style={styles.periodChips}>
              {v.periodChips.map((c, i) => (
                <View key={i} style={styles.periodChip}>
                  <Text style={styles.periodLabel}>{c.label}</Text>
                  <Text style={styles.periodValue}>{c.value}</Text>
                </View>
              ))}
            </View>
          )}

          <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${v.progress}%` }]} /></View>
          <View style={styles.metaLine}>
            <Pressable onPress={() => go(v.venueNav)}><Text style={styles.metaTxt}>{m.venue}</Text></Pressable>
            {v.refLine ? <Pressable onPress={() => go(v.refNav)}><Text style={styles.metaTxt}>{v.refLine}</Text></Pressable> : <Text />}
          </View>
        </View>

        <UnderlineTabs tabs={v.tabDefs} active={tab} onSelect={goToTab} />

        <ScrollView
          ref={pagerRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={onPageScroll}
          scrollEventThrottle={16}
          style={{ flex: 1 }}
        >
          {v.tabDefs.map((pageTab) => (
            <ScrollView key={pageTab.id} style={{ width }} showsVerticalScrollIndicator={false} contentContainerStyle={[styles.body, { paddingBottom: 28 }]}>
          {/* SUMMARY — football */}
          {pageTab.id === 'summary' && v.isFootball ? (
            <View style={{ gap: 12 }}>
              <Card style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 }}>
                <SectionLabel style={{ marginBottom: 6, marginLeft: 6 }}>Key moments</SectionLabel>
                <Timeline rows={v.timeline} liveMinute={v.live && v.isFootball ? (m.minute ?? null) : null} />
              </Card>
              <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 }}>
                <SectionLabel style={{ marginBottom: 10 }}>Match info</SectionLabel>
                {v.infoRows.map((r, i) => (
                  <InfoRow key={i} label={r.label} value={String(r.value)} valueColor={r.link ? t.accent : t.text} chevron={r.link} last={i === v.infoRows.length - 1} onPress={r.nav.type !== 'none' ? () => go(r.nav) : undefined} />
                ))}
              </Card>
            </View>
          ) : null}

          {/* SUMMARY — period board (basketball / hockey) */}
          {pageTab.id === 'summary' && v.board ? (
            <View style={{ gap: 12 }}>
              <Card style={{ padding: 16 }}>
                <SectionLabel style={{ marginBottom: 10 }}>{v.boardTitle}</SectionLabel>
                <View style={styles.boardHead}>
                  <View style={{ flex: 1 }} />
                  {v.boardCols.map((c) => <Text key={c} style={styles.boardCol}>{c}</Text>)}
                  <Text style={styles.boardCol}>T</Text>
                </View>
                {v.boardRows.map((r, i) => (
                  <View key={i} style={styles.boardRow}>
                    <View style={styles.boardTeam}>
                      <Avatar size={22} color={r.color} label={r.short} fontSize={8} />
                      <Text style={styles.boardTeamName} numberOfLines={1}>{r.name}</Text>
                    </View>
                    {(r.cells as any[]).map((c, j) => <Text key={j} style={styles.boardCell}>{c}</Text>)}
                    <Text style={styles.boardTotal}>{r.total}</Text>
                  </View>
                ))}
              </Card>

              {v.hasLeaders ? (
                <Card style={{ padding: 16 }}>
                  <SectionLabel style={{ marginBottom: 12 }}>Team leaders</SectionLabel>
                  <View style={{ gap: 14 }}>
                    {v.leaders.map((l, i) => (
                      <View key={i} style={styles.leaderRow}>
                        <Pressable style={{ flex: 1, alignItems: 'flex-end' }} onPress={() => go(l.homeNav)}>
                          <Text style={styles.leaderName}>{l.homeName}</Text>
                          <Text style={[styles.leaderVal, { color: v.homeColor }]}>{l.homeVal}</Text>
                        </Pressable>
                        <Text style={styles.leaderLabel}>{l.label}</Text>
                        <Pressable style={{ flex: 1 }} onPress={() => go(l.awayNav)}>
                          <Text style={styles.leaderName}>{l.awayName}</Text>
                          <Text style={[styles.leaderVal, { color: v.awayColor }]}>{l.awayVal}</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </Card>
              ) : null}

              {v.hasGoalLog ? (
                <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
                  <SectionLabel style={{ marginBottom: 6 }}>Scoring</SectionLabel>
                  {v.goalLog.map((g, i) => (
                    <Pressable key={i} style={[styles.goalRow, i === v.goalLog.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(g.nav)}>
                      <Text style={styles.goalPeriod}>{g.period}</Text>
                      <Text style={styles.goalTime}>{g.time}</Text>
                      <Avatar size={20} color={g.color} label={g.short} fontSize={7.5} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.goalScorer}>{g.scorer}</Text>
                        <Text style={styles.goalAssist}>{g.assists}</Text>
                      </View>
                      <Text style={styles.goalScore}>{g.score}</Text>
                    </Pressable>
                  ))}
                </Card>
              ) : null}
            </View>
          ) : null}

          {/* SUMMARY — sets (tennis) */}
          {pageTab.id === 'summary' && m.sets ? (
            <View style={{ gap: 12 }}>
              <Card style={{ padding: 16 }}>
                <SectionLabel style={{ marginBottom: 10 }}>Set by set</SectionLabel>
                <View style={styles.boardHead}>
                  <View style={{ flex: 1 }} />
                  {v.setCols.map((c) => <Text key={c} style={styles.boardCol}>{c}</Text>)}
                </View>
                {v.setRows.map((r, i) => (
                  <View key={i} style={styles.boardRow}>
                    <View style={styles.setName}>
                      {r.serving ? <View style={styles.serveDot} /> : <View style={{ width: 7 }} />}
                      <Text style={styles.setNameTxt}>{r.name}</Text>
                    </View>
                    {r.games.map((g, j) => (
                      <View key={j} style={styles.setCell}>
                        <Text style={[styles.setGames, { color: g.won ? t.accent : t.mute }]}>{g.games}</Text>
                        {g.tb ? <Text style={styles.setTb}>{g.tb}</Text> : null}
                      </View>
                    ))}
                  </View>
                ))}
              </Card>
              <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 }}>
                <SectionLabel style={{ marginBottom: 10 }}>Match info</SectionLabel>
                {v.infoRows.map((r, i) => (
                  <InfoRow key={i} label={r.label} value={String(r.value)} valueColor={r.link ? t.accent : t.text} chevron={r.link} last={i === v.infoRows.length - 1} onPress={r.nav.type !== 'none' ? () => go(r.nav) : undefined} />
                ))}
              </Card>
            </View>
          ) : null}

          {/* STATS */}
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
                    <View style={{ height: '100%', backgroundColor: v.homeColor, width: `${v.possHome}%` }} />
                    <View style={{ height: '100%', backgroundColor: v.awayColor, width: `${v.possAway}%` }} />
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
                        <StatBars homePct={row.homePct} awayPct={row.awayPct} homeColor={v.homeColor} awayColor={v.awayColor} />
                      </View>
                    ))}
                  </View>
                </Card>
              ))}
            </View>
          ) : null}

          {/* LINEUPS */}
          {pageTab.id === 'lineups' && v.isFootball ? (
            <View style={{ gap: 12 }}>
              <Card style={{ padding: 16 }}>
                <View style={styles.lineHead}>
                  <Pressable style={styles.lineTeam} onPress={() => go(v.homeNav)}>
                    <View style={[styles.lineDot, { backgroundColor: v.homeColor }]} />
                    <View>
                      <Text style={styles.lineShort}>{v.home.short}</Text>
                      <Text style={styles.lineForm}>{v.formationHome}</Text>
                    </View>
                  </Pressable>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={styles.lineXI}>Starting XI</Text>
                  </View>
                  <Pressable style={[styles.lineTeam, { flexDirection: 'row-reverse' }]} onPress={() => go(v.awayNav)}>
                    <View style={[styles.lineDot, { backgroundColor: v.awayColor }]} />
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.lineShort}>{v.away.short}</Text>
                      <Text style={styles.lineForm}>{v.formationAway}</Text>
                    </View>
                  </Pressable>
                </View>
                <Pitch home={v.homeLineup as any} away={v.awayLineup as any} homeColor={v.homeColor} awayColor={v.awayColor} />
              </Card>

              {v.hasSubs ? (
                <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
                  <SectionLabel style={{ marginBottom: 8 }}>Substitutions</SectionLabel>
                  {v.substitutions.map((s, i) => (
                    <View key={i} style={[styles.subRow, i === v.substitutions.length - 1 && { borderBottomWidth: 0 }]}>
                      <View style={[styles.subBar, { backgroundColor: s.color }]} />
                      <View style={styles.subMinBox}><Text style={styles.subMinTxt}>{s.min}′</Text></View>
                      <View style={{ flex: 1 }}>
                        <Pressable onPress={() => go(s.onNav)} style={styles.subLine}>
                          <MaterialCommunityIcons name="arrow-up-bold" style={styles.subArrowIn} />
                          <Text style={styles.subOn} numberOfLines={1}>{s.on}</Text>
                        </Pressable>
                        <Pressable onPress={() => go(s.offNav)} style={styles.subLine}>
                          <MaterialCommunityIcons name="arrow-down-bold" style={styles.subArrowOut} />
                          <Text style={styles.subOff} numberOfLines={1}>{s.off}</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </Card>
              ) : null}

              <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                <SectionLabel style={{ marginBottom: 10 }}>Bench</SectionLabel>
                <View style={styles.benchGrid}>
                  <View style={styles.benchCol}>
                    {v.benchHome.map((b, i) => (
                      <Pressable key={i} style={styles.benchRow} onPress={() => go(b.nav)}>
                        <Text style={styles.benchNum}>{b.num}</Text>
                        <Text style={styles.benchName}>{b.name}</Text>
                        {b.subOn ? <Text style={styles.benchSubOn}>↑{b.subMin}′</Text> : null}
                        <RatingChip value={b.rating} bg={b.ratingBg} fontSize={12} />
                      </Pressable>
                    ))}
                  </View>
                  <View style={styles.benchCol}>
                    {v.benchAway.map((b, i) => (
                      <Pressable key={i} style={[styles.benchRow, { flexDirection: 'row-reverse' }]} onPress={() => go(b.nav)}>
                        <Text style={[styles.benchNum, { textAlign: 'right' }]}>{b.num}</Text>
                        <Text style={[styles.benchName, { textAlign: 'right' }]}>{b.name}</Text>
                        {b.subOn ? <Text style={styles.benchSubOn}>↑{b.subMin}′</Text> : null}
                        <RatingChip value={b.rating} bg={b.ratingBg} fontSize={12} />
                      </Pressable>
                    ))}
                  </View>
                </View>
                <View style={styles.coachRow}>
                  <Text style={styles.coachTxt}>Coach · {v.coachHome}</Text>
                  <Text style={styles.coachTxt}>Coach · {v.coachAway}</Text>
                </View>
              </Card>
            </View>
          ) : null}

          {/* TABLE */}
          {pageTab.id === 'table' && v.hasTable ? <StandingsTable rows={v.tableRows} legend={m.compId === 'pl'} /> : null}

          {/* H2H */}
          {pageTab.id === 'h2h' ? (
            <View style={{ gap: 12 }}>
              <Card style={{ padding: 16 }}>
                <View style={styles.h2hTop}>
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <Text style={[styles.h2hNum, { color: v.homeColor }]}>{v.h2hHomeWins}</Text>
                    <Text style={styles.h2hLabel}>{v.home.short} wins</Text>
                  </View>
                  {v.showDraws ? (
                    <View style={{ flex: 1, alignItems: 'center' }}>
                      <Text style={[styles.h2hNum, { color: t.mute }]}>{v.h2hDraws}</Text>
                      <Text style={styles.h2hLabel}>{v.drawLabel}</Text>
                    </View>
                  ) : null}
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <Text style={[styles.h2hNum, { color: v.awayColor }]}>{v.h2hAwayWins}</Text>
                    <Text style={styles.h2hLabel}>{v.away.short} wins</Text>
                  </View>
                </View>
                <View style={styles.h2hBar}>
                  <View style={{ backgroundColor: v.homeColor, width: `${v.h2hHomePct}%` }} />
                  <View style={{ backgroundColor: t.dark ? '#3A4556' : '#C7D0DD', width: `${v.h2hDrawPct}%` }} />
                  <View style={{ backgroundColor: v.awayColor, width: `${v.h2hAwayPct}%` }} />
                </View>
              </Card>
              <Card style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 }}>
                {v.h2h.map((g, i) => (
                  <Pressable key={i} style={[styles.h2hRow, i === v.h2h.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go({ type: 'match', id: g.synthId })}>
                    <View style={[styles.h2hBadge, { backgroundColor: g.resColor }]}><Text style={styles.h2hBadgeTxt}>{g.res}</Text></View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.h2hMatch} numberOfLines={1}>{g.home} vs {g.away}</Text>
                      <Text style={styles.h2hMeta}>{g.comp} · {g.date}</Text>
                    </View>
                    <Text style={styles.h2hScore}>{g.hs}-{g.as}</Text>
                  </Pressable>
                ))}
              </Card>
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
  compRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20 },
  compName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  compMeta: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontFamily: fonts.medium, marginTop: 1 },
  starBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  scoreGrid: { flexDirection: 'row', alignItems: 'center' },
  teamCol: { flex: 1, alignItems: 'center', gap: 9 },
  teamName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold, textAlign: 'center', lineHeight: 16 },
  centerCol: { alignItems: 'center', gap: 8, minWidth: 120, flexShrink: 0 },
  statusPill: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 20 },
  statusTxt: { color: '#fff', fontSize: 11, fontFamily: fonts.bold, letterSpacing: 0.8 },
  score: { color: '#fff', fontFamily: fonts.rowBold, fontSize: 46, lineHeight: 53, letterSpacing: -0.5, fontVariant: ['tabular-nums'], includeFontPadding: false },
  subScore: { color: 'rgba(255,255,255,0.55)', fontSize: 11, letterSpacing: 0.5, fontFamily: fonts.regular },
  shortRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -78, marginBottom: 52, paddingHorizontal: 20 },
  shortHome: { color: '#fff', fontFamily: fonts.bold, fontSize: 14, width: 58, textAlign: 'center' },
  shortAway: { color: '#fff', fontFamily: fonts.bold, fontSize: 14, width: 58, textAlign: 'center' },
  scorersRow: { flexDirection: 'row', marginTop: 16, gap: 10 },
  scorersLeft: { flex: 1, alignItems: 'flex-end', gap: 3 },
  scorersRight: { flex: 1, alignItems: 'flex-start', gap: 3 },
  scorerDotWrap: { width: 14, alignItems: 'center', paddingTop: 2 },
  scorerDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: 'rgba(255,255,255,0.4)' },
  scorerTxt: { color: 'rgba(255,255,255,0.9)', fontSize: 12, textDecorationLine: 'underline', fontFamily: fonts.regular },
  periodChips: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 16, flexWrap: 'wrap' },
  periodChip: { alignItems: 'center', gap: 2, minWidth: 38 },
  periodLabel: { color: 'rgba(255,255,255,0.5)', fontSize: 10, fontFamily: fonts.semibold, letterSpacing: 0.8 },
  periodValue: { color: '#fff', fontFamily: fonts.rowMedium, fontSize: 15 },
  progressTrack: { marginTop: 16, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#7FB2FF' },
  metaLine: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, paddingBottom: 4 },
  metaTxt: { color: 'rgba(255,255,255,0.55)', fontSize: 11, letterSpacing: 0.5, textDecorationLine: 'underline', fontFamily: fonts.regular },
  body: { padding: 14 },
  // board
  boardHead: { flexDirection: 'row', alignItems: 'center', paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider },
  boardCol: { width: 30, textAlign: 'center', fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 0.4, color: t.mute },
  boardRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  boardTeam: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  boardTeamName: { flex: 1, fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  boardCell: { width: 30, textAlign: 'center', fontFamily: fonts.rowMedium, fontSize: 17, color: t.sub },
  boardTotal: { width: 30, textAlign: 'center', fontFamily: fonts.rowBold, fontSize: 19, color: t.text },
  // leaders
  leaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  leaderName: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  leaderVal: { fontFamily: fonts.rowBold, fontSize: 20 },
  leaderLabel: { width: 74, textAlign: 'center', fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 0.6, textTransform: 'uppercase', color: t.mute },
  // goal log
  goalRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  goalPeriod: { width: 34, fontSize: 11, fontFamily: fonts.semibold, color: t.mute },
  goalTime: { width: 38, fontFamily: fonts.semibold, fontSize: 13, color: t.sub, fontVariant: ['tabular-nums'] },
  goalScorer: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  goalAssist: { fontSize: 11, color: t.mute, fontFamily: fonts.regular },
  goalScore: { fontFamily: fonts.rowBold, fontSize: 14, lineHeight: 17, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  // sets
  setName: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  serveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#E2B93B' },
  setNameTxt: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  setCell: { width: 30, alignItems: 'center', flexDirection: 'row', justifyContent: 'center' },
  setGames: { fontFamily: fonts.rowBold, fontSize: 19 },
  setTb: { fontSize: 9, color: t.mute, marginTop: -6 },
  // stats
  possCard: { padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  possBig: { fontFamily: fonts.rowBold, fontSize: 30, lineHeight: 31 },
  possShort: { fontSize: 11, color: t.mute, letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: fonts.medium },
  possLabel: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, color: t.text, marginBottom: 8 },
  possBar: { width: 110, height: 8, borderRadius: 4, backgroundColor: t.surface, overflow: 'hidden', flexDirection: 'row' },
  statTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5 },
  statVal: { fontFamily: fonts.rowBold, fontSize: 17, color: t.text },
  statLabel: { fontSize: 12, color: t.sub, fontFamily: fonts.medium },
  // lineups
  lineHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  lineTeam: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineDot: { width: 22, height: 22, borderRadius: 11 },
  lineShort: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  lineForm: { fontSize: 11, color: t.mute, letterSpacing: 0.5, fontFamily: fonts.regular },
  lineXI: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, color: t.text },
  lineHint: { fontSize: 10, color: '#A7B2C2', marginTop: 2, fontFamily: fonts.regular },
  benchGrid: { flexDirection: 'row', gap: 14 },
  benchCol: { flex: 1, gap: 8 },
  benchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  benchNum: { width: 20, fontFamily: fonts.rowBold, fontSize: 12, lineHeight: 14, color: t.mute, fontVariant: ['tabular-nums'], includeFontPadding: false },
  benchName: { flex: 1, fontSize: 13, color: t.text, fontFamily: fonts.medium },
  benchSubOn: { fontSize: 10, fontFamily: fonts.bold, color: t.green, fontVariant: ['tabular-nums'] },
  coachRow: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider, marginTop: 12, paddingTop: 10 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  subBar: { width: 3, alignSelf: 'stretch', borderRadius: 1.5, marginVertical: 2 },
  subMinBox: { width: 34 },
  subMinTxt: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 15, color: t.sub, fontVariant: ['tabular-nums'], includeFontPadding: false },
  subLine: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 1 },
  subArrowIn: { color: t.green, fontSize: 13, fontFamily: fonts.bold, width: 12 },
  subArrowOut: { color: t.red, fontSize: 13, fontFamily: fonts.bold, width: 12 },
  subOn: { fontSize: 13, fontFamily: fonts.semibold, color: t.text, flexShrink: 1 },
  subOff: { fontSize: 12, fontFamily: fonts.regular, color: t.mute, flexShrink: 1 },
  coachTxt: { fontSize: 12, color: t.mute, fontFamily: fonts.regular },
  // h2h
  h2hTop: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 12 },
  h2hNum: { fontFamily: fonts.rowBold, fontSize: 23, lineHeight: 28, fontVariant: ['tabular-nums'], includeFontPadding: false },
  h2hLabel: { fontSize: 11, color: t.mute, letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: fonts.medium },
  h2hBar: { flexDirection: 'row', height: 7, borderRadius: 4, overflow: 'hidden', backgroundColor: t.surface },
  h2hRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  h2hBadge: { width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  h2hBadgeTxt: { color: '#fff', fontSize: 10, fontFamily: fonts.bold },
  h2hMatch: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  h2hMeta: { fontSize: 11, color: t.mute, fontFamily: fonts.regular },
  h2hScore: { fontFamily: fonts.rowBold, fontSize: 15, lineHeight: 18, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
});
