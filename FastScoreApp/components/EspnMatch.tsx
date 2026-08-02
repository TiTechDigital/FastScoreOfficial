import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator, StyleSheet, Image, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackButton, DecorCircles, UnderlineTabs, InfoRow } from './detail';
import { Card, SectionLabel, StatBars, RatingChip, BenchFace, go } from './ui';
import TeamLogo from './TeamLogo';
import Timeline from './Timeline';
import Pitch from './Pitch';
import StandingsTable from './StandingsTable';
import GoalFlash from './GoalFlash';
import { loadMatchDetail, type DetailView } from '../data/detail';
import { watchMatch, type GoalEvent } from '../data/pulse';
import { Star, AssistBoot } from './icons';
import { useStar, toggleStar } from '../data/starred';
import { publish as publishScore, seed as seedScoreBoard, scoreOf, subscribe as subscribeScores } from '../data/goals';
import { watchScores, type LiveScore } from '../data/livescores';
import { bzzSupplement, bzzTable, formBadges, formFor, matchScore, type BzzSupplement } from '../data/bzz';
import { fmbSupplement, fmbFind, fmbTable, fmbTableByName, lastKey as surnameKey, asPitch, asBench, ratingColor, type FmbSupplement } from '../data/fmb';
import { fsLineups, type FsLineups } from '../data/fs';
import { liveMatchesFor, projectLive } from '../data/table';
import { crestFor } from '../data/day';
import type { Sec } from '../data/espn';
import type { Nav } from '../data/nav';
import type { TableRowVM } from '../data/logic';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

// The goal and assist badges, in the same white-on-navy shape the pitch draws
// them in, sized for a list row. Used by the lineup, the bench and the
// substitutions card so one player's contribution reads identically wherever it
// appears. Renders nothing when there is nothing to show.
function Marks({ goals = 0, assists = 0 }: { goals?: number; assists?: number }) {
  if (!goals && !assists) return null;
  return (
    <>
      {goals > 0 ? (
        <View style={markStyles.pill}>
          <MaterialCommunityIcons name="soccer" size={11} color="#0B1626" />
          {goals > 1 ? <Text style={markStyles.count}>×{goals}</Text> : null}
        </View>
      ) : null}
      {assists > 0 ? (
        <View style={markStyles.pill}>
          <AssistBoot size={12} color="#0B1626" centered />
          {assists > 1 ? <Text style={markStyles.count}>×{assists}</Text> : null}
        </View>
      ) : null}
    </>
  );
}

const markStyles = StyleSheet.create({
  pill: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    minWidth: 17, height: 17, borderRadius: 8.5, paddingHorizontal: 2,
    backgroundColor: '#fff', borderWidth: 1.2, borderColor: '#0B1626',
  },
  count: { fontSize: 9, fontFamily: fonts.bold, color: '#0B1626', marginLeft: 1, fontVariant: ['tabular-nums'] },
});

function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

// The real match page, for a fixture from any of the three providers. `id` is the
// source-prefixed nav id (`espn:{slug}:{id}`, `fmb:{id}` or `fs:{id}`); the load
// behind it starts at that provider and fills whatever it is missing from the
// other two (see data/detail.ts). While the match is in progress it is re-fetched
// every 10s, so score, clock, scorers, stats and commentary all keep updating.
//
// This was a 1s poll, which re-ran the whole three-source fill — four Flashscore
// feeds, an ESPN summary and the cross-source fixture lookups — every second and
// re-rendered the entire page (including the 22-player pitch) with it. That is
// what made scrolling and taps on this screen stutter. The provider caches are
// keyed just under this interval so a poll still gets fresh numbers.
const POLL_MS = 10_000;

// The live table's inputs, hoisted out of the component so they are stable
// identities: both are handed to hooks whose whole purpose is not to restart.
const EMPTY_PATCH: Map<string, LiveScore> = new Map();
// watchScores takes sections, and the competition's in-progress matches are a
// flat list — this is the wrapper around them and nothing else is read off it.
const FAKE_SEC = { name: '', country: '', mono: '', color: '#8C99AC', rank: 999, nav: { type: 'none' }, matches: [] };

// A fixture row's own address, which is the key everything about live scores is
// filed under — the board, the watcher's patch and the nav id are all this string.
const navIdOf = (m: { nav?: Nav }): string =>
  (m.nav && m.nav.type === 'match' ? String(m.nav.id) : '');

// Is this table row one of the two clubs on screen? Both the highlight and the
// is-this-even-the-right-league test are built on it.
const mineName = (row: string, home: string, away: string) =>
  matchScore(row, home) >= 60 || matchScore(row, away) >= 60;

// Are these the same fixtures, regardless of what the scores on them say?
const sameFixtures = (a: Sec['matches'], b: Sec['matches']) =>
  a.length === b.length && a.every((m, i) => navIdOf(m) === navIdOf(b[i]));

export default function EspnMatch({ id }: { id: string }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const { width } = useWindowDimensions();
  const pagerRef = useRef<ScrollView>(null);
  const isProgrammaticScroll = useRef(false);

  const [v, setV] = useState<DetailView | null>(null);
  const [sup, setSup] = useState<BzzSupplement | null>(null);
  const [faces, setFaces] = useState<FmbSupplement | null>(null);
  const [liveMatches, setLiveMatches] = useState<Sec['matches']>([]);
  // The fallback tables, for competitions the primary source has no standings
  // for. Two of them, asked in order: Bzzoiro's name-joined table first, then
  // FotMob's, which is the one that finally covers the long tail — see the
  // effects below.
  const [bzzTableRows, setBzzTableRows] = useState<TableRowVM[]>([]);
  const [fmbTableRows, setFmbTableRows] = useState<TableRowVM[]>([]);
  // The team sheet, from Flashscore and only Flashscore — see the effect below.
  const [sheet, setSheet] = useState<FsLineups | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState('summary');
  const [goal, setGoal] = useState<GoalEvent | null>(null);
  const alive = useRef(true);
  const liveRef = useRef(true);
  // Last non-empty commentary for this fixture. A poll that answers with none
  // (Flashscore serves it from a separate feed that intermittently returns an
  // empty list) would otherwise collapse the tab to a single line and drop the
  // scroll position with it.
  const commentaryCache = useRef<DetailView['commentary']>([]);
  const starred = useStar(id);

  // The full reload runs every 10s and carries whatever score its providers had
  // when they answered — which, seconds after a goal, is routinely the old one.
  // Left alone it would snap a 1-0 header back to 0-0 until the next fast poll,
  // so every view that comes out of a reload is reconciled against the board
  // first. The board only ever moves forward (data/goals.ts), so this can only
  // ever correct upwards.
  const withBoard = (next: DetailView): DetailView => {
    const known = scoreOf(id);
    if (!known) {
      seedScoreBoard(id, String(next.home.score), String(next.away.score));
      return next;
    }
    publishScore(id, String(next.home.score), String(next.away.score), { source: 'detail' });
    const now = scoreOf(id) || known;
    return now.home === next.home.score && now.away === next.away.score
      ? next
      : { ...next, home: { ...next.home, score: now.home }, away: { ...next.away, score: now.away } };
  };

  useEffect(() => {
    alive.current = true;
    let timer: any;
    const load = async () => {
      try {
        const data = await loadMatchDetail(id, liveRef.current, (next) => {
          if (!alive.current) return;
          liveRef.current = next.live;
          setV(withBoard(next));
          setErr(false);
        });
        if (!alive.current) return;
        liveRef.current = data.live;
        setV(withBoard(data));
        setErr(false);
      } catch {
        if (alive.current) setErr(true);
      }
      // Keep polling only while the match is actually running.
      if (alive.current && liveRef.current) timer = setTimeout(load, POLL_MS);
    };
    void load();
    return () => { alive.current = false; clearTimeout(timer); };
  }, [id]);

  // The fast lane. The merge above is a heavy three-source rebuild and cannot run
  // more than every 10s without making the screen stutter — but a goal must not
  // wait 10s. So the scoreline is watched separately on a 2s loop over the
  // cheapest endpoint each provider has (0.2 KB from Flashscore, 12 KB from
  // ESPN's league scoreboard, FotMob's shared day list), and whichever provider
  // sees the goal first wins. Their own apps each read a single feed; this reads
  // three and takes the earliest. See data/pulse.ts for the measurements.
  //
  // The score is patched straight into the view so the header is correct
  // immediately; the full reload that follows fills in the scorer, timeline and
  // stats a moment later.
  const refs = v?.refs;
  const kickoffMs = v?.kickoff ? new Date(v.kickoff).getTime() : 0;
  const watchable = !!refs && !!v?.live;
  // Read once when the watcher starts, not on every score change — this is the
  // baseline it compares against, so it must not be a live dependency of the
  // effect or the watcher would restart on the very goal it just found.
  const seedRef = useRef('');
  seedRef.current = v ? `${v.home.score}-${v.away.score}` : '';
  const seedScore = seedRef.current;
  useEffect(() => {
    if (!watchable) return;
    return watchMatch(
      refs,
      { kickoff: kickoffMs ? new Date(kickoffMs) : null, initialScore: seedScore },
      {
        onScore: ({ score, source }) => {
          const [h, a] = score.split('-');
          // Published, not applied. The header renders whatever the board says,
          // and the board is the only thing here that compares the three sources
          // against each other (data/goals.ts).
          //
          // Writing this straight into the view was what made the score flap:
          // watchMatch reports the leader among the sources *that have answered
          // so far*, so a round where only the laggard came back reported a real
          // 1-1 as 1-0, and the next round put it back. The board holds each
          // source's latest reading separately and only ever moves the score down
          // when every one of them has, which is a reversed goal rather than one
          // provider being a second behind.
          publishScore(id, h, a, { source });
        },
        onGoal: (e) => {
          setGoal(e);
          // Pull the detail in now rather than at the next tick — the scorer and
          // the timeline row are what the user looks for after seeing the score move.
          void loadMatchDetail(id, true, (next) => { if (alive.current) setV(withBoard(next)); }).catch(() => {});
        },
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchable, refs?.fs?.id, refs?.espn?.id, refs?.fmb?.id, kickoffMs, id]);

  // The other direction. The Home list polls the same fixtures on its own loop
  // (data/livescores.ts) and can see a goal before this screen's own watcher
  // does — its Flashscore per-match poll and this one are the same endpoint, but
  // the list has been running since the app opened while this screen's watcher
  // only starts when the screen does. Whatever reaches the board first wins, so
  // this listens as well as writes.
  useEffect(() => {
    const known = scoreOf(id);
    if (known && v && (known.home !== v.home.score || known.away !== v.away.score)) {
      setV((prev) => (prev ? { ...prev, home: { ...prev.home, score: known.home }, away: { ...prev.away, score: known.away } } : prev));
    }
    return subscribeScores((hit, s) => {
      if (hit !== id || !alive.current) return;
      setV((prev) => (
        !prev || (prev.home.score === s.home && prev.away.score === s.away)
          ? prev
          : { ...prev, home: { ...prev.home, score: s.home }, away: { ...prev.away, score: s.away } }
      ));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);


  // The banner clears itself; a goal is news for a few seconds, not a state.
  useEffect(() => {
    if (!goal) return;
    const h = setTimeout(() => setGoal(null), 8_000);
    return () => clearTimeout(h);
  }, [goal]);

  // Coach + form come from Bzzoiro, which ESPN has no equivalent for. Loaded
  // separately and once, so it never delays or breaks the main render.
  const teams = v ? `${v.home.name}|${v.away.name}` : '';
  const league = v?.league || '';
  useEffect(() => {
    if (!v) return;
    let on = true;
    bzzSupplement(league, v.kickoff ? new Date(v.kickoff) : null, v.home.name, v.away.name)
      .then((s) => { if (on) setSup(s); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [league, teams]);

  // FotMob covers what the other two don't: player photos, the nationalities
  // ESPN's current-squad roster misses, real ratings, and a whole lineup for
  // fixtures ESPN has no roster for. One fixture lookup + one details call.
  useEffect(() => {
    if (!v) return;
    let on = true;
    fmbSupplement(v.home.name, v.away.name, v.kickoff ? new Date(v.kickoff) : null)
      .then((s) => { if (on && s) setFaces(s); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teams]);

  // The published table is as of the last completed round. While this
  // competition has matches in play, those are pulled in so the Table tab can
  // project them onto it (see data/table.ts). Re-run on every poll so the
  // projection keeps up with the scores; the feeds behind it are the ones the
  // Home list already loaded, so this is cheap after the first pass.
  const hasAnyTable = !!v?.hasTable || bzzTableRows.length > 0 || fmbTableRows.length > 0;
  useEffect(() => {
    if (!v || !hasAnyTable) { setLiveMatches([]); return; }
    let on = true;
    const pull = () => {
      liveMatchesFor(v.leagueName, v.leagueCountry, { home: v.home.name, away: v.away.name })
        // Replaced only when the fixture *list* changed — a kick-off, a final
        // whistle, a match added to the day. The scores on these rows are not
        // what the table reads (the watcher below owns those), and swapping the
        // array on every round would restart that watcher every ten seconds.
        .then((m) => { if (on) setLiveMatches((prev) => (sameFixtures(prev, m) ? prev : m)); })
        .catch(() => {});
    };
    pull();
    // On a timer of its own rather than on this fixture's poll. The projection is
    // of the whole competition, and the other matches in it change score while
    // this one does not — keying the refetch to this screen's own scoreline meant
    // a table that only moved when the match being watched moved.
    const timer = setInterval(pull, POLL_MS);
    return () => { on = false; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAnyTable, v?.leagueName, v?.leagueCountry]);

  // …and between those refetches the table ticks on its own. Refetching the union
  // is not what keeps a live table live: the day feeds behind it are cached for
  // the best part of a minute (FotMob's list is 30 KB, ESPN's scoreboard 100 KB),
  // so a table built from them moved a minute after the goal did.
  //
  // This is the same watcher the Home list runs over its own rows — Flashscore's
  // 0.2 KB per-match feed on a 2s beat, with the day-wide feeds behind it as the
  // safety net — pointed at the other matches in this competition. Everything it
  // sees goes through the shared board (data/goals.ts), so a goal the Home list
  // or another open match saw first is already here.
  const [livePatch, setLivePatch] = useState<Map<string, LiveScore>>(EMPTY_PATCH);
  useEffect(() => {
    if (!liveMatches.length) { setLivePatch(EMPTY_PATCH); return; }
    const section = { ...FAKE_SEC, matches: liveMatches } as Sec;
    return watchScores([section], setLivePatch);
  }, [liveMatches]);

  // ESPN publishes standings for its own soccer catalogue (~50 competitions) and
  // nothing else, so every competition outside it opened with no Table tab at
  // all — which is most of the Home list, since the lower divisions and regional
  // tiers on it come from the other two sources.
  //
  // FotMob is the fallback that actually closes that gap: it ranks every
  // competition it lists, and its table carries the club crests and the
  // qualification bands the legend is built from. It is keyed on this fixture's
  // own FotMob id where there is one, which names the league *and* the group
  // outright — the difference between MLS's Eastern Conference and all sixty rows
  // of the Supporters' Shield. The name join is the fallback for a fixture no
  // FotMob id was resolved for. See fmbTable().
  const wantFmbTable = !!v && !v.hasTable && !!v.leagueName;
  const fmbId = refs?.fmb?.id;
  useEffect(() => {
    if (!wantFmbTable) { setFmbTableRows([]); return; }
    let on = true;
    const kickoff = v!.kickoff ? new Date(v!.kickoff) : null;
    const teams = { home: v!.home.name, away: v!.away.name };
    (fmbId ? fmbTable(fmbId) : Promise.resolve([] as TableRowVM[]))
      // Three keys, best first: this fixture's FotMob id, the id its clubs and
      // kick-off resolve to, and only then the competition's name.
      .then((rows) => (rows.length ? rows : fmbTableForFixture(teams.home, teams.away, kickoff)))
      .then((rows) => (rows.length ? rows : fmbTableByName(v!.leagueName, v!.leagueCountry, teams)))
      .then((rows) => { if (on) setFmbTableRows(rows); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantFmbTable, fmbId, v?.leagueName, v?.leagueCountry]);

  // Bzzoiro last, for the handful FotMob's name join misses too. It is joined on
  // the competition name, which is the only key the two have in common — see
  // bzzTable() — and its rows carry neither a crest nor a qualification zone, so
  // it is the least of the three and only asked when both others came back empty.
  const wantBzzTable = !!v && !v.hasTable && !fmbTableRows.length && !!v.leagueName;
  useEffect(() => {
    if (!wantBzzTable) { setBzzTableRows([]); return; }
    let on = true;
    bzzTable(v!.leagueName, v!.leagueCountry)
      // Same test the FotMob join applies to itself: a table neither club is in
      // is another competition's, whatever the name join thought. This is a
      // name-only join across two sources that share no id, so it is exactly the
      // one most likely to land a division away.
      .then((rows) => (rows.some((r) => mineName(r.name, v!.home.name, v!.away.name)) ? rows : []))
      .then((rows) => { if (on) setBzzTableRows(rows); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantBzzTable, v?.leagueName, v?.leagueCountry]);

  // Lineups come from Flashscore and nowhere else, whichever provider is backing
  // the rest of this screen. See fsLineups() in data/fs.ts for why. FotMob is still
  // loaded above, but only for the faces and nationalities it puts on the players
  // Flashscore names — never for who is playing.
  useEffect(() => {
    const ref = refs?.fs;
    if (!v || !ref) return;
    let on = true;
    fsLineups(ref.day, ref.id, v.home.name, v.away.name, !!v.live)
      // Only ever replace a sheet with another sheet. A refetch that comes back
      // null (a rate-limited or half-written Flashscore response) used to blank
      // this, which removed the Lineups tab and every card on it mid-scroll and
      // then put them back a second later. The last good sheet stays until a
      // better one arrives; a different match clears it below.
      .then((s) => { if (on && s) setSheet(s); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs?.fs?.id, refs?.fs?.day, v?.live]);

  // The cached sheet belongs to one fixture, so it is dropped when the screen is
  // pointed at another one — the only case where clearing is right.
  useEffect(() => { setSheet(null); }, [id]);

  // No tab at all until Flashscore has an official team sheet — fsLineups returns
  // null for anything short of eleven a side, so a fixture whose lineups are not
  // confirmed yet simply has no Lineups tab rather than a half-filled pitch.
  const lineupsReady = !!sheet;
  // A tab that has appeared once stays. The three supplements land at different
  // times and each poll can briefly answer without stats or without commentary —
  // dropping the tab then reinserting it changes the page order under the
  // horizontal pager, which is what threw the reader back to another tab
  // mid-scroll. Membership only resets when the screen changes fixture.
  const seenTabs = useRef<Set<string>>(new Set());
  const seenFor = useRef(id);
  if (seenFor.current !== id) { seenFor.current = id; seenTabs.current = new Set(); }
  if (v) {
    if (v.hasStats) seenTabs.current.add('stats');
    if (lineupsReady) seenTabs.current.add('lineups');
    if (v.commentary.length) seenTabs.current.add('commentary');
    if (v.hasTable || bzzTableRows.length || fmbTableRows.length) seenTabs.current.add('table');
  }
  const has = (k: string) => seenTabs.current.has(k);
  const tabDefs = v ? [
    { id: 'summary', label: 'Summary' },
    ...(has('stats') ? [{ id: 'stats', label: 'Stats' }] : []),
    ...(has('lineups') ? [{ id: 'lineups', label: 'Lineups' }] : []),
    ...(has('commentary') ? [{ id: 'commentary', label: 'Commentary' }] : []),
    ...(has('table') ? [{ id: 'table', label: 'Table' }] : []),
  ] : [];
  const tabIds = tabDefs.map((x) => x.id);
  const updateTabFromOffset = (x: number) => {
    const i = Math.round(x / width);
    const id = tabIds[i];
    if (id && id !== tab) setTab(id);
  };
  const goToTab = (id: string) => {
    const i = tabIds.indexOf(id);
    if (i < 0) return;
    isProgrammaticScroll.current = true;
    setTab(id);
    pagerRef.current?.scrollTo({ x: i * width, animated: true });
  };
  // When a tab does appear for the first time, every page after it shifts one
  // screen along. The pager holds a pixel offset, not a tab, so without this the
  // reader would be looking at Lineups and find themselves on Commentary. Snap
  // back onto whatever tab is selected whenever the tab count changes.
  const tabCount = tabDefs.length;
  useEffect(() => {
    const i = tabIds.indexOf(tab);
    if (i < 0) return;
    isProgrammaticScroll.current = true;
    pagerRef.current?.scrollTo({ x: i * width, animated: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabCount, width]);

  const onPageScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (isProgrammaticScroll.current) return;
    updateTabFromOffset(e.nativeEvent.contentOffset.x);
  };
  const onPageScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    isProgrammaticScroll.current = false;
    updateTabFromOffset(e.nativeEvent.contentOffset.x);
  };

  if (!v) {
    return (
      <View style={[styles.root, { alignItems: 'center', justifyContent: 'center' }]}>
        <View style={{ position: 'absolute', top: insets.top + 6, left: 16 }}><BackButton /></View>
        {err
          ? <Text style={styles.note}>Couldn’t load this match right now.</Text>
          : <ActivityIndicator color={t.accent} />}
      </View>
    );
  }

  // A fixture whose own three providers all published no crest still gets one if
  // this app has seen that club anywhere else — another competition, another day,
  // or a previous launch (the memo is on disk). See crestFor() in data/day.ts.
  const crestOf = (side: { name: string; logo?: string }) => side.logo || crestFor(side.name);

  if (v.commentary.length) commentaryCache.current = v.commentary;
  const commentary = v.commentary.length ? v.commentary : commentaryCache.current;

  // ESPN's standings carry no W/D/L streak, so the Form column is filled from
  // Bzzoiro and matched on a normalised club name.
  // Whichever source produced a table for this competition. ESPN's is preferred
  // when it has one; otherwise the name-joined Bzzoiro table stands in, with the
  // two clubs on this screen highlighted the way ESPN's rows already are.
  // Whichever of the three answered, in that order, with the two clubs on this
  // screen picked out the way ESPN's own rows already are.
  const mine = (name: string) => mineName(name, v.home.name, v.away.name);
  const fallbackTable = (rows: TableRowVM[]) =>
    rows.map((r) => (r.highlight ? r : { ...r, highlight: mine(r.name) }));
  const baseTable = v.hasTable ? v.tableRows
    : fmbTableRows.length ? fallbackTable(fmbTableRows)
    : fallbackTable(bzzTableRows);
  // A club with no crest on its own table row still gets one if this app has seen
  // that badge anywhere else — see crestFor() in data/day.ts. Bzzoiro's standings
  // publish no logo at all, so without this its tables were a column of monograms.
  const withCrests = baseTable.map((r) => (r.logo ? r : { ...r, logo: crestFor(r.name) }));
  const tableRows = sup && sup.form.length
    // The fallback is `withCrests`, not the primary source's rows: a competition
    // whose table came from Bzzoiro or FotMob and that Bzzoiro published no form
    // for was falling back to v.tableRows, which for exactly those competitions is
    // empty — so the Table tab appeared and then rendered nothing in it.
    ? withCrests.map((r) => {
        const f = formFor(r.name, sup.form);
        return f ? { ...r, form: formBadges(f, { green: t.green, red: t.red, mute: t.mute }) } : r;
      })
    : withCrests;

  // …then the in-progress matches are applied on top, so the Table tab shows the
  // positions as they stand right now rather than as of the last finished round.
  // Returns the published rows untouched when nothing in the competition is live.
  // …with the watcher's current reading laid over each row first, so the points
  // move with the goal rather than with the next union refetch.
  const liveNow = liveMatches.map((m) => {
    const navId = navIdOf(m);
    const p = navId ? livePatch.get(navId) : undefined;
    if (!p) return m;
    return (p.homeScore === m.homeScore && p.awayScore === m.awayScore && p.live === m.live)
      ? m
      : { ...m, homeScore: p.homeScore, awayScore: p.awayScore, live: p.live };
  });
  const projected = projectLive(tableRows, liveNow);

  // ESPN's keyEvents usually list only the scorer, so goals arrive with no
  // assist. Bzzoiro records it; FotMob is the fallback when that join misses.
  // Both are keyed the same way: "minute|h" / "minute|a".
  const assistsAt = { ...(faces?.assists || {}), ...(sup?.assists || {}) };
  const timeline = Object.keys(assistsAt).length
    ? v.timeline.map((r) => {
        if (r.kind !== 'event' || !r.isGoal || r.assist) return r;
        const min = parseInt(r.minute, 10);
        const a = assistsAt[`${min}|${r.isHome ? 'h' : 'a'}`];
        return a && !r.detail ? { ...r, assist: a, detail: 'Assist · ' + a, hasDetail: true } : r;
      })
    : v.timeline;

  // Photos and ratings come only from FotMob, and its nationality fills the holes
  // ESPN's current-squad roster leaves. Matched on shirt number, surname second.
  const withFaces = <T extends { num: number | string; name: string; flag?: string; country?: string }>(
    list: T[], side: 'home' | 'away'
  ): T[] => {
    const from = faces?.[side];
    if (!from) return list;
    return list.map((p) => {
      const m = fmbFind(from, p.num, p.name);
      if (!m) return p;
      const rated = m.rating
        ? { rating: m.rating, ratingBg: ratingColor(m.rating), goals: m.goals, assists: m.assists }
        : null;
      return {
        ...p, ...(rated || {}),
        photo: m.photo || undefined,
        flag: p.flag || m.flag,
        country: p.country || m.country,
      };
    });
  };
  // Which provider draws each side. The two teams are decided independently:
  // whichever source has a complete eleven for that team wins it, so a match
  // where the base has the home XI and only FotMob has the away one is drawn
  // whole rather than half-empty. The bench and the formation follow the XI they
  // belong to — those three are one provider's account of one squad, and mixing
  // them would put a player on the pitch and on the bench at once.
  //
  // Slicing to eleven is a floor, not a fix: the providers are capped at source
  // (data/fs.ts, data/fmb.ts). It is here so a squad that slips through anyway
  // cannot pile its overflow onto the centre spot, which is what made a lineup
  // look like two lineups drawn on top of each other.
  // One provider's account of one squad, never a splice. `sheet` is Flashscore's
  // and is the only thing that decides who is playing; FotMob contributes faces and
  // nationalities to those same players through withFaces, nothing more.
  const XI = 11;
  const sideOf = (side: 'home' | 'away') => {
    const xi = side === 'home' ? sheet?.homeLineup : sheet?.awayLineup;
    const bench = side === 'home' ? sheet?.benchHome : sheet?.benchAway;
    const formation = (side === 'home' ? sheet?.formationHome : sheet?.formationAway) || '';
    return {
      xi: withFaces((xi || []) as any[], side).slice(0, XI),
      bench: withFaces((bench || []) as any[], side),
      formation,
    };
  };
  const home = sideOf('home');
  const away = sideOf('away');
  const benchHome = home.bench, benchAway = away.bench;

  // Player of the match: the best rating anyone on either side was given, bench
  // included — a substitute can outscore the eleven in twenty minutes. None of
  // the three providers publishes an award field, and the highest rating is what
  // they each use to pick one, so that is what this is. Identified by object, not
  // by name: two players in a match can share a surname.
  //
  // Only once the match is over. Ratings move for ninety minutes, so the gold
  // badge was following whoever happened to be top at that moment — awarded in
  // the eighth minute to a defender who had made one pass, then travelling around
  // the pitch for the rest of the game. There is no player of the match until
  // there is a match to have been the player of, so nothing is marked while it is
  // still being played: `post` is the state every provider reports at full time
  // (data/espn.ts, data/fs.ts, data/fmb.ts), and `live` guards the moment between
  // the whistle and the state catching up.
  const finished = v.state === 'post' && !v.live;
  const rated = (p: any) => parseFloat(String(p?.rating ?? '')) || 0;
  const potm = finished
    ? [...home.xi, ...away.xi, ...benchHome, ...benchAway]
        .reduce<any>((best, p) => (rated(p) > rated(best) ? p : best), null)
    : null;
  const isPotm = (p: any) => !!potm && rated(potm) > 0 && p === potm;
  const homeXI = home.xi.map((p: any) => (isPotm(p) ? { ...p, potm: true } : p));
  const awayXI = away.xi.map((p: any) => (isPotm(p) ? { ...p, potm: true } : p));
  const hasLineups = homeXI.length > 0 || awayXI.length > 0;

  // Can this actually be drawn as a pitch? A side the provider half-published,
  // and a side whose players share a coordinate — which is what stacks eleven
  // shirts on one spot and reads as two lineups drawn over each other.
  //
  // Both tests still stand, but far less of the day reaches them: a side that can
  // be rebuilt has been (repitch above), and a side its own provider could not
  // place is now handed to one that could (sideOf above). What is left here is a
  // fixture nobody laid out, where the two-column squad card is the honest answer
  // rather than a plausible-looking invented shape.
  const placeable = (xi: any[]) =>
    xi.length >= 10 && new Set(xi.map((p) => `${Math.round(p.x)}|${Math.round(p.y)}`)).size >= xi.length - 1;
  const pitchOk = placeable(homeXI) && placeable(awayXI);
  const formationHome = home.formation;
  const formationAway = away.formation;

  // The substitution feed carries names only — no ids — so a face is looked up
  // on the same surname key the FotMob join uses, with the team's own lineup
  // rows as the fallback for ESPN's headshot.
  const faceFor = (name: string, isHome: boolean) => {
    const m = fmbFind(faces?.[isHome ? 'home' : 'away'], '', name);
    const rows: any[] = isHome ? [...homeXI, ...benchHome] : [...awayXI, ...benchAway];
    const key = surnameKey(name);
    const local = key ? rows.find((p) => surnameKey(p.name) === key) : undefined;
    return {
      photo: m?.photo || local?.photo,
      photoAlt: local?.photoAlt,
      flag: m?.flag || local?.flag,
      // The substitution feed names players and nothing else, so what they did
      // after coming on is looked up on the same row the face came from. A
      // substitute who scored now says so on the Substitutions card too.
      goals: local?.goals || m?.goals || 0,
      assists: local?.assists || m?.assists || 0,
      // The rating followed the name off the Lineup and Bench rows, where it was
      // taking the width a long surname needs. This is where it belongs anyway:
      // a substitute's rating is for the minutes he played after coming on.
      rating: local?.rating || m?.rating || '',
      ratingBg: local?.ratingBg || (m?.rating ? ratingColor(m.rating) : ''),
      // homeXI/awayXI rows are copies carrying `potm`; bench rows are the
      // originals the identity test was built for, so both are asked.
      potm: !!local && (local.potm || isPotm(local)),
    };
  };

  // Coach: Bzzoiro first (it is the only one with a dedicated manager record),
  // then whichever of the three providers the detail load already resolved one
  // from, and FotMob's photo lookup last.
  const coachHome = sheet?.coachHome || sup?.coachHome || v.coachHome || faces?.home?.coach || '';
  const coachAway = sheet?.coachAway || sup?.coachAway || v.coachAway || faces?.away?.coach || '';

  // The substitutions belong to the team sheet, not to the base provider: a
  // "45′ Smith ↑ / Jones ↓" whose two names are nowhere in the eleven above it is
  // worse than no card at all. Flashscore's own list is used whenever there is a
  // sheet, and the base provider's only when there is not.
  const substitutions = sheet ? sheet.substitutions : v.substitutions;

  // Coaches normally sit under the Bench card. When a match has no lineups that
  // tab doesn't exist, so surface them in Match info instead.
  const infoRows = !hasLineups && (coachHome || coachAway)
    ? [
        ...v.info,
        ...(coachHome ? [{ label: `${v.home.short} coach`, value: coachHome }] : []),
        ...(coachAway ? [{ label: `${v.away.short} coach`, value: coachAway }] : []),
      ]
    : v.info;

  return (
    <View style={styles.root}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: '#0B1626', overflow: 'hidden' }}>
        <LinearGradient colors={[hexA(v.home.color, 0.95), hexA(v.home.color, 0)]} start={{ x: 0, y: 0 }} end={{ x: 0.85, y: 0.9 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={[hexA(v.away.color, 0), hexA(v.away.color, 0.95)]} start={{ x: 0.15, y: 0.1 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(11,22,38,0.30)' }]} />
        <DecorCircles />

        <View style={styles.compRow}>
          <BackButton />
          <View style={{ flex: 1 }}>
            <Text style={styles.compName}>{v.leagueName}</Text>
            <Text style={styles.compMeta}>{[v.leagueCountry, v.round].filter(Boolean).join(' · ')}</Text>
          </View>
          {/* Same star as the list row, same effect: goals and the final score
              are notified for this match and no other. */}
          <Pressable
            onPress={() => toggleStar(id, v.home.name, v.away.name)}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={styles.starBtn}
          >
            <Star size={19} color={starred ? t.amber : 'rgba(255,255,255,0.75)'} fill={starred ? t.amber : 'none'} strokeWidth={1.8} />
          </Pressable>
        </View>

        <View style={styles.scoreGrid}>
          <View style={styles.teamCol}>
            <TeamLogo source={crestOf(v.home) ? { uri: crestOf(v.home) } : undefined} color={v.home.color} label={v.home.short} size={58} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{v.home.name}</Text>
          </View>
          <View style={styles.centerCol}>
            <View style={[styles.statusPill, v.live ? { backgroundColor: t.live } : { backgroundColor: 'rgba(255,255,255,0.16)' }]}>
              <Text style={styles.statusTxt}>{v.statusLabel}</Text>
            </View>
            <Text style={styles.score}>{v.state === 'pre' ? '–  –' : `${v.home.score} : ${v.away.score}`}</Text>
            {goal ? <GoalFlash goal={goal} home={v.home.name} away={v.away.name} /> : null}
          </View>
          <View style={styles.teamCol}>
            <TeamLogo source={crestOf(v.away) ? { uri: crestOf(v.away) } : undefined} color={v.away.color} label={v.away.short} size={58} fontSize={14} ring />
            <Text style={styles.teamName} numberOfLines={2}>{v.away.name}</Text>
          </View>
        </View>

        {v.homeScorers.length || v.awayScorers.length ? (
          <View style={styles.scorersRow}>
            <View style={styles.scorersLeft}>
              {v.homeScorers.map((s, i) => <Text key={i} style={styles.scorerTxt}>{s}</Text>)}
            </View>
            <View style={styles.scorerDotWrap}><View style={styles.scorerDot} /></View>
            <View style={styles.scorersRight}>
              {v.awayScorers.map((s, i) => <Text key={i} style={styles.scorerTxt}>{s}</Text>)}
            </View>
          </View>
        ) : null}

        <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${v.progress}%` }]} /></View>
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
                <Card style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 6 }}>
                  <SectionLabel style={{ marginBottom: 6 }}>Key moments</SectionLabel>
                  {timeline.length
                    ? <Timeline rows={timeline} liveMinute={v.live ? v.minute : null} />
                    : <Text style={styles.note}>{v.state === 'pre' ? 'Not started yet.' : 'No incidents recorded yet.'}</Text>}
                </Card>
                {infoRows.length ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Match info</SectionLabel>
                    {infoRows.map((r, i) => (
                      <InfoRow key={i} label={r.label} value={r.value} last={i === infoRows.length - 1} />
                    ))}
                  </Card>
                ) : null}
              </View>
            ) : null}

            {pageTab.id === 'stats' ? (
              <View style={{ gap: 12 }}>
                <Card style={styles.possCard}>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={[styles.possBig, { color: v.home.color }]}>{v.possHome}%</Text>
                    <Text style={styles.possShort}>{v.home.short}</Text>
                  </View>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={styles.possLabel}>Ball possession</Text>
                    <View style={styles.possBar}>
                      <View style={{ height: '100%', backgroundColor: v.home.color, width: `${v.possHome}%` }} />
                      <View style={{ height: '100%', backgroundColor: v.away.color, width: `${v.possAway}%` }} />
                    </View>
                  </View>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={[styles.possBig, { color: v.away.color }]}>{v.possAway}%</Text>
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
                          <StatBars homePct={row.homePct} awayPct={row.awayPct} homeColor={v.home.color} awayColor={v.away.color} />
                        </View>
                      ))}
                    </View>
                  </Card>
                ))}
              </View>
            ) : null}

            {pageTab.id === 'lineups' ? (
              <View style={{ gap: 12 }}>
                {/* The pitch is drawn only when it can be drawn honestly. A
                    fixture Flashscore published without slot numbers has no
                    positions to put anybody in, and the two-column Lineup card
                    below is the whole answer for it rather than a made-up 4-3-3. */}
                {pitchOk ? (
                <Card style={{ padding: 14 }}>
                  {/* The crest replaces the plain colour dot this header used to
                      carry — TeamLogo already falls back to the coloured
                      monogram when a club has no crest URL. */}
                  <View style={styles.lineHead}>
                    <View style={styles.lineTeam}>
                      <TeamLogo source={crestOf(v.home) ? { uri: crestOf(v.home) } : undefined} color={v.home.color} label={v.home.short} size={26} fontSize={9} />
                      <View>
                        <Text style={styles.lineShort}>{v.home.short}</Text>
                        <Text style={styles.lineForm}>{formationHome}</Text>
                      </View>
                    </View>
                    <View style={{ alignItems: 'center' }}>
                      <Text style={styles.lineXI}>Starting XI</Text>
                      <Text style={styles.lineHint}>tap a player · badge = rating</Text>
                    </View>
                    <View style={[styles.lineTeam, { flexDirection: 'row-reverse' }]}>
                      <TeamLogo source={crestOf(v.away) ? { uri: crestOf(v.away) } : undefined} color={v.away.color} label={v.away.short} size={26} fontSize={9} />
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.lineShort}>{v.away.short}</Text>
                        <Text style={styles.lineForm}>{formationAway}</Text>
                      </View>
                    </View>
                  </View>
                  <Pitch home={homeXI as any} away={awayXI as any} homeColor={v.home.color} awayColor={v.away.color} />
                </Card>
                ) : null}

                {substitutions.length ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Substitutions</SectionLabel>
                    {/* Two columns, one per club, side by side as before — but a
                        column is only about 150pt wide, and the old row spent all
                        of it on a 22pt face, a 30pt minute box and an arrow before
                        the name even started. So the faces are gone (they are on
                        the Lineup and Bench cards, where the room is), and what is
                        left is stacked instead of laid out in a line: the minute
                        and the rating on a header line, then the two names, each
                        with a whole column width to itself. */}
                    {(() => {
                      const bySide = ([true, false] as const).map((isHome) =>
                        substitutions
                          .filter((s) => s.isHome === isHome)
                          .sort((a, b) => (parseInt(String(a.min), 10) || 0) - (parseInt(String(b.min), 10) || 0))
                      );
                      const depth = Math.max(bySide[0].length, bySide[1].length);
                      return (
                        <View style={{ gap: 0 }}>
                          <View style={styles.subGrid}>
                            {([true, false] as const).map((isHome) => {
                              const team = isHome ? v.home : v.away;
                              const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                              return (
                                <View key={String(isHome)} style={styles.subCol}>
                                  <View style={[styles.subTeamHead, rev]}>
                                    <TeamLogo source={crestOf(team) ? { uri: crestOf(team) } : undefined} color={team.color} label={team.short} size={20} fontSize={7.5} />
                                    <Text style={styles.subTeamTxt}>{team.short}</Text>
                                  </View>
                                </View>
                              );
                            })}
                          </View>
                          {/* Paired by index, one flex row per change, the way the
                              Lineup card is: two independent columns drift apart
                              as soon as one side has made more changes than the
                              other, and then no two cells opposite each other
                              line up. */}
                          {Array.from({ length: depth }).map((_, i) => (
                            <View key={i} style={styles.subGrid}>
                              {([true, false] as const).map((isHome, col) => {
                                const s: any = bySide[col][i];
                                const team = isHome ? v.home : v.away;
                                const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                                const end = !isHome && ({ textAlign: 'right' } as const);
                                if (!s) {
                                  // A side that made no changes at all says so,
                                  // once, opposite the other side's first cell.
                                  return (
                                    <View key={String(isHome)} style={styles.subCol}>
                                      {i === 0 && !bySide[col].length ? (
                                        <Text style={[styles.subNone, end]}>No changes</Text>
                                      ) : null}
                                    </View>
                                  );
                                }
                                const on = faceFor(s.on, isHome);
                                const off = faceFor(s.off, isHome);
                                return (
                                  <View key={String(isHome)} style={styles.subCol}>
                                    <View style={[styles.subCell, i === depth - 1 && { borderBottomWidth: 0 }]}>
                                      <View style={[styles.subCellHead, rev]}>
                                        <Text style={styles.subMinTxt}>{s.min}′</Text>
                                      </View>
                                      <View style={[styles.subLine, rev]}>
                                        <Text style={styles.subArrowIn}>↑</Text>
                                        <Text style={[styles.subOn, end]} numberOfLines={1}>{s.on}</Text>
                                        {/* Both of these belong to the man who came
                                            on, so they sit against his name rather
                                            than on a header line of their own —
                                            where a cell whose opposite number had
                                            no rating just looked half-empty. */}
                                        <Marks goals={on.goals} assists={on.assists} />
                                        {on.rating && on.rating !== '–' ? <RatingChip value={on.rating} bg={on.ratingBg} fontSize={9.5} potm={on.potm} /> : null}
                                      </View>
                                      <View style={[styles.subLine, rev]}>
                                        <Text style={styles.subArrowOut}>↓</Text>
                                        <Text style={[styles.subOff, end]} numberOfLines={1}>{s.off}</Text>
                                        <Marks goals={off.goals} assists={off.assists} />
                                      </View>
                                    </View>
                                  </View>
                                );
                              })}
                            </View>
                          ))}
                        </View>
                      );
                    })()}
                  </Card>
                ) : null}

                {/* The eleven as a list, in the same two-column shape as the
                    bench below it. On a fixture the pitch could not be drawn for
                    this is the only place the lineup appears; on one it could,
                    it is still the readable version — full names instead of
                    surnames, and every rating and goal on one line. */}
                {hasLineups ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Lineup</SectionLabel>
                    {/* One flex row per shirt number holding both sides, rather
                        than two independent columns: a name long enough to wrap
                        onto a second line grows its row, and if the columns were
                        separate that growth would push every player below it out
                        of step with the other team. Paired, the two halves of a
                        row always start on the same line whatever the surname. */}
                    <View style={{ gap: 9 }}>
                      <View style={styles.lineupGrid}>
                        {([true, false] as const).map((isHome) => {
                          const team = isHome ? v.home : v.away;
                          const formation = isHome ? formationHome : formationAway;
                          const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                          return (
                            <View key={String(isHome)} style={styles.lineupCell}>
                              <View style={[styles.subTeamHead, rev, { marginBottom: 0 }]}>
                                <TeamLogo source={crestOf(team) ? { uri: crestOf(team) } : undefined} color={team.color} label={team.short} size={20} fontSize={7.5} />
                                <Text style={styles.subTeamTxt}>{team.short}</Text>
                                {formation ? <Text style={styles.lineupForm}>{formation}</Text> : null}
                              </View>
                            </View>
                          );
                        })}
                      </View>
                      {Array.from({ length: Math.max(homeXI.length, awayXI.length) }).map((_, i) => (
                        <View key={i} style={[styles.lineupGrid, i === 0 && { marginTop: 6 }]}>
                          {([true, false] as const).map((isHome) => {
                            const p: any = (isHome ? homeXI : awayXI)[i];
                            const team = isHome ? v.home : v.away;
                            const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                            const end = !isHome && ({ textAlign: 'right' } as const);
                            return (
                              <View key={String(isHome)} style={styles.lineupCell}>
                                {p ? (
                                  <Pressable style={[styles.lineupRow, rev]} onPress={() => go(p.nav)}>
                                    <Text style={[styles.lineupNum, end]}>{p.num}</Text>
                                    <BenchFace photo={p.photo} photoAlt={p.photoAlt} flag={p.flag} color={team.color} size={24} />
                                    {/* One line at the card's own size: wrapping
                                        would make this row taller than the rest
                                        and step the two columns apart. */}
                                    {/* Name first, then the marks right where the
                                        text ends — the name only takes the width
                                        it needs, so the marks travel with it
                                        instead of sitting pinned at the far edge
                                        of the row. Mirrored in the right column,
                                        where the text ends on its left.
                                        No rating chip here on purpose: it was
                                        taking the width a long surname needs, and
                                        the ratings are on the pitch above. */}
                                    <View style={[styles.lineupNameWrap, rev]}>
                                      <Text style={[styles.lineupName, end]} numberOfLines={1}>{p.name}</Text>
                                      <Marks goals={p.goals} assists={p.assists} />
                                      {p.subOff ? <Text style={styles.benchSubOff}>↓{p.subMin ?? ''}′</Text> : null}
                                    </View>
                                  </Pressable>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      ))}
                    </View>
                  </Card>
                ) : null}

                {benchHome.length || benchAway.length ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Bench</SectionLabel>
                    {/* Same two columns, same fixed row height and same badges
                        as the Lineup card above, so the two read as one table. */}
                    <View style={styles.lineupGrid}>
                      {([true, false] as const).map((isHome) => {
                        const rows = isHome ? benchHome : benchAway;
                        const team = isHome ? v.home : v.away;
                        const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                        const end = !isHome && ({ textAlign: 'right' } as const);
                        return (
                          <View key={String(isHome)} style={styles.lineupCol}>
                            <View style={[styles.subTeamHead, rev]}>
                              <TeamLogo source={crestOf(team) ? { uri: crestOf(team) } : undefined} color={team.color} label={team.short} size={20} fontSize={7.5} />
                              <Text style={styles.subTeamTxt}>{team.short}</Text>
                            </View>
                            {rows.map((b: any, i: number) => (
                              <View key={i} style={[styles.lineupRow, rev]}>
                                <Text style={[styles.lineupNum, end]}>{b.num}</Text>
                                <BenchFace photo={b.photo} photoAlt={b.photoAlt} flag={b.flag} color={team.color} size={24} />
                                <View style={[styles.lineupNameWrap, rev]}>
                                  <Text style={[styles.lineupName, end]} numberOfLines={1}>{b.name}</Text>
                                  <Marks goals={b.goals} assists={b.assists} />
                                  {b.subOn ? <Text style={styles.benchSubOn}>↑{b.subMin ?? ''}′</Text> : null}
                                </View>
                              </View>
                            ))}
                          </View>
                        );
                      })}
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

            {pageTab.id === 'commentary' ? (
              <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
                <SectionLabel style={{ marginBottom: 8 }}>Commentary</SectionLabel>
                {commentary.map((c, i) => (
                  <View key={i} style={[styles.comRow, i === commentary.length - 1 && { borderBottomWidth: 0 }]}>
                    <Text style={styles.comMin}>{c.minute}</Text>
                    <Text style={[styles.comTxt, c.isGoal && { fontFamily: fonts.semibold, color: t.text }]}>{c.text}</Text>
                  </View>
                ))}
              </Card>
            ) : null}

                {pageTab.id === 'table' ? (
                  <View style={{ gap: 10 }}>
                    {v.tableGroup ? <Text style={styles.tableGroup}>{v.tableGroup}</Text> : null}
                    {projected.playing ? (
                      <View style={styles.liveTableNote}>
                        <View style={[styles.liveDot, { backgroundColor: t.live }]} />
                        <Text style={styles.liveTableTxt}>
                          Live table · {projected.playing} {projected.playing === 1 ? 'match' : 'matches'} in play
                        </Text>
                      </View>
                    ) : null}
                    <StandingsTable rows={projected.rows} pressable={false} />
                    {v.tableNote ? <Text style={styles.note}>{v.tableNote}</Text> : null}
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
  starBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  compName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  compMeta: { color: 'rgba(255,255,255,0.55)', fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase', fontFamily: fonts.medium },
  // Top-aligned, not centred. Centring measured each column against its own
  // height, so a club whose name wrapped to two lines made that column taller and
  // pushed its crest upwards — the two crests then sat at different heights and
  // read as one overlapping the other. Anchoring the row at the top keeps them
  // level whatever the names do, and teamName reserves both lines so the score
  // block does not shift either.
  scoreGrid: { flexDirection: 'row', alignItems: 'flex-start' },
  teamCol: { flex: 1, alignItems: 'center', gap: 9 },
  // Two lines of room always, so a one-word club and a four-word one occupy the
  // same height and neither column can grow past the other.
  teamName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold, textAlign: 'center', lineHeight: 16, minHeight: 32 },
  // Nudged down to sit against the middle of the crests either side, now that the
  // row is anchored at the top rather than centred.
  centerCol: { alignItems: 'center', gap: 8, minWidth: 120, paddingTop: 6 },
  statusPill: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 20 },
  statusTxt: { color: '#fff', fontSize: 11, fontFamily: fonts.bold, letterSpacing: 0.8 },
  score: { color: '#fff', fontFamily: fonts.condBold, fontSize: 46, lineHeight: 46, letterSpacing: 1 },
  scorersRow: { flexDirection: 'row', marginTop: 14, gap: 10 },
  scorersLeft: { flex: 1, alignItems: 'flex-end', gap: 3 },
  scorersRight: { flex: 1, alignItems: 'flex-start', gap: 3 },
  scorerDotWrap: { width: 14, alignItems: 'center', paddingTop: 2 },
  scorerDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: 'rgba(255,255,255,0.4)' },
  scorerTxt: { color: 'rgba(255,255,255,0.9)', fontSize: 11.5, fontFamily: fonts.regular },
  progressTrack: { marginTop: 16, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#7FB2FF' },
  body: { padding: 14, paddingBottom: 28 },
  note: { color: t.mute, fontSize: 12.5, fontFamily: fonts.regular, textAlign: 'center', paddingVertical: 16, paddingHorizontal: 20 },
  tableGroup: { color: t.mute, fontSize: 10.5, fontFamily: fonts.semibold, letterSpacing: 1.1, textTransform: 'uppercase' },
  listGoal: { fontSize: 11, color: t.text },
  liveTableNote: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  liveDot: { width: 7, height: 7, borderRadius: 3.5 },
  liveTableTxt: { color: t.live, fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 0.6, textTransform: 'uppercase' },
  coachRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: t.surface, marginTop: 12, paddingTop: 10 },
  coachTxt: { fontSize: 12.5, color: t.mute, fontFamily: fonts.regular, flexShrink: 1 },
  // stats
  possCard: { padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  possBig: { fontFamily: fonts.condBold, fontSize: 30, lineHeight: 31 },
  possShort: { fontSize: 11.5, color: t.mute, letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: fonts.medium },
  possLabel: { fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 1.1, textTransform: 'uppercase', color: t.mute, marginBottom: 8 },
  possBar: { width: 110, height: 8, borderRadius: 4, backgroundColor: '#EEF1F6', overflow: 'hidden', flexDirection: 'row' },
  statTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5 },
  statVal: { fontFamily: fonts.condBold, fontSize: 18.5, color: t.text },
  statLabel: { fontSize: 13.5, color: t.sub, fontFamily: fonts.medium, flex: 1, textAlign: 'center' },
  // lineups
  lineHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  lineTeam: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineShort: { fontSize: 14.5, fontFamily: fonts.semibold, color: t.text },
  lineForm: { fontSize: 12, color: t.mute, letterSpacing: 0.5, fontFamily: fonts.regular },
  lineXI: { fontSize: 12, fontFamily: fonts.semibold, letterSpacing: 1.1, textTransform: 'uppercase', color: t.mute },
  lineHint: { fontSize: 10.5, color: '#A7B2C2', marginTop: 2, fontFamily: fonts.regular },
  subTeamHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  subTeamTxt: { fontSize: 12.5, fontFamily: fonts.semibold, color: t.sub, letterSpacing: 0.4, textTransform: 'uppercase' },
  benchGrid: { flexDirection: 'row', gap: 14 },
  benchCol: { flex: 1, gap: 11 },
  benchRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  benchNum: { width: 22, fontFamily: fonts.condBold, fontSize: 15, color: t.mute },
  benchName: { flex: 1, fontSize: 14, color: t.text, fontFamily: fonts.medium },
  benchSubOn: { fontSize: 11.5, fontFamily: fonts.bold, color: t.green, fontVariant: ['tabular-nums'] },
  benchSubOff: { fontSize: 11, fontFamily: fonts.bold, color: t.red, fontVariant: ['tabular-nums'] },
  lineupForm: { fontSize: 11, color: t.mute, fontFamily: fonts.regular, letterSpacing: 0.4 },
  // Tighter than the bench row on every fixed part — number, face, gaps — because
  // this column is half the card wide and the name is the part that has to fit.
  lineupGrid: { flexDirection: 'row', gap: 10 },
  lineupCol: { flex: 1, minWidth: 0, gap: 9 },
  // Half of a paired row — same width as lineupCol, no vertical gap of its own.
  lineupCell: { flex: 1, minWidth: 0 },
  // Height of the face badge, fixed: every row in both cards is the same height
  // so the two columns stay line-for-line whatever a name does.
  lineupRow: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 24 },
  lineupNum: { width: 16, fontFamily: fonts.condBold, fontSize: 14, color: t.mute },
  // The name takes the row's leftover width, the text inside it only as much as
  // it needs — that is what keeps the marks against the end of the surname.
  lineupNameWrap: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  lineupName: { flexShrink: 1, minWidth: 0, fontSize: 12.5, lineHeight: 15, color: t.text, fontFamily: fonts.medium },
  goalPill: { flexDirection: 'row', alignItems: 'center', minWidth: 17, height: 17, borderRadius: 8.5, paddingHorizontal: 2, backgroundColor: '#fff', borderWidth: 1.2, borderColor: '#0B1626', justifyContent: 'center' },
  goalPillCount: { fontSize: 9, fontFamily: fonts.bold, color: '#0B1626', marginLeft: 1, fontVariant: ['tabular-nums'] },
  subGrid: { flexDirection: 'row', gap: 10 },
  subCol: { flex: 1, minWidth: 0 },
  // One change: minute + what he did on the first line, the two names under it.
  // Fixed line heights, not content heights: a cell with a rating chip or a goal
  // pill on its header is taller than one without, and the names underneath then
  // sit a couple of points below the names in the cell opposite.
  subCell: { paddingVertical: 9, gap: 3, borderBottomWidth: 1, borderBottomColor: t.surface },
  subCellHead: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 16 },
  subMinTxt: { fontFamily: fonts.condBold, fontSize: 14, color: t.sub, fontVariant: ['tabular-nums'] },
  subNone: { fontSize: 12.5, color: t.mute, fontFamily: fonts.regular, paddingVertical: 8 },
  subLine: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 18 },
  subArrowIn: { color: t.green, fontSize: 12.5, fontFamily: fonts.bold, width: 10 },
  subArrowOut: { color: t.red, fontSize: 12.5, fontFamily: fonts.bold, width: 10 },
  subOn: { fontSize: 13, fontFamily: fonts.semibold, color: t.text, flexShrink: 1 },
  subOff: { fontSize: 12.5, fontFamily: fonts.regular, color: t.mute, flexShrink: 1 },
  // commentary
  comRow: { flexDirection: 'row', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: t.surface },
  comMin: { width: 34, fontFamily: fonts.condBold, fontSize: 14, color: t.accent, fontVariant: ['tabular-nums'] },
  comTxt: { flex: 1, fontSize: 12.5, color: t.sub, fontFamily: fonts.regular, lineHeight: 18 },
});
