// The club page.
//
// Built from data/team.ts, which is one FotMob response: squad, fixtures,
// results, table, transfers, honours, coach and ground. It replaces a screen
// that drew a hash-generated club out of data/logic.ts — plausible numbers for a
// club that did not exist — and it is reached from everywhere a club is named:
// the search tab, a match header, a standings row, a player's profile, the
// Favourites list.
//
// The same rule as the player page: either a directory knows this club and every
// line is real, or the screen says plainly that it does not.

import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, StyleSheet, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent, RefreshControl } from 'react-native';
import { Image } from 'expo-image';
import Pressable from '../../components/Pressable';
import { toggle as hapticToggle } from '../../data/haptics';
import SkeletonRows from '../../components/SkeletonRows';
import type { ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { BackButton, UnderlineTabs } from '../../components/detail';
import { Card, SectionLabel, FormBadge, RatingChip, CountryFlag, BenchFace, go } from '../../components/ui';
import IconButton from '../../components/IconButton';
import { compTitle, nameInNav, resultColor, shortSeason } from '../../data/look';
import TeamLogo from '../../components/TeamLogo';
import TrophyLogo from '../../components/TrophyLogo';
import StandingsTable from '../../components/StandingsTable';
import { loadTeam, cachedTeam, fsSquadFor, teamHistory, grouped, type TeamView, type TeamFixture, type SquadGroup } from '../../data/team';
import { isFollowed, toggleFollow, subscribeFollows, upgradeFollow } from '../../data/follows';
import { rowTier, tierLabel } from '../../data/tier';
import { leagueNavForId, leagueNavForName, leagueIdForName, loadLeague } from '../../data/league';
import { normTeam, matchScore } from '../../data/bzz';
import { wikiSquad } from '../../data/wiki';
import type { TableRowVM } from '../../data/logic';
import { fsStandingsFor, withFsZones, fsPlayersByName, type FsStandingsGroup } from '../../data/fs';
import { fonts } from '../../theme';
import { useTheme } from '../../store';
import type { Theme } from '../../theme/theme';
import { shortDate } from '../../data/status';

const ratingBg = (v: string): string => {
  const n = parseFloat(v);
  if (!isFinite(n) || n <= 0) return '#8A94A6';
  if (n >= 7.5) return '#1B8A5A';
  if (n >= 6.5) return '#2E7D32';
  if (n >= 6) return '#B0740B';
  return '#B03A2E';
};

export default function TeamScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const navId = String(id || '');
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const { width } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(t), [t]);

  const [view, setView] = useState<TeamView | null>(() => cachedTeam(navId) || null);
  const [looking, setLooking] = useState(!cachedTeam(navId));
  const [failed, setFailed] = useState('');
  // Bumped by pull-to-refresh and "Try again": the page loads afresh, keeping
  // whatever it already shows on screen until the new answer lands.
  const [reloadKey, setReloadKey] = useState(0);
  const [pulling, setPulling] = useState(false);
  const reload = () => { setPulling(true); setReloadKey((n) => n + 1); };

  useEffect(() => {
    let on = true;
    const warm = cachedTeam(navId);
    if (warm && !reloadKey) { setView(warm); setLooking(false); setFailed(''); return; }
    if (!reloadKey) { setView(null); setLooking(true); }
    setFailed('');
    loadTeam(navId)
      .then((v) => {
        if (!on) return;
        if (v || !reloadKey) setView(v);
        setLooking(false);
        setPulling(false);
        if (!v) setFailed('missing');
      })
      .catch(() => {
        if (!on) return;
        setLooking(false);
        setPulling(false);
        setFailed('error');
      });
    return () => { on = false; };
  }, [navId, reloadKey]);

  // Results from before this season.
  //
  // FotMob's team response is the current season only — six or seven matches in
  // August — so the last thirty are completed by walking ESPN's schedule back a
  // season at a time (teamHistory). It is a second directory, so it runs after
  // the page has drawn and the card fills in when it answers.
  const [history, setHistory] = useState<TeamFixture[]>([]);
  useEffect(() => {
    setHistory([]);
    if (!view) return;
    let on = true;
    teamHistory(view, 30)
      .then((rows) => { if (on) setHistory(rows); })
      .catch(() => {});
    return () => { on = false; };
  }, [view?.id]);
  // Whichever is longer: the backfill includes this season, so once it lands it
  // supersedes the short list rather than sitting beside it.
  const results = history.length > (view?.results.length || 0) ? history : (view?.results || []);

  // The table, for a club whose own record does not carry one.
  //
  // Two kinds of club arrive without it: one whose page was built from ESPN,
  // which serves this app no standings at all, and one in a competition FotMob
  // publishes in a shape its club response leaves out. Either way the division
  // has a table — it is on the competition rather than on the club — so it is
  // fetched from there and this club's row picked out by name.
  //
  // Runs after the page has drawn, like the results backfill, and adds the tab
  // when it answers.
  const [borrowed, setBorrowed] = useState<TableRowVM[]>([]);
  useEffect(() => {
    setBorrowed([]);
    // A Flashscore-built page carries its own league's table; a name search
    // for a competition that far down only ever finds a different one.
    if (!view || !view.leagueName || view.source === 'fs') return;
    let on = true;
    void (async () => {
      const id = view.leagueId || await leagueIdForName(view.leagueName, view.country);
      if (!on || !id) return;
      const lg = await loadLeague(`fmb:${id}`);
      if (!on || !lg) return;
      // A competition in groups has no single table, and the group holding this
      // club is the one worth showing — the same reason a club in MLS gets its
      // own conference.
      // Scored rather than compared: the two directories spell the same club
      // differently often enough that an exact match leaves the club unmarked in
      // its own table — ESPN's "LASK Linz" is "LASK" to FotMob. The best row
      // above the matcher's floor is this club's; ties go to nobody.
      const mine = normTeam(view.name);
      const best = (rows: typeof lg.table) => {
        let at = -1;
        let top = 0;
        rows.forEach((r, i) => {
          const score = matchScore(mine, normTeam(r.name));
          if (score > top) { top = score; at = i; }
        });
        return top >= 50 ? at : -1;
      };
      const group = lg.groups.find((g) => best(g.rows) >= 0);
      const rows = group?.rows.length ? group.rows : lg.table;
      if (!rows?.length) return;
      const at = best(rows);
      setBorrowed(rows.map((r, i) => ({ ...r, highlight: i === at })));
    })().catch(() => {});
    return () => { on = false; };
  }, [view?.id, view?.leagueName, view?.country]);
  // Flashscore's legend for it — the zone names, colours and order the
  // competition page shows — so the two pages never disagree about one table.
  const [fsGroups, setFsGroups] = useState<FsStandingsGroup[]>([]);
  const baseRows = borrowed.length ? borrowed : (view?.table || []);
  const baseKey = baseRows.map((r) => r.name).join('|');
  useEffect(() => {
    setFsGroups([]);
    if (!baseRows.length) return;
    let on = true;
    fsStandingsFor({ teams: baseRows.map((r) => r.name), leagueName: view?.leagueName, country: view?.country })
      .then((g) => { if (on) setFsGroups(g); })
      .catch(() => {});
    return () => { on = false; };
  }, [baseKey]);
  const tableRows = useMemo(() => withFsZones(baseRows, fsGroups), [baseKey, fsGroups]);

  // The squad, when the club's own record does not carry one.
  //
  // FotMob simply has no squad below a certain level — for Bari and Winterthur
  // its response lists every tab it holds and omits this one — and neither of
  // the other feeds will serve one to this app. Wikipedia does, in the same
  // template for every club in the world (data/wiki.ts), so a club page stops
  // losing its squad for the crime of being in Serie C.
  //
  // Loaded after the page has drawn, like the results backfill, and the country
  // goes with the name so another club's squad cannot be shown under this one.
  const [wikiPlayers, setWikiPlayers] = useState<SquadGroup[]>([]);
  useEffect(() => {
    setWikiPlayers([]);
    if (!view || view.squad.length || !view.name) return;
    let on = true;
    // Flashscore's first: this season's players, with their faces. Wikipedia's
    // for a club it does not have either.
    void (view.source === 'fs' ? Promise.resolve([]) : fsSquadFor(view.name, view.country, view.leagueName).catch(() => []))
      .then((own) => {
        if (!own.length) return on ? wikiSquad(view.name, view.country) : null;
        if (on) setWikiPlayers(own);
        return null;
      })
      .then(async (groups) => {
        if (!on || !groups) return;
        // Faces and profiles from Flashscore, matched on the full name and the club.
        const known = await fsPlayersByName(groups.flatMap((g) => g.players.map((pl) => pl.name)), view.name).catch(() => new Map());
        if (!on) return;
        // A lower-league club's Wikipedia list is often seasons old. Keep only the
        // names Flashscore still lists at this club; with none, show no squad.
        const confirmed = view.source === 'fs';
        setWikiPlayers(groups.map((g) => ({
          title: g.title,
          players: g.players.filter((pl) => !confirmed || known.has(pl.name)).map((pl) => ({
            id: '',
            name: pl.name,
            shirt: pl.shirt,
            role: g.title,
            age: '',
            country: pl.country,
            // Wikipedia is a squad list, not a statistics feed: it says who
            // plays for the club and nothing about how they have played.
            rating: '',
            goals: 0,
            assists: 0,
            injured: false,
            photo: known.get(pl.name)?.photo || '',
            nav: {
              type: 'player',
              name: pl.name,
              teamId: view.name,
              num: Number(pl.shirt) || null,
              pos: pl.role,
              pid: known.get(pl.name)?.path ? `fs:${known.get(pl.name)!.path}` : '',
              photo: known.get(pl.name)?.photo || '',
            },
          })),
        })).filter((g) => g.players.length) as SquadGroup[]);
      })
      .catch(() => {});
    return () => { on = false; };
  }, [view?.id, view?.name, view?.country]);
  const squadGroups = view?.squad.length ? view.squad : wikiPlayers;

  // Following is by name and country, the same identity the Favourites page and
  // the notifier use (data/follows.ts) — so starring a club here is the same
  // star as starring it there.
  const [fav, setFav] = useState(false);
  useEffect(() => {
    if (!view) return;
    // The squad, from the club's name and the competition it is in — the same
    // reading the feed rows and the follow store use (data/tier.ts).
    const tier = rowTier(view.name, view.leagueName);
    // A follow made before country/squad qualifiers existed still matches any
    // club sharing this name (data/follows.ts) — opening the real page is what
    // tells the follow store which one this actually is, so it is upgraded
    // right here rather than waiting on the user to unfollow and refollow.
    upgradeFollow(view.name, view.crest, view.country, tier);
    const sync = () => setFav(isFollowed(view.name, view.country, tier));
    sync();
    return subscribeFollows(sync);
  }, [view?.name, view?.country]);

  const tabs = useMemo(() => {
    if (!view) return [];
    return [
      { id: 'overview', label: 'Overview' },
      ...(view.results.length || view.fixtures.length ? [{ id: 'matches', label: 'Matches' }] : []),
      ...(squadGroups.length ? [{ id: 'squad', label: 'Squad' }] : []),
      ...(tableRows.length ? [{ id: 'table', label: 'Table' }] : []),
      ...(view.transfersIn.length || view.transfersOut.length ? [{ id: 'transfers', label: 'Transfers' }] : []),
      ...(view.trophies.length ? [{ id: 'honours', label: 'Honours' }] : []),
    ];
  }, [view, tableRows, squadGroups]);
  const tabIds = tabs.map((x) => x.id);
  const [tab, setTab] = useState('overview');
  const pager = useRef<ScrollViewInstance>(null);
  const programmatic = useRef(false);

  const goToTab = (next: string) => {
    const i = tabIds.indexOf(next);
    if (i < 0) return;
    programmatic.current = true;
    setTab(next);
    pager.current?.scrollTo({ x: i * width, animated: true });
  };
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    programmatic.current = false;
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    const next = tabIds[i];
    if (next && next !== tab) setTab(next);
  };

  if (!view) {
    // While loading, the shape of the page rather than a spinner on a blank
    // screen: the header block, the tab strip, and rows where the list will be.
    // If it does not come, a plain explanation and a way to try again.
    return (
      <View style={styles.root}>
        <View style={{ paddingTop: insets.top + 4, paddingHorizontal: 16, paddingBottom: 18, backgroundColor: t.header }}>
          <BackButton />
          {nameInNav(navId) ? (
            <Text style={[styles.name, { marginTop: 12 }]} numberOfLines={2}>{nameInNav(navId)}</Text>
          ) : looking ? (
          <View style={styles.skelHead}>
            <View style={styles.skelCrest} />
            <View style={{ gap: 8 }}>
              <View style={[styles.skelBar, { width: 150, height: 16 }]} />
              <View style={[styles.skelBar, { width: 90, height: 11 }]} />
            </View>
          </View>
          ) : null}
        </View>
        {looking ? (
          <View style={{ padding: 14 }}><SkeletonRows count={8} /></View>
        ) : (
          <View style={styles.state}>
            <MaterialCommunityIcons name={failed === 'error' ? 'cloud-off-outline' : 'shield-outline'} size={36} color={t.mute} />
            <Text style={styles.stateTitle}>{failed === 'error' ? 'Unable to load this team' : 'No team profile'}</Text>
            <Text style={styles.stateSub}>{failed === 'error' ? "The data source isn't answering right now." : 'There are no details for this club yet.'}</Text>
            {failed === 'error' ? (
              <Pressable onPress={reload} style={[styles.retry, { backgroundColor: t.accent }]}>
                <Text style={[styles.retryTxt, { color: t.onAccent }]}>Try again</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    );
  }

  const header = (
    <View style={{ paddingTop: insets.top + 4, paddingHorizontal: 16, paddingBottom: 18, backgroundColor: t.header }}>
      <View style={styles.topRow}>
        <BackButton />
        {/* Which club this is, not just that it is one: a women's or youth
            side is a separate club with the same name, and a page that only
            said "Club" gave the reader nothing to tell them apart. */}
        <Text style={styles.eyebrow}>
          {tierLabel(rowTier(view.name, view.leagueName), view.name) || ''}
        </Text>
        <IconButton style={{ marginRight: -10 }} onPress={() => { hapticToggle(!fav); toggleFollow(view.name, view.crest, view.country, rowTier(view.name, view.leagueName)); }} accessibilityLabel={fav ? 'Unfollow team' : 'Follow team'}>
          <MaterialCommunityIcons name={fav ? 'star' : 'star-outline'} size={26} color={fav ? t.amber : '#fff'} />
        </IconButton>
      </View>
      <View style={styles.idRow}>
        <View style={styles.crest}>
          <TeamLogo source={{ uri: view.crest }} name={view.name} color={view.color} label={view.mono} size={64} fontSize={16} onDark />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={2}>{view.name}</Text>
          {/* The competition opens its own page. The club's table carries
              FotMob's league id, so this is exact wherever the club is in one. */}
          <Pressable
            onPress={() => go(view.leagueNav || (view.leagueId ? leagueNavForId(view.leagueId) : leagueNavForName(view.leagueName, view.country)))}
            disabled={!view.leagueName}
          >
            <View style={styles.subRow}>
              <Text style={styles.sub} numberOfLines={1}>
                {[view.leagueName, view.country, shortSeason(view.season)].filter(Boolean).join('  ·  ')}
              </Text>
              {view.leagueName ? <MaterialCommunityIcons name="chevron-right" size={15} color="rgba(255,255,255,0.7)" /> : null}
            </View>
          </Pressable>
          {view.form.length ? (
            <View style={styles.formRow}>
              {view.form.map((f, i) => <FormBadge key={i} letter={f.letter} color={f.color} size={18} fontSize={9.5} radius={5} />)}
            </View>
          ) : null}
        </View>
      </View>
      {/* A national side stands where FIFA puts it. The league row would read
          its last qualifying group as if it were a season. */}
      {view.national ? (
        view.fifaRank ? (
          <View style={styles.standRow}>
            <Stat label="FIFA ranking" value={`#${view.fifaRank}`} first />
            {view.fifaPrevRank ? (
              <Stat
                label="Last release"
                value={view.fifaPrevRank === view.fifaRank
                  ? '='
                  : `${view.fifaPrevRank > view.fifaRank ? '▲' : '▼'} ${Math.abs(view.fifaPrevRank - view.fifaRank)}`}
              />
            ) : null}
          </View>
        ) : null
      ) : view.position ? (
        <View style={styles.standRow}>
          <Stat label="Position" value={ordinal(view.position)} first />
          <Stat label="Played" value={String(view.played)} />
          <Stat label="Points" value={String(view.points)} />
        </View>
      ) : null}
    </View>
  );

  // One match per row: the date, the opponent with the competition and
  // home/away under it, and the score in a box coloured by the result — from
  // this club's side — or the kick-off time for one still to come.
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const ourScore = (f: TeamFixture) => {
    const m = /^(\d+)\s*-\s*(\d+)(.*)$/.exec(f.score || '');
    if (!m) return { line: f.score, extra: '' };
    const [a, b] = f.home ? [m[1], m[2]] : [m[2], m[1]];
    return { line: `${a}–${b}`, extra: m[3].trim() };
  };
  const kickoff = (f: TeamFixture) => {
    if (!f.at) return '';
    const d = new Date(f.at);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const resultBg = (r: string) => resultColor(r, t.surface);
  const fixtureRow = (f: TeamFixture, i: number, last: boolean) => {
    const d = f.at ? new Date(f.at) : null;
    const sc = ourScore(f);
    return (
      <Pressable key={f.id || i} style={[styles.mRow, last && { borderBottomWidth: 0 }]} onPress={() => go(f.nav)}>
        <View style={styles.mDate}>
          <Text style={styles.mDay}>{d ? d.getDate() : '–'}</Text>
          <Text style={styles.mMon}>{d ? MON[d.getMonth()] : ''}</Text>
        </View>
        <TeamLogo
          source={f.opponentId ? { uri: `https://images.fotmob.com/image_resources/logo/teamlogo/${f.opponentId}.png` } : f.opponentLogo ? { uri: f.opponentLogo } : undefined}
          name={f.opponent}
          color={t.accent}
          label={f.opponent.slice(0, 3).toUpperCase()}
          size={28}
          fontSize={9}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.mOpp} numberOfLines={1}>{f.opponent}</Text>
          <Text style={styles.mSub} numberOfLines={1}>{[f.home ? 'Home' : 'Away', compTitle(f.competition)].filter(Boolean).join(' · ')}</Text>
        </View>
        {f.score ? (
          <View style={{ alignItems: 'center' }}>
            <View style={[styles.mScore, { backgroundColor: f.live ? t.live : resultBg(f.result) }]}>
              <Text style={[styles.mScoreTxt, !f.result && !f.live && { color: t.text }]}>{sc.line}</Text>
            </View>
            {sc.extra ? <Text style={styles.mExtra}>{sc.extra}</Text> : null}
          </View>
        ) : (
          <Text style={styles.mTime}>{kickoff(f)}</Text>
        )}
      </Pressable>
    );
  };

  // The next match, as a card of its own: both clubs, when, and in what.
  const nextCard = (f: TeamFixture) => {
    const d = f.at ? new Date(f.at) : null;
    const days = d ? Math.round((new Date(d.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000) : null;
    const when = days == null ? f.date : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : shortDate(d!);
    const us = { name: view.name, logo: view.crest, color: view.color, mono: view.mono };
    const them = { name: f.opponent, logo: f.opponentId ? `https://images.fotmob.com/image_resources/logo/teamlogo/${f.opponentId}.png` : f.opponentLogo || '', color: t.accent, mono: f.opponent.slice(0, 3).toUpperCase() };
    const [h, a] = f.home ? [us, them] : [them, us];
    return (
      <Pressable style={styles.next} onPress={() => go(f.nav)}>
        <Text style={styles.nextComp} numberOfLines={1}>{f.competition}</Text>
        <View style={styles.nextRow}>
          {[h, a].map((x, k) => (
            <View key={k} style={styles.nextSide}>
              <TeamLogo source={x.logo ? { uri: x.logo } : undefined} name={x.name} color={x.color} label={x.mono} size={44} fontSize={12} />
              <Text style={styles.nextName} numberOfLines={2}>{x.name}</Text>
            </View>
          )).reduce((acc: any[], el, k) => (k === 0 ? [el] : [...acc, (
            <View key="mid" style={styles.nextMid}>
              <Text style={[styles.nextTime, f.live && { color: t.live }]}>{f.live ? (f.score ? f.score.replace(/\s*-\s*/, '–') : 'Live') : kickoff(f)}</Text>
              <Text style={[styles.nextWhen, f.live && { color: t.live }]}>{f.live ? 'Live' : when}</Text>
            </View>
          ), el]), [])}
        </View>
      </Pressable>
    );
  };

  const coachId = /playerimages\/(\d+)\.png/.exec(view.coachPhoto || '')?.[1] || '';
  const overview = (
    <>
      {view.next ? (
        <Card style={styles.card}>
          <SectionLabel style={{ marginBottom: 10 }}>{view.next.live ? 'Playing now' : 'Next match'}</SectionLabel>
          {nextCard(view.next)}
        </Card>
      ) : null}

      {/* The last five, with the rest one tap away on Matches — the overview
          used to repeat thirty rows of the same list. */}
      {results.length ? (
        <Card style={styles.card}>
          <View style={styles.cardHead}>
            <SectionLabel style={{ marginBottom: 0 }}>Recent results</SectionLabel>
            {results.length > 5 && tabs.some((x) => x.id === 'matches') ? (
              <Pressable onPress={() => goToTab('matches')} hitSlop={8}>
                <Text style={[styles.seeAll, { color: t.accent }]}>See all</Text>
              </Pressable>
            ) : null}
          </View>
          {results.slice(0, 5).map((f, i, a) => fixtureRow(f, i, i === a.length - 1))}
        </Card>
      ) : null}

      {view.stats.length ? (
        <Card style={styles.card}>
          <SectionLabel style={{ marginBottom: 10 }}>This season</SectionLabel>
          {view.stats.map((s, i, a) => (
            <View key={s.label} style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}>
              <Text style={[styles.statLbl, { flex: 1 }]} numberOfLines={1}>{s.label}</Text>
              <Text style={styles.statVal}>{statText(s.label, s.value)}</Text>
            </View>
          ))}
        </Card>
      ) : null}

      {view.coach || view.venue ? (
        <Card style={styles.card}>
          <SectionLabel style={{ marginBottom: 10 }}>Club</SectionLabel>
          {view.coach ? (
            <Info
              label="Coach"
              value={view.coach}
              photo={view.coachPhoto}
              last={!view.venue && !view.venueCapacity}
              onPress={coachId ? () => go({ type: 'coach', id: coachId, name: view.coach }) : undefined}
            />
          ) : null}
          {view.venue ? (
            <Info
              label="Stadium"
              value={[view.venue, view.venueCity].filter(Boolean).join(', ')}
              last={!view.venueCapacity}
              onPress={() => go({ type: 'venue', name: view.venue, teamId: /^\d+$/.test(view.id) ? view.id : '' })}
            />
          ) : null}
          {view.venueCapacity ? <Info label="Capacity" value={grouped(view.venueCapacity)} last /> : null}
        </Card>
      ) : null}
    </>
  );

  const matches = (
    <>
      {view.fixtures.length ? (
        <Card style={styles.card}>
          <SectionLabel style={{ marginBottom: 10 }}>Fixtures</SectionLabel>
          {view.fixtures.slice(0, 20).map((f, i, a) => fixtureRow(f, i, i === a.length - 1))}
        </Card>
      ) : null}
      {results.length ? (
        <Card style={styles.card}>
          <SectionLabel style={{ marginBottom: 10 }}>Results</SectionLabel>
          {results.slice(0, 30).map((f, i, a) => fixtureRow(f, i, i === a.length - 1))}
        </Card>
      ) : null}
    </>
  );

  const squad = (
    <>
      {view.coach ? (
        <Card style={styles.card}>
          <SectionLabel style={{ marginBottom: 10 }}>Coach</SectionLabel>
          <Pressable
            style={[styles.row, { borderBottomWidth: 0 }]}
            disabled={!coachId}
            onPress={() => go({ type: 'coach', id: coachId, name: view.coach })}
          >
            <BenchFace photo={view.coachPhoto} color={view.color || t.accent} size={34} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.oppName} numberOfLines={1}>{view.coach}</Text>
              <View style={styles.rowTop}>
                {view.coachCountry ? <CountryFlag country={view.coachCountry} width={13} /> : null}
                <Text style={styles.meta} numberOfLines={1}>Head coach</Text>
              </View>
            </View>
            {coachId ? <MaterialCommunityIcons name="chevron-right" size={18} color={t.mute} /> : null}
          </Pressable>
        </Card>
      ) : null}
      {squadGroups.map((group) => (
        <Card key={group.title} style={styles.card}>
          <SectionLabel style={{ marginBottom: 10 }}>{group.title}</SectionLabel>
          {group.players.map((p, i, a) => (
            <Pressable
              key={p.id || i}
              style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}
              onPress={() => go({ ...(p.nav as any), teamId: view.name })}
            >
              <Text style={styles.shirt}>{p.shirt || '–'}</Text>
              <BenchFace photo={p.photo} color={view.color || t.accent} size={34} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.rowTop}>
                  <Text style={styles.oppName} numberOfLines={1}>{p.name}</Text>
                  {p.injured ? <MaterialCommunityIcons name="medical-bag" size={12} color={t.red} /> : null}
                </View>
                <View style={styles.rowTop}>
                  <CountryFlag country={p.country} width={13} />
                  <Text style={styles.meta} numberOfLines={1}>
                    {[p.role, p.age ? `${p.age} yrs` : ''].filter(Boolean).join('  ·  ')}
                  </Text>
                </View>
              </View>
              {p.goals ? <Chip icon="soccer" count={p.goals} /> : null}
              {p.rating ? <RatingChip value={p.rating} bg={ratingBg(p.rating)} /> : null}
            </Pressable>
          ))}
        </Card>
      ))}
    </>
  );

  const table = tableRows.length ? <StandingsTable rows={tableRows} tier={rowTier(view.name, view.leagueName)} /> : null;

  const transferList = (title: string, rows: typeof view.transfersIn) =>
    rows.length ? (
      <Card style={styles.card}>
        <SectionLabel style={{ marginBottom: 10 }}>{title}</SectionLabel>
        {rows.map((r, i, a) => (
          <View key={`${r.name}-${i}`} style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}>
            <MaterialCommunityIcons
              name={r.incoming ? 'arrow-down-left' : 'arrow-up-right'}
              size={16}
              color={r.incoming ? t.green : t.red}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.oppName} numberOfLines={1}>{r.name}</Text>
              <Text style={styles.meta} numberOfLines={1}>
                {[r.incoming ? `from ${r.club}` : `to ${r.club}`, r.date].filter(Boolean).join('  ·  ')}
              </Text>
            </View>
            {r.fee ? <Text style={styles.fee}>{r.fee}</Text> : null}
          </View>
        ))}
      </Card>
    ) : null;

  const transfers = (
    <>
      {transferList('Arrivals', view.transfersIn)}
      {transferList('Departures', view.transfersOut)}
    </>
  );

  const honours = (
    <Card style={styles.card}>
      <SectionLabel style={{ marginBottom: 10 }}>Honours</SectionLabel>
      {view.trophies.map((tr, i, a) => (
        <View key={tr.competition} style={[styles.row, i === a.length - 1 && { borderBottomWidth: 0 }]}>
          <TrophyLogo name={tr.competition} size={26} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.oppName} numberOfLines={1}>{tr.competition}</Text>
            <Text style={styles.meta} numberOfLines={2}>
              {tr.won.length ? tr.won.slice(0, 6).join(', ') + (tr.won.length > 6 ? ` +${tr.won.length - 6}` : '') : `Runner-up ${tr.runnerUp.length}×`}
            </Text>
          </View>
          {tr.won.length ? (
            <View style={styles.trophyCount}>
              <MaterialCommunityIcons name="trophy" size={13} color="#C8901A" />
              <Text style={styles.trophyTxt}>{tr.won.length}</Text>
            </View>
          ) : null}
        </View>
      ))}
    </Card>
  );

  const pageFor = (id2: string) =>
    id2 === 'overview' ? overview
      : id2 === 'matches' ? matches
      : id2 === 'squad' ? squad
      : id2 === 'table' ? table
      : id2 === 'transfers' ? transfers
      : honours;

  return (
    <View style={styles.root}>
      {header}
      <UnderlineTabs tabs={tabs} active={tab} onSelect={goToTab} />
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {tabs.map((x) => (
          <ScrollView key={x.id} style={{ width }} contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={pulling} onRefresh={reload} tintColor={t.mute} colors={[t.accent]} progressBackgroundColor={t.card} />}>
            {pageFor(x.id)}
          </ScrollView>
        ))}
      </ScrollView>
    </View>
  );
}

// A season number the way it is read: distance in kilometres, not 118727.2
// metres; a crowd with its thousands separated; a rate to one decimal.
const statText = (label: string, value: string | number): string => {
  const n = Number(String(value).replace(/,/g, ''));
  if (!isFinite(n)) return String(value);
  if (/distance/i.test(label)) return n > 1000 ? `${(n / 1000).toFixed(1)} km` : `${n.toFixed(1)} km`;
  if (/possession|accuracy|%/i.test(label)) return `${trimNum(n)}%`;
  if (Number.isInteger(n)) return n.toLocaleString('en-US');
  return trimNum(n);
};
const trimNum = (n: number): string => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString('en-US') : n.toFixed(Math.abs(n) < 10 ? 2 : 1).replace(/\.?0+$/, ''));

// "2nd", "11th", "23rd" — a table position as it is said.
const ordinal = (n: number): string => {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
};

// One cell of the standing strip under the club's name: the number, and what it
// is under it — divided from its neighbour by a hairline, not boxed.
function Stat({ label, value, first }: { label: string; value: string; first?: boolean }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <View style={[styles.headStat, !first && styles.headStatRule]}>
      <Text style={styles.headStatVal}>{value}</Text>
      <Text style={styles.headStatLbl}>{label}</Text>
    </View>
  );
}

// `photo` is optional and only the coach row passes one — a face beside the name
// rather than a row of text that could be about anybody. It reuses BenchFace so
// the fallback behaviour (team-coloured disc when the image 404s, which is most
// coaches outside the big leagues) is the same as on a match sheet.
function Info({ label, value, last, photo, onPress }: { label: string; value: string; last?: boolean; photo?: string; onPress?: () => void }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={[styles.row, last && { borderBottomWidth: 0 }]}>
      <Text style={[styles.meta, { flex: 1 }]}>{label}</Text>
      {photo ? (
        <View style={{ marginRight: 7 }}>
          <BenchFace photo={photo} color={t.accent} size={22} />
        </View>
      ) : null}
      <Text style={[styles.infoVal, { flexShrink: 1 }]} numberOfLines={1}>{value}</Text>
      {onPress ? <MaterialCommunityIcons name="chevron-right" size={18} color={t.mute} style={{ marginLeft: 2 }} /> : null}
    </Pressable>
  );
}

function Chip({ icon, count }: { icon: any; count: number }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <View style={styles.chip}>
      <MaterialCommunityIcons name={icon} size={11} color={t.text} />
      <Text style={styles.chipTxt}>{count}</Text>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  seeAll: { fontSize: 13, fontFamily: fonts.semibold },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  mDate: { width: 30, alignItems: 'center' },
  mDay: { color: t.text, fontSize: 16, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  mMon: { color: t.mute, fontSize: 10, fontFamily: fonts.medium },
  mOpp: { color: t.text, fontSize: 15, fontFamily: fonts.semibold },
  mSub: { color: t.mute, fontSize: 12, fontFamily: fonts.regular, marginTop: 2 },
  mScore: { minWidth: 44, height: 26, borderRadius: 7, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  mScoreTxt: { color: '#fff', fontSize: 14, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  mExtra: { color: t.mute, fontSize: 10, fontFamily: fonts.medium, marginTop: 2 },
  mTime: { color: t.text, fontSize: 14, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], minWidth: 44, textAlign: 'center' },
  next: { paddingVertical: 6 },
  nextComp: { color: t.mute, fontSize: 12, fontFamily: fonts.medium, textAlign: 'center', marginBottom: 10 },
  nextRow: { flexDirection: 'row', alignItems: 'flex-start' },
  nextSide: { flex: 1, alignItems: 'center', gap: 8 },
  nextName: { color: t.text, fontSize: 14, fontFamily: fonts.semibold, textAlign: 'center' },
  nextMid: { width: 92, alignItems: 'center', paddingTop: 6, gap: 3 },
  nextTime: { color: t.text, fontSize: 22, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'] },
  nextWhen: { color: t.mute, fontSize: 12, fontFamily: fonts.medium },
  skelHead: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 18 },
  skelCrest: { width: 58, height: 58, borderRadius: 29, backgroundColor: 'rgba(255,255,255,0.14)' },
  skelBar: { borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.14)' },
  state: { alignItems: 'center', paddingVertical: 56, paddingHorizontal: 32, gap: 6 },
  stateTitle: { color: t.text, fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  stateSub: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
  retry: { marginTop: 14, paddingHorizontal: 22, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  retryTxt: { fontSize: 14, fontFamily: fonts.semibold },
  root: { flex: 1, backgroundColor: t.bg },
  note: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center', paddingHorizontal: 32 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  eyebrow: { flex: 1, color: 'rgba(255,255,255,0.6)', fontSize: 11, fontFamily: fonts.medium },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  crest: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center' },
  name: { color: '#fff', fontFamily: fonts.bold, fontSize: 22, letterSpacing: -0.3, lineHeight: 27 },
  sub: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontFamily: fonts.semibold, marginTop: 3 },
  formRow: { flexDirection: 'row', gap: 4, marginTop: 8 },
  standRow: { flexDirection: 'row', marginTop: 16, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.18)' },
  headStat: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  headStatRule: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: 'rgba(255,255,255,0.18)' },
  headStatVal: { color: '#fff', fontFamily: fonts.rowBold, fontSize: 18, fontVariant: ['tabular-nums'] },
  headStatLbl: { color: 'rgba(255,255,255,0.62)', fontSize: 12, fontFamily: fonts.medium, marginTop: 2 },
  page: { padding: 14, paddingBottom: 28, gap: 12 },
  card: { padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  oppName: { flexShrink: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  venueTag: { fontSize: 11, fontFamily: fonts.medium, color: t.mute },
  meta: { fontSize: 11, fontFamily: fonts.regular, color: t.mute, flexShrink: 1 },
  score: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 16, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  resultPip: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  resultTxt: { color: '#fff', fontSize: 10, fontFamily: fonts.bold },
  shirt: { width: 20, textAlign: 'center', fontFamily: fonts.rowBold, fontSize: 14, color: t.mute },
  face: { width: 30, height: 30, borderRadius: 15, overflow: 'hidden', backgroundColor: t.surface },
  statVal: { fontFamily: fonts.rowBold, fontSize: 15, color: t.text, fontVariant: ['tabular-nums'] },
  statLbl: { fontSize: 14, fontFamily: fonts.regular, color: t.sub },
  infoVal: { fontSize: 13, fontFamily: fonts.semibold, color: t.text, maxWidth: '65%', textAlign: 'right' },
  fee: { fontSize: 12, fontFamily: fonts.bold, color: t.text, fontVariant: ['tabular-nums'] },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: t.surface, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2 },
  chipTxt: { fontSize: 11, fontFamily: fonts.bold, color: t.text },
  trophyCount: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  trophyTxt: { fontSize: 12, fontFamily: fonts.bold, color: t.text },
});
