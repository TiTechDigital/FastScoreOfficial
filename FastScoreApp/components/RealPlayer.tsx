// The player screen, drawn from the two directories data/player.ts merges.
//
// Up to four tabs, each present only when there is something real to put in it:
// how the player is doing now (Overview), what they have done (Career), where
// they have been (Transfers) and what they have won (Trophies).
//
// A player neither directory knows never reaches this component — app/player.tsx
// says so plainly instead. Nothing on this page is generated.

import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import { Image } from 'expo-image';
import Pressable from './Pressable';
import type { ScrollViewInstance } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Polyline, Polygon, Line, Circle } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { BackButton, UnderlineTabs } from './detail';
import { Card, SectionLabel, RatingChip, Flag, go } from './ui';
import { AssistBoot } from './icons';
import { teamNavForId, teamNavForName } from '../data/team';
import { rowTier } from '../data/tier';
import TeamLogo from './TeamLogo';
import TrophyLogo from './TrophyLogo';
import Stripe from './Stripe';
import SeasonStats from './SeasonStats';
import { playerTeamLogo, parentClub, keeperSeasons, keeperComps, type PlayerView, type PlayerSeason, type KeeperSeason, type MarketValuePoint } from '../data/player';
import { fmbLeagueLogo } from '../data/fmb';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

// FotMob's own rating bands, so a 7.4 here is the same colour as the 7.4 on the
// lineup card the user tapped to get here.
const ratingBg = (v: string): string => {
  const n = parseFloat(v);
  if (!isFinite(n)) return '#8C99AC';
  if (n >= 8) return '#1F8C4D';
  if (n >= 7) return '#3E8EC4';
  if (n >= 6) return '#C8901A';
  return '#C0392B';
};

// A percentile against players in the same role. Green is elite, grey is average,
// amber is a weakness — the point of the bar is that it is comparative, so the
// colour has to say where the player sits and not just how long the bar is.
// Win green, draw grey, loss red — the same reading as a form badge anywhere else.
// The keeper columns add up only what is on screen: a season still in flight,
// or one FotMob has no stat page for, must not be counted as a nought.
const gkTotal = (
  rows: PlayerSeason[],
  got: Record<string, KeeperSeason>,
  field: keyof KeeperSeason
): string => {
  let sum = 0, any = false;
  for (const r of rows) {
    const k = got[r.year];
    if (!k) continue;
    sum += k[field];
    any = true;
  }
  return any ? String(sum) : '–';
};

const resultColor = (r: string, t: Theme): string =>
  r === 'W' ? '#21B866' : r === 'L' ? '#E0393E' : r === 'D' ? '#8C99AC' : t.mute;

const pctColor = (p: number): string => (p >= 80 ? '#1F8C4D' : p >= 55 ? '#3E8EC4' : p >= 35 ? '#8C99AC' : '#C8901A');

// Market value over a career, drawn as a line.
//
// It was a bar per valuation, which is the wrong shape for this data: the point
// of a market value is the *trajectory* \u2014 the climb, the plateau, the drop after
// an injury \u2014 and a stack of bars makes the reader reconstruct that from lengths.
// A line says it directly.
//
// Plain react-native-svg, no charting library: this is one polyline, a filled
// area under it and two labels, and the app already draws its pitch this way.
function MarketChart({ points, color, grid, ink, onHold }: {
  points: MarketValuePoint[]; color: string; grid: string; ink: string;
  /** Held while a finger is on the chart, so the tab pager can be frozen. */
  onHold: (held: boolean) => void;
}) {
  const H = 110;
  const PAD_T = 10;
  const PAD_B = 18;
  const [w, setW] = useState(0);
  // Which point the finger is on. Null means nobody is touching, and the chart
  // falls back to showing the peak \u2014 which is the question this answers most
  // often: what was this player worth at their most valuable.
  const [held, setHeld] = useState<number | null>(null);

  const values = points.map((p) => p.value);
  const peak = Math.max(...values);
  const floor = Math.min(...values);
  const span = peak - floor || peak || 1;
  const peakAt = values.indexOf(peak);

  const x = (i: number) => (points.length < 2 || w <= 0 ? 0 : (i / (points.length - 1)) * w);
  const y = (i: number) => PAD_T + (1 - (values[i] - floor) / span) * (H - PAD_T - PAD_B);
  const line = points.map((_, i) => `${x(i)},${y(i)}`).join(' ');
  const area = `${line} ${w},${H - PAD_B} 0,${H - PAD_B}`;

  // Nearest point to the finger, so the whole width is touchable rather than
  // twenty-odd exact spots.
  const pick = (px: number) => {
    if (w <= 0 || points.length < 2) return 0;
    const i = Math.round((px / w) * (points.length - 1));
    return Math.max(0, Math.min(points.length - 1, i));
  };

  const shown = held ?? peakAt;
  const marker = points[shown];

  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      // Capture, not just bubble. The tab pager is a horizontal ScrollView and a
      // sideways drag is exactly what it is listening for, so without claiming
      // the gesture on the way down, reading along the line swiped the page over
      // to Career instead.
      onStartShouldSetResponderCapture={() => true}
      onMoveShouldSetResponderCapture={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => { onHold(true); setHeld(pick(e.nativeEvent.locationX)); }}
      onResponderMove={(e) => setHeld(pick(e.nativeEvent.locationX))}
      onResponderRelease={() => { onHold(false); setHeld(null); }}
      onResponderTerminate={() => { onHold(false); setHeld(null); }}
    >
      <View style={chart.readout}>
        <Text style={[chart.readValue, { color }]}>{marker.label}</Text>
        <Text style={[chart.readMeta, { color: ink }]}>
          {[marker.date, marker.club, marker.age ? `age ${marker.age}` : ''].filter(Boolean).join('  \u00b7  ')}
          {held == null && points.length > 1 ? '   \u00b7  peak' : ''}
        </Text>
      </View>
      {w > 0 ? (
        <Svg width={w} height={H}>
          <Line x1={0} y1={PAD_T} x2={w} y2={PAD_T} stroke={grid} strokeWidth={1} />
          <Line x1={0} y1={(H - PAD_B + PAD_T) / 2} x2={w} y2={(H - PAD_B + PAD_T) / 2} stroke={grid} strokeWidth={1} />
          <Line x1={0} y1={H - PAD_B} x2={w} y2={H - PAD_B} stroke={grid} strokeWidth={1} />
          <Polygon points={area} fill={color} fillOpacity={0.12} />
          <Polyline points={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {/* The held point gets a full-height rule so the finger does not have to
              cover the thing it is pointing at. */}
          <Line x1={x(shown)} y1={PAD_T} x2={x(shown)} y2={H - PAD_B} stroke={color} strokeWidth={1} strokeOpacity={0.45} />
          <Circle cx={x(shown)} cy={y(shown)} r={5} fill={color} stroke="#fff" strokeWidth={2} />
        </Svg>
      ) : (
        <View style={{ height: H }} />
      )}
      <View style={chart.axis}>
        <Text style={[chart.tick, { color: ink }]}>{points[0].date}</Text>
        <Text style={[chart.tick, { color: ink }]}>{points[points.length - 1].date}</Text>
      </View>
    </View>
  );
}

const chart = StyleSheet.create({
  readout: { marginBottom: 4 },
  readValue: { fontSize: 18, lineHeight: 21, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  readMeta: { fontSize: 11, fontFamily: fonts.medium, marginTop: -1 },
  axis: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  tick: { fontSize: 10, fontFamily: fonts.medium },
});

// A number a source did not publish reads N/D (no data) — never the word
// "undefined" a missing field used to print.
const nd = (v: unknown) => (v == null || v === '' || v === 'undefined' || v === 'null' || (typeof v === 'number' && !isFinite(v)) ? 'N/D' : String(v));

export default function RealPlayer({ view: p }: { view: PlayerView }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const { width } = useWindowDimensions();
  const pagerRef = useRef<ScrollViewInstance>(null);
  const [tab, setTab] = useState('overview');
  // Two image buckets, tried in turn: TheSportsDB's cut-out, then FotMob's face
  // shot. Both are thin, in different places, so between them most professionals
  // have a picture — and when neither does the striped placeholder shows.
  const [shot, setShot] = useState(0);
  // Set while the market-value chart is being read. The pager below is frozen for
  // the duration so dragging across the line cannot change tab \u2014 and so is the
  // stack's own swipe-back, which is a separate gesture living outside this
  // component and was still pulling the screen away when the drag started near
  // the left edge.
  const [chartHeld, setChartHeld] = useState(false);
  const photos = [p.photo, p.photoAlt].filter(Boolean);
  const photo = photos[shot];

  const navigation = useNavigation();
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !chartHeld });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [navigation, chartHeld]);

  const tabDefs = [{ id: 'overview', label: 'Overview' }];
  if (p.recent.length) tabDefs.push({ id: 'matches', label: 'Matches' });
  if (p.seasons.length || p.international.length) tabDefs.push({ id: 'career', label: 'Career' });
  if (p.transfers.length) tabDefs.push({ id: 'transfers', label: 'Transfers' });
  if (p.trophies.length) tabDefs.push({ id: 'trophies', label: 'Trophies' });
  const tabIds = tabDefs.map((tb) => tb.id);

  const goToTab = (id: string) => {
    const i = tabIds.indexOf(id);
    if (i < 0) return;
    setTab(id);
    pagerRef.current?.scrollTo({ x: i * width, animated: true });
  };
  // A keeper's clean sheets, season by season. One request per season behind the
  // Career tab (see keeperSeasons), so it is asked for only when the profile is
  // actually a keeper's, and the table fills in as the answers land rather than
  // holding the tab back.
  const [gkSeasons, setGkSeasons] = useState<Record<string, KeeperSeason>>({});
  useEffect(() => {
    setGkSeasons({});
    if (!p.keeper || !p.id || !p.seasons.length) return;
    let on = true;
    void keeperSeasons(p.id, p.seasons, (year, k) => {
      if (on) setGkSeasons((prev) => ({ ...prev, [year]: k }));
    });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, p.keeper, p.seasons.length]);

  // The same for this season's competitions, for the By competition table.
  const [gkComps, setGkComps] = useState<Record<string, KeeperSeason>>({});
  useEffect(() => {
    setGkComps({});
    if (!p.keeper || !p.id || !p.comps.length) return;
    let on = true;
    void keeperComps(p.id, p.comps, (league, k) => {
      if (on) setGkComps((prev) => ({ ...prev, [league]: k }));
    });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, p.keeper, p.comps.length]);

  const onPageScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    const id = tabIds[i];
    if (id && id !== tab) setTab(id);
  };

  // `gk` is passed rather than read off `p`: the deep stat pages are per club
  // season, so the international table — same years, different competition —
  // would otherwise print a club's clean sheets against a national-team row.
  const seasonTable = (
    title: string,
    rows: PlayerSeason[],
    total?: { apps: number; goals: number; assists: number },
    gk = false,
    // A keeper's table that has no clean sheets to show (his international
    // caps): goals and assists are not his numbers, so the two columns go
    // rather than printing a career of noughts.
    noGA = false
  ) => (
    <Card style={styles.tableCard}>
      <SectionLabel style={{ marginBottom: 10 }}>{title}</SectionLabel>
      {/* Goals and assists are the wrong two columns for a keeper — zero and
          zero for a whole career. His are clean sheets and goals conceded, which
          come from a stat page per season and arrive a moment after the tab
          does; until then the cell holds a dash rather than a nought. */}
      <View style={styles.head}>
        <Text style={[styles.headCell, { flex: 1 }]}>Season</Text>
        <Text style={[styles.headCell, styles.cell]}>Ap</Text>
        {noGA ? null : <Text style={[styles.headCell, styles.cell]}>{gk ? 'CS' : 'G'}</Text>}
        {noGA ? null : <Text style={[styles.headCell, styles.cell]}>{gk ? 'GC' : 'A'}</Text>}
        <Text style={[styles.headCell, styles.cell]}>Rt</Text>
      </View>
      {rows.map((s, i) => (
        <View key={`${s.year}-${s.club}-${i}`} style={[styles.row, i === rows.length - 1 && !total && { borderBottomWidth: 0 }]}>
          <View style={styles.rowLeft}>
            <TeamLogo
              source={s.clubId ? { uri: playerTeamLogo(s.clubId) } : s.clubLogo ? { uri: s.clubLogo } : undefined}
              name={parentClub(s.club)}
              color={t.accent}
              label={s.club.slice(0, 3).toUpperCase()}
              size={22}
              fontSize={7.5}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.yearRow}>
                <Text style={styles.year}>{s.year}</Text>
                {s.current ? <View style={styles.nowDot} /> : null}
              </View>
              <Text style={styles.club} numberOfLines={1}>{s.club}</Text>
            </View>
          </View>
          <Text style={[styles.val, styles.cell]}>{s.apps}</Text>
          {noGA ? null : gk ? (
            <Text style={[styles.val, styles.cell, (gkSeasons[s.year]?.cleanSheets ?? 0) > 0 && { color: t.accent }]}>
              {gkSeasons[s.year] ? gkSeasons[s.year].cleanSheets : '–'}
            </Text>
          ) : (
            <Text style={[styles.val, styles.cell, Number(s.goals) > 0 && { color: t.accent }]}>{s.goals}</Text>
          )}
          {noGA ? null : gk ? (
            <Text style={[styles.val, styles.cell]}>{gkSeasons[s.year] ? gkSeasons[s.year].conceded : '–'}</Text>
          ) : (
            <Text style={[styles.val, styles.cell]}>{s.assists}</Text>
          )}
          <Text style={[styles.val, styles.cell, { color: s.rating ? ratingBg(s.rating) : t.mute }]}>{s.rating || '–'}</Text>
        </View>
      ))}
      {total ? (
        <View style={[styles.row, styles.totalRow]}>
          <Text style={[styles.totalLabel, { flex: 1 }]}>Career total</Text>
          <Text style={[styles.val, styles.cell]}>{total.apps}</Text>
          {/* Summed over the seasons that have answered, so the total agrees with
              the column above it rather than with a career the table is not
              showing. */}
          <Text style={[styles.val, styles.cell, { color: t.accent }]}>
            {gk ? gkTotal(rows, gkSeasons, 'cleanSheets') : total.goals}
          </Text>
          <Text style={[styles.val, styles.cell]}>
            {gk ? gkTotal(rows, gkSeasons, 'conceded') : total.assists}
          </Text>
          <Text style={[styles.val, styles.cell, { color: t.mute }]}>–</Text>
        </View>
      ) : null}
    </Card>
  );

  // Nothing but the team sheet. Say so rather than leaving a thin page to look
  // like a broken one — this is the amateur and lower-division tail, where no
  // player directory has a record at all.
  const sheetOnly = p.sources.length > 0 && p.sources.every((x) => x === 'match lineup');

  const matches = (
    <>
      {/* Last matches, one compact row each: the date, the opponent with the
          competition, home/away and his minutes under it, the score in a box
          coloured by the result, and his rating. A form strip heads the card. */}
      {p.recent.length ? (() => {
        const played = p.recent.filter((r) => !r.benched && parseFloat(r.rating) > 0);
        const last5 = p.recent.filter((r) => r.result).slice(0, 5);
        const avg = played.length ? played.slice(0, 5).reduce((x, r) => x + parseFloat(r.rating), 0) / Math.min(5, played.length) : null;
        return (
          <Card style={styles.listCard}>
            <View style={styles.formHead}>
              <SectionLabel style={{ marginBottom: 0 }}>Recent matches</SectionLabel>
              <View style={styles.formStrip}>
                {last5.map((r, i) => (
                  <View key={i} style={[styles.formTile, { backgroundColor: resultColor(r.result, t) }]}>
                    <Text style={styles.formTileTxt}>{r.result}</Text>
                  </View>
                ))}
                {avg != null ? <View style={{ marginLeft: 4 }}><RatingChip value={avg.toFixed(1)} bg={t.accent} fontSize={12} /></View> : null}
              </View>
            </View>
            {p.recent.map((r, i, shownRows) => {
              const [day, mon] = String(r.date || '').split(' ');
              const sub = [r.league, r.home ? 'Home' : 'Away', r.benched ? '' : r.minutes.replace("'", '′')].filter(Boolean).join(' · ');
              return (
                <Pressable
                  key={r.id || i}
                  style={[styles.mRow, i === shownRows.length - 1 && { borderBottomWidth: 0 }, r.benched && { opacity: 0.6 }]}
                  onPress={() => (r.nav ? go(r.nav) : r.id && go({ type: 'match', id: `fmb:${r.id}` }))}
                  disabled={!r.id && !r.nav}
                >
                  <View style={styles.mDate}>
                    <Text style={styles.mDay}>{day || '–'}</Text>
                    <Text style={styles.mMon}>{mon || ''}</Text>
                  </View>
                  <TeamLogo
                    source={r.opponentId ? { uri: playerTeamLogo(r.opponentId) } : r.opponentLogo ? { uri: r.opponentLogo } : undefined}
                    name={parentClub(r.opponent)}
                    color={t.accent}
                    label={r.opponent.slice(0, 3).toUpperCase()}
                    size={28}
                    fontSize={9}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.mTop}>
                      <Text style={styles.mOpp} numberOfLines={1}>{r.opponent}</Text>
                      {/* What he did in it, right against the name. */}
                      {!r.benched && r.goals ? (
                        <View style={styles.chip}>
                          <MaterialCommunityIcons name="soccer" size={13} color={t.text} />
                          {r.goals > 1 ? <Text style={styles.chipTxt}>{r.goals}</Text> : null}
                        </View>
                      ) : null}
                      {!r.benched && r.assists ? (
                        <View style={styles.chip}>
                          <AssistBoot size={14} color={t.text} />
                          {r.assists > 1 ? <Text style={styles.chipTxt}>{r.assists}</Text> : null}
                        </View>
                      ) : null}
                      {p.keeper && r.cleanSheet ? <MaterialCommunityIcons name="shield-check" size={14} color={t.green} /> : null}
                      {r.yellow ? <View style={[styles.pipCard, { backgroundColor: '#D9A400' }]} /> : null}
                      {r.red ? <View style={[styles.pipCard, { backgroundColor: '#E0393E' }]} /> : null}
                    </View>
                    <Text style={styles.mSub} numberOfLines={1}>{sub}</Text>
                  </View>
                  {r.us != null && r.them != null ? (
                    <View style={[styles.mScore, { backgroundColor: r.result ? resultColor(r.result, t) : t.surface }]}>
                      <Text style={styles.mScoreTxt}>{`${r.us}–${r.them}`}</Text>
                    </View>
                  ) : null}
                  <View style={styles.mRate}>
                    {r.benched ? (
                      <Text style={styles.mBench}>Bench</Text>
                    ) : parseFloat(r.rating) > 0 ? (
                      <RatingChip value={r.rating} bg={t.accent} fontSize={12.5} potm={r.motm} />
                    ) : (
                      <Text style={styles.mBench}>–</Text>
                    )}
                  </View>
                </Pressable>
              );
            })}
          </Card>
        );
      })() : null}
    </>
  );

  const overview = (
    <>
      {/* A profile built from the team sheet alone shows what it has, the way a
          score app does — not a card explaining which databases were asked. */}
      {sheetOnly && __DEV__ && p.notes?.length ? (
        <Text style={styles.bareNotes}>{p.notes.map((n) => `${n.source}: ${n.outcome}`).join('\n')}</Text>
      ) : null}

      {p.injury ? (
        <View style={styles.injury}>
          <MaterialCommunityIcons name="medical-bag" size={14} color="#C0392B" />
          <Text style={styles.injuryTxt}>{p.injury}</Text>
        </View>
      ) : null}

      {p.facts.length ? (
        <Card style={styles.infoGrid}>
          {p.facts.filter((f) => !/^born in$/i.test(f.label)).map((f) => (
            <View key={f.label} style={styles.infoCell}>
              <Text style={styles.infoLabel}>{f.label}</Text>
              <Text style={styles.infoValue}>{f.value}</Text>
            </View>
          ))}
        </Card>
      ) : null}


      {p.deep || p.stats.length || p.rating ? <SeasonStats view={p} /> : null}

      {/* The season split by competition. A total of 14 goals reads very
          differently once you can see that 11 of them were in a cup. */}
      {p.comps.length > 1 ? (
        <Card style={styles.tableCard}>
          <SectionLabel style={{ marginBottom: 10 }}>By competition</SectionLabel>
          <View style={styles.head}>
            <Text style={[styles.headCell, { flex: 1 }]}>Competition</Text>
            <Text style={[styles.headCell, styles.cell]}>Ap</Text>
            {/* A keeper's two columns are his: clean sheets and goals conceded. */}
            <Text style={[styles.headCell, styles.cell]}>{p.keeper ? 'CS' : 'G'}</Text>
            <Text style={[styles.headCell, styles.cell]}>{p.keeper ? 'GC' : 'A'}</Text>
            <Text style={[styles.headCell, styles.cell]}>Rt</Text>
          </View>
          {p.comps.map((c, i) => (
            <View key={c.league + i} style={[styles.row, i === p.comps.length - 1 && { borderBottomWidth: 0 }]}>
              <Text style={[styles.compName, { flex: 1 }]} numberOfLines={1}>{c.league}</Text>
              <Text style={[styles.val, styles.cell]}>{nd(c.apps)}</Text>
              {p.keeper ? (
                <Text style={[styles.val, styles.cell, (gkComps[c.league]?.cleanSheets ?? 0) > 0 && { color: t.accent }]}>{gkComps[c.league] ? gkComps[c.league].cleanSheets : '–'}</Text>
              ) : (
                <Text style={[styles.val, styles.cell, Number(c.goals) > 0 && { color: t.accent }]}>{nd(c.goals)}</Text>
              )}
              <Text style={[styles.val, styles.cell]}>{p.keeper ? (gkComps[c.league] ? gkComps[c.league].conceded : '–') : nd(c.assists)}</Text>
              <Text style={[styles.val, styles.cell, { color: c.rating ? ratingBg(c.rating) : t.mute }]}>{c.rating || '–'}</Text>
            </View>
          ))}
        </Card>
      ) : null}

      {p.traits.length ? (
        <Card style={styles.tableCard}>
          <SectionLabel style={{ marginBottom: 4 }}>Strengths</SectionLabel>
          <Text style={styles.traitNote}>{p.traitsTitle || 'Percentile against players in the same position'}</Text>
          {p.traits.map((tr) => (
            <View key={tr.label} style={styles.traitRow}>
              <Text style={styles.traitLabel} numberOfLines={1}>{tr.label}</Text>
              <View style={styles.traitTrack}>
                <View style={[styles.traitFill, { width: `${Math.max(2, Math.min(100, tr.pct))}%`, backgroundColor: pctColor(tr.pct) }]} />
              </View>
              <Text style={[styles.traitPct, { color: pctColor(tr.pct) }]}>{tr.pct}</Text>
            </View>
          ))}
        </Card>
      ) : null}

      {p.marketHistory.length > 1 ? (
        <Card style={styles.tableCard}>
          <SectionLabel style={{ marginBottom: 4 }}>Market value</SectionLabel>
          <MarketChart points={p.marketHistory} color={t.accent} grid={t.surface} ink={t.mute} onHold={setChartHeld} />
        </Card>
      ) : null}


    </>
  );

  const career = (
    <>
      {p.seasons.length ? seasonTable('Club career', p.seasons, p.careerTotal, p.keeper) : null}
      {p.international.length ? seasonTable('International', p.international, undefined, false, p.keeper) : null}
    </>
  );

  const transfers = (
    <Card style={styles.tableCard}>
      <SectionLabel style={{ marginBottom: 10 }}>Transfer history</SectionLabel>
      {p.transfers.map((tr, i) => (
        <View key={`${tr.club}-${tr.joined}-${i}`} style={[styles.row, i === p.transfers.length - 1 && { borderBottomWidth: 0 }]}>
          <TeamLogo
            source={tr.badge ? { uri: tr.badge } : undefined}
            name={parentClub(tr.club)}
            color={t.accent}
            label={tr.club.slice(0, 3).toUpperCase()}
            size={26}
            fontSize={8}
          />
          <View style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
            <Text style={styles.compName} numberOfLines={1}>
              {tr.from ? `${tr.from} → ${tr.club}` : tr.club}
            </Text>
            <Text style={styles.club} numberOfLines={1}>
              {[tr.kind, tr.joined && tr.departed ? `${tr.joined} – ${tr.departed}` : tr.joined || tr.date]
                .filter(Boolean).join(' · ') || 'Club spell'}
            </Text>
          </View>
          {tr.fee ? <Text style={styles.fee}>{tr.fee}</Text> : null}
        </View>
      ))}
    </Card>
  );

  const trophies = (
    <Card style={styles.tableCard}>
      <SectionLabel style={{ marginBottom: 10 }}>Honours</SectionLabel>
      {p.trophies.map((tr, i) => (
        <View key={`${tr.club}-${tr.league}-${i}`} style={[styles.row, i === p.trophies.length - 1 && { borderBottomWidth: 0 }]}>
          <TrophyLogo name={tr.league} size={26} plain />
          <View style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
            <Text style={styles.trophyName} numberOfLines={1}>{tr.league}</Text>
            <Text style={styles.club} numberOfLines={1}>
              {[tr.club, tr.won.length ? tr.won.join(', ') : null].filter(Boolean).join(' · ')}
            </Text>
            {tr.runnerUp.length ? <Text style={styles.runnerUp}>Runner-up {tr.runnerUp.join(', ')}</Text> : null}
          </View>
          {tr.won.length ? (
            <View style={styles.trophyCount}>
              <MaterialCommunityIcons name="trophy" size={13} color="#C8901A" />
              <Text style={styles.trophyCountTxt}>{tr.won.length}</Text>
            </View>
          ) : null}
        </View>
      ))}
    </Card>
  );

  return (
    <View style={styles.root}>
      <LinearGradient colors={[t.headerA, t.headerB, t.headerB]} locations={[0, 0.6, 1]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 10, paddingHorizontal: 16, paddingBottom: 20 }}>
        <View style={styles.topRow}>
          <BackButton />
          <View style={{ flex: 1 }} />
        </View>
        <View style={styles.idRow}>
          <View style={styles.photo}>
            {photo ? (
              <Image
                source={{ uri: photo }}
                style={{ width: '100%', height: '100%' }}
                contentFit="cover"
                onError={() => setShot((n) => n + 1)}
              />
            ) : (
              <Stripe a="rgba(255,255,255,0.18)" b="rgba(255,255,255,0.08)" step={12} label="photo" labelColor="rgba(255,255,255,0.7)" />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{p.name}</Text>
            {/* A link, now that app/team/[id].tsx is the real club page. The
                player's club carries FotMob's own id, so this opens it exactly
                rather than resolving the name again. When it does not, the name
                is resolved with the squad the player's competition says it is —
                without that, a women's player's club opened the men's page
                (data/tier.ts). */}
            {p.teamName ? (
              <Pressable
                style={styles.teamRow}
                onPress={() => go(p.teamNav || (p.teamId ? teamNavForId(p.teamId) : teamNavForName(p.teamName, rowTier(p.teamName, p.leagueName))))}
              >
                <TeamLogo
                  source={p.teamId ? { uri: playerTeamLogo(p.teamId) } : undefined}
                  name={parentClub(p.teamName)}
                  color={p.teamColor}
                  label={p.teamName.slice(0, 3).toUpperCase()}
                  size={20}
                  fontSize={7}
                />
                <Text style={styles.teamName} numberOfLines={1}>{p.teamName}</Text>
                {p.shirt ? <Text style={styles.num}>· #{p.shirt}</Text> : null}
              </Pressable>
            ) : null}
            <View style={styles.posRow}>
              {p.flag ? <Flag uri={p.flag} width={15} height={10} /> : null}
              <Text style={styles.pos} numberOfLines={1}>
                {[p.position, p.altPositions].filter(Boolean).join(' · ')}
              </Text>
            </View>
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
        scrollEnabled={!chartHeld}
        style={{ flex: 1 }}
      >
        {tabDefs.map((tb) => (
          <ScrollView key={tb.id} style={{ width }} scrollEnabled={!chartHeld} showsVerticalScrollIndicator={false} contentContainerStyle={[styles.body, { paddingBottom: 28 }]}>
            {tb.id === 'overview' ? overview : tb.id === 'matches' ? matches : tb.id === 'career' ? career : tb.id === 'transfers' ? transfers : trophies}
          </ScrollView>
        ))}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  eyebrow: { flex: 1, color: 'rgba(255,255,255,0.6)', fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', fontFamily: fonts.medium },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  photo: { width: 76, height: 76, borderRadius: 38, overflow: 'hidden', borderWidth: 3, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(255,255,255,0.08)' },
  name: { color: '#fff', fontFamily: fonts.bold, fontSize: 22, letterSpacing: -0.3, lineHeight: 27 },
  teamRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 6 },
  teamName: { flexShrink: 1, color: 'rgba(255,255,255,0.85)', fontSize: 13, fontFamily: fonts.semibold },
  num: { color: 'rgba(255,255,255,0.45)', fontSize: 12, fontFamily: fonts.regular },
  posRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  pos: { flexShrink: 1, color: 'rgba(255,255,255,0.6)', fontSize: 12, fontFamily: fonts.regular },
  body: { padding: 14, gap: 12 },

  injury: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(224,57,62,0.14)', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12 },
  injuryTxt: { flex: 1, color: t.red, fontSize: 12, fontFamily: fonts.semibold },

  bareCard: { paddingHorizontal: 16, paddingVertical: 14 },
  bareTitle: { fontSize: 14, fontFamily: fonts.semibold, color: t.text, marginBottom: 5 },
  bareTxt: { fontSize: 12, color: t.mute, fontFamily: fonts.regular, lineHeight: 18 },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 },
  infoCell: { width: '50%', paddingRight: 8, marginBottom: 12 },
  infoLabel: { fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', color: t.mute, fontFamily: fonts.medium },
  infoValue: { fontSize: 14, fontFamily: fonts.semibold, color: t.text, marginTop: 1 },

  tableCard: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  headCell: { fontSize: 10, fontFamily: fonts.semibold, letterSpacing: 0.3, textTransform: 'uppercase', color: t.mute },
  cell: { width: 34, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  rowLeft: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  yearRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  year: { fontSize: 13, fontFamily: fonts.semibold, color: t.text, fontVariant: ['tabular-nums'] },
  nowDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.green },
  club: { fontSize: 11, color: t.mute, fontFamily: fonts.regular, marginTop: 1 },
  compName: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  val: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 16, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  totalRow: { borderBottomWidth: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.cardBorder, marginTop: 2 },
  totalLabel: { fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', color: t.mute, fontFamily: fonts.semibold },

  traitNote: { fontSize: 11, color: t.mute, fontFamily: fonts.regular, marginBottom: 10 },
  traitRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 9 },
  traitLabel: { width: 108, fontSize: 12, color: t.sub, fontFamily: fonts.medium },
  traitTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: t.surface, overflow: 'hidden' },
  traitFill: { height: '100%', borderRadius: 3 },
  traitPct: { width: 24, textAlign: 'right', fontFamily: fonts.rowBold, fontSize: 12, lineHeight: 14, fontVariant: ['tabular-nums'], includeFontPadding: false },

  trophyName: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  runnerUp: { fontSize: 10, color: t.mute, fontFamily: fonts.regular, marginTop: 2 },
  trophyCount: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(200,144,26,0.18)', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 },
  trophyCountTxt: { color: '#D9A23A', fontSize: 12, fontFamily: fonts.bold, fontVariant: ['tabular-nums'] },

  listCard: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  formHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  formStrip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  formTile: { width: 20, height: 20, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  formTileTxt: { color: '#fff', fontFamily: fonts.rowBold, fontSize: 11, includeFontPadding: false },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  mDate: { width: 30, alignItems: 'center' },
  mDay: { color: t.text, fontSize: 16, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  mMon: { color: t.mute, fontSize: 10, fontFamily: fonts.medium, textTransform: 'uppercase', letterSpacing: 0.5 },
  mTop: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  mOpp: { flexShrink: 1, color: t.text, fontSize: 15, fontFamily: fonts.semibold },
  mSub: { color: t.mute, fontSize: 12, fontFamily: fonts.regular, marginTop: 2 },
  mScore: { minWidth: 44, height: 26, borderRadius: 7, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  mScoreTxt: { color: '#fff', fontSize: 14, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  mRate: { minWidth: 34, alignItems: 'center' },
  mBench: { color: t.mute, fontSize: 12, fontFamily: fonts.medium },
  recRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  recTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  oppName: { flexShrink: 1, fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  starMan: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: 'rgba(200,144,26,0.18)', paddingHorizontal: 4, paddingVertical: 1.5, borderRadius: 4 },
  starManTxt: { color: '#D9A23A', fontSize: 9, fontFamily: fonts.bold, letterSpacing: 0.4, textTransform: 'uppercase' },
  meta: { flexShrink: 1, fontSize: 10, color: t.mute, fontFamily: fonts.regular },
  marks: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 5 },
  mark: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  markCard: { width: 7, height: 10, borderRadius: 2 },
  markLabel: { fontSize: 11, fontFamily: fonts.semibold, color: t.sub },
  quiet: { fontSize: 11, color: t.mute, marginTop: 4, fontFamily: fonts.regular },
  scoreBig: { fontFamily: fonts.rowBold, fontSize: 14, lineHeight: 17, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  resultPip: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  resultTxt: { color: '#fff', fontFamily: fonts.bold, fontSize: 11 },
  recMid: { flex: 1, minWidth: 0, gap: 3 },
  recVs: { fontSize: 11, color: t.mute, fontFamily: fonts.medium, flexShrink: 0 },
  recScore: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 15, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  recBottom: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  recRight: { alignItems: 'flex-end', gap: 3, minWidth: 40 },
  mins: { fontSize: 10, color: t.mute, fontFamily: fonts.medium, fontVariant: ['tabular-nums'] },
  dnp: { fontSize: 10, color: t.mute, fontFamily: fonts.semibold, letterSpacing: 0.5 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  chipTxt: { fontSize: 11, fontFamily: fonts.bold, color: t.text },
  pipCard: { width: 6, height: 9, borderRadius: 1.5 },
  fee: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 16, color: t.accent, fontVariant: ['tabular-nums'], includeFontPadding: false },
  years: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 15, color: t.sub, fontVariant: ['tabular-nums'], includeFontPadding: false },
  bareNotes: { fontSize: 11, color: t.mute, fontFamily: fonts.regular, lineHeight: 17, marginTop: 10, paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.surface },
  sources: { fontSize: 10, color: t.mute, fontFamily: fonts.regular, textAlign: 'center', paddingTop: 2 },
});
