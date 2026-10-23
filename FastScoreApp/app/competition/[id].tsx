// The competition page.
//
// Built from data/league.ts, which is one FotMob response: the table, every
// fixture and result with its round, the season's leaderboards and the roll of
// past winners. It replaces a screen that drew a hash-generated competition out
// of data/logic.ts, and it is reached from the search tab, from a club's league
// line, and from a match's competition line.
//
// Same rule as the club and player pages: either a directory carries this
// competition and every line is real, or the screen says it does not.

import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, StyleSheet, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import Pressable from '../../components/Pressable';
import PageSkeleton from '../../components/PageSkeleton';
import BottomSheet from '../../components/BottomSheet';
import type { ScrollViewInstance } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { BackButton, UnderlineTabs } from '../../components/detail';
import { Card, SectionLabel, CompCrest, BenchFace, CountryFlag, go } from '../../components/ui';
import TeamLogo from '../../components/TeamLogo';
import StandingsTable, { LiveTableSwitch, TableLegend } from '../../components/StandingsTable';
import Bracket from '../../components/Bracket';
import { finalLabel } from '../../data/status';
import { loadLeague, cachedLeague, divisionOfNav, type LeagueView, type LeagueMatch } from '../../data/league';
import { liveTableFor, type LiveTable } from '../../data/table';
import { fsStandingsFor, withFsZones, type FsStandingsGroup } from '../../data/fs';
import { tableZoneColors, fsStyleLabel } from '../../data/zones';
import { fmbTeamLogo } from '../../data/fmb';
import { teamNavForId, teamNavForName } from '../../data/team';
import { leagueTier } from '../../data/tier';
import { fonts } from '../../theme';
import { useTheme } from '../../store';
import type { Theme } from '../../theme/theme';

// How often the live projection is rebuilt while matches are in play. The day
// union behind it is refreshed every 20s (data/warm.ts), so this is what decides
// how soon a goal moves a row rather than what drives the network.
const LIVE_MS = 15_000;

export default function CompetitionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const navId = String(id || '');
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const { width } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(t), [t]);

  // Which season is being looked at. Empty means the current one, which is what
  // the endpoint answers with when no season is asked for.
  const [season, setSeason] = useState('');
  const [picking, setPicking] = useState(false);
  // Which division of a tiered competition is on screen. Never empty once the
  // competition has divisions: a page showing four tiers at once is the thing
  // the picker exists to avoid, so it opens on the division the link named —
  // League B if the reader tapped League B on Home — and falls back to the first.
  const [division, setDivision] = useState(() => divisionOfNav(navId));
  const [pickingDiv, setPickingDiv] = useState(false);

  const [view, setView] = useState<LeagueView | null>(() => cachedLeague(navId) || null);
  const [looking, setLooking] = useState(!cachedLeague(navId));
  const [failed, setFailed] = useState('');

  // Every season this competition has, kept across a season change: the payload
  // for 2015/16 lists them too, but holding the list steady means the picker
  // does not flicker while a season loads.
  const [seasons, setSeasons] = useState<string[]>([]);
  useEffect(() => {
    if (view?.openable.length) setSeasons(view.openable);
    else if (view?.seasons.length) setSeasons(view.seasons);
  }, [view?.openable.length, view?.seasons.length]);

  useEffect(() => {
    let on = true;
    const warm = cachedLeague(navId, season);
    if (warm) { setView(warm); setLooking(false); setFailed(''); return; }
    setView(null); setLooking(true); setFailed('');
    loadLeague(navId, season)
      .then((v) => {
        if (!on) return;
        setView(v);
        setLooking(false);
        if (!v) setFailed('No directory has a record for this competition.');
      })
      .catch((e) => {
        if (!on) return;
        setLooking(false);
        setFailed(String(e?.message || e || 'lookup failed'));
      });
    return () => { on = false; };
  }, [navId, season]);

  // The table as it stands right now, not as it was published.
  //
  // A standings table is a statement about finished matches, so on a Saturday
  // afternoon the one on screen disagrees with the scores on the screen before
  // it — a club two goals up is still shown a place below the club it is
  // beating. projectLive applies every in-progress match from this competition
  // to a copy of the table and re-sorts (data/table.ts), which is the same
  // machinery the match screen's Table tab uses.
  //
  // Re-projected on a timer while anything is in play. The union underneath is
  // refreshed by the warmer every 20s, so asking faster than this would find the
  // same matches.
  const [live, setLive] = useState<LiveTable | null>(null);
  useEffect(() => {
    setLive(null);
    // A finished season cannot move. Projecting today's in-progress matches onto
    // 2019/20's final table would be nonsense — and worse, plausible-looking.
    if (!view?.table.length || !view.current) return;
    let on = true;
    const run = () => {
      liveTableFor(view.table, view.name, view.country)
        .then((next) => { if (on) setLive(next); })
        .catch(() => {});
    };
    run();
    const timer = setInterval(run, LIVE_MS);
    return () => { on = false; clearInterval(timer); };
  }, [view?.id, view?.table.length, view?.name, view?.country, view?.current]);

  // Champions by season, so the picker and the history rows agree.
  const champions = useMemo(() => {
    const map = new Map<string, { winner: string; winnerId: string }>();
    for (const w of view?.winners || []) map.set(w.season, { winner: w.winner, winnerId: w.winnerId });
    return map;
  }, [view?.winners]);
  const championOf = (name: string) => champions.get(name);

  // Which seasons can actually be opened.
  //
  // The roll of champions runs to 1888/89 for the Premier League, but FotMob
  // serves a season's data only back to 2010/11 — asking for 2005/06 silently
  // answers with the current season. So the older rows are shown (they are real
  // history) and are simply not tappable, rather than pretending to load and
  // landing on this year's table.
  const loadable = useMemo(() => new Set(seasons), [seasons]);

  // The page as it is being read: everything when no division is picked, and one
  // division's share of it when one is. Only the four per-division lists are
  // touched — the name, the crest, the season and the roll of champions belong to
  // the competition however it is being sliced.
  const divisions = view?.divisions || [];
  const shown = useMemo(() => {
    if (!view || !division) return view;
    return {
      ...view,
      fixtures: view.fixtures.filter((m) => m.division === division),
      results: view.results.filter((m) => m.division === division),
      groups: view.groups.filter((g) => g.division === division),
      leaders: view.leaders.filter((b) => b.division === division),
    };
  }, [view, division]);
  // A division that turns out to have no groups of its own still has a table, so
  // the Groups/Table tab must not vanish when one is picked.
  // Flashscore's standings for this competition, for its legend — the zone
  // names and colours exactly as Flashscore shows them (data/fs.ts). Only for
  // the current season; a past one keeps the bands its own table published.
  const [fsGroups, setFsGroups] = useState<FsStandingsGroup[]>([]);
  useEffect(() => {
    setFsGroups([]);
    if (!shown || shown.current === false) return;
    let on = true;
    // One lookup per division. Flashscore keeps "League A" … "League D" of the
    // Nations League as four separate competitions, and a single lookup with
    // every club in it locked onto whichever division had the most of them —
    // League C — leaving A, B and D on the other source's legend.
    const byDivision = new Map<string, string[]>();
    for (const r of shown.table || []) byDivision.set('', [...(byDivision.get('') || []), r.name]);
    for (const g of shown.groups || []) {
      const k = (g as any).division || '';
      byDivision.set(k, [...(byDivision.get(k) || []), ...g.rows.map((r) => r.name)]);
    }
    Promise.all([...byDivision.values()].map((teams) =>
      fsStandingsFor({ teams, leagueName: shown.name, country: shown.country }).catch(() => [] as FsStandingsGroup[])))
      .then((lists) => {
        if (!on) return;
        // The same Flashscore group can come back twice; keep it once.
        const seen = new Set<string>();
        const all: FsStandingsGroup[] = [];
        for (const g of lists.flat()) {
          const key = `${g.name}|${g.rows.map((r) => r.name).join(',')}`;
          if (!seen.has(key)) { seen.add(key); all.push(g); }
        }
        setFsGroups(all);
      })
      .catch(() => {});
    return () => { on = false; };
  }, [shown?.name, shown?.country, shown?.current]);

  const groupsShown = (shown?.groups || []).map((g) => ({ ...g, rows: withFsZones(g.rows, fsGroups) }));

  // A picked division must not outlive the page it was picked on. Changing season
  // — or navigating to another competition — can produce a view with different
  // divisions, or none, and a stale pick would filter every list down to nothing
  // and read as a competition with no fixtures.
  useEffect(() => {
    if (!divisions.length) return;
    // Settle on a real division rather than clearing: an unrecognised pick (a
    // season that ran different tiers, a link naming a division this competition
    // no longer has) would otherwise leave the page showing all of them.
    if (!division || !divisions.includes(division)) setDivision(divisions[0]);
  }, [division, divisions]);

  const playing = live?.playing || 0;
  // Official by default; the projection is one tap away.
  // Live first: while matches are in play the projected table is the one people
  // open this for. The switch (shown only then) goes back to the official one.
  const [liveTable, setLiveTable] = useState(true);
  const tableRows = withFsZones(live?.rows.length ? (liveTable ? live.rows : live.official) : (shown?.table || []), fsGroups);

  const tabs = useMemo(() => {
    if (!shown) return [];
    if (shown.summaryOnly) {
      return [
        { id: 'season', label: 'Season' },
        ...(shown.winners.length ? [{ id: 'history', label: 'History' }] : []),
      ];
    }
    return [
      // A competition played in groups has no single table; it has eight of
      // them, and they belong under the same tab.
      ...(shown.table.length || shown.groups.length ? [{ id: 'table', label: shown.groups.length ? 'Groups' : 'Table' }] : []),
      ...(shown.bracket.length || shown.bracketFormat?.length ? [{ id: 'knockout', label: 'Play-offs' }] : []),
      ...(shown.fixtures.length ? [{ id: 'fixtures', label: 'Fixtures' }] : []),
      ...(shown.results.length ? [{ id: 'results', label: 'Results' }] : []),
      ...(shown.leaders.length ? [{ id: 'stats', label: 'Stats' }] : []),
      ...(shown.winners.length ? [{ id: 'history', label: 'History' }] : []),
    ];
  }, [shown]);
  const tabIds = tabs.map((x) => x.id);
  const [tab, setTab] = useState('table');
  const pager = useRef<ScrollViewInstance>(null);

  // The first tab a competition has is not always the table — a cup has none —
  // so the selection follows whatever the page actually offers.
  useEffect(() => {
    if (tabIds.length && !tabIds.includes(tab)) setTab(tabIds[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabIds.join(',')]);

  const goToTab = (next: string) => {
    const i = tabIds.indexOf(next);
    if (i < 0) return;
    setTab(next);
    pager.current?.scrollTo({ x: i * width, animated: true });
  };
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    const next = tabIds[i];
    if (next && next !== tab) setTab(next);
  };

  if (!view) {
    return <PageSkeleton failed={!looking} failedTitle="Couldn't load this competition" />;
  }

  // `shown` is null only when `view` is, and that is handled above. Aliased so
  // the render reads the filtered page without a non-null assertion on every use.
  const page = shown || view;

  const header = (
    <View style={{ paddingTop: insets.top + 10, paddingHorizontal: 16, paddingBottom: 20, backgroundColor: '#0B1626', overflow: 'hidden' }}>
      <LinearGradient
        colors={[t.headerA, t.headerB, t.headerB]}
        locations={[0, 0.6, 1]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.topRow}>
        <BackButton />
      </View>
      <View style={styles.idRow}>
        <CompCrest size={54} radius={12} color={view.color} label={view.mono} logo={view.logo} fontSize={14} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={2}>{view.name}</Text>
          <View style={styles.subRow}>{view.country ? <CountryFlag country={view.country} width={15} /> : null}<Text style={[styles.sub, { marginTop: 0 }]} numberOfLines={1}>{view.country}</Text></View>
        </View>
      </View>

      {/* The controls get a row of their own under the name.
          Sitting beside it, two of them took the width the competition is
          actually called — "UEFA Nations League" wrapped to nothing while a
          season and a division sat next to it. Here they are full-size, left
          aligned, and the name has the line to itself.

          The season is a control, not a label: every past season is a tap away
          and the whole page is rebuilt for whichever is chosen. A competition
          played in divisions gets the same control for those, because it is four
          competitions sharing a name and only one of them can be read at a
          time. */}
      {divisions.length > 1 || seasons.length > 1 || view.season ? (
        <View style={styles.headBtns}>
          {divisions.length > 1 ? (
            <Pressable style={styles.seasonBtn} onPress={() => setPickingDiv(true)}>
              <Text style={styles.seasonBtnTxt} numberOfLines={1}>{division || divisions[0]}</Text>
              <MaterialCommunityIcons name="chevron-down" size={15} color="#fff" />
            </Pressable>
          ) : null}
          {seasons.length > 1 ? (
            <Pressable style={styles.seasonBtn} onPress={() => setPicking(true)}>
              <Text style={styles.seasonBtnTxt}>{view.season}</Text>
              <MaterialCommunityIcons name="chevron-down" size={15} color="#fff" />
            </Pressable>
          ) : view.season ? (
            <View style={styles.seasonFlat}>
              <Text style={styles.seasonBtnTxt}>{view.season}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  // Same sheet as the season picker, with "All divisions" first so the complete
  // page is always one tap away.
  const divisionPicker = (
    <BottomSheet visible={pickingDiv} onClose={() => setPickingDiv(false)}>
          <Text style={styles.sheetTitle}>Division</Text>
          <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            {divisions.map((d, i, a) => {
              const on = d === division;
              const count = view.fixtures.filter((m) => m.division === d).length
                + view.results.filter((m) => m.division === d).length;
              return (
                <Pressable
                  key={d}
                  style={[styles.seasonRow, i === a.length - 1 && { borderBottomWidth: 0 }]}
                  onPress={() => { setPickingDiv(false); setDivision(d); }}
                >
                  <Text style={[styles.seasonTxt, on && { color: t.accent, fontFamily: fonts.bold }]}>{d}</Text>
                  <View style={{ flex: 1 }} />
                  {/* How much of the competition this is, so the choice is not
                      blind — a division with no fixtures filed reads as 0. */}
                  <Text style={styles.champTxt}>{`${count} matches`}</Text>
                  {on ? <MaterialCommunityIcons name="check" size={16} color={t.accent} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
    </BottomSheet>
  );

  const picker = (
    <BottomSheet visible={picking} onClose={() => setPicking(false)}>
          <Text style={styles.sheetTitle}>Season</Text>
          <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            {seasons.map((sName, i) => {
              const on = sName === view.season;
              // Who won it, from the same roll of champions the History tab
              // draws — a season reads as a season with the holder beside it.
              const champ = championOf(sName);
              return (
                <Pressable
                  key={sName}
                  style={[styles.seasonRow, i === seasons.length - 1 && { borderBottomWidth: 0 }]}
                  onPress={() => {
                    setPicking(false);
                    // The newest season is the one the endpoint returns without
                    // being asked, so it is requested as "no season" — that way
                    // it shares a cache entry with the page's first load.
                    setSeason(i === 0 ? '' : sName);
                  }}
                >
                  <Text style={[styles.seasonTxt, on && { color: t.accent, fontFamily: fonts.bold }]}>{sName}</Text>
                  <View style={{ flex: 1 }} />
                  {champ ? (
                    <View style={styles.champRow}>
                      <Text style={styles.champTxt} numberOfLines={1}>{champ.winner}</Text>
                      <TeamLogo
                        source={champ.winnerId ? { uri: fmbTeamLogo(champ.winnerId) } : undefined}
                        name={champ.winner}
                        color={t.accent}
                        label={champ.winner.slice(0, 3).toUpperCase()}
                        size={20}
                        fontSize={7}
                      />
                    </View>
                  ) : null}
                  {on ? <MaterialCommunityIcons name="check" size={16} color={t.accent} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
    </BottomSheet>
  );

  const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

  // Which side lost a finished match, for dimming it.
  const lost = (m: LeagueMatch, side: 'home' | 'away') => {
    if (m.live) return false;
    const h = parseInt(String(m.homeScore), 10), a = parseInt(String(m.awayScore), 10);
    if (!isFinite(h) || !isFinite(a) || h === a) return false;
    return side === 'home' ? h < a : a < h;
  };

  // One row per fixture, in the same shape the Home list uses: time or status on
  // the left, the two clubs stacked, the score on the right.
  const matchRow = (m: LeagueMatch, last: boolean) => (
    <Pressable key={m.id} style={[styles.match, last && { borderBottomWidth: 0 }]} onPress={() => go(m.nav)}>
      {/* The day is the header above; the row keeps only what differs per
          match — the kick-off time, the live minute, or how it finished. */}
      <View style={styles.timeCol}>
        <Text
          style={[styles.time, m.played && { color: t.mute }, m.live && { color: t.live, fontFamily: fonts.rowBold }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {m.played ? finalLabel(m.label).main : m.label}
        </Text>
        {m.played && finalLabel(m.label).sub ? <Text style={[styles.timeSub, { color: t.mute }]}>{finalLabel(m.label).sub}</Text> : null}
      </View>
      <View style={[styles.vRule, { backgroundColor: t.divider }]} />
      <View style={{ flex: 1, gap: 5, minWidth: 0 }}>
        {([['home', m.home, m.homeId, m.homeScore], ['away', m.away, m.awayId, m.awayScore]] as const).map(
          ([side, name, teamId, score]) => (
            <View key={side} style={styles.side}>
              <TeamLogo
                source={teamId ? { uri: fmbTeamLogo(teamId) } : (side === 'home' ? m.homeLogo : m.awayLogo) ? { uri: (side === 'home' ? m.homeLogo : m.awayLogo)! } : undefined}
                name={name}
                color={t.accent}
                label={name.slice(0, 3).toUpperCase()}
                size={18}
                fontSize={7}
              />
              {/* The side that won reads in full; the other steps back. */}
              <Text style={[styles.club, lost(m, side) && { color: t.mute, fontFamily: fonts.medium }]} numberOfLines={1}>{name}</Text>
              <Text style={[styles.score, m.live && { color: t.live }, lost(m, side) && { color: t.mute }]}>{score || ''}</Text>
            </View>
          )
        )}
      </View>
    </Pressable>
  );

  // Fixtures and results are long — a full season is several hundred rows — so
  // each page holds one round at a time, the way the competition is actually
  // played, with the nearest round first.
  //
  // A competition played in divisions is split by division as well as by round.
  // Its divisions number their rounds from one apiece, so merging them on the
  // round alone put three tiers' fixtures under a single "Round 1" — twenty-four
  // matches between teams that never play each other. `division` is set only when
  // divisions were merged (see withSiblings in data/league.ts), so every
  // single-division competition is grouped exactly as before.
  const ROUNDS = 12;
  type Block = { key: string; division: string; round: string; list: LeagueMatch[] };
  const byRound = (rows: LeagueMatch[]): Block[] => {
    const groups = new Map<string, Block>();
    for (const m of rows) {
      // FotMob numbers its rounds; Flashscore names them ("1/32-finals", "Round 7").
      const round = !m.round ? m.date : /^\d+$/.test(m.round) ? `Round ${m.round}` : m.round.charAt(0).toUpperCase() + m.round.slice(1);
      const division = m.division || '';
      const key = division ? `${division} · ${round}` : round;
      const block = groups.get(key) || { key, division, round, list: [] };
      block.list.push(m);
      groups.set(key, block);
    }
    // The cap is per division, not per page: a flat twelve would have shown all
    // of A, some of B and none of C.
    const divisions = new Set(rows.map((m) => m.division || '')).size || 1;
    return [...groups.values()].slice(0, ROUNDS * divisions);
  };

  // A round runs over several days, so its matches are listed under each day —
  // "Sat 20 Sep" — the way Flashscore and Sofascore list a competition, rather
  // than every row carrying its own full date in a column too narrow for it.
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayLabel = (at: number) => {
    if (!at) return '';
    const d = new Date(at), now = new Date();
    const same = (x: Date, y: Date) => x.toDateString() === y.toDateString();
    const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
    const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
    const base = `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
    if (same(d, now)) return `Today · ${base}`;
    if (same(d, tomorrow)) return `Tomorrow · ${base}`;
    if (same(d, yesterday)) return `Yesterday · ${base}`;
    return base;
  };
  const byDay = (list: LeagueMatch[]) => {
    const out: { key: string; label: string; list: LeagueMatch[] }[] = [];
    for (const m of list) {
      const key = m.at ? new Date(m.at).toDateString() : m.date;
      let g = out.find((x) => x.key === key);
      if (!g) { g = { key, label: dayLabel(m.at) || m.date, list: [] }; out.push(g); }
      g.list.push(m);
    }
    for (const g of out) g.list.sort((a, b) => (a.at || 0) - (b.at || 0));
    return out;
  };

  // A card per round. In a competition played in divisions the division is the
  // heading and the round sits under it in the accent colour, because "League A"
  // and "Round 1" are two different facts and running them together into one
  // grey line ("A · Grp. 1") was the thing nobody could read. A competition with
  // one division keeps the plain single heading it always had.
  const matchList = (rows: LeagueMatch[]) => (
    <>
      {byRound(rows).map((b) => (
        <Card key={b.key} style={styles.card}>
          {b.division && !division ? (
            <View style={styles.blockHead}>
              <View style={[styles.divisionTag, { backgroundColor: t.accentSoft }]}>
                <Text style={[styles.divisionTxt, { color: t.accent }]} numberOfLines={1}>{b.division}</Text>
              </View>
              <SectionLabel style={{ marginBottom: 0 }}>{b.round}</SectionLabel>
            </View>
          ) : (
            <SectionLabel style={{ marginBottom: 10 }}>{b.round}</SectionLabel>
          )}
          {byDay(b.list).map((d, di) => (
            <View key={d.key}>
              <Text style={[styles.dayHead, di > 0 && { marginTop: 10 }]}>{d.label}</Text>
              {d.list.map((m, i) => matchRow(m, i === d.list.length - 1))}
            </View>
          ))}
        </Card>
      ))}
    </>
  );

  const stats = (
    <>
      {page.leaders.map((board) => (
        // Keyed on the division too: three divisions publish three boards called
        // "Top scorer", and the title alone is not a unique key for them.
        <Card key={`${board.division || ''}-${board.title}`} style={styles.card}>
          {board.division && !division ? (
            <View style={styles.blockHead}>
              <View style={[styles.divisionTag, { backgroundColor: t.accentSoft }]}>
                <Text style={[styles.divisionTxt, { color: t.accent }]} numberOfLines={1}>{board.division}</Text>
              </View>
              <SectionLabel style={{ marginBottom: 0 }}>{board.title}</SectionLabel>
            </View>
          ) : (
            <SectionLabel style={{ marginBottom: 10 }}>{board.title}</SectionLabel>
          )}
          {board.players.map((p, i, a) => (
            <Pressable
              key={`${p.name}-${i}`}
              style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}
              onPress={() => go(p.nav)}
            >
              <Text style={[styles.rank, i === 0 && { color: t.accent }]}>{i + 1}</Text>
              <BenchFace photo={p.photo} color={t.accent} size={34} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.playerName} numberOfLines={1}>{p.name}</Text>
                <Text style={styles.meta} numberOfLines={1}>{p.team}</Text>
              </View>
              <Text style={[styles.value, i === 0 && { color: t.accent }]}>{p.value}</Text>
            </Pressable>
          ))}
        </Card>
      ))}
    </>
  );

  const history = (
    <Card style={styles.card}>
      <SectionLabel style={{ marginBottom: 10 }}>Past winners</SectionLabel>
      {view.winners.slice(0, 40).map((w, i, a) => (
        // The season on the left opens that season's page; the champion sits on
        // the right with their crest, and opens the club.
        <View key={w.season} style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}>
          <Pressable
            onPress={() => setSeason(w.season === seasons[0] ? '' : w.season)}
            disabled={!loadable.has(w.season)}
            hitSlop={6}
          >
            {/* A season that can be opened says so with a chevron, the way a
                list row does — it used to be underlined like a web link. */}
            <View style={styles.seasonCell}>
              <Text style={[styles.season, w.season === view.season && { color: t.accent }]}>{w.season}</Text>
              {loadable.has(w.season) && w.season !== view.season ? <MaterialCommunityIcons name="chevron-right" size={14} color={t.mute} /> : null}
            </View>
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable
            style={styles.champion}
            onPress={() => go(w.winnerId ? teamNavForId(w.winnerId) : teamNavForName(w.winner, leagueTier(view.name)))}
          >
            <View style={{ alignItems: 'flex-end', minWidth: 0, flexShrink: 1 }}>
              <Text style={styles.playerName} numberOfLines={1}>{w.winner}</Text>
              {w.runnerUp ? <Text style={styles.meta} numberOfLines={1}>Runner-up {w.runnerUp}</Text> : null}
            </View>
            <TeamLogo
              source={w.winnerId ? { uri: fmbTeamLogo(w.winnerId) } : undefined}
              name={w.winner}
              color={t.accent}
              label={w.winner.slice(0, 3).toUpperCase()}
              size={24}
              fontSize={8}
            />
          </Pressable>
        </View>
      ))}
    </Card>
  );

  const table = (
    <>
      {/* Said outright rather than left to be inferred from a moving row: the
          table is not the published one while this is on screen. */}
      {playing ? <LiveTableSwitch playing={playing} live={liveTable} onChange={setLiveTable} /> : null}
      {/* What this season's record actually amounts to. Said plainly, so a page
          with one tab reads as the limit of what is published rather than as a
          page that failed to load. */}
      {view.tableOnly ? (
        <Text style={styles.seasonNote}>{`Only the final table is available for ${view.season}.`}</Text>
      ) : null}
      {groupsShown.length ? (
        groupsShown.map((g) => (
          // Keyed on the division too: three divisions each call their groups
          // "Group 1" to "Group 4", so the name alone is not unique.
          <View key={`${g.division || ''}-${g.name}`} style={{ gap: 6 }}>
            {g.division && !division ? (
              <View style={styles.blockHead}>
                <View style={[styles.divisionTag, { backgroundColor: t.accentSoft }]}>
                  <Text style={[styles.divisionTxt, { color: t.accent }]} numberOfLines={1}>{g.division}</Text>
                </View>
                <SectionLabel style={{ marginBottom: 0 }}>{g.name}</SectionLabel>
              </View>
            ) : (
              <SectionLabel>{g.name}</SectionLabel>
            )}
            <StandingsTable rows={g.rows} legend={false} tier={leagueTier(view.name)} />
          </View>
        )).concat(<TableLegend key="legend" groups={groupsShown.map((g) => g.rows)} />)
      ) : (
        <StandingsTable rows={tableRows} tier={leagueTier(view.name)} />
      )}
    </>
  );

  // The bracket, drawn as one — a column per round with each tie centred
  // between the two that feed it, elbow connectors between them, and the final
  // on the right. See components/Bracket.tsx.
  // The play-offs. Drawn: the bracket. Not drawn yet: who is in the play-off
  // places of the table right now, grouped by the place exactly as the legend
  // names it, and the rounds still to come — the stage Flashscore lists before
  // the draw, where a league phase used to read as the whole season.
  // "League A/B" is the Nations League's promotion/relegation play-off between
  // two divisions, which its label never calls a play-off.
  const PLAYOFF_ZONE = /play.?offs?|knockout|quarter.?final|semi.?final|round of \d+|\/\d+-final|next round|league [a-d]\/[a-d]/i;
  const playoffRows = [...tableRows, ...groupsShown.flatMap((g) => g.rows.map((r) => ({ ...r, group: g.name })))]
    .filter((r: any) => r.zoneLabel && PLAYOFF_ZONE.test(r.zoneLabel));
  const playoffZones = (() => {
    const by = new Map<string, any[]>();
    for (const r of playoffRows) by.set(r.zoneLabel!, [...(by.get(r.zoneLabel!) || []), r]);
    return [...by.entries()];
  })();
  const playoffColors = tableZoneColors(playoffZones.map(([l]) => l));
  const bracket = view.bracket.length ? (
    <Card style={styles.card}>
      <Bracket rounds={view.bracket} />
    </Card>
  ) : (
    <>
      {playoffZones.map(([label, rows]) => (
        <Card key={label} style={styles.card}>
          <View style={styles.zoneHead}>
            <View style={[styles.zoneDot, { backgroundColor: playoffColors.get(label) }]} />
            <Text style={styles.zoneTitle}>{fsStyleLabel(label)}</Text>
          </View>
          <Text style={styles.zoneSub}>Currently qualifying</Text>
          {rows.map((r: any, i: number) => (
            <Pressable key={r.name + i} style={[styles.row, i === rows.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(r.nav?.type === 'team' ? r.nav : teamNavForName(r.name, leagueTier(view.name)))}>
              <TeamLogo source={r.logo ? { uri: r.logo } : undefined} name={r.name} color={r.color || t.accent} label={r.name.slice(0, 3).toUpperCase()} size={24} fontSize={8} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.playerName} numberOfLines={1}>{r.name}</Text>
                <Text style={styles.meta} numberOfLines={1}>{[r.group, `${ordinal(r.pos)} · ${r.pts} pts`].filter(Boolean).join(' · ')}</Text>
              </View>
            </Pressable>
          ))}
        </Card>
      ))}
      {view.bracketFormat?.length ? (
        <Card style={styles.card}>
          <SectionLabel style={{ marginBottom: 6 }}>Format</SectionLabel>
          {view.bracketFormat.map((r, i, a) => (
            <View key={r.stage + i} style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}>
              <MaterialCommunityIcons name={i === a.length - 1 ? 'trophy-outline' : 'tournament'} size={18} color={t.mute} />
              <Text style={[styles.playerName, { flex: 1 }]}>{r.stage}</Text>
              <Text style={styles.meta}>{r.ties === 1 ? '1 match' : `${r.ties} ties`}</Text>
            </View>
          ))}
          <Text style={[styles.seasonNote, { marginTop: 8 }]}>The bracket appears here once the play-offs are drawn.</Text>
        </Card>
      ) : null}
    </>
  );

  // A season older than any table this app can reach. The roll of champions is
  // the whole of the record for it, and it is worth a page of its own rather
  // than a season the picker refuses to open.
  const summary = view.champion ? (
    <Card style={styles.card}>
      <SectionLabel style={{ marginBottom: 12 }}>{`${view.season} champions`}</SectionLabel>
      <Pressable
        style={styles.championRow}
        onPress={() => go(view.champion!.winnerId ? teamNavForId(view.champion!.winnerId) : teamNavForName(view.champion!.winner, leagueTier(view.name)))}
      >
        <TeamLogo
          source={view.champion.winnerId ? { uri: fmbTeamLogo(view.champion.winnerId) } : undefined}
          name={view.champion.winner}
          color={t.accent}
          label={view.champion.winner.slice(0, 3).toUpperCase()}
          size={44}
          fontSize={12}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.championName} numberOfLines={2}>{view.champion.winner}</Text>
          <Text style={styles.meta}>Winners</Text>
        </View>
        <MaterialCommunityIcons name="trophy" size={20} color="#C8901A" />
      </Pressable>
      {view.champion.runnerUp ? (
        <Pressable
          style={[styles.championRow, { borderBottomWidth: 0 }]}
          onPress={() => go(view.champion!.runnerUpId ? teamNavForId(view.champion!.runnerUpId) : teamNavForName(view.champion!.runnerUp, leagueTier(view.name)))}
        >
          <TeamLogo
            source={view.champion.runnerUpId ? { uri: fmbTeamLogo(view.champion.runnerUpId) } : undefined}
            name={view.champion.runnerUp}
            color={t.accent}
            label={view.champion.runnerUp.slice(0, 3).toUpperCase()}
            size={32}
            fontSize={10}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.playerName} numberOfLines={2}>{view.champion.runnerUp}</Text>
            <Text style={styles.meta}>Runners-up</Text>
          </View>
        </Pressable>
      ) : null}
      <Text style={styles.seasonNote}>
        There's no table for this season.
      </Text>
    </Card>
  ) : null;

  const pageFor = (which: string) =>
    which === 'season' ? summary
      : which === 'table' ? table
      : which === 'knockout' ? bracket
      : which === 'fixtures' ? matchList(page.fixtures)
      : which === 'results' ? matchList(page.results)
      : which === 'stats' ? stats
      : history;

  return (
    <View style={styles.root}>
      {header}
      {picker}
      {divisionPicker}
      <UnderlineTabs tabs={tabs} active={tab} onSelect={goToTab} />
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        style={{ flex: 1 }}
      >
        {tabs.map((x) => (
          <ScrollView key={x.id} style={{ width }} contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
            {pageFor(x.id)}
          </ScrollView>
        ))}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  note: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center', paddingHorizontal: 32 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { color: '#fff', fontFamily: fonts.bold, fontSize: 22, lineHeight: 27, letterSpacing: -0.2 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  sub: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontFamily: fonts.medium, marginTop: 3 },
  page: { padding: 14, paddingBottom: 28, gap: 12 },
  card: { padding: 16 },
  // Division heading: the tag and the round on one row, so a card costs no more
  // height than the single grey label it replaces.
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  divisionTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  divisionTxt: { fontSize: 11, fontFamily: fonts.bold, letterSpacing: 0.5, textTransform: 'uppercase' },
  match: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  timeCol: { width: 40, alignItems: 'center', justifyContent: 'center' },
  time: { fontSize: 13, fontFamily: fonts.rowMedium, color: t.sub, fontVariant: ['tabular-nums'] },
  timeSub: { fontSize: 9, fontFamily: fonts.rowBold, letterSpacing: 0.4, marginTop: 1 },
  dayHead: { fontSize: 12, fontFamily: fonts.semibold, color: t.mute, letterSpacing: 0.4, textTransform: 'uppercase', marginBottom: 2 },
  vRule: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', marginVertical: 2 },
  side: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  // 13.5, the size every other primary name on this screen uses (playerName,
  // tieName) — the fixture list was the odd one out.
  club: { flex: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  score: { fontFamily: fonts.rowBold, fontSize: 15, lineHeight: 18, minWidth: 16, textAlign: 'right', color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  rank: { width: 18, textAlign: 'center', fontFamily: fonts.rowBold, fontSize: 13, color: t.mute, fontVariant: ['tabular-nums'] },
  face: { width: 28, height: 28, borderRadius: 14, overflow: 'hidden', backgroundColor: t.surface },
  playerName: { fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  meta: { fontSize: 11, fontFamily: fonts.regular, color: t.mute, marginTop: 1 },
  value: { fontFamily: fonts.rowBold, fontSize: 15, lineHeight: 18, minWidth: 28, textAlign: 'right', color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  seasonCell: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  season: { minWidth: 62, fontSize: 12, fontFamily: fonts.semibold, color: t.mute },
  champion: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1, maxWidth: '70%' },
  tie: { paddingVertical: 9, gap: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  tieSide: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tieName: { flex: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  tieThrough: { fontFamily: fonts.bold },
  tieCaret: { fontSize: 9 },
  tieScore: { fontFamily: fonts.rowBold, fontSize: 15, lineHeight: 18, color: t.text, fontVariant: ['tabular-nums'], minWidth: 16, textAlign: 'right', includeFontPadding: false },
  legs: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 2, paddingLeft: 28 },
  leg: {},
  legTxt: { fontSize: 11, fontFamily: fonts.regular, color: t.mute },
  // Their own row under the name, left aligned with the crest above them, and
  // wrapping rather than squeezing if a division name runs long.
  headBtns: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 12 },
  // A season with nothing to choose between still reads as a chip, so the row
  // does not change shape between competitions.
  seasonFlat: { backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 6 },
  seasonBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 6 },
  seasonBtnTxt: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  sheetTitle: { fontSize: 14, letterSpacing: -0.1, fontFamily: fonts.bold, color: t.text, marginBottom: 8 },
  seasonRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  seasonTxt: { fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  champRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginRight: 8, flexShrink: 1 },
  champTxt: { fontSize: 12, fontFamily: fonts.regular, color: t.mute, flexShrink: 1 },
  championRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  zoneHead: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  zoneDot: { width: 14, height: 14, borderRadius: 4 },
  zoneTitle: { flex: 1, color: t.text, fontSize: 14, fontFamily: fonts.semibold },
  zoneSub: { color: t.mute, fontSize: 12, fontFamily: fonts.medium, letterSpacing: 0.3, textTransform: 'uppercase', marginTop: 8, marginBottom: 2 },
  championName: { fontSize: 17, fontFamily: fonts.bold, color: t.text },
  seasonNote: { fontSize: 12, fontFamily: fonts.regular, color: t.mute, lineHeight: 17, paddingHorizontal: 2 },
});
