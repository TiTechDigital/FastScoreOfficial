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
import { bzzSupplement, formBadges, formFor, type BzzSupplement } from '../data/bzz';
import { fmbSupplement, fmbFind, lastKey as surnameKey, asPitch, asBench, ratingColor, type FmbSupplement } from '../data/fmb';
import { fsLineups, type FsLineups } from '../data/fs';
import { liveMatchesFor, projectLive } from '../data/table';
import type { Sec } from '../data/espn';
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
  // The team sheet, from Flashscore and only Flashscore — see the effect below.
  const [sheet, setSheet] = useState<FsLineups | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState('summary');
  const [goal, setGoal] = useState<GoalEvent | null>(null);
  const alive = useRef(true);
  const liveRef = useRef(true);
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
  const tableKey = `${v?.leagueName || ''}|${v?.hasTable ? 1 : 0}|${v?.home.score}-${v?.away.score}|${v?.live ? 'live' : 'done'}|${v?.state}`;
  useEffect(() => {
    if (!v?.hasTable) { setLiveMatches([]); return; }
    let on = true;
    liveMatchesFor(v.leagueName, v.leagueCountry)
      .then((m) => { if (on) setLiveMatches(m); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableKey]);

  // Lineups come from Flashscore and nowhere else, whichever provider is backing
  // the rest of this screen. See fsLineups() in data/fs.ts for why. FotMob is still
  // loaded above, but only for the faces and nationalities it puts on the players
  // Flashscore names — never for who is playing.
  useEffect(() => {
    const ref = refs?.fs;
    if (!v || !ref) { setSheet(null); return; }
    let on = true;
    fsLineups(ref.day, ref.id, v.home.name, v.away.name, !!v.live)
      .then((s) => { if (on) setSheet(s); })
      .catch(() => { if (on) setSheet(null); });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs?.fs?.id, refs?.fs?.day, v?.live]);

  // No tab at all until Flashscore has an official team sheet — fsLineups returns
  // null for anything short of eleven a side, so a fixture whose lineups are not
  // confirmed yet simply has no Lineups tab rather than a half-filled pitch.
  const lineupsReady = !!sheet;
  const tabDefs = v ? [
    { id: 'summary', label: 'Summary' },
    ...(v.hasStats ? [{ id: 'stats', label: 'Stats' }] : []),
    ...(lineupsReady ? [{ id: 'lineups', label: 'Lineups' }] : []),
    ...(v.commentary.length ? [{ id: 'commentary', label: 'Commentary' }] : []),
    ...(v.hasTable ? [{ id: 'table', label: 'Table' }] : []),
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

  // ESPN's standings carry no W/D/L streak, so the Form column is filled from
  // Bzzoiro and matched on a normalised club name.
  const tableRows = sup && sup.form.length
    ? v.tableRows.map((r) => {
        const f = formFor(r.name, sup.form);
        return f ? { ...r, form: formBadges(f, { green: t.green, red: t.red, mute: t.mute }) } : r;
      })
    : v.tableRows;

  // …then the in-progress matches are applied on top, so the Table tab shows the
  // positions as they stand right now rather than as of the last finished round.
  // Returns the published rows untouched when nothing in the competition is live.
  const projected = projectLive(tableRows, liveMatches);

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
  const rated = (p: any) => parseFloat(String(p?.rating ?? '')) || 0;
  const potm = [...home.xi, ...away.xi, ...benchHome, ...benchAway]
    .reduce<any>((best, p) => (rated(p) > rated(best) ? p : best), null);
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
            <TeamLogo source={v.home.logo ? { uri: v.home.logo } : undefined} color={v.home.color} label={v.home.short} size={58} fontSize={14} ring />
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
            <TeamLogo source={v.away.logo ? { uri: v.away.logo } : undefined} color={v.away.color} label={v.away.short} size={58} fontSize={14} ring />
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
                      <TeamLogo source={v.home.logo ? { uri: v.home.logo } : undefined} color={v.home.color} label={v.home.short} size={26} fontSize={9} />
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
                      <TeamLogo source={v.away.logo ? { uri: v.away.logo } : undefined} color={v.away.color} label={v.away.short} size={26} fontSize={9} />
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
                    {/* Split by side — a single mixed list gives no clue which
                        team each change belongs to. */}
                    <View style={styles.subGrid}>
                      {([true, false] as const).map((isHome) => {
                        const side = substitutions.filter((s) => s.isHome === isHome);
                        const team = isHome ? v.home : v.away;
                        // The away column mirrors on every axis so its rows read
                        // from the far right edge, the way the bench card does.
                        const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                        return (
                          <View key={String(isHome)} style={styles.subCol}>
                            <View style={[styles.subTeamHead, rev]}>
                              <TeamLogo source={team.logo ? { uri: team.logo } : undefined} color={team.color} label={team.short} size={20} fontSize={7.5} />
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
                                      <BenchFace photo={on.photo} photoAlt={on.photoAlt} flag={on.flag} color={team.color} size={22} />
                                      <Text style={styles.subArrowIn}>↑</Text>
                                      <Text style={[styles.subOn, !isHome && { textAlign: 'right' }]} numberOfLines={2}>{s.on}</Text>
                                      <Marks goals={on.goals} assists={on.assists} />
                                    </View>
                                    <View style={[styles.subLine, rev]}>
                                      <BenchFace photo={off.photo} photoAlt={off.photoAlt} flag={off.flag} color={team.color} size={22} />
                                      <Text style={styles.subArrowOut}>↓</Text>
                                      <Text style={[styles.subOff, !isHome && { textAlign: 'right' }]} numberOfLines={2}>{s.off}</Text>
                                      <Marks goals={off.goals} assists={off.assists} />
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

                {/* The eleven as a list, in the same two-column shape as the
                    bench below it. On a fixture the pitch could not be drawn for
                    this is the only place the lineup appears; on one it could,
                    it is still the readable version — full names instead of
                    surnames, and every rating and goal on one line. */}
                {hasLineups ? (
                  <Card style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
                    <SectionLabel style={{ marginBottom: 10 }}>Lineup</SectionLabel>
                    <View style={styles.lineupGrid}>
                      {([true, false] as const).map((isHome) => {
                        const xi = isHome ? homeXI : awayXI;
                        const team = isHome ? v.home : v.away;
                        const formation = isHome ? formationHome : formationAway;
                        const rev = !isHome && ({ flexDirection: 'row-reverse' } as const);
                        const end = !isHome && ({ textAlign: 'right' } as const);
                        return (
                          <View key={String(isHome)} style={styles.lineupCol}>
                            <View style={[styles.subTeamHead, rev]}>
                              <TeamLogo source={team.logo ? { uri: team.logo } : undefined} color={team.color} label={team.short} size={20} fontSize={7.5} />
                              <Text style={styles.subTeamTxt}>{team.short}</Text>
                              {formation ? <Text style={styles.lineupForm}>{formation}</Text> : null}
                            </View>
                            {xi.map((p: any, i: number) => (
                              <Pressable key={i} style={[styles.lineupRow, rev]} onPress={() => go(p.nav)}>
                                <Text style={[styles.lineupNum, end]}>{p.num}</Text>
                                <BenchFace photo={p.photo} photoAlt={p.photoAlt} flag={p.flag} color={team.color} size={24} />
                                {/* Two lines and no ellipsis: the column is half
                                    the screen and "Papastathopoulos" has to fit
                                    in it whole, so the name wraps rather than
                                    being cut. Everything to its right is fixed
                                    width, which is what leaves it the room. */}
                                <Text style={[styles.lineupName, end]} numberOfLines={2}>{p.name}</Text>
                                {p.subOff ? <Text style={styles.benchSubOff}>↓{p.subMin ?? ''}′</Text> : null}
                                <Marks goals={p.goals} assists={p.assists} />
                                {p.rating && p.rating !== '–' ? <RatingChip value={p.rating} bg={p.ratingBg} fontSize={10.5} potm={p.potm} /> : null}
                              </Pressable>
                            ))}
                          </View>
                        );
                      })}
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
                              <TeamLogo source={team.logo ? { uri: team.logo } : undefined} color={team.color} label={team.short} size={20} fontSize={7.5} />
                              <Text style={styles.subTeamTxt}>{team.short}</Text>
                            </View>
                            {rows.map((b: any, i: number) => (
                              <View key={i} style={[styles.lineupRow, rev]}>
                                <Text style={[styles.lineupNum, end]}>{b.num}</Text>
                                <BenchFace photo={b.photo} photoAlt={b.photoAlt} flag={b.flag} color={team.color} size={24} />
                                <Text style={[styles.lineupName, end]} numberOfLines={2}>{b.name}</Text>
                                {b.subOn ? <Text style={styles.benchSubOn}>↑{b.subMin ?? ''}′</Text> : null}
                                <Marks goals={b.goals} assists={b.assists} />
                                {b.rating ? <RatingChip value={b.rating} bg={b.ratingBg} fontSize={10.5} potm={isPotm(b)} /> : null}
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
                {v.commentary.map((c, i) => (
                  <View key={i} style={[styles.comRow, i === v.commentary.length - 1 && { borderBottomWidth: 0 }]}>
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
  subGrid: { flexDirection: 'row', gap: 10 },
  subCol: { flex: 1 },
  subTeamHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  subTeamTxt: { fontSize: 12.5, fontFamily: fonts.semibold, color: t.sub, letterSpacing: 0.4, textTransform: 'uppercase' },
  subNone: { fontSize: 12.5, color: t.mute, fontFamily: fonts.regular, paddingVertical: 8 },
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
  lineupRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  lineupNum: { width: 16, fontFamily: fonts.condBold, fontSize: 14, color: t.mute },
  lineupName: { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 15, color: t.text, fontFamily: fonts.medium },
  goalPill: { flexDirection: 'row', alignItems: 'center', minWidth: 17, height: 17, borderRadius: 8.5, paddingHorizontal: 2, backgroundColor: '#fff', borderWidth: 1.2, borderColor: '#0B1626', justifyContent: 'center' },
  goalPillCount: { fontSize: 9, fontFamily: fonts.bold, color: '#0B1626', marginLeft: 1, fontVariant: ['tabular-nums'] },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: t.surface },
  subBar: { width: 3, alignSelf: 'stretch', borderRadius: 1.5, marginVertical: 2 },
  subMinBox: { width: 30 },
  subMinTxt: { fontFamily: fonts.condBold, fontSize: 16, color: t.sub, fontVariant: ['tabular-nums'] },
  subLine: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 1.5 },
  subArrowIn: { color: t.green, fontSize: 14, fontFamily: fonts.bold, width: 12 },
  subArrowOut: { color: t.red, fontSize: 14, fontFamily: fonts.bold, width: 12 },
  subOn: { fontSize: 13.5, fontFamily: fonts.semibold, color: t.text, flexShrink: 1 },
  subOff: { fontSize: 13, fontFamily: fonts.regular, color: t.mute, flexShrink: 1 },
  // commentary
  comRow: { flexDirection: 'row', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: t.surface },
  comMin: { width: 34, fontFamily: fonts.condBold, fontSize: 14, color: t.accent, fontVariant: ['tabular-nums'] },
  comTxt: { flex: 1, fontSize: 12.5, color: t.sub, fontFamily: fonts.regular, lineHeight: 18 },
});
