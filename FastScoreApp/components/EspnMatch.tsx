import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, StyleSheet, useWindowDimensions, NativeSyntheticEvent, NativeScrollEvent, RefreshControl, Animated, Platform } from 'react-native';
import { Image } from 'expo-image';
import Pressable from './Pressable';
import IconButton from './IconButton';
import PageSkeleton from './PageSkeleton';
import type { ScrollViewInstance } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import VenueCard, { useVenue, withoutGround } from './VenueCard';
import { coachIdForTeam, coachPhotoFor } from '../data/coach';
import { BackButton, UnderlineTabs, InfoRow } from './detail';
import MatchStats from './MatchStats';
import { Card, SectionLabel, RatingChip, BenchFace, go } from './ui';
import TeamLogo from './TeamLogo';
import Timeline from './Timeline';
import Momentum, { type MomentumGoal } from './Momentum';
import ShotMap from './ShotMap';
import Pitch from './Pitch';
import StandingsTable, { LiveTableSwitch, TableLegend } from './StandingsTable';
import GoalFlash from './GoalFlash';
import { cachedDetail, rememberDetail } from '../data/prefetch';
import { warmPlayersOf, warmPlayerList } from '../data/playerwarm';
import { teamNavForName } from '../data/team';
import { useFollow, toggleFollow } from '../data/follows';
import { leagueTier, rowTier, displayTeamName } from '../data/tier';
import {
  loadLeague, seasonForDate, tieForMatch, leagueNavForName,
  type LeagueView, type BracketTie,
} from '../data/league';
import Bracket from './Bracket';
import GoalDetail from './GoalDetail';
import PlayerMatchSheet, { type SheetPlayer } from './PlayerMatchSheet';
import { sofaGoals, type SofaGoal } from '../data/sofa';
import { fsStandingsFor, withFsZones, type FsStandingsGroup } from '../data/fs';
import { loadMatchDetail, type DetailView } from '../data/detail';
import { watchMatch, type GoalEvent } from '../data/pulse';
import { Star, AssistBoot } from './icons';
import { useStar, toggleStar } from '../data/starred';
import { publish as publishScore, seed as seedScoreBoard, scoreOf, subscribe as subscribeScores } from '../data/goals';
import { watchScores, type LiveScore } from '../data/livescores';
import { bzzSupplement, bzzTable, bzzAddedTime, formBadges, formFor, matchScore, type BzzSupplement, type AddedTime } from '../data/bzz';
import { fmbSupplement, fmbMomentum, fmbFind, fmbTable, fmbH2H, fmbTeamLogo, type H2HView, fmbTableForFixture, fmbTableByName, lastKey as surnameKey, asPitch, asBench, ratingColor, type FmbSupplement, type FmbGoalShot } from '../data/fmb';
import { fsLineups, fsH2H, fsPlayersByName, isSmallFace, type FsLineups, type FsH2H, type FsH2HMatch } from '../data/fs';
import H2H from './H2H';
import { momentumFromCommentary, type MomentumSeries } from '../data/momentum';
import { liveMatchesFor, projectLive } from '../data/table';
import { crestFor, calledOff, goesToReplay } from '../data/day';
import { finalLabel, clockText, dayWord } from '../data/status';
import { toggle as hapticToggle } from '../data/haptics';
import type { Sec } from '../data/espn';
import type { Nav } from '../data/nav';
import type { TableRowVM, TimelineRow } from '../data/logic';
import { sideColors, shortSeason } from '../data/look';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

// The goal and assist marks for a list row: the ball and the boot as plain
// icons in the text colour, with a small count beside them for a brace — the way
// the big score apps mark a lineup. They used to be white discs with a thick
// navy ring, which read as clip-art on a light row and as a hole on a dark one.
// Used by the lineup, the bench and the substitutions card alike. Renders
// nothing when there is nothing to show.
function Marks({ goals = 0, assists = 0, ownGoals = 0 }: { goals?: number; assists?: number; ownGoals?: number }) {
  const t = useTheme();
  if (!goals && !assists && !ownGoals) return null;
  return (
    <>
      {/* An own goal: the same ball, in red, the way the score apps mark it. */}
      {ownGoals > 0 ? (
        <View style={markStyles.mark}>
          <MaterialCommunityIcons name="soccer" size={13} color={t.red} />
          {ownGoals > 1 ? <Text style={[markStyles.count, { color: t.red }]}>{ownGoals}</Text> : null}
        </View>
      ) : null}
      {goals > 0 ? (
        <View style={markStyles.mark}>
          <MaterialCommunityIcons name="soccer" size={13} color={t.text} />
          {goals > 1 ? <Text style={[markStyles.count, { color: t.sub }]}>{goals}</Text> : null}
        </View>
      ) : null}
      {assists > 0 ? (
        <View style={markStyles.mark}>
          <AssistBoot size={14} color={t.text} centered />
          {assists > 1 ? <Text style={[markStyles.count, { color: t.sub }]}>{assists}</Text> : null}
        </View>
      ) : null}
    </>
  );
}

// When a player came on or went off: the arrow in its colour and the minute —
// an icon and a number, not a typed "↓67′" inside a coloured box.
// Name tokens for joining a timeline name to a lineup one: accents folded, the
// initials ("V.") dropped, so "Vladimír Coufal" and "Coufal V." share "coufal".
const nameKeys = (n: string): string[] =>
  String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length >= 3);

function SubTag({ on, min }: { on: boolean; min?: number | string | null }) {
  const t = useTheme();
  return (
    <View style={markStyles.mark}>
      <MaterialCommunityIcons name={on ? 'arrow-up-bold' : 'arrow-down-bold'} size={13} color={on ? t.green : t.red} />
      {min != null && min !== '' ? <Text style={[markStyles.subMin, { color: t.sub }]}>{`${min}′`}</Text> : null}
    </View>
  );
}

// What a line of commentary is about, for the few lines people scan for. A
// hundred rows in one grey hid the goals among the throw-ins.
function ComMark({ text, goal, t }: { text: string; goal: boolean; t: Theme }) {
  if (goal) return <MaterialCommunityIcons name="soccer" size={16} color={t.text} />;
  const colour = /\bred card\b|second yellow/i.test(text) ? '#E0393E' : /\byellow card\b/i.test(text) ? '#D9A400' : '';
  if (colour) return <View style={{ width: 10, height: 14, borderRadius: 2, backgroundColor: colour }} />;
  if (/^substitution/i.test(text)) return <MaterialCommunityIcons name="swap-vertical" size={16} color={t.mute} />;
  return null;
}

// The substitution face. Exactly the height of the line it sits on, so adding it
// changed no row height on the card.
const FACE = 24;

// A face on a substitution line, with the direction of the change badged onto it.
//
// Both men in a substitution get a face here, which leaves no room in a 150pt
// column for an arrow beside each one — so the arrow is *on* the face, in the
// corner the flag badge does not use. It costs no width at all, and it says
// green-up / red-down in the one place the eye is already looking.
// No country flag here on purpose: the substitutions card already carries the
// green-up / red-down arrow on the face, and a nationality flag belongs on the
// bench and the written line-up, not on the list of subs that have been made.
// A lineup row's unabbreviated name, wherever its source keeps it.
const fullOf = (p: any): string => String(p?.nav?.full || p?.full || p?.name || '');

function SubFace({ on, photo, photoAlt, crest, color, num }: {
  on: boolean; photo?: string; photoAlt?: string; crest?: string; color: string; num?: string | number;
}) {
  const t = useTheme();
  return (
    <View style={{ width: FACE, height: FACE }}>
      <BenchFace photo={photo} photoAlt={photoAlt} crest={crest} color={color} size={FACE} num={num} />
      <View style={[subFaceStyles.dir, { backgroundColor: on ? t.green : t.red, borderColor: t.card }]}>
        <MaterialCommunityIcons name={on ? 'arrow-up-bold' : 'arrow-down-bold'} style={subFaceStyles.arrow} />
      </View>
    </View>
  );
}

const subFaceStyles = StyleSheet.create({
  dir: {
    position: 'absolute', bottom: -3, right: -4, width: 13, height: 13, borderRadius: 6.5,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1.5,
  },
  arrow: { color: '#fff', fontSize: 10, lineHeight: 10 },
});

const markStyles = StyleSheet.create({
  mark: { flexDirection: 'row', alignItems: 'center', gap: 1, flexShrink: 0 },
  count: { fontSize: 11, fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], marginTop: 3 },
  subMin: { fontSize: 12, fontFamily: fonts.rowMedium, fontVariant: ['tabular-nums'] },
});

// Follow / Following pill under each club in the header. Its own Pressable, so
// a tap follows the club rather than opening it the way the column around it
// does; the hit slop keeps the two from trading taps.
function FollowChip({ followed, team, onPress }: { followed: boolean; team: string; onPress: () => void }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <Pressable
      onPress={() => { hapticToggle(!followed); onPress(); }}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      style={({ pressed }) => [styles.followChip, followed && styles.followChipOn, pressed && styles.followChipPressed]}
      accessibilityRole="button"
      accessibilityState={{ selected: followed }}
      accessibilityLabel={followed ? `Unfollow ${team}` : `Follow ${team}`}
    >
      <Star size={11} color={followed ? '#1A1205' : 'rgba(255,255,255,0.9)'} fill={followed ? '#1A1205' : 'none'} strokeWidth={2.2} />
      <Text style={[styles.followChipTxt, followed && styles.followChipTxtOn]}>{followed ? 'Following' : 'Follow'}</Text>
    </Pressable>
  );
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
// Five seconds: the score has its own 1.5s lane (data/pulse.ts), so this is the
// timeline, stats and commentary catching up behind it.
const POLL_MS = 5_000;
// Before kick-off, on a much slower clock. Nothing about an unstarted fixture
// changes second to second, but two things do change once: the official team
// sheet replaces the predicted one (roughly an hour before), and the fixture goes
// live. Without this the screen loaded once and sat there — a reader who opened a
// match early would still be looking at the predicted eleven at kick-off.
const PRE_POLL_MS = 60_000;

// The live table's inputs, hoisted out of the component so they are stable
// identities: both are handed to hooks whose whole purpose is not to restart.
const EMPTY_PATCH: Map<string, LiveScore> = new Map();
// watchScores takes sections, and the competition's in-progress matches are a
// flat list — this is the wrapper around them and nothing else is read off it.
const FAKE_SEC = { name: '', country: '', mono: '', color: '#8C99AC', rank: 999, nav: { type: 'none' }, matches: [] };

const hasZone = (r: TableRowVM) => !!r.zone && r.zone !== 'transparent' && !!r.zoneLabel;

// ESPN's table wearing FotMob's official legend — the zone names and colours
// exactly as FotMob shows them (data/fmb.ts, officialTable). Preferred over
// ESPN's own notes even where ESPN has some: those are ESPN's wording and
// palette, and missing outright for most competitions. The bands belong to a
// finishing position, not a club (the rule data/table.ts follows), so they are
// copied by position — only when both tables are the same size, i.e. clearly the
// same competition and group. Otherwise ESPN's own notes stand.
function withZonesFrom(rows: TableRowVM[], donor: TableRowVM[]): TableRowVM[] {
  if (!donor.some(hasZone) || donor.length !== rows.length) return rows;
  return rows.map((r, i) => ({ ...r, zone: donor[i].zone, zoneLabel: donor[i].zoneLabel }));
}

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

// The running clock, in minutes and seconds.
//
// FotMob is the one source that publishes real seconds — `liveTime.long` is
// "83:47" (data/fmb.ts). ESPN's `status.clock` is 0 for football throughout and
// its `displayClock` is whole minutes, and Flashscore is minutes too.
//
// So the seconds come from FotMob where the fixture resolved there, and the
// screen counts on from that reading. That anchor is what fixes the clock
// sticking: the previous version reset only when the *published minute* changed
// and clamped at :59, so it sat frozen on "79:59" until the next minute arrived.
// Counting from a real second reading has no such boundary — it just runs, and
// re-syncs on every supplement refresh.
//
// Without FotMob it falls back to the whole minute the label carries, which at
// least advances, rather than inventing a second hand from nothing.
//
// The running clock is held per match in this module-level store, not a component
// ref: leaving the screen and opening it again must continue the count, not
// re-anchor to the source's current (often lagging) reading and start over from
// it. `{ total, at }` is the seconds shown at the moment `at`, projected forward
// on the next read, so it keeps advancing while the screen is closed too.
const clockStore = new Map<string, { total: number; at: number }>();

function useMatchClock(label: string, live: boolean, anchor: { seconds: number; at: number } | null, id: string, brk: boolean): string {
  const [, tick] = useState(0);

  useEffect(() => {
    if (!live) return;
    const h = setInterval(() => tick((n) => n + 1), 1_000);
    return () => clearInterval(h);
  }, [live]);

  // Cleared ONLY at a genuine break — half time, the extra-time break, penalties —
  // where the clock legitimately restarts (46:00 for the second half, not a
  // projection that counted through the interval). NOT on the brief `!live`
  // flicker while the screen's own data is still loading on a re-open: that
  // flicker was wiping the stored clock every time the match was reopened, which
  // is exactly what made it count again from the lagging anchor.
  useEffect(() => { if (brk) clockStore.delete(id); }, [brk, id]);

  // Without FotMob's seconds, the minute the label carries is the anchor — taken
  // as the start of that minute ("45'+2'" is the 47th, so 46:00) at the moment
  // the label changed to it, and counted on from there. The label's own wording
  // ("45'+2'") is what the clock used to be stuck on through added time.
  const fromLabel = useRef<{ label: string; at: number }>({ label: '', at: 0 });
  if (fromLabel.current.label !== label) fromLabel.current = { label, at: Date.now() };
  const lm = /^\s*(\d+)'?\s*(?:\+\s*(\d+))?/.exec(label);
  const labelAnchor = lm ? { seconds: (Number(lm[1]) + Number(lm[2] || 0) - 1) * 60, at: fromLabel.current.at } : null;

  if (!live) return '';

  const fmt = (total: number) => `${Math.floor(total / 60)}:${String(Math.floor(total % 60)).padStart(2, '0')}`;

  // The most-advanced of the two readings, each projected to now. FotMob's
  // matchDetails clock can stick minutes behind the real time (seen on Heidenheim
  // v Kaiserslautern: FotMob read 3' while the match was at ~16'); the status
  // label from ESPN was current. The old code trusted FotMob's seconds outright
  // and re-anchored to them every poll, dragging the clock back to the stale
  // figure. Taking the max of both — and only ever moving forward (peak) — means
  // a lagging source can never hold the clock behind a fresher one. A genuine
  // reset (a new half) is handled by peak zeroing on `!live` above.
  const now = Date.now();
  const proj = (a: { seconds: number; at: number } | null) =>
    a && a.seconds > 0 ? a.seconds + Math.max(0, (now - a.at) / 1000) : -1;
  const total = Math.max(proj(anchor), proj(labelAnchor));

  // No real clock for this fixture. Returning "79:00" here would be worse than
  // returning nothing: it has the shape of a precise time and is not one. The
  // caller falls back to the competition's own label instead.
  if (total < 0) return '';
  // Reconciled with the stored reading, projected to now: a re-open resumes from
  // where the clock was rather than from a lagging fresh anchor, and it only ever
  // moves forward.
  const held = clockStore.get(id);
  const best = held ? Math.max(total, held.total + Math.max(0, (now - held.at) / 1000)) : total;
  clockStore.set(id, { total: best, at: now });
  return fmt(best);
}

export default function EspnMatch({ id }: { id: string }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const { width } = useWindowDimensions();
  const pagerRef = useRef<ScrollViewInstance>(null);
  const isProgrammaticScroll = useRef(false);

  // Collapsing header. The crest/score block and the tab strip float over the
  // pager and slide up with whichever page is being scrolled, until only the
  // tabs are left, pinned under the status bar. Every page shares one native
  // scroll value; each page's own offset is kept so that a page swiped onto
  // can be lined up with the header first (syncPages) instead of jumping.
  const scrollY = useRef(new Animated.Value(0)).current;
  const pageRefs = useRef(new Map<string, any>());
  const pageY = useRef(new Map<string, number>());
  const pageScrollHandlers = useRef(new Map<string, (...args: any[]) => void>());
  const [headH, setHeadH] = useState(0);
  const [tabsH, setTabsH] = useState(0);
  const [viewH, setViewH] = useState(0);
  const collapse = Math.max(0, headH - insets.top);
  const collapseRange = Math.max(1, collapse);
  // The header only ever moves up. A pull to refresh (y < 0) leaves it where
  // it is and opens a gap under the tabs instead, where pullSpinner shows.
  const headShift = scrollY.interpolate({
    inputRange: [0, collapseRange],
    outputRange: [0, -collapseRange],
    extrapolate: 'clamp',
  });
  // iOS draws its refresh spinner at the top of the scroll view, which is
  // under the header, so it is hidden there and this one stands in for it —
  // behind the pager, showing through the gap the pull opens. iOS holds that
  // gap open while refreshing, so it stays visible until the reload lands.
  const pullSpinner = scrollY.interpolate({
    inputRange: [-56, -12],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const statusBackdrop = scrollY.interpolate({
    inputRange: [collapseRange - 1, collapseRange],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const onPageVScroll = (pageId: string) => {
    let h = pageScrollHandlers.current.get(pageId);
    if (!h) {
      h = Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: true,
        listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => { pageY.current.set(pageId, e.nativeEvent.contentOffset.y); },
      }) as (...args: any[]) => void;
      pageScrollHandlers.current.set(pageId, h);
    }
    return h;
  };

  const [v, setV] = useState<DetailView | null>(null);
  const [sup, setSup] = useState<BzzSupplement | null>(null);
  const [announced, setAnnounced] = useState<AddedTime>({ first: null, second: null });
  const [buildUps, setBuildUps] = useState<SofaGoal[]>([]);
  const [fsGroups, setFsGroups] = useState<FsStandingsGroup[]>([]);
  // The player whose match sheet is open (components/PlayerMatchSheet.tsx).
  const [pSheet, setPSheet] = useState<{ player: SheetPlayer; nav: Nav; isHome: boolean } | null>(null);
  const [faces, setFaces] = useState<FmbSupplement | null>(null);
  const [liveMatches, setLiveMatches] = useState<Sec['matches']>([]);
  // The fallback tables, for competitions the primary source has no standings
  // for. Two of them, asked in order: Bzzoiro's name-joined table first, then
  // FotMob's, which is the one that finally covers the long tail — see the
  // effects below.
  const [bzzTableRows, setBzzTableRows] = useState<TableRowVM[]>([]);
  const [fmbTableRows, setFmbTableRows] = useState<TableRowVM[]>([]);
  // Table tab: official by default, the live projection one tap away. Declared
  // up here with the other state — below the loading return it would be a hook
  // that only runs on some renders.
  // Live first: while matches are in play the projected table is the one people
  // open this for. The switch (shown only then) goes back to the official one.
  const [liveTable, setLiveTable] = useState(true);
  // The team sheet, from Flashscore and only Flashscore — see the effect below.
  const [sheet, setSheet] = useState<FsLineups | null>(null);
  // FotMob's own momentum model, where this fixture resolved there. Null means
  // it did not, and the graph is reconstructed from ESPN's play feed instead.
  const [fmbMom, setFmbMom] = useState<MomentumSeries | null>(null);
  // The last momentum graph that had any shape to it, so an empty poll never
  // blanks the card (see where `momentum` is built below).
  const lastMomentum = useRef<MomentumSeries | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState('summary');
  const [goal, setGoal] = useState<GoalEvent | null>(null);
  const alive = useRef(true);
  const liveRef = useRef(true);
  // Drives the pre-match refresh. Both the detail load and the Flashscore team
  // sheet below key off it, so each tick re-asks for the one thing that is
  // actually waited on: a published lineup.
  const [preTick, setPreTick] = useState(0);
  const preRef = useRef(false);
  // Drives the supplements while the match is running.
  //
  // Player ratings do not exist at kick-off — FotMob starts publishing them
  // around twenty minutes in and keeps moving them until the whistle. The
  // supplement that carries them was keyed on the two club names alone, so it was
  // fetched once when the screen opened and never again: open a match early and
  // the lineups stayed rating-less for the whole ninety minutes.
  const [liveTick, setLiveTick] = useState(0);
  // Last non-empty commentary for this fixture. A poll that answers with none
  // (Flashscore serves it from a separate feed that intermittently returns an
  // empty list) would otherwise collapse the tab to a single line and drop the
  // scroll position with it.
  const commentaryCache = useRef<DetailView['commentary']>([]);
  const starred = useStar(id);
  /**
   * Re-run the detail load right now, off-cadence.
   *
   * Only used for a score that came *down*. The board corrects the two numbers
   * in the header on its own, but everything else on the screen — the timeline,
   * the scorers, the stats — came from the last full load and still has the
   * disallowed goal in it. Waiting up to ten seconds for the next poll leaves the
   * page contradicting its own scoreline.
   */
  const reload = useRef<(() => void) | null>(null);

  // Pull to refresh on any tab: the match, then everything hung off it.
  const [pulling, setPulling] = useState(false);
  const onPull = () => {
    setPulling(true);
    reload.current?.();
    setLiveTick((n) => n + 1);
    setTimeout(() => setPulling(false), 1100);
  };
  // The aggregate currently on screen, so the board listener can tell a goal
  // being taken back from one being added without reading `v` — that closure is
  // built once per fixture and would see a stale one.
  const shownTotal = useRef(0);

  // The full reload runs every 10s and carries whatever score its providers had
  // when they answered — which, seconds after a goal, is routinely the old one.
  // Left alone it would snap a 1-0 header back to 0-0 until the next fast poll,
  // so every view that comes out of a reload is reconciled against the board
  // first. The board only ever moves forward (data/goals.ts), so this can only
  // ever correct upwards.
  const withBoard = (next: DetailView): DetailView => {
    // A fixture that has not kicked off has no score to put on the board.
    //
    // ESPN reports a real 0 for each side while the match is in its `pre` state,
    // and the Flashscore seed turns "-" into "0" outright — so opening the page
    // published 0-0 to the shared score board (data/goals.ts), and the Home row,
    // which prefers the board over its own row, then showed 0-0 for a match that
    // had not started. Leaving the screen left it there.
    //
    // The feeds already refuse to do this (notStarted in data/day.ts, started()
    // in data/starwatch.ts). The detail screen was the last way in.
    if (next.state === 'pre' && !next.live) return next;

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
    // Paint from the warmed view first. data/prefetch.ts has been loading the
    // day's fixtures in the background since launch, so for anything already
    // reached this is a full screen on the first frame instead of a spinner —
    // the network pass below then refreshes it in place.
    const warm = cachedDetail(id);
    if (warm) {
      liveRef.current = warm.live;
      preRef.current = warm.state === 'pre' && !warm.live;
      setV(withBoard(warm));
      setErr(false);
    }
    const load = async () => {
      try {
        const data = await loadMatchDetail(id, liveRef.current, (next) => {
          if (!alive.current) return;
          liveRef.current = next.live;
          preRef.current = next.state === 'pre' && !next.live;
          setV(withBoard(next));
          setErr(false);
        });
        if (!alive.current) return;
        liveRef.current = data.live;
        preRef.current = data.state === 'pre' && !data.live;
        rememberDetail(id, data);
        // The lineups are in hand now, so the two elevens go to the front of the
        // profile queue. Tapping a name a moment later costs nothing.
        warmPlayersOf(id);
        setV(withBoard(data));
        setErr(false);
      } catch {
        if (alive.current) setErr(true);
      }
      // Keep polling while the match is running, and on the slow clock while it
      // is still to come.
      if (!alive.current) return;
      if (liveRef.current) timer = setTimeout(load, POLL_MS);
      else if (preRef.current) timer = setTimeout(load, PRE_POLL_MS);
    };
    // The pending poll is cancelled first, so an urgent reload replaces the
    // scheduled one instead of starting a second chain alongside it.
    reload.current = () => { clearTimeout(timer); void load(); };
    void load();
    return () => { alive.current = false; reload.current = null; clearTimeout(timer); };
  }, [id]);

  // The competition this fixture belongs to, at the season it was played in.
  //
  // The Table tab used to draw whatever the standings look like *today*, which
  // for a match from 2021/22 is a table of clubs that were not in it — and for a
  // knockout tie is a table that does not exist. So the competition is loaded at
  // the fixture's own season, and if the fixture turns out to be a tie in that
  // season's bracket the tab shows the bracket instead, opened on its round.
  //
  // Runs after the page has drawn and only when the Table tab is reachable: it
  // is one request to a second endpoint and nothing above it waits.
  const [seasonLeague, setSeasonLeague] = useState<LeagueView | null>(null);
  const leagueName = v?.leagueName || '';
  const leagueCountry = v?.leagueCountry || '';
  const kickoffIso = v?.kickoff || '';

  // Following either club from the match it is playing. This is the same follow
  // as the star on the Favourites page and on the club's own page
  // (data/follows.ts) — not a second list — so every fixture the club plays is
  // picked up and notified from here on.
  //
  // The country carried is the competition's, dropped for a continental one,
  // which is exactly how data/teamfeed.ts keys a club from the feed. Following
  // Barcelona from a Champions League night and from a LaLiga night has to
  // produce one follow, not two.
  //
  // The squad comes from the competition as well as the club's name: a feed that
  // spells the women's side plain "Barcelona" would otherwise follow the men's
  // (data/tier.ts).
  // The continent is kept, not blanked. An empty country on a follow means "any
  // country", and the normaliser makes "FC Barcelona" and "Barcelona SC" the same
  // string — so following Barcelona from a Champions League fixture was
  // subscribing to the Ecuadorian club's league as well. "Europe" is a perfectly
  // good qualifier: sameFootballPlace() matches it against Spain (same continent)
  // and rejects it against Ecuador (data/geo.ts).
  const followCountry = leagueCountry;
  // The country the clubs are looked up in when tapped: the competition's, when it
  // is a country at all. Without it "Reggina" in a Serie D fixture was resolved
  // by name alone. A continental, worldwide or friendly section says nothing
  // about where either club is from.
  const clubCountry = /^(international|world|europe|asia|africa|oceania|south america|north (and )?central america|north & central america|americas|friendly|club friendlies|int)$/i.test(leagueCountry.trim()) ? '' : leagueCountry;
  const homeTier = rowTier(v?.home.name || '', leagueName);
  const awayTier = rowTier(v?.away.name || '', leagueName);
  const homeFollowed = useFollow(v?.home.name, followCountry, homeTier);
  const awayFollowed = useFollow(v?.away.name, followCountry, awayTier);
  useEffect(() => {
    setSeasonLeague(null);
    if (!leagueName) return;
    let on = true;
    const navId = `name:${leagueName}${leagueCountry ? `@${leagueCountry}` : ''}`;
    (async () => {
      const current = await loadLeague(navId);
      if (!on || !current) return;
      const want = seasonForDate(new Date(kickoffIso), current.openable);
      // The current season needs no second request.
      if (!want || want === current.season) { setSeasonLeague(current); return; }
      const past = await loadLeague(navId, want);
      if (on && past) setSeasonLeague(past);
    })().catch(() => {});
    return () => { on = false; };
  }, [leagueName, leagueCountry, kickoffIso]);

  // True when the competition was loaded at a season that is not the running
  // one — which is exactly when today's standings are the wrong table to show.
  const pastSeason = !!seasonLeague && !seasonLeague.current && (seasonLeague.table.length > 0 || seasonLeague.groups.length > 0);

  // Whether this fixture is a knockout tie, and which round it was.
  const inBracket = useMemo(() => {
    if (!seasonLeague || !v) return null;
    const fmbId = String(id).startsWith('fmb:') ? String(id).slice(4) : '';
    return tieForMatch(seasonLeague, v.home.name, v.away.name, fmbId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seasonLeague, v?.home.name, v?.away.name, id]);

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
          setLiveTick((n) => n + 1);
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
      // A goal taken back. The header is corrected by the update below, but the
      // timeline, the scorers and the stats came from the last full load and
      // still have it — so the rest of the screen is re-asked for immediately
      // rather than at the next tick of the poll. Decided out here: a side effect
      // inside a state updater can run twice.
      const n = (x: any) => parseInt(String(x), 10) || 0;
      if (shownTotal.current && n(s.home) + n(s.away) < shownTotal.current) reload.current?.();
      setV((prev) => (
        !prev || (prev.home.score === s.home && prev.away.score === s.away)
          ? prev
          : { ...prev, home: { ...prev.home, score: s.home }, away: { ...prev.away, score: s.away } }
      ));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);


  // Kept in step with whatever the header is showing.
  useEffect(() => {
    if (!v) return;
    shownTotal.current = (parseInt(v.home.score, 10) || 0) + (parseInt(v.away.score, 10) || 0);
  }, [v?.home.score, v?.away.score, v]);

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

  // The added time the fourth official announced (data/bzz.ts). Polled while the
  // match is live — the board goes up at 45' and 90', not on page load — and
  // cheap: the fixture lookup is cached, the incidents call is one small request.
  const matchLive = !!v?.live;
  useEffect(() => {
    if (!v || !matchLive) return;
    let on = true;
    const load = () => bzzAddedTime(league, v.kickoff ? new Date(v.kickoff) : null, v.home.name, v.away.name)
      .then((a) => { if (on) setAnnounced(a); })
      .catch(() => {});
    void load();
    const h = setInterval(load, 30_000);
    return () => { on = false; clearInterval(h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [league, teams, matchLive]);

  // Flashscore's standings for this fixture's group, for its legend — the zone
  // names and colours exactly as Flashscore shows them (data/fs.ts). Refreshed
  // with the match: a live table moves clubs between bands.
  useEffect(() => {
    if (!v) return;
    let on = true;
    fsStandingsFor({ home: v.home.name, away: v.away.name, leagueName: v.leagueName, country: v.leagueCountry, day: v.kickoff ? new Date(v.kickoff) : null })
      .then((g) => { if (on && g.length) setFsGroups(g); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teams, liveTick]);

  // Each goal's build-up for the commentary's goal cards (data/sofa.ts). Only
  // once there is a goal to show, and again as the score moves.
  const goalsSoFar = v ? (Number(v.home.score) || 0) + (Number(v.away.score) || 0) : 0;
  useEffect(() => {
    if (!v || !goalsSoFar) return;
    let on = true;
    sofaGoals(v.home.name, v.away.name, v.kickoff ? new Date(v.kickoff) : null)
      .then((g) => { if (on && g.length) setBuildUps(g); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teams, goalsSoFar]);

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
  }, [teams, liveTick]);

  // A face for a coach the sheet names without one — FotMob's match sheet is
  // the only source with coach photos, and it is often not found or names no
  // coach. Falls back to the club's current coach (see coachPhotoFor).
  const sheetCoachHome = sheet?.coachHome || sup?.coachHome || v?.coachHome || '';
  const sheetCoachAway = sheet?.coachAway || sup?.coachAway || v?.coachAway || '';
  const [coachFaces, setCoachFaces] = useState<{ home: string; away: string }>({ home: '', away: '' });
  useEffect(() => {
    if (!v) return;
    let on = true;
    Promise.all([
      sheetCoachHome ? coachPhotoFor(v.home.name, sheetCoachHome) : Promise.resolve(''),
      sheetCoachAway ? coachPhotoFor(v.away.name, sheetCoachAway) : Promise.resolve(''),
    ]).then(([home, away]) => { if (on) setCoachFaces({ home, away }); }).catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v?.home.name, v?.away.name, sheetCoachHome, sheetCoachAway, !!faces?.home?.coachPhoto, !!faces?.away?.coachPhoto]);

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
  //
  // Always fetched: even a table ESPN has takes its legend from FotMob's
  // official one (see withZonesFrom), so it is wanted whenever there is a league
  // to ask for.
  const wantFmbTable = !!v && !!v.leagueName;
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

  // Head-to-head. Flashscore first — every meeting it has (often three times
  // FotMob's), each side's last fifty results, and the home/away splits — and
  // FotMob's shorter list when the fixture has no Flashscore id. Fetched once per
  // fixture: a past result does not change while the match is on.
  const [h2h, setH2h] = useState<FsH2H | null>(null);
  const fsId = refs?.fs?.id;
  useEffect(() => {
    setH2h(null);
    if (!fsId && !fmbId) return;
    let on = true;
    (fsId ? fsH2H(fsId) : Promise.resolve(null))
      .then(async (fs) => (fs && (fs.overall.h2h.length || fs.overall.lastHome.length) ? fs : fmbId ? fromFmb(await fmbH2H(fmbId)) : null))
      .then((r) => { if (on) setH2h(r); })
      .catch(() => {});
    return () => { on = false; };
  }, [fsId, fmbId]);

  // Momentum, from FotMob's own model where the fixture has a FotMob id.
  //
  // On its own clock rather than the screen's poll: this is the one card on the
  // page whose whole point is that it moves while the match does, and the five
  // minute supplement tick is far too slow for it. /matchDetails is cached for
  // twenty seconds (data/fmb.ts), so this shares its response with the faces and
  // ratings fetch rather than adding a call of its own.
  const MOMENTUM_MS = 30_000;
  const momLive = !!v?.live;
  useEffect(() => {
    if (!fmbId) { setFmbMom(null); return; }
    let on = true;
    const pull = () => {
      fmbMomentum(fmbId)
        // Only ever replaced by another series. A poll that comes back empty is
        // FotMob rate-limiting or half-answering, and blanking the card mid-match
        // — removing a block of the page under the reader's scroll — is worse
        // than showing the last good graph for another thirty seconds.
        .then((m) => { if (on && m) setFmbMom(m); })
        .catch(() => {});
    };
    pull();
    if (!momLive) return () => { on = false; };
    const h = setInterval(pull, MOMENTUM_MS);
    return () => { on = false; clearInterval(h); };
  }, [fmbId, momLive]);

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
  }, [refs?.fs?.id, refs?.fs?.day, v?.live, preTick, liveTick]);

  // Faces when neither Flashscore's sheet nor FotMob's supplied the squad. ESPN
  // photographs about two players in twenty, so a match drawn from it alone was
  // forty numbers and no people. Flashscore's search has nearly all of them, by
  // name. Given a few seconds first: usually one of the other two answers, and
  // these are forty small requests nobody then needs.
  const [byName, setByName] = useState<Map<string, string>>(new Map());
  useEffect(() => { setByName(new Map()); }, [id]);
  const bare = (side: 'home' | 'away') =>
    !!v && !(side === 'home' ? sheet?.homeLineup : sheet?.awayLineup)?.length && !faces?.[side]?.xi?.length
    && !!(side === 'home' ? v.homeLineup : v.awayLineup)?.length;
  const bareHome = bare('home'), bareAway = bare('away');
  useEffect(() => {
    if (!v || !(bareHome || bareAway)) return;
    let on = true;
    const h = setTimeout(() => {
      for (const [need, club, rows] of [
        [bareHome, v.home.name, [...v.homeLineup, ...(v.benchHome || [])]],
        [bareAway, v.away.name, [...v.awayLineup, ...(v.benchAway || [])]],
      ] as [boolean, string, any[]][]) {
        if (!need) continue;
        const from = new Map(rows.map((p) => [fullOf(p), String(p.country || '')]));
        void fsPlayersByName([...from.keys()], club, 12_000, from).then((got) => {
          if (!on || !got.size) return;
          setByName((was) => {
            const next = new Map(was);
            got.forEach((x, name) => { if (x.photo) next.set(`${club}|${name}`, x.photo); });
            return next;
          });
        }).catch(() => {});
      }
    }, 2500);
    return () => { on = false; clearTimeout(h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, bareHome, bareAway, v?.homeLineup?.length, v?.awayLineup?.length]);

  // While the fixture is still to come, nudge the team-sheet fetch below on the
  // slow clock so a predicted eleven is replaced the moment a real one is filed.
  // Once a minute while live. It carries the clock's real seconds, the added
  // time once announced and every goal's shot for the commentary cards, all of
  // which go stale far faster than the ratings it was first tuned for. A goal
  // also pulls it at once (see onGoal).
  const SUPPLEMENT_MS = 60_000;
  const isLive = !!v?.live;
  useEffect(() => {
    if (!isLive) return;
    const h = setInterval(() => setLiveTick((n) => n + 1), SUPPLEMENT_MS);
    return () => clearInterval(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive]);

  // A stopped clock is not a running one, and the label says which is which:
  // "HT" through the interval, "45+2'" in stoppage. Both keep the competition's
  // own wording — a number says less there, and FotMob's last reading would
  // otherwise keep counting straight through the break.
  //
  // The hook is called unconditionally and its result discarded when the label
  // wins; calling it inside a ternary would change the hook order between
  // renders, which React does not allow.
  // Who won, and who goes through. ESPN flags both, separately: `winner` on the
  // competitor is tonight's result, `series[].winner` is the tie.
  const wonHome = v?.winner === 'home';
  const wonAway = v?.winner === 'away';
  const advHome = v?.tie?.advancing === 'home';
  const advAway = v?.tie?.advancing === 'away';

  const label = v?.statusLabel || '';
  // Only a real break stops the clock. Added time used to as well ("45'+2'"
  // froze the pill on the label); it now runs on as a clock — 46:20, 47:20 —
  // with the announced minutes in their own badge below.
  const paused = /^(ht|half|break|brk|et break|pen)/i.test(label.trim());

  // Which half the clock is in, for picking that half's announced figure: from
  // the label where it says ("45'+2'", "67'"), else from FotMob's period.
  const half: 'first' | 'second' | null = (() => {
    const m = /^\s*(\d+)/.exec(label);
    const min = m ? Number(m[1]) : NaN;
    if (isFinite(min) && min > 0) return min <= 45 ? 'first' : min <= 90 ? 'second' : null;
    const base = faces?.clock?.basePeriod;
    return base === 45 ? 'first' : base === 90 ? 'second' : null;
  })();
  // FotMob's board first (it covers nearly every league), Bzzoiro's as backup.
  // Gone the moment the half is over: at HT the badge is no longer about now.
  const announcedNow = half && !paused ? (faces?.added?.[half] ?? announced[half]) : null;
  const running = useMatchClock(label, !!v?.live && !paused, faces?.clock ?? null, id, paused);
  const ticking = paused ? '' : running;

  // Postponed, abandoned, suspended… ESPN files these as `state: 'post'` with
  // `completed: false`, so without this the screen treated a called-off fixture
  // exactly like a full-time one: neutral grey pill and a 0 : 0 that was never
  // played. See calledOff() in data/day.ts for the vocabulary.
  const off = calledOff(label);
  // A match abandoned at 2-1 keeps the 2-1 — only a called-off fixture nobody
  // scored in has its scoreline suppressed, the same rule notStarted() applies
  // on the list.
  const offScoreless = !!off && !(Number(v?.home.score) > 0 || Number(v?.away.score) > 0);

  const notStartedYet = !!v && v.state === 'pre' && !v.live;
  useEffect(() => {
    if (!notStartedYet) return;
    const h = setInterval(() => setPreTick((n) => n + 1), PRE_POLL_MS);
    return () => clearInterval(h);
  }, [notStartedYet]);

  // The cached sheet belongs to one fixture, so it is dropped when the screen is
  // pointed at another one — the only case where clearing is right. The same goes
  // for the momentum series: it is held across polls, so without this the next
  // match opens with the last one's graph on it.
  useEffect(() => { setSheet(null); setFmbMom(null); }, [id]);

  // The graph, when FotMob has no model for this fixture: the same shape, rebuilt
  // out of ESPN's play feed. Memoised on the commentary itself — it is a hundred
  // incidents decayed over ninety samples, and every scroll and every tick of the
  // clock re-renders this screen.
  const commentaryKey = `${v?.commentary.length || 0}|${v?.commentary[0]?.minute || ''}|${v?.minute || 0}`;
  const computedMomentum = useMemo(
    () => momentumFromCommentary(v?.commentary || [], v?.live ? v?.minute || 0 : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commentaryKey],
  );

  // Flashscore's official team sheet is still what the tab is built from once it
  // exists — fsLineups returns null for anything short of eleven a side.
  //
  // Before that, FotMob's is used instead. It publishes a confirmed sheet about an
  // hour before kick-off and its own predicted XI (last starting eleven) for days
  // beforehand, and says which it is giving (`predicted`, see data/fmb.ts). A
  // fixture that has not kicked off is exactly when someone wants to know who is
  // expected to play, so showing the prediction — labelled as one — beats showing
  // nothing at all.
  //
  // The moment a real sheet lands it takes over: `sheet` is preferred whenever it
  // is non-null, and the effect above refetches it, so the predicted eleven is
  // replaced by the published one without the reader doing anything.
  const started = !!v && !notStartedYet;
  const fmbXI = (faces?.home?.xi?.length || 0) >= 11 && (faces?.away?.xi?.length || 0) >= 11;
  const baseHasXI = (v?.homeLineup?.length || 0) >= 11 && (v?.awayLineup?.length || 0) >= 11;
  // Only a FotMob lineup can be a prediction — the detail view's own is whatever
  // was actually published, and Flashscore only files confirmed sheets.
  // A prediction is only ever a thing before kick-off. Gated on the fixture not
  // having started as well as on FotMob calling it predicted, so a match played
  // last season can never be captioned "updates before kick-off" — which is what
  // it was doing, because the banner keyed off which *source* was in use rather
  // than off whether the match was still to come.
  // Has the base view a *published* sheet for this side — eleven names and a
  // bench? A prediction never carries substitutes (FotMob files an empty `subs`
  // for lineupType "predicted"), so a side the base already has in full is worth
  // more than the guess, and preferring the guess is what left an upcoming
  // fixture with no bench to show.
  const basePublished = (side: 'home' | 'away') => {
    const xi = side === 'home' ? v?.homeLineup : v?.awayLineup;
    const bench = side === 'home' ? v?.benchHome : v?.benchAway;
    return (xi?.length || 0) >= 11 && (bench?.length || 0) > 0;
  };
  const predictedWins = !!faces?.predicted && !(basePublished('home') && basePublished('away'));
  const usingPredicted = notStartedYet && !sheet && fmbXI && predictedWins;
  const lineupsReady = !!sheet || fmbXI || baseHasXI;
  // A tab that has appeared once stays. The three supplements land at different
  // times and each poll can briefly answer without stats or without commentary —
  // dropping the tab then reinserting it changes the page order under the
  // horizontal pager, which is what threw the reader back to another tab
  // mid-scroll. Membership only resets when the screen changes fixture.
  const seenTabs = useRef<Set<string>>(new Set());
  const seenFor = useRef(id);
  if (seenFor.current !== id) { seenFor.current = id; seenTabs.current = new Set(); }
  if (v) {
    // Never before kick-off. Every provider reports a full set of zeroes for a
    // fixture that has not started — 0 shots, 0% possession, 0 corners — which is
    // not a goalless first minute, it is the absence of a match. A Stats tab full
    // of noughts reads as data and is not.
    if (v.hasStats && started) seenTabs.current.add('stats');
    if (lineupsReady) seenTabs.current.add('lineups');
    if (v.commentary.length) seenTabs.current.add('commentary');
    if (v.hasTable || bzzTableRows.length || fmbTableRows.length) seenTabs.current.add('table');
    // A knockout tie has no standings but does have a bracket, and a fixture
    // from a finished season has that season's final table.
    if (inBracket || pastSeason) seenTabs.current.add('table');
    if (h2h?.overall && (h2h.overall.h2h.length || h2h.overall.lastHome.length)) seenTabs.current.add('h2h');
  }
  const has = (k: string) => seenTabs.current.has(k);
  const tabDefs = v ? [
    { id: 'summary', label: 'Summary' },
    ...(has('stats') ? [{ id: 'stats', label: 'Stats' }] : []),
    ...(has('lineups') ? [{ id: 'lineups', label: 'Lineups' }] : []),
    ...(has('commentary') ? [{ id: 'commentary', label: 'Commentary' }] : []),
    ...(has('table') ? [{ id: 'table', label: 'Table' }] : []),
    ...(has('h2h') ? [{ id: 'h2h', label: 'H2H' }] : []),
  ] : [];
  const tabIds = tabDefs.map((x) => x.id);
  const updateTabFromOffset = (x: number) => {
    const i = Math.round(x / width);
    const id = tabIds[i];
    if (id && id !== tab) setTab(id);
  };
  // Line every other page up with the header as it stands: while it is still
  // partly open they all take the current offset; once it is fully collapsed a
  // page already past that point keeps its place, and one above it is brought
  // down to the collapse line.
  const syncPages = () => {
    const y = Math.max(0, pageY.current.get(tab) ?? 0);
    pageRefs.current.forEach((ref, pageId) => {
      if (pageId === tab || !ref) return;
      const own = pageY.current.get(pageId) ?? 0;
      const target = y < collapse ? y : own < collapse ? collapse : own;
      if (target !== own) {
        pageY.current.set(pageId, target);
        ref.scrollTo({ y: target, animated: false });
      }
    });
  };
  const goToTab = (id: string) => {
    const i = tabIds.indexOf(id);
    if (i < 0) return;
    syncPages();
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

  // Opening the Lineups tab is the strongest signal there is that a profile is
  // about to be tapped, so the twenty-two names on it go to the front of the
  // warm queue the moment the tab is on screen. warmPlayersOf() above only sees
  // the cached detail's elevens; this tab draws from whichever of the three
  // sources answered (Flashscore's sheet, FotMob's, or the merged view), so the
  // rows are read from the same precedence sideOf() uses — otherwise the wrong
  // eleven gets warmed on every fixture Flashscore or FotMob supplied.
  useEffect(() => {
    if (tab !== 'lineups') return;
    const rowsOf = (side: 'home' | 'away') => {
      const fmbSide = side === 'home' ? faces?.home : faces?.away;
      const fsXI = side === 'home' ? sheet?.homeLineup : sheet?.awayLineup;
      if (fsXI?.length) {
        return {
          xi: fsXI as any[],
          bench: ((side === 'home' ? sheet?.benchHome : sheet?.benchAway) || []) as any[],
        };
      }
      if (fmbSide?.xi?.length) {
        return { xi: asPitch(fmbSide) as any[], bench: asBench(fmbSide) as any[] };
      }
      return {
        xi: ((side === 'home' ? v?.homeLineup : v?.awayLineup) || []) as any[],
        bench: ((side === 'home' ? v?.benchHome : v?.benchAway) || []) as any[],
      };
    };
    const jobs = (list: any[], club: string) =>
      list
        .filter((p) => p?.name || p?.nav?.name)
        .map((p) => ({
          name: String(p?.nav?.name || p.name),
          club: String(p?.nav?.teamId || club),
          full: String(p?.nav?.full || ''),
          pid: String(p?.nav?.pid || ''),
        }));
    const h = rowsOf('home');
    const a = rowsOf('away');
    const homeName = v?.home.name || '';
    const awayName = v?.away.name || '';
    // The two elevens only. The bench doubles the queue for the players least
    // likely to be tapped, and every profile is ~9 requests across five
    // directories — two of which (TheSportsDB's shared test key, Transfermarkt's
    // public instance) start answering 429 under exactly that kind of steady
    // load, which costs the *foreground* profile its fees and its career. Bench
    // players resolve on demand like everyone else.
    warmPlayerList([...jobs(h.xi, homeName), ...jobs(a.xi, awayName)], true);
  }, [tab, id, sheet, faces, v]);

  const onPageScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (isProgrammaticScroll.current) return;
    updateTabFromOffset(e.nativeEvent.contentOffset.x);
  };
  const onPageScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    isProgrammaticScroll.current = false;
    updateTabFromOffset(e.nativeEvent.contentOffset.x);
  };

  // The ground, looked up once the match is known: its own card on the summary
  // and a link from the Stadium row — only when there is something to open.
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

  if (!v) {
    return <PageSkeleton variant="match" failed={err} failedTitle="Unable to load this match" onRetry={() => { setErr(false); reload.current?.(); }} />;
  }

  // A fixture whose own three providers all published no crest still gets one if
  // this app has seen that club anywhere else — another competition, another day,
  // or a previous launch (the memo is on disk). See crestFor() in data/day.ts.
  const crestOf = (side: { name: string; logo?: string }) => side.logo || crestFor(side.name);

  // The two clubs' colours as every bar, shirt and chart on this page wears them.
  const tint = sideColors(v.home.color, v.away.color, t.card, { home: v.home.white, away: v.away.white });
  // ESPN names a season after its league ("2026-27 English Premier League"), and
  // the league is already the line above.
  const roundLine = v.round.replace(v.leagueName, '').replace(/\b(\d{4})-(\d{2})\b/, '$1/$2').trim();

  if (v.commentary.length) commentaryCache.current = v.commentary;
  const commentary = v.commentary.length ? v.commentary : commentaryCache.current;

  // Each goal line in the commentary paired with FotMob's shot for that goal,
  // by minute ("90'+1'" is 91), nearest first and each shot used once — two
  // goals in the same minute still get one card each.
  const goalShotAt = new Map<number, FmbGoalShot>();
  const buildUpAt = new Map<number, SofaGoal>();
  {
    const shotsLeft = [...(faces?.goalShots || [])];
    const buildsLeft = [...buildUps];
    const take = <T,>(list: T[], minuteOf: (x: T) => number, at: number): T | undefined => {
      let best = -1, gap = 2;
      list.forEach((x, k) => {
        const d = Math.abs(minuteOf(x) - at);
        if (d < gap) { gap = d; best = k; }
      });
      return best >= 0 ? list.splice(best, 1)[0] : undefined;
    };
    commentary.forEach((c, i) => {
      if (!c.isGoal) return;
      const m = /(\d+)\D*(?:\+\s*(\d+))?/.exec(c.minute || '');
      if (!m) return;
      const at = Number(m[1]) + Number(m[2] || 0);
      const s = take(shotsLeft, (x) => x.min + x.minAdded, at);
      if (s) goalShotAt.set(i, s);
      const b = take(buildsLeft, (x) => x.minute, at);
      if (b) buildUpAt.set(i, b);
    });
  }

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
  // Whichever source the rows came from, the legend is Flashscore's (data/fs.ts,
  // withFsZones) where Flashscore has the table; FotMob's official one otherwise.
  const baseTable = withFsZones(
    v.hasTable ? withZonesFrom(v.tableRows, fmbTableRows)
      : fmbTableRows.length ? fallbackTable(fmbTableRows)
      : fallbackTable(bzzTableRows),
    fsGroups
  );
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
  // This match always counts while it is in play, at the score on this screen.
  // It is the one the reader is watching, and the competition's live list (from
  // the Home union) does not always carry it — a fixture only one source listed,
  // or one the union has not refreshed past kick-off yet.
  const withSelf = v.live && !liveNow.some((m) => mine(m.homeName) && mine(m.awayName))
    ? [...liveNow, { homeName: v.home.name, awayName: v.away.name, homeScore: v.home.score, awayScore: v.away.score, live: true } as Sec['matches'][number]]
    : liveNow;
  const projected = projectLive(tableRows, withSelf);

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

  // Own goals, for the marks on the lineup. A goal row is filed under the side
  // it counts for, so an own goal credited to the home side was scored by an
  // away player. Joined on the surname — the timeline says "Vladimír Coufal",
  // the lineup "Coufal V." — and only within the scorer's own side.
  const ogNames = timeline
    .filter((r): r is Extract<TimelineRow, { kind: 'event' }> => r.kind === 'event' && r.isGoal && /own goal/i.test(r.detail || ''))
    .map((r) => ({ home: !r.isHome, keys: nameKeys(r.player) }));
  const ownGoalsOf = (name: string, isHome: boolean): number => {
    if (!ogNames.length || !name) return 0;
    const mine = nameKeys(name);
    return ogNames.filter((o) => o.home === isHome && o.keys.some((k) => mine.includes(k))).length;
  };

  // FotMob's model first, the reconstruction second. A fixture with neither —
  // no FotMob id and too thin a play feed to say anything — gets no card, which
  // is the right answer for a match nobody published enough about.
  // The graph for this render: FotMob's series where it has one, the
  // commentary-built one otherwise. Held at its last non-empty value — a poll
  // that answers with no commentary (Flashscore serves it from a feed that
  // intermittently returns an empty list) and no FotMob series would otherwise
  // blank the card mid-match, removing a block of the page under the reader, and
  // fill it again a poll later. That flicker is the "momentum disappears" bug.
  const liveMomentum = fmbMom && fmbMom.points.length ? fmbMom : computedMomentum;
  if (liveMomentum && liveMomentum.points.length) lastMomentum.current = liveMomentum;
  const momentum = liveMomentum && liveMomentum.points.length ? liveMomentum : (lastMomentum.current || liveMomentum);
  // The goals, marked on the graph. Without them a spell of pressure on the
  // graph and the goal it produced are two separate readings of the same three
  // minutes, in two different cards.
  const momentumGoals: MomentumGoal[] = timeline
    .filter((r): r is Extract<TimelineRow, { kind: 'event' }> => r.kind === 'event' && r.isGoal)
    // "45+2'" is minute 47 on this axis, the same way the play feed counts it.
    .map((r) => {
      const m = /^(\d+)(?:\+(\d+))?/.exec(r.minute);
      return { minute: m ? Number(m[1]) + Number(m[2] || 0) : 0, isHome: r.isHome };
    })
    .filter((g) => g.minute > 0);

  // The shootout, kick by kick, appended to the Summary timeline.
  //
  // ESPN closes its own timeline with "Penalty Shootout begins" and nothing else,
  // so without this the most consequential ten minutes of a knockout tie were a
  // single line. FotMob names every taker and says whether it went in.
  const timelineWithPens = ((): TimelineRow[] => {
    const base = timeline;
    // FotMob first (it is what the rest of the screen's faces come from), ESPN's
    // own list when FotMob filed none — most lower-league ties.
    const pens = faces?.shootout?.length ? faces.shootout : v.shootoutKicks || [];
    if (!pens.length) return base;
    const rows: TimelineRow[] = [...base, { kind: 'divider', label: 'Penalty shootout' }];
    for (const p of pens) {
      rows.push({
        kind: 'event',
        isHome: p.isHome,
        minute: '',
        player: p.player,
        detail: p.scored ? 'Scored' : 'Missed',
        hasDetail: true,
        isGoal: false,
        eventType: p.scored ? 'goal' : 'pen-missed',
        scoreAfter: `${p.home}-${p.away}`,
        assist: null,
        accent: p.isHome ? v.home.color : v.away.color,
        side: p.isHome ? 'home' : 'away',
      });
    }
    return rows;
  })();

  // Photos and ratings come only from FotMob, and its nationality fills the holes
  // ESPN's current-squad roster leaves. Matched on shirt number, surname second.
  const withFaces = <T extends { num: number | string; name: string; flag?: string; country?: string; clubCrest?: string; clubName?: string }>(
    list: T[], side: 'home' | 'away'
  ): T[] => {
    const from = faces?.[side];
    if (!from) return list;
    return list.map((p) => {
      const m0 = fmbFind(from, p.num, p.name);
      // A player Flashscore already identified keeps that identity. fmbFind falls
      // back to the shirt number when two surnames do not join, and in a league
      // where FotMob's sheet is thin or another match's that stamped one player's
      // face and profile on another — Rezart Bunjaj at Vllaznia showed Bekim
      // Balaj. For these rows FotMob may only add what it has when the surname
      // is the same man's.
      const fsOwn = String((p as any).nav?.pid || (p as any).pid || '').startsWith('fs:');
      const m = m0 && fsOwn && (m0 as any).last !== surnameKey(p.name) ? undefined : m0;
      if (!m) return p;
      if (fsOwn) {
        // The sheet's own face, unless all it has is Flashscore's 36px crop —
        // then the same man's FotMob portrait (surname already checked) is the
        // sharper one, and the crop stays as its fallback.
        const sheet = (p as any).photo as string | undefined;
        const own = sheet && isSmallFace(sheet) && m.photo ? m.photo : sheet;
        const alt = own === sheet ? (m.photo && own !== m.photo ? m.photo : undefined) : sheet;
        return {
          ...p,
          ...(m.rating ? { rating: m.rating, ratingBg: ratingColor(m.rating), goals: m.goals, assists: m.assists } : null),
          photo: own || m.photo,
          photoAlt: (p as any).photoAlt || alt,
          flag: p.flag || m.flag,
          country: p.country || m.country,
          // An international's club crest, as on the other branch below — the
          // sheet being Flashscore's is no reason to show his flag instead.
          clubCrest: m.clubCrest || undefined,
          clubName: m.clubName || undefined,
        };
      }
      const rated = m.rating
        ? { rating: m.rating, ratingBg: ratingColor(m.rating), goals: m.goals, assists: m.assists }
        : null;
      const own = (p as any).photo as string | undefined;
      // The FotMob id, onto the link.
      //
      // This is the difference between opening a profile and searching for one.
      // The lineup is Flashscore's, so its nav carried a name and a club and
      // nothing else, and data/player.ts then had to find the player by name —
      // which fails for a whole squad at once whenever the two sources disagree
      // about the club's name (FotMob's index answers "Internazionale" with no
      // teams at all, so every Inter player resolved to nothing). The id was in
      // hand the whole time: it is what fetched the face on this very row.
      const nav = (p as any).nav;
      const identified = nav && nav.type === 'player' && (m.id || m.full)
        ? { ...nav, pid: m.id ? `fmb:${m.id}` : nav.pid, full: m.full || nav.full }
        : nav;
      return {
        ...p, ...(rated || {}),
        ...(identified ? { nav: identified } : null),
        // FotMob's face first, the sheet's own second — never `undefined`.
        // Overwriting with undefined is what blanked the face of every player
        // FotMob has no headshot for, on rows where Flashscore had published one
        // all along. When both exist the sheet's becomes the fallback the photo
        // chain tries after FotMob's 404s.
        photo: m.photo || own,
        photoAlt: (p as any).photoAlt || (m.photo && own !== m.photo ? own : undefined),
        flag: p.flag || m.flag,
        country: p.country || m.country,
        // Only FotMob publishes the club a player belongs to, and only on a
        // representative side's sheet — so this arrives here whatever provider
        // drew the eleven, and is empty on every club fixture. The badge chooses
        // on that: crest for an international, country flag otherwise.
        clubCrest: m.clubCrest || undefined,
        clubName: m.clubName || undefined,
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
  // The faces found by name (see `byName`), on rows that came with none. The tap
  // carries the same face onto the player's own page.
  const named = (rows: any[], side: 'home' | 'away'): any[] => rows.map((p) => {
    const photo = p.photo || byName.get(`${v?.[side].name}|${fullOf(p)}`);
    return photo && photo !== p.photo ? { ...p, photo, ...(p.nav ? { nav: { ...p.nav, photo } } : null) } : p;
  });
  const sideOf = (side: 'home' | 'away') => {
    // Three sources, in the order they are worth having. Nothing is spliced:
    // whichever one is used supplies the XI, the bench and the formation
    // together, because those three are one provider's account of one squad.
    //
    //   1. Flashscore's published sheet — the richest, with slot numbers the
    //      pitch is laid out from. It only covers roughly the last few days: its
    //      day feed does not reach back, so a match older than that resolves no
    //      `fs` ref at all.
    //   2. FotMob — has the eleven for essentially every fixture at any age, and
    //      before kick-off supplies a predicted one (see `predicted`).
    //   3. The merged detail view itself. This is the one that was missing, and
    //      it is why old matches had no Lineups tab: data/detail.ts had already
    //      assembled an eleven a side from ESPN and filled its gaps from the
    //      other providers, and the tab was reading past it to Flashscore alone.
    //      Measured 2026-08-23 over finished fixtures at 3, 10, 40 and 120 days
    //      old: Flashscore had 3 of 12, the detail view had 11 of 12.
    const fmbSide = side === 'home' ? faces?.home : faces?.away;
    const fsXI = side === 'home' ? sheet?.homeLineup : sheet?.awayLineup;
    const baseXI = side === 'home' ? v?.homeLineup : v?.awayLineup;

    if (fsXI?.length) {
      return {
        xi: withFaces(fsXI as any[], side).slice(0, XI),
        bench: withFaces(((side === 'home' ? sheet?.benchHome : sheet?.benchAway) || []) as any[], side),
        formation: (side === 'home' ? sheet?.formationHome : sheet?.formationAway) || '',
      };
    }
    // A predicted FotMob side steps aside for a base view that has this team's
    // sheet in full — same reason as basePublished above: the prediction has no
    // bench, and a real one does.
    if (fmbSide?.xi?.length && !(faces?.predicted && basePublished(side))) {
      return {
        xi: withFaces(asPitch(fmbSide) as any[], side).slice(0, XI),
        bench: withFaces(asBench(fmbSide) as any[], side),
        formation: fmbSide.formation || '',
      };
    }
    return {
      xi: named(withFaces((baseXI || []) as any[], side), side).slice(0, XI),
      bench: named(withFaces(((side === 'home' ? v?.benchHome : v?.benchAway) || []) as any[], side), side),
      formation: (side === 'home' ? v?.formationHome : v?.formationAway) || '',
    };
  };
  const home = sideOf('home');
  const away = sideOf('away');
  const benchHome = home.bench, benchAway = away.bench;
  const hasBench = benchHome.length > 0 || benchAway.length > 0;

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

  // A drawn cup tie that has not actually been settled. The scoreline is final
  // for tonight but the tie is not, and nothing in the feed says so — see
  // goesToReplay() in data/day.ts. Guarded on every way a tie can already have
  // been decided: a shootout score, or a label that says the match went past
  // ninety minutes to reach this scoreline.
  const replay =
    finished
    && v.home.score !== '' && v.home.score === v.away.score
    && !v.shootoutHome && !v.shootoutAway
    && !/aet|pen/i.test(label)
    && goesToReplay(v.leagueName, v.round);

  const rated = (p: any) => parseFloat(String(p?.rating ?? '')) || 0;
  const potm = finished
    ? [...home.xi, ...away.xi, ...benchHome, ...benchAway]
        .reduce<any>((best, p) => (rated(p) > rated(best) ? p : best), null)
    : null;
  const isPotm = (p: any) => !!potm && rated(potm) > 0 && p === potm;
  const homeXI = home.xi.map((p: any) => ({ ...p, ...(isPotm(p) ? { potm: true } : null), ownGoals: ownGoalsOf(p.name, true) }));
  const awayXI = away.xi.map((p: any) => ({ ...p, ...(isPotm(p) ? { potm: true } : null), ownGoals: ownGoalsOf(p.name, false) }));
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
  const faceFor = (name: string, isHome: boolean, espnId = '') => {
    const m = fmbFind(faces?.[isHome ? 'home' : 'away'], '', name);
    const rows: any[] = isHome ? [...homeXI, ...benchHome] : [...awayXI, ...benchAway];
    const key = surnameKey(name);
    // The id first, when ESPN filed one. Its substitutions carry the athlete id
    // (`onId`/`offId`) and the XI and bench rows are built with the same id, so
    // this is an exact join — and it is the only thing that works for the two
    // cases the surname cannot: a squad with two players of one surname, which
    // the rule below deliberately refuses, and a name the substitution feed and
    // the lineup spell differently. Those two are why some substitutes had no
    // face while the same player had one on the pitch.
    const byId = espnId ? rows.find((p) => String(p?.id || '') === String(espnId)) : undefined;
    // Failing that, the surname — and only when it is the *only* row carrying it.
    // `.find()` took whichever one the sheet listed first, which for two players
    // sharing a surname is a coin toss on somebody's face, rating and goal
    // badges, and this lookup has no shirt number to break the tie with. An
    // ambiguous name still gets no face.
    const hits = key ? rows.filter((p) => surnameKey(p.name) === key) : [];
    const local = byId || (hits.length === 1 ? hits[0] : undefined);
    // The same two-step chain the pitch rows get from withFaces: FotMob's
    // headshot, then the row's own provider photo when FotMob's 404s. Measured on
    // 2026-09-27, FotMob is missing a headshot for 2 of 26 players on a WSL 2
    // sheet, and this card had no second URL to fall back to — so a player whose
    // face showed on the pitch showed a blank disc here.
    const photos = [m?.photo, local?.photo, local?.photoAlt]
      .map((x) => (x ? String(x) : ''))
      .filter((x, i, a) => x && a.indexOf(x) === i);
    return {
      // Same reason as withFaces above: where FotMob knew this player, the tap
      // opens their profile by id rather than searching for the name.
      pid: m?.id ? `fmb:${m.id}` : (local?.nav?.pid || ''),
      full: m?.full || local?.nav?.full || (local as any)?.full || '',
      num: local?.num ?? '',
      photo: photos[0] || undefined,
      photoAlt: photos[1] || undefined,
      flag: m?.flag || local?.flag,
      // Empty on a club fixture, which is what makes the badge fall back to the
      // flag there. See FmbPerson.clubId in data/fmb.ts.
      clubCrest: m?.clubCrest || (local as any)?.clubCrest || '',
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

  // Every player named anywhere on this screen opens the same profile, and the
  // nav is what carries the match's own knowledge of them into it — the photo,
  // the nationality, the shirt, tonight's rating and goals. data/player.ts needs
  // the club to tell two men with one surname apart, and app/player.tsx draws the
  // rest of it when no directory recognises the name at all, which in the lower
  // divisions is most of them.
  //
  // The pitch and the Lineup rows have carried this since they were built; the
  // bench, the substitutions and the scorer chips under the score were plain
  // text, so a third of the players on the page could not be opened.
  const playerNav = (name: string, isHome: boolean, extra?: {
    num?: number | string | null; pos?: string; pid?: string; full?: string;
    photo?: string; flag?: string; country?: string;
    rating?: string; goals?: number; assists?: number;
  }): Nav => {
    const num = extra?.num;
    const n = num == null || num === '' ? null : parseInt(String(num), 10);
    return {
      type: 'player',
      name,
      teamId: isHome ? v.home.name : v.away.name,
      // Which competition, so the resolver can tell a club's women's side from
      // its men's — see rowTier() and the tier gate in data/player.ts.
      league: v.leagueName,
      // The directory's own id where anything on this screen knew it, and the
      // unabbreviated name where it did — a name search on "Martínez J." with no
      // id behind it is the weakest lookup this app makes.
      pid: extra?.pid || '',
      full: extra?.full || '',
      num: isFinite(n as number) ? n : null,
      pos: extra?.pos || '',
      photo: extra?.photo || '',
      country: extra?.country || '',
      flag: extra?.flag || '',
      rating: extra?.rating || '',
      goals: extra?.goals || 0,
      assists: extra?.assists || 0,
    };
  };

  // Coach: Bzzoiro first (it is the only one with a dedicated manager record),
  // then whichever of the three providers the detail load already resolved one
  // from, and FotMob's photo lookup last.
  // The name and the face have to come from the same provider, and FotMob is the
  // only one of the four that publishes a coach id to fetch a face with. So when
  // FotMob has a coach WITH a photo it supplies both, ahead of the others;
  // otherwise the old order stands, with the club-squad face from coachFaces
  // when its surname agreed.
  //
  // This used to read the other way round — FotMob last, then the photo shown
  // only if the winning name happened to equal FotMob's. Flashscore, Bzzoiro or
  // the merged view names a coach on nearly every fixture, so FotMob never won,
  // the equality never held, and no coach ever had a face. Two providers wording
  // the same man differently ("Rudi Garcia" / "Rudi García") would have blocked
  // it too, which is exactly the comparison this avoids making.
  // Every face on offer for the coach, best first, as a chain the row falls
  // through: FotMob's portrait is a URL built from an id and often has no file
  // behind it, and with no fallback the coach showed no face at all while
  // Flashscore had one. A face is only offered when it belongs to the coach the
  // row names — compared on the surname, since providers spell the rest
  // differently ("Rudi Garcia" / "Rudi García", "Silva M." / "Mario Silva").
  const surname = (n: string) => {
    const w = n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((x) => x.length > 1);
    return w;
  };
  const samePerson = (a: string, b: string) => {
    const A = surname(a), B = new Set(surname(b));
    return !!A.length && A.some((x) => B.has(x));
  };
  const coachOf = (side: 'home' | 'away') => {
    const fmb = faces?.[side];
    const fsName = (side === 'home' ? sheet?.coachHome : sheet?.coachAway) || '';
    const fsPhoto = (side === 'home' ? sheet?.coachPhotoHome : sheet?.coachPhotoAway) || '';
    const name = (fmb?.coach && fmb.coachPhoto ? fmb.coach : '')
      || (side === 'home'
        ? (sheet?.coachHome || sup?.coachHome || v.coachHome || fmb?.coach || '')
        : (sheet?.coachAway || sup?.coachAway || v.coachAway || fmb?.coach || ''));
    if (!name) return { name: '', photo: '', alt: '' };
    const sheetName = side === 'home' ? sheetCoachHome : sheetCoachAway;
    const chain = [
      fmb?.coach && fmb.coachPhoto && samePerson(name, fmb.coach) ? fmb.coachPhoto : '',
      fsName && fsPhoto && samePerson(name, fsName) ? fsPhoto : '',
      sheetName && coachFaces[side] && samePerson(name, sheetName) ? coachFaces[side] : '',
    ].filter((u, i, a) => u && a.indexOf(u) === i);
    return { name, photo: chain[0] || '', alt: chain[1] || '' };
  };
  const { name: coachHome, photo: coachPhotoHome, alt: coachAltHome } = coachOf('home');
  const { name: coachAway, photo: coachPhotoAway, alt: coachAltAway } = coachOf('away');
  // FotMob's sheet carries the coach's id; the others name the coach only, and
  // the id is then read off the club's own squad list.
  const openCoach = async (side: 'home' | 'away', name: string) => {
    const id = faces?.[side]?.coachId || await coachIdForTeam(side === 'home' ? v.home.name : v.away.name);
    if (id) go({ type: 'coach', id, name });
  };

  // The substitutions belong to the team sheet, not to the base provider: a
  // "45′ Smith ↑ / Jones ↓" whose two names are nowhere in the eleven above it is
  // worse than no card at all. Flashscore's own list is used whenever there is a
  // sheet, and the base provider's only when there is not.
  const substitutions = sheet ? sheet.substitutions : v.substitutions;

  // A tap on a player anywhere on the Lineups tab opens his match sheet; the
  // sheet's button goes on to the profile the tap used to open directly.
  const openPlayer = (nav: Nav, isHome: boolean, p: any) => {
    const team = isHome ? v.home : v.away;
    setPSheet({
      nav,
      isHome,
      player: {
        name: String((nav as any)?.full || (nav as any)?.name || p?.name || ''),
        num: p?.num ?? (nav as any)?.num ?? null,
        photo: p?.photo, photoAlt: p?.photoAlt, flag: p?.flag, crest: p?.clubCrest,
        rating: p?.rating, ratingBg: p?.ratingBg, goals: p?.goals, assists: p?.assists, potm: p?.potm,
        team: { name: team.name, short: team.short, color: team.color, logo: crestOf(team) || undefined },
      },
    });
  };
  // His numbers for this match, by FotMob id where the lineup knew it, then by
  // shirt number on his side, then by name.
  const sheetStats = (() => {
    if (!pSheet) return null;
    const full = faces?.matchPlayers?.length ? faces.matchPlayers : v.playerStats || [];
    const list = full.filter((x) => x.isHome === pSheet.isHome);
    const pid = String((pSheet.nav as any)?.pid || '');
    const num = String(pSheet.player.num ?? '');
    return list.find((x) => pid && x.id === pid)
      || list.find((x) => num && x.shirt === num)
      || list.find((x) => matchScore(x.name, pSheet.player.name) >= 60)
      || null;
  })();

  // Coaches normally sit under the Bench card. When a match has no lineups that
  // tab doesn't exist, so surface them in Match info instead.
  const baseInfo = !hasLineups && (coachHome || coachAway)
    ? [
        ...v.info,
        ...(coachHome ? [{ label: `${v.home.short} coach`, value: coachHome }] : []),
        ...(coachAway ? [{ label: `${v.away.short} coach`, value: coachAway }] : []),
      ]
    : v.info;

  // The Kick-off row keeps naming the scheduled time for a fixture that was
  // called off, which on its own reads as a match still to come. The time is
  // worth keeping — it is when this was meant to be played, and for a
  // postponement it is the only date anyone has until the tie is rescheduled —
  // so the state is appended to it rather than replacing it.
  const infoWithState = off
    ? baseInfo.map((r) => (r.label === 'Kick-off' ? { ...r, value: `${r.value} · ${off.label}` } : r))
    : baseInfo;

  // The ground's capacity, which only FotMob publishes (data/fmb.ts). It is what
  // makes the attendance line mean something — 8,566 says nothing until it is
  // read against the 17,000 the ground holds. The stadium itself is added too
  // when the primary source named no venue at all, which is most of the
  // Flashscore-only competitions.
  const ground = faces?.venue;
  const capacity = ground?.capacity
    ? String(ground.capacity).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : '';
  const hasRow = (label: string) => baseInfo.some((r) => r.label === label);
  const infoRows = [
    ...infoWithState,
    ...(ground?.name && !hasRow('Stadium') ? [{ label: 'Stadium', value: ground.name }] : []),
    ...(capacity ? [{ label: 'Capacity', value: capacity }] : []),
  ];
  const matchInfo = withoutGround(infoRows, ground$.venue);

  return (
    <View style={styles.root} onLayout={(e) => setViewH(e.nativeEvent.layout.height)}>
      {/* Floats over the pager (see scrollY above). box-none down to the
          controls, so a drag that starts on the header or the score still
          scrolls the page underneath. */}
      <Animated.View pointerEvents="box-none" style={[styles.headOverlay, { transform: [{ translateY: headShift }] }]}>
      <View
        pointerEvents="box-none"
        onLayout={(e) => setHeadH(e.nativeEvent.layout.height)}
        style={{ paddingTop: insets.top + 4, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: t.header }}
      >

        <View style={styles.compRow} pointerEvents="box-none">
          <BackButton />
          {/* The competition opens its own page, the same way the two clubs
              below open theirs. The nav is the name and the country rather than
              an id, because the id is the one thing a match from ESPN or
              Flashscore does not carry — data/league.ts resolves it once. */}
          <Pressable
            style={{ flex: 1 }}
            disabled={!v.leagueName}
            onPress={() => go(leagueNavForName(v.leagueName, v.leagueCountry))}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
          >
            <Text style={styles.compName}>{v.leagueName}</Text>
            <Text style={styles.compMeta}>{[v.leagueCountry, roundLine].filter(Boolean).join(' · ')}</Text>
          </Pressable>
          {/* Same star as the list row, same effect: goals and the final score
              are notified for this match and no other. */}
          <IconButton
            onPress={() => toggleStar(id, v.home.name, v.away.name, { home: crestOf(v.home), away: crestOf(v.away) })}
            style={styles.starBtn}
            accessibilityLabel={starred ? 'Unstar match' : 'Star match'}
          >
            <Star size={22} color={starred ? t.amber : '#fff'} fill={starred ? t.amber : 'none'} strokeWidth={1.7} />
          </IconButton>
        </View>

        <View style={styles.scoreGrid} pointerEvents="box-none">
          {/* The crest and the name open the club. A match header names two
              clubs and nothing else identifies them, so the nav carries the name
              and data/team.ts resolves it once — the same search the crest
              lookup already does. */}
          <Pressable style={styles.teamCol} onPress={() => go(teamNavForName(v.home.name, homeTier, clubCountry || undefined))}>
            <View style={styles.crestWrap}>
              <TeamLogo source={crestOf(v.home) ? { uri: crestOf(v.home) } : undefined} name={v.home.name} color={v.home.color} label={v.home.short} size={58} fontSize={14} ring />
            </View>
            <View style={styles.teamNameRow}>
              {/* Two different things, and they are not always the same side: the
                  tick is who won tonight, the arrow is who goes through. A team
                  can lose the second leg and still advance, which is exactly the
                  case a scoreline alone cannot tell you. */}
              <Text style={[styles.teamName, wonHome && styles.teamNameWon]} numberOfLines={2}>{displayTeamName(v.home.name, homeTier)}</Text>
              {wonHome ? <MaterialCommunityIcons name="check" size={13} color="#fff" /> : null}
              {advHome ? <MaterialCommunityIcons name="arrow-up-bold" size={13} color={t.green} /> : null}
            </View>
            <FollowChip
              followed={homeFollowed}
              team={v.home.name}
              onPress={() => toggleFollow(v.home.name, crestOf(v.home), followCountry, homeTier)}
            />
          </Pressable>
          <View style={styles.centerCol} pointerEvents="none">
            {/* A called-off fixture gets its own colour rather than the neutral
                grey a finished one wears — amber while play is expected to
                resume, red once it is over for the day. */}
            <View style={[
              styles.statusPill,
              v.live ? { backgroundColor: t.live }
                : off ? { backgroundColor: off.final ? t.red : t.amber }
                : { backgroundColor: 'rgba(255,255,255,0.16)' },
            ]}>
              <Text style={styles.statusTxt}>{off ? off.label : (ticking || (v.state === 'post' ? finalLabel(v.statusLabel).main : v.state === 'pre' && v.kickoff ? dayWord(new Date(v.kickoff)) : v.statusLabel))}</Text>
            </View>
            <Text style={styles.score} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{offScoreless ? '–  –' : v.state === 'pre' ? (v.kickoff ? clockText(new Date(v.kickoff)) : '–  –') : `${v.home.score} - ${v.away.score}`}</Text>
            {/* The pill names the state; this says what it means for the fixture,
                because "Postponed" alone leaves the reader asking whether the
                score above it counts. */}
            {off ? (
              <Text style={styles.offNote}>
                {off.final
                  ? (offScoreless ? 'This match was not played' : `Abandoned at ${v.home.score}-${v.away.score}`)
                  : 'Play is expected to resume'}
              </Text>
            ) : null}
            {/* A shootout is the result, not a footnote — the 1-1 above it is not
                how the tie ended. */}
            {v.shootoutHome && v.shootoutAway ? (
              <Text style={styles.penScore}>{`${v.shootoutHome} - ${v.shootoutAway} on penalties`}</Text>
            ) : v.state === 'post' && finalLabel(v.statusLabel).sub === 'AET' ? (
              <Text style={styles.penScore}>After extra time</Text>
            ) : null}
            {/* The scoreline is final for tonight, the tie is not. Without this a
                drawn qualifier reads exactly like a league draw. */}
            {replay ? (
              <Text style={styles.offNote}>Level at full time · tie goes to a replay</Text>
            ) : null}
            {goal ? <GoalFlash goal={goal} home={v.home.name} away={v.away.name} /> : null}
          </View>
          <Pressable style={styles.teamCol} onPress={() => go(teamNavForName(v.away.name, awayTier, clubCountry || undefined))}>
            <View style={styles.crestWrap}>
              <TeamLogo source={crestOf(v.away) ? { uri: crestOf(v.away) } : undefined} name={v.away.name} color={v.away.color} label={v.away.short} size={58} fontSize={14} ring />
            </View>
            <View style={styles.teamNameRow}>
              <Text style={[styles.teamName, wonAway && styles.teamNameWon]} numberOfLines={2}>{displayTeamName(v.away.name, awayTier)}</Text>
              {wonAway ? <MaterialCommunityIcons name="check" size={13} color="#fff" /> : null}
              {advAway ? <MaterialCommunityIcons name="arrow-up-bold" size={13} color={t.green} /> : null}
            </View>
            <FollowChip
              followed={awayFollowed}
              team={v.away.name}
              onPress={() => toggleFollow(v.away.name, crestOf(v.away), followCountry, awayTier)}
            />
          </Pressable>
        </View>

        {/* The added time the board showed, once it has gone up. How deep into
            it the match is stays in the clock pill above ("90'+2'"). Without an
            announced figure nothing is shown: the old badge counted the minutes
            played past the period, which read as "+1 added" every time. */}
        {v.live && announcedNow ? (
          <View style={styles.addedRow}>
            <Text style={styles.addedTxt}>{`+${announcedNow} min added`}</Text>
          </View>
        ) : null}

        {/* A second leg cannot be read without the first: 1-0 means one thing after
            a 3-0 away win and the opposite after a 3-0 defeat. Both legs get a
            band under the score — the first says which leg it is, the second adds
            the earlier result and the running aggregate, stated from the sides as
            they line up on THIS night rather than as they did in the first leg. */}
        {v.tie ? (
          <View style={styles.tieBand}>
            <Text style={styles.tieLeg}>
              {v.tie.leg === 2 ? '2nd leg' : '1st leg'}
              {v.tie.legs > 2 ? ` of ${v.tie.legs}` : ''}
            </Text>
            {v.tie.leg > 1 && v.tie.firstHome !== '' && v.tie.firstAway !== '' ? (
              <Text style={styles.tieDetail}>
                {`1st leg  ${v.tie.firstHome}–${v.tie.firstAway}`}
              </Text>
            ) : null}
            {v.tie.leg > 1 && v.tie.aggHome != null && v.tie.aggAway != null ? (
              <Text style={styles.tieAgg}>
                {`Agg  ${v.tie.aggHome}–${v.tie.aggAway}`}
              </Text>
            ) : null}
            {/* The competition's own wording, which covers the cases the numbers
                do not — away goals, a shootout, a team that lost tonight and
                still went through. */}
            {v.tie.outcome ? <Text style={styles.tieOutcome}>{v.tie.outcome}</Text> : null}
          </View>
        ) : null}

        {v.live ? <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${v.progress}%` }]} /></View> : null}
      </View>

      <View onLayout={(e) => setTabsH(e.nativeEvent.layout.height)}>
        <UnderlineTabs tabs={tabDefs} active={tab} onSelect={goToTab} />
      </View>
      </Animated.View>

      {/* Covers the status bar once the header has gone, so page content does
          not scroll under the clock. */}
      <Animated.View pointerEvents="none" style={[styles.statusBackdrop, { height: insets.top, opacity: statusBackdrop }]} />

      {Platform.OS === 'ios' ? (
        <Animated.View pointerEvents="none" style={[styles.pullSpinner, { top: headH + tabsH + 16, opacity: pullSpinner }]}>
          <ActivityIndicator color={t.mute} />
        </Animated.View>
      ) : null}

      <ScrollView
        ref={pagerRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onPageScroll}
        onScrollBeginDrag={syncPages}
        onMomentumScrollEnd={onPageScrollEnd}
        onScrollEndDrag={onPageScrollEnd}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {tabDefs.map((pageTab) => (
          <Animated.ScrollView
            key={pageTab.id}
            ref={(r: any) => { if (r) pageRefs.current.set(pageTab.id, r); else pageRefs.current.delete(pageTab.id); }}
            style={{ width }}
            showsVerticalScrollIndicator={false}
            onScroll={onPageVScroll(pageTab.id)}
            scrollEventThrottle={16}
            // Room for the floating header, and always enough length to scroll
            // it fully away, so a short page cannot leave it half-collapsed.
            contentContainerStyle={[styles.body, { paddingTop: headH + tabsH + 14, minHeight: viewH + collapse }]}
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} progressViewOffset={headH + tabsH} tintColor={Platform.OS === 'ios' ? 'transparent' : t.mute} colors={[t.accent]} progressBackgroundColor={t.card} />}
          >

                {pageTab.id === 'summary' ? (
              <View style={{ gap: 12 }}>
                {timeline.length ? (
                <Card style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 }}>
                  <SectionLabel style={{ marginBottom: 6, marginLeft: 6 }}>Key moments</SectionLabel>
                  {timeline.length
                    ? <Timeline rows={timelineWithPens} liveMinute={v.live ? v.minute : null} homeName={v.home.name} awayName={v.away.name} />
                    : <Text style={styles.note}>{'No key moments yet.'}</Text>}
                </Card>
                ) : null}
                {momentum.points.length ? (
                  <Momentum
                    series={momentum}
                    home={{ short: v.home.short, color: tint.home }}
                    away={{ short: v.away.short, color: tint.away }}
                    goals={momentumGoals}
                    liveMinute={v.live ? v.minute : null}
                  />
                ) : null}
                {matchInfo.length ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 2 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Match info</SectionLabel>
                    {matchInfo.map((r, i) => {
                      return (
                        <InfoRow
                          key={i}
                          label={r.label}
                          value={r.value}
                          last={i === matchInfo.length - 1}
                          chevron={r.label === 'Referee'}
                          onPress={r.label === 'Referee' ? () => go(refNav(r.value)) : undefined}
                          />
                      );
                    })}
                  </Card>
                ) : null}
                {ground$.venue ? <VenueCard venue={ground$.venue} teamId={ground$.teamId} name={stadiumName} /> : null}
              </View>
            ) : null}

            {pageTab.id === 'stats' ? (
              <MatchStats
                groups={v.statGroups}
                possHome={v.possHome}
                possAway={v.possAway}
                home={{ short: v.home.short, color: tint.home }}
                away={{ short: v.away.short, color: tint.away }}
              >
                {/* FotMob's shots where the fixture resolved there; absent, the
                    card simply does not draw. */}
                {faces?.shots && faces.shots.length ? (
                  <ShotMap
                    shots={faces.shots}
                    home={{ short: v.home.short, color: tint.home }}
                    away={{ short: v.away.short, color: tint.away }}
                  />
                ) : null}
              </MatchStats>
            ) : null}

            {pageTab.id === 'lineups' ? (
              <View style={{ gap: 12 }}>
                {/* Said plainly, and above everything: this is FotMob's guess at
                    the eleven, not a sheet either club has published. It is drawn
                    because a fixture that has not kicked off is exactly when the
                    question gets asked, and it disappears of its own accord the
                    moment a real team sheet arrives. */}
                {usingPredicted ? (
                  <View style={styles.predictedBar}>
                    <MaterialCommunityIcons name="information-outline" size={16} color={t.sub} />
                    <Text style={styles.predictedTxt}>
                      Predicted lineup — based on the last starting eleven. Updates
                      automatically when the official team sheet is published.
                    </Text>
                  </View>
                ) : null}
                {/* The pitch is drawn only when it can be drawn honestly. A
                    fixture Flashscore published without slot numbers has no
                    positions to put anybody in, and the two-column Lineup card
                    below is the whole answer for it rather than a made-up 4-3-3. */}
                {pitchOk ? (
                <Card style={{ padding: 16 }}>
                  {/* The crest replaces the plain colour dot this header used to
                      carry — TeamLogo already falls back to the coloured
                      monogram when a club has no crest URL. */}
                  <View style={styles.lineHead}>
                    <View style={styles.lineTeam}>
                      <TeamLogo source={crestOf(v.home) ? { uri: crestOf(v.home) } : undefined} name={v.home.name} color={v.home.color} label={v.home.short} size={26} fontSize={9} />
                      <View>
                        <Text style={styles.lineShort}>{v.home.short}</Text>
                        <Text style={styles.lineForm}>{formationHome}</Text>
                      </View>
                    </View>
                    <View style={{ alignItems: 'center' }}>
                      <Text style={styles.lineXI}>Starting XI</Text>
                    </View>
                    <View style={[styles.lineTeam, { flexDirection: 'row-reverse' }]}>
                      <TeamLogo source={crestOf(v.away) ? { uri: crestOf(v.away) } : undefined} name={v.away.name} color={v.away.color} label={v.away.short} size={26} fontSize={9} />
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.lineShort}>{v.away.short}</Text>
                        <Text style={styles.lineForm}>{formationAway}</Text>
                      </View>
                    </View>
                  </View>
                  <Pitch home={homeXI as any} away={awayXI as any} homeColor={tint.home} awayColor={tint.away} league={v.leagueName} onPlayer={(p: any, isHome) => openPlayer(p.nav, isHome, p)} />
                </Card>
                ) : null}

                {substitutions.length ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Substitutions</SectionLabel>
                    {/* Two columns, one per club, side by side as before — but a
                        column is only about 150pt wide, and the old row spent all
                        of it on a 22pt face, a 30pt minute box and an arrow before
                        the name even started. So it is stacked rather than laid
                        out in a line: the minute on a header line, then the two
                        names, each with a whole column width to itself. Both men
                        do get a face — at the height of the line it sits on, and
                        in place of the arrow rather than beside it, with the ↑/↓
                        badged onto the face itself so neither one costs the names
                        any width. */}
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
                                    <TeamLogo source={crestOf(team) ? { uri: crestOf(team) } : undefined} name={team.name} color={team.color} label={team.short} size={20} fontSize={7.5} />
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
                                const on = faceFor(s.on, isHome, s.onId);
                                const off = faceFor(s.off, isHome, s.offId);
                                return (
                                  <View key={String(isHome)} style={styles.subCol}>
                                    <View style={[styles.subCell, i === depth - 1 && { borderBottomWidth: 0 }]}>
                                      <View style={[styles.subCellHead, rev]}>
                                        <Text style={styles.subMinTxt}>{s.min}′</Text>
                                      </View>
                                      <Pressable
                                        style={[styles.subLine, rev]}
                                        onPress={() => openPlayer(playerNav(s.on, isHome, on), isHome, on)}
                                      >
                                        {/* The face stands in for the arrow rather
                                            than sitting next to it: a column is
                                            150pt wide and a name needs all of it
                                            it can get. The direction is badged
                                            onto the face instead. */}
                                        <SubFace on photo={on.photo} photoAlt={on.photoAlt} crest={on.clubCrest} color={isHome ? tint.home : tint.away} num={on.num} />
                                        <Text style={[styles.subOn, end]} numberOfLines={1}>{s.on}</Text>
                                        {/* Both of these belong to the man who came
                                            on, so they sit against his name rather
                                            than on a header line of their own —
                                            where a cell whose opposite number had
                                            no rating just looked half-empty. */}
                                        <Marks goals={on.goals} assists={on.assists} ownGoals={ownGoalsOf(s.on, isHome)} />
                                        {on.rating && on.rating !== '–' ? <RatingChip value={on.rating} bg={on.ratingBg} fontSize={9.5} potm={on.potm} /> : null}
                                      </Pressable>
                                      <Pressable
                                        style={[styles.subLine, rev]}
                                        onPress={() => openPlayer(playerNav(s.off, isHome, off), isHome, off)}
                                      >
                                        <SubFace on={false} photo={off.photo} photoAlt={off.photoAlt} crest={off.clubCrest} color={isHome ? tint.home : tint.away} num={off.num} />
                                        <Text style={[styles.subOff, end]} numberOfLines={1}>{s.off}</Text>
                                        <Marks goals={off.goals} assists={off.assists} ownGoals={ownGoalsOf(s.off, isHome)} />
                                        {/* The man going off has a rating too, and
                                            usually the longer shift behind it. It
                                            was only ever left off this line
                                            because the rating used to sit on the
                                            cell's header, where one side having
                                            none looked broken; against his own
                                            name it simply is not drawn. */}
                                        {off.rating && off.rating !== '–' ? <RatingChip value={off.rating} bg={off.ratingBg} fontSize={9.5} potm={off.potm} /> : null}
                                      </Pressable>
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
                    <View style={{ gap: 2 }}>
                      <View style={styles.lineupGrid}>
                        {([true, false] as const).map((isHome) => {
                          const team = isHome ? v.home : v.away;
                          const formation = isHome ? formationHome : formationAway;
                          const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                          return (
                            <View key={String(isHome)} style={styles.lineupCell}>
                              <View style={[styles.subTeamHead, rev, { marginBottom: 0 }]}>
                                <TeamLogo source={crestOf(team) ? { uri: crestOf(team) } : undefined} name={team.name} color={team.color} label={team.short} size={20} fontSize={7.5} />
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
                                  <Pressable style={[styles.lineupRow, rev]} onPress={() => openPlayer(p.nav, isHome, p)}>
                                    <Text style={[styles.lineupNum, end]}>{p.num}</Text>
                                    <BenchFace photo={p.photo} photoAlt={p.photoAlt} flag={p.flag} crest={p.clubCrest} color={isHome ? tint.home : tint.away} size={24} />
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
                                    <View style={[styles.lineupNameCol, !isHome && { alignItems: 'flex-end' }]}>
                                    <View style={[styles.lineupNameWrap, rev]}>
                                      <Text style={[styles.lineupName, end]} numberOfLines={1}>{p.name}</Text>
                                      <Marks goals={p.goals} assists={p.assists} ownGoals={ownGoalsOf(p.name, isHome)} />
                                    </View>
                                    {/* Under the name, not after it: beside it
                                        the minute cost half the surname. */}
                                    {p.subOff ? <SubTag on={false} min={p.subMin} /> : null}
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

                {/* Drawn for the coaches alone when there is no bench to draw.
                    Before kick-off FotMob's predicted sheet names both managers
                    but no substitutes at all (lineupType "predicted" carries an
                    empty `subs`), and the coaches used to be hidden with the
                    card that would have held them: the Match info fallback only
                    fires when there are no lineups whatsoever, which a predicted
                    eleven is not. The bench appears in this same card the moment
                    a real sheet is filed. */}
                {hasBench || coachHome || coachAway ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>{hasBench ? 'Bench' : 'Coaches'}</SectionLabel>
                    {/* Same two columns, same fixed row height and same badges
                        as the Lineup card above, so the two read as one table. */}
                    {hasBench ? (
                    <View style={styles.lineupGrid}>
                      {([true, false] as const).map((isHome) => {
                        const rows = isHome ? benchHome : benchAway;
                        const team = isHome ? v.home : v.away;
                        const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                        const end = !isHome && ({ textAlign: 'right' } as const);
                        return (
                          <View key={String(isHome)} style={styles.lineupCol}>
                            <View style={[styles.subTeamHead, rev]}>
                              <TeamLogo source={crestOf(team) ? { uri: crestOf(team) } : undefined} name={team.name} color={team.color} label={team.short} size={20} fontSize={7.5} />
                              <Text style={styles.subTeamTxt}>{team.short}</Text>
                            </View>
                            {rows.map((b: any, i: number) => (
                              <Pressable
                                key={i}
                                style={[styles.lineupRow, rev]}
                                onPress={() => openPlayer(b.nav || playerNav(b.name, isHome, b), isHome, b)}
                              >
                                <Text style={[styles.lineupNum, end]}>{b.num}</Text>
                                <BenchFace photo={b.photo} photoAlt={b.photoAlt} flag={b.flag} crest={b.clubCrest} color={isHome ? tint.home : tint.away} size={24} />
                                {/* The minute under the name, as the starters have
                                    it: beside it, it cut the name short. */}
                                <View style={[styles.lineupNameCol, !isHome && { alignItems: 'flex-end' }]}>
                                  <View style={[styles.lineupNameWrap, rev]}>
                                    <Text style={[styles.lineupName, end]} numberOfLines={1}>{b.name}</Text>
                                    <Marks goals={b.goals} assists={b.assists} ownGoals={ownGoalsOf(b.name, isHome)} />
                                  </View>
                                  {b.subOn ? <SubTag on min={b.subMin} /> : null}
                                </View>
                              </Pressable>
                            ))}
                          </View>
                        );
                      })}
                    </View>
                    ) : null}
                    {coachHome || coachAway ? (
                      <View style={[styles.coachRow, !hasBench && { borderTopWidth: 0, marginTop: 0, paddingTop: 0 }]}>
                        <View style={styles.coachCell}>
                          {coachHome ? (
                            <Pressable style={styles.coachTap} onPress={() => openCoach('home', coachHome)} accessibilityRole="button" accessibilityLabel={`Open ${coachHome}`}>
                              <BenchFace photo={coachPhotoHome} photoAlt={coachAltHome} color={v.home.color} size={24} />
                              <View style={{ flexShrink: 1, minWidth: 0 }}>
                                <Text style={styles.coachName} numberOfLines={1}>{coachHome}</Text>
                                <Text style={styles.coachRole}>Coach</Text>
                              </View>
                            </Pressable>
                          ) : null}
                        </View>
                        <View style={[styles.coachCell, styles.coachCellAway]}>
                          {coachAway ? (
                            <Pressable style={[styles.coachTap, { justifyContent: 'flex-end' }]} onPress={() => openCoach('away', coachAway)} accessibilityRole="button" accessibilityLabel={`Open ${coachAway}`}>
                              <View style={{ flexShrink: 1, minWidth: 0, alignItems: 'flex-end' }}>
                                <Text style={styles.coachName} numberOfLines={1}>{coachAway}</Text>
                                <Text style={styles.coachRole}>Coach</Text>
                              </View>
                              <BenchFace photo={coachPhotoAway} photoAlt={coachAltAway} color={v.away.color} size={24} />
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    ) : null}
                  </Card>
                ) : null}
              </View>
            ) : null}

            {pageTab.id === 'commentary' ? (
              <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
                <SectionLabel style={{ marginBottom: 8 }}>Commentary</SectionLabel>
                {commentary.map((c, i) => {
                  const shot = c.isGoal ? goalShotAt.get(i) : undefined;
                  const buildUp = c.isGoal ? buildUpAt.get(i) : undefined;
                  const card = shot || buildUp;
                  return (
                    // The goal card spans the whole width under its line rather
                    // than the text column beside the minute — the pitch is
                    // only readable at full size.
                    <View key={i} style={[styles.comItem, i === commentary.length - 1 && { borderBottomWidth: 0 }]}>
                      <View style={styles.comLine}>
                        <View style={styles.comMinCol}>
                          {/^\d/.test(c.minute) ? <Text style={styles.comMin}>{c.minute.replace(/'/g, '′')}</Text> : null}
                          <ComMark text={c.text} goal={c.isGoal} t={t} />
                        </View>
                        <Text style={[styles.comTxt, c.isGoal && { fontFamily: fonts.semibold, color: t.text }]}>{c.text}</Text>
                      </View>
                      {card ? <GoalDetail shot={shot} goal={buildUp} assist={shot ? faces?.assists?.[`${shot.min}|${shot.isHome ? 'h' : 'a'}`] : null} color={(buildUp?.isHome ?? shot?.isHome) ? v.home.color : v.away.color} /> : null}
                    </View>
                  );
                })}
              </Card>
            ) : null}

                {pageTab.id === 'table' ? (
                  inBracket ? (
                    // A knockout tie has no table. What it has is the round it
                    // was played in and what the winner went on to, which is the
                    // question someone opens this tab asking.
                    <View style={{ gap: 10 }}>
                      <Text style={styles.tableGroup}>
                        {`${seasonLeague?.name || v.leagueName} · ${shortSeason(seasonLeague?.season)}`.trim()}
                      </Text>
                      <Bracket rounds={seasonLeague!.bracket} focus={inBracket.round} />
                    </View>
                  ) : pastSeason ? (
                    // A finished season's table, as it finished — not today's
                    // standings, which for an old fixture list clubs that were
                    // not in that division.
                    <View style={{ gap: 10 }}>
                      <Text style={styles.tableGroup}>
                        {`${seasonLeague!.name} · ${shortSeason(seasonLeague!.season)} final table`}
                      </Text>
                      {seasonLeague!.groups.length
                        ? seasonLeague!.groups.map((g) => (
                            <View key={g.name} style={{ gap: 6 }}>
                              <SectionLabel>{g.name}</SectionLabel>
                              <StandingsTable rows={g.rows} legend={false} tier={leagueTier(leagueName)} />
                            </View>
                          )).concat(<TableLegend key="legend" groups={seasonLeague!.groups.map((g) => g.rows)} />)
                        : <StandingsTable rows={seasonLeague!.table} tier={leagueTier(leagueName)} />}
                    </View>
                  ) : (
                  <View style={{ gap: 10 }}>
                    {v.tableGroup ? <Text style={styles.tableGroup}>{v.tableGroup}</Text> : null}
                    {projected.playing ? (
                      <LiveTableSwitch playing={projected.playing} live={liveTable} onChange={setLiveTable} />
                    ) : null}
                    {/* Pressable now that app/team/[id].tsx is a real club page.
                        It was off because every row led to a hash-generated
                        profile of a club that did not exist. */}
                    <StandingsTable rows={liveTable ? projected.rows : projected.official} tier={leagueTier(leagueName)} />
                    {v.tableNote ? <Text style={styles.note}>{v.tableNote}</Text> : null}
                  </View>
                  )
                ) : null}

                {pageTab.id === 'h2h' && h2h?.overall ? (
                  <H2H
                    data={h2h}
                    home={{ name: v.home.name, logo: v.home.logo, color: tint.home }}
                    away={{ name: v.away.name, logo: v.away.logo, color: tint.away }}
                  />
                ) : null}
          </Animated.ScrollView>
        ))}
      </ScrollView>

      {/* A player tapped on the Lineups tab: his numbers for this match. */}
      <PlayerMatchSheet
        player={pSheet?.player ?? null}
        stats={sheetStats}
        onClose={() => setPSheet(null)}
        onProfile={() => { const n = pSheet?.nav; setPSheet(null); if (n) go(n); }}
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  headOverlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 },
  pullSpinner: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  statusBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 11, backgroundColor: t.header },
  compRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  starBtn: { marginRight: -11 },
  compName: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  compMeta: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontFamily: fonts.medium, marginTop: 1 },
  // Top-aligned, not centred. Centring measured each column against its own
  // height, so a club whose name wrapped to two lines made that column taller and
  // pushed its crest upwards — the two crests then sat at different heights and
  // read as one overlapping the other. Anchoring the row at the top keeps them
  // level whatever the names do.
  scoreGrid: { flexDirection: 'row', alignItems: 'flex-start' },
  teamCol: { flex: 1, alignItems: 'center', gap: 8 },
  // Two lines of room always, so a one-word club and a four-word one occupy the
  // same height and neither column can grow past the other.
  // flexShrink, or a long club name overflows its third of the header rather
  // than wrapping inside it: the name sits in a row beside the win/advance
  // marks, and a Text in a row takes its intrinsic width unless told not to.
  // "Paris Saint-Germain" was running out past the column and off the card.
  // The two clubs are the subject of this header, and they were set two points
  // under the caption text on the same screen. Two lines still fit. No reserved
  // second line: it left a one-line club's Follow pill floating a line low.
  teamName: { flexShrink: 1, color: '#fff', fontSize: 15, fontFamily: fonts.semibold, textAlign: 'center', lineHeight: 18 },
  // Nudged down to sit against the middle of the crests either side, now that the
  // row is anchored at the top rather than centred.
  centerCol: { alignItems: 'center', gap: 8, minWidth: 120, flexShrink: 0, paddingTop: 6 },
  // The same rounded rect the leg badge uses, rather than the lozenge this was —
  // the two sit inches apart under the score and should read as one family.
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusTxt: { color: '#fff', fontSize: 12, fontFamily: fonts.bold, fontVariant: ['tabular-nums'] },
  score: { color: '#fff', fontFamily: fonts.rowBold, fontSize: 40, lineHeight: 47, letterSpacing: -0.5, fontVariant: ['tabular-nums'], includeFontPadding: false },
  addedRow: { alignItems: 'center', marginTop: 6 },
  addedTxt: { color: '#fff', fontSize: 11, fontFamily: fonts.bold, backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5, overflow: 'hidden', fontVariant: ['tabular-nums'] },
  tieBand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  tieLeg: { color: '#fff', fontSize: 11, fontFamily: fonts.bold, backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5, overflow: 'hidden' },
  // Two lines reserved whichever club it is, so a one-line name ("Sunderland")
  // and a two-line one ("Brighton & Hove Albion") leave the Follow chip below
  // them at the same height on both sides instead of one sitting lower.
  teamNameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, width: '100%', minWidth: 0, paddingHorizontal: 2, minHeight: 36 },
  teamNameWon: { fontFamily: fonts.bold },
  crestWrap: { width: 58, height: 58 },
  // A labelled pill rather than a bare star: the header already carries a star
  // for the match itself, and two unlabelled stars a thumb apart read as the
  // same control. Fixed width so the label swap never shifts the column.
  // Borderless soft fill: an outline at this size reads as a form control
  // dropped into the header. Followed goes solid amber, so the state is
  // legible at a glance without reading the label.
  followChip: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minWidth: 84, height: 28, paddingHorizontal: 10, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.14)' },
  followChipOn: { backgroundColor: t.amber },
  followChipPressed: { opacity: 0.7 },
  followChipTxt: { color: 'rgba(255,255,255,0.9)', fontSize: 11, fontFamily: fonts.semibold },
  followChipTxtOn: { color: '#1A1205' },
  penScore: { color: '#fff', fontSize: 12, fontFamily: fonts.bold, marginTop: 2, fontVariant: ['tabular-nums'] },
  offNote: { color: 'rgba(255,255,255,0.82)', fontSize: 12, fontFamily: fonts.semibold, marginTop: 3, textAlign: 'center' },
  tieOutcome: { color: '#fff', fontSize: 11, fontFamily: fonts.semibold, width: '100%', textAlign: 'center', marginTop: 2 },
  tieDetail: { color: 'rgba(255,255,255,0.72)', fontSize: 12, fontFamily: fonts.medium, fontVariant: ['tabular-nums'] },
  tieAgg: { color: '#fff', fontSize: 12, fontFamily: fonts.bold, fontVariant: ['tabular-nums'] },
  progressTrack: { marginTop: 16, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#7FB2FF' },
  body: { padding: 14, paddingBottom: 28 },
  note: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center', paddingVertical: 16, paddingHorizontal: 20 },
  tableGroup: { color: t.text, fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1 },
  listGoal: { fontSize: 11, color: t.text },
  coachRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.surface, marginTop: 12, paddingTop: 10 },
  coachName: { fontSize: 14, lineHeight: 17, color: t.text, fontFamily: fonts.medium },
  coachRole: { fontSize: 12, lineHeight: 15, color: t.mute, fontFamily: fonts.regular },
  coachCell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  coachCellAway: { justifyContent: 'flex-end' },
  coachTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 32 },
  // stats
  // lineups
  predictedBar: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, paddingHorizontal: 2 },
  predictedTxt: { flex: 1, color: t.sub, fontSize: 12, fontFamily: fonts.regular, lineHeight: 17 },
  lineHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  lineTeam: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineShort: { fontSize: 15, fontFamily: fonts.semibold, color: t.text },
  lineForm: { fontSize: 12, color: t.mute, fontFamily: fonts.regular },
  lineXI: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, color: t.text },
  lineHint: { fontSize: 11, color: '#A7B2C2', marginTop: 2, fontFamily: fonts.regular },
  subTeamHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  subTeamTxt: { fontSize: 13, fontFamily: fonts.semibold, color: t.sub },
  benchGrid: { flexDirection: 'row', gap: 14 },
  benchCol: { flex: 1, gap: 11 },
  benchRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  benchNum: { width: 22, fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 16, color: t.mute, fontVariant: ['tabular-nums'], includeFontPadding: false },
  benchName: { flex: 1, fontSize: 14, color: t.text, fontFamily: fonts.medium },
  // The same pill the leg badge uses on the header — rounded rect, tight padding,
  // tabular figures — so a minute and a formation read as the same kind of label
  // wherever they appear. Solid colour rather than the header's translucent white,
  // because these sit on a light card: red for coming off, green for coming on.
  // The formation is neither, so it is plain text.
  benchSubOn: { fontSize: 11, fontFamily: fonts.bold, color: '#fff', backgroundColor: t.green, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, overflow: 'hidden', fontVariant: ['tabular-nums'] },
  benchSubOff: { fontSize: 11, fontFamily: fonts.bold, color: '#fff', backgroundColor: t.red, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, overflow: 'hidden', fontVariant: ['tabular-nums'] },
  lineupForm: { fontSize: 13, color: t.mute, fontFamily: fonts.regular, fontVariant: ['tabular-nums'] },
  // Tighter than the bench row on every fixed part — number, face, gaps — because
  // this column is half the card wide and the name is the part that has to fit.
  lineupGrid: { flexDirection: 'row', gap: 10 },
  lineupCol: { flex: 1, minWidth: 0, gap: 9 },
  // Half of a paired row — same width as lineupCol, no vertical gap of its own.
  lineupCell: { flex: 1, minWidth: 0 },
  // Height of the face badge, fixed: every row in both cards is the same height
  // so the two columns stay line-for-line whatever a name does.
  lineupRow: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36 },
  // The shirt number was set larger than the player wearing it. It is a lookup
  // key, not the content: dropped a point, which also hands the width back to
  // the name in a column this narrow.
  lineupNum: { width: 18, fontFamily: fonts.rowMedium, fontSize: 12, lineHeight: 15, color: t.mute, fontVariant: ['tabular-nums'], includeFontPadding: false },
  // The name takes the row's leftover width, the text inside it only as much as
  // it needs — that is what keeps the marks against the end of the surname.
  lineupNameCol: { flex: 1, minWidth: 0, justifyContent: 'center' },
  lineupNameWrap: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 5 },
  // 13.5 rather than the 14 the bench rows use: these sit two to a row, and a
  // full point more truncates surnames that fit today.
  lineupName: { flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 16, color: t.text, fontFamily: fonts.medium },
  goalPill: { flexDirection: 'row', alignItems: 'center', minWidth: 17, height: 17, borderRadius: 8.5, paddingHorizontal: 2, backgroundColor: '#fff', borderWidth: 1.2, borderColor: '#0B1626', justifyContent: 'center' },
  goalPillCount: { fontSize: 10, fontFamily: fonts.bold, color: '#0B1626', marginLeft: 1, fontVariant: ['tabular-nums'] },
  subGrid: { flexDirection: 'row', gap: 10 },
  subCol: { flex: 1, minWidth: 0 },
  // One change: minute + what he did on the first line, the two names under it.
  // Fixed line heights, not content heights: a cell with a rating chip or a goal
  // pill on its header is taller than one without, and the names underneath then
  // sit a couple of points below the names in the cell opposite.
  subCell: { paddingVertical: 9, gap: 3, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  subCellHead: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 16 },
  subMinTxt: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 15, color: t.sub, fontVariant: ['tabular-nums'], includeFontPadding: false },
  subNone: { fontSize: 13, color: t.mute, fontFamily: fonts.regular, paddingVertical: 8 },
  subLine: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 28 },
  subOn: { fontSize: 13, fontFamily: fonts.semibold, color: t.text, flexShrink: 1 },
  subOff: { fontSize: 13, fontFamily: fonts.regular, color: t.mute, flexShrink: 1 },
  // commentary
  comRow: { flexDirection: 'row', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  comItem: { paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  comLine: { flexDirection: 'row', gap: 10 },
  comMinCol: { width: 46, gap: 5, alignItems: 'flex-start' },
  comMin: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 18, color: t.sub, fontVariant: ['tabular-nums'], includeFontPadding: false },
  comTxt: { flex: 1, fontSize: 13, color: t.sub, fontFamily: fonts.regular, lineHeight: 18 },
});

// FotMob's head-to-head in the shape the H2H tab draws. FotMob has the meetings
// only — no recent form — and says nothing about extra time.
function fromFmb(v: H2HView | null): FsH2H | null {
  if (!v) return null;
  const rows: FsH2HMatch[] = v.meetings.map((m) => ({
    id: m.id, at: m.at, comp: m.comp, home: m.home, away: m.away,
    homeLogo: fmbTeamLogo(m.homeId), awayLogo: fmbTeamLogo(m.awayId),
    homeScore: m.homeScore, awayScore: m.awayScore, pens: '', extra: false,
    winner: m.homeScore > m.awayScore ? 'home' : m.awayScore > m.homeScore ? 'away' : null,
    result: m.result,
  }));
  const empty = { lastHome: [], lastAway: [] };
  return { overall: { h2h: rows, ...empty }, atHome: { h2h: [], ...empty }, atAway: { h2h: [], ...empty } };
}
