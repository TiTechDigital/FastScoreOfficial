import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, SectionList, ActivityIndicator, StyleSheet, RefreshControl, Animated, Easing } from 'react-native';
import Pressable from '../../components/Pressable';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import MatchRow from '../../components/MatchRow';
import SkeletonRows from '../../components/SkeletonRows';
import { Pill, CompCrest, CountryFlag, go } from '../../components/ui';
import { SearchIcon, BellIcon, ChevronRight, ChevronLeft } from '../../components/icons';
import BottomSheet from '../../components/BottomSheet';
import { useStore, useTheme } from '../../store';
import { SPORTS_SHOWN } from '../../data/model';
import { USE_API, USE_ESPN_FOOTBALL, USE_FB_FOOTBALL, USE_APIFY_FOOTBALL, USE_SDB_LIVE, SPORT_SLUG, DATE_CATEGORIES } from '../../data/config';
import { apiGet, ep, fbGet, fbEp, apifyItems, sdbGet, sdbEp } from '../../data/api';
import { groupSections, sortSections, fbSections, apifySections, sdbLiveSections } from '../../data/adapt';
import { daySectionsStream, liveSectionsStream, countMatches, type DayFeed } from '../../data/day';
import { watchScores, type LiveScore } from '../../data/livescores';
import { subscribeResume } from '../../data/warm';
import { prefetchMatches } from '../../data/prefetch';
import { useApi, useStream } from '../../data/useApi';
import { rowTier } from '../../data/tier';
import { select } from '../../data/haptics';
import { useReducedMotion } from '../../data/a11y';
import { tourRef, maybeStartTour } from '../../data/tour';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';
import { rgba } from '../../theme/theme';
import { useTabBarInset } from './_layout';
import Wordmark from '../../components/Wordmark';
import { adSectionBreaks } from '../../data/ads';
import { AdFeedCard } from '../../components/ads/HouseAd';

// The strip used to carry fixed weekday labels ('Mon'…'Sun') while the loader
// read the pill index as an offset from today, so every label was wrong by
// however far today sat from the middle of that list, and the window was only
// three days either side. Labels are built from the real dates instead.
const DAY_SPAN = 7;                 // days reachable either side of today
const TODAY_IDX = DAY_SPAN;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateForIdx = (idx: number) => {
  const d = new Date();
  d.setDate(d.getDate() + (idx - TODAY_IDX));
  return d;
};

// What a day is called in the date control and the day sheet.
const dayName = (idx: number) => {
  const off = idx - TODAY_IDX;
  if (off === 0) return 'Today';
  if (off === 1) return 'Tomorrow';
  if (off === -1) return 'Yesterday';
  const d = dateForIdx(idx);
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
};

/** The LIVE button's dot, breathing so the button reads as live. */
function PulseDot({ color }: { color: string }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    // Reduce Motion: a steady dot, no breathing.
    if (reduced) { v.setValue(0); return; }
    const a = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    a.start();
    return () => a.stop();
  }, [v, reduced]);
  return <Animated.View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color, opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.3] }) }} />;
}

export default function Home() {
  return <MatchesScreen />;
}

/**
 * The match list behind both Home and the Live tab. `liveOnly` pins it to the
 * LIVE feed and drops the date strip — there is no other day to pick.
 */
export function MatchesScreen({ liveOnly = false }: { liveOnly?: boolean }) {
  const insets = useSafeAreaInsets();
  const tabInset = useTabBarInset();
  const { sport, setSport } = useStore();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [dateIdx, setDateIdx] = useState(liveOnly ? -1 : TODAY_IDX);

  // Rebuilt once a day so a session left open overnight does not label the wrong
  // pill 'Today'. Keyed on the date so the labels are stable within a day.
  const todayKey = new Date().toDateString();
  const days = useMemo(
    () => Array.from({ length: DAY_SPAN * 2 + 1 }, (_, i) => {
      const d = dateForIdx(i);
      // Every pill carries its date on the second line, Today included — the
      // word alone left it the only pill that didn't say which day it was.
      return { idx: i, label: i === TODAY_IDX ? 'Today' : DOW[d.getDay()], num: d.getDate(), mon: MON[d.getMonth()] };
    }),
    [todayKey]
  );

  // The day the date control shows. LIVE has no day of its own, so it keeps
  // the last one picked and All goes back to it.
  const [day, setDay] = useState(TODAY_IDX);
  useEffect(() => { if (dateIdx >= 0) setDay(dateIdx); }, [dateIdx]);
  const [daysOpen, setDaysOpen] = useState(false);
  const pickDay = (idx: number) => {
    const i = Math.max(0, Math.min(DAY_SPAN * 2, idx));
    if (i !== dateIdx) select();
    setDateIdx(i);
  };

  // One underline under All / Live, sliding between them. The tabs size to
  // their text, so where each one sits is measured.
  const [tabs, setTabs] = useState<{ x: number; w: number }[]>([]);
  // The underline slides on a native-driven transform (translateX + scaleX of a
  // 1pt bar), not animated left/width. left/width cannot use the native driver,
  // so the old version ran on the JS thread — and the switch between All and Live
  // rebuilds the whole list on that same thread, so the underline juddered right
  // when it was most visible. On the UI thread it glides through the churn.
  const indX = useRef(new Animated.Value(0)).current;
  const indScaleX = useRef(new Animated.Value(1)).current;
  const tabIdx = dateIdx === -1 ? 1 : 0;
  useEffect(() => {
    const tb = tabs[tabIdx];
    if (!tb) return;
    const cfg = { speed: 20, bounciness: 3, useNativeDriver: true } as const;
    Animated.parallel([
      Animated.spring(indX, { toValue: tb.x, ...cfg }),
      Animated.spring(indScaleX, { toValue: Math.max(1, tb.w), ...cfg }),
    ]).start();
  }, [tabIdx, tabs[0]?.w, tabs[1]?.w]);

  // LIVE tab ticks itself so scores/minutes stay current without a pull. A tick
  // restarts the whole three-source stream, so it cannot be fast: at 1s the list
  // was re-merging (and re-rendering every visible row) continuously, which is
  // what made the tab feel stuck under a finger.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (dateIdx !== -1) return;
    const h = setInterval(() => setTick((n) => n + 1), 20_000);
    return () => clearInterval(h);
  }, [dateIdx]);

  // Back from the background. Every timer on this screen was suspended while the
  // app was away, so the minute on each live row is however old the phone's lock
  // screen is — and waiting for the next 20s tick to fix it is what made coming
  // back feel broken. This re-runs the feed and, through `resume` in `rowsKey`
  // below, restarts the score pulse so it polls at once instead of on its own
  // next beat. Any day is refreshed, not only LIVE: yesterday's finished scores
  // do not move, but today's rows are stale the same way.
  const [resume, setResume] = useState(0);
  useEffect(() => subscribeResume(() => {
    setResume((n) => n + 1);
    setTick((n) => n + 1);
  }), []);

  const slug = SPORT_SLUG[sport] || 'football';

  // Football → ESPN ∪ FotMob ∪ Flashscore (see data/day.ts). ESPN carries about
  // 140 matches a day, FotMob 410 and Flashscore 1080; unioned they come to
  // roughly 1160. Whichever source listed a row owns its detail screen and fills
  // its gaps from the other two.
  //
  // The three are streamed rather than awaited together: ESPN answers in a
  // fraction of the time Flashscore's megabyte-plus day feed takes, and the list
  // is on screen and scrollable from that first answer. Each further source
  // re-emits the union.
  const espnActive = USE_API && USE_ESPN_FOOTBALL && sport === 'football';
  const { data: feed, loading: feedLoading } = useStream<DayFeed>(
    espnActive
      ? (emit) => (dateIdx === -1 ? liveSectionsStream(new Date(), emit) : daySectionsStream(dateForIdx(dateIdx), emit))
      : null,
    [espnActive, dateIdx, tick]
  );

  // Every other sport (and football with the ESPN path switched off) still loads
  // in one shot — those feeds are a single request each.
  const { data: apiSections, loading: apiLoading, error } = useApi(async () => {
    if (!USE_API || espnActive) return null;

    // Football LIVE tab → sportdb /live (real scores + logos + league names).
    if (sport === 'football' && dateIdx === -1 && USE_SDB_LIVE) {
      const d = await sdbGet<any[]>(sdbEp.live());
      return sdbLiveSections(Array.isArray(d) ? d : []).slice(0, 25);
    }

    // Football day tabs → Apify scraped fixtures (real league names + odds).
    if (sport === 'football' && USE_APIFY_FOOTBALL) {
      if (dateIdx === -1) return [];
      const items = await apifyItems<any>();
      return apifySections(items).slice(0, 25);
    }

    // Football → free-api-live-football-data (has quota + real live minutes).
    if (sport === 'football' && USE_FB_FOOTBALL) {
      if (dateIdx === -1) {
        const d = await fbGet<any>(fbEp.live());
        return fbSections(d.response?.live || [], true);
      }
      const day = dateForIdx(dateIdx);
      const ymd = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
      const d = await fbGet<any>(fbEp.byDate(ymd));
      return fbSections(d.response?.matches || [], false).slice(0, 20);
    }

    // Other sports → sportapi7 (live feed / per-category by date).
    let events: any[] = [];
    if (dateIdx === -1) {
      const d = await apiGet<any>(ep.liveEvents(slug));
      events = d.events || [];
    } else {
      const day = dateForIdx(dateIdx);
      const cats = DATE_CATEGORIES[sport] || [];
      const results = await Promise.allSettled(cats.map((c) => apiGet<any>(ep.scheduledByCategory(c, day))));
      const ok = results.filter((r) => r.status === 'fulfilled');
      if (ok.length === 0) throw new Error('all categories failed');
      for (const r of ok) events.push(...(((r as PromiseFulfilledResult<any>).value.events) || []));
    }
    return sortSections(groupSections(events)).slice(0, 20);
  }, [sport, dateIdx, tick, espnActive]);

  // No made-up fixtures, ever. A feed that fails shows as a failure with a
  // retry, not as a page of sample matches with a note about API limits — the
  // old fallback, and the most "prototype" thing on the screen.
  const loading = espnActive ? feedLoading : apiLoading;

  // Pull to refresh: the same restart a return from the background does —
  // every feed again, and the score pulse re-armed. The spinner stays until
  // the feeds answer, or eight seconds, whichever is sooner.
  const [pulling, setPulling] = useState(false);
  const onPull = useCallback(() => {
    setPulling(true);
    setResume((n) => n + 1);
    setTick((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!pulling) return;
    if (!loading) { const h = setTimeout(() => setPulling(false), 400); return () => clearTimeout(h); }
    const cap = setTimeout(() => setPulling(false), 8000);
    return () => clearTimeout(cap);
  }, [pulling, loading]);
  const liveSource = espnActive ? feed?.sections ?? null : apiSections;
  const apiOk = !error && !!liveSource && (espnActive || liveSource.length > 0);
  const sections = apiOk ? liveSource! : [];
  const failed = USE_API && !loading && !apiOk && !!error;

  // The count under the date strip. It has to be
  // the real number of rows on screen, so it is counted rather than read off the
  // feed — only the "still arriving" hint comes from the feed.
  const total = useMemo(() => countMatches(sections as any), [sections]);
  const liveCount = useMemo(
    () => (sections as any[]).reduce((n, s) => n + s.matches.filter((m: any) => m.live).length, 0),
    [sections]
  );
  // Scores, kept current without rebuilding the list. The union above is far too
  // heavy to re-run on a few-second loop, so the rows stay where they are and
  // only their scorelines are polled off the two cheap day feeds — and a row
  // whose score just moved lights up the side that scored (data/livescores.ts).
  //
  // Only today and LIVE: a past or future day has nothing to update.
  const [patches, setPatches] = useState<Map<string, LiveScore>>(new Map());
  const pulsing = espnActive && (dateIdx === -1 || dateIdx === TODAY_IDX);
  // Restarted when the list itself changes shape, not on every score patch —
  // the watcher indexes the rows once and then only touches their scores.
  const rowsKey = `${dateIdx}|${(sections as any[]).length}|${total}|${resume}`;
  useEffect(() => {
    if (!pulsing || !total) { setPatches(new Map()); return; }
    return watchScores(sections as any, setPatches);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulsing, rowsKey]);

  // First visit: the tour over Home's own controls, once the list has landed so
  // nothing moves under the box. The Live tab shares this screen and has no
  // date strip, so it never starts it.
  const toured = useRef(false);
  useEffect(() => {
    if (liveOnly || loading || toured.current) return;
    toured.current = true;
    const h = setTimeout(() => void maybeStartTour(), 700);
    return () => clearTimeout(h);
  }, [liveOnly, loading]);
  // Only Home marks targets; the Live tab draws the same header.
  const mark = (key: string) => (liveOnly ? undefined : tourRef(key));

  const countText = total === 0
    ? (dateIdx === -1 ? 'No live matches' : dateIdx === TODAY_IDX ? 'No matches today' : 'No matches for this day')
    : `${total.toLocaleString()} ${total === 1 ? 'match' : 'matches'}`;
  const stillLoading = espnActive && !!feed && !feed.done;

  // SectionList wants { data } per section; the section object itself rides along
  // so the header can still draw the crest, name and country.
  // Native ad cards are spaced through the list as their own header-less
  // sections (see data/ads.ts for the caps that keep a flick from hitting two).
  const listSections = useMemo(
    () => {
      const base = (sections as any[]).map((s) => ({ ...s, data: s.matches }));
      const breaks = adSectionBreaks(base.length);
      if (!breaks.size) return base;
      const out: any[] = [];
      base.forEach((s, i) => {
        out.push(s);
        if (breaks.has(i)) out.push({ __ad: true, key: `ad-${i}`, data: [{ __adItem: true, key: `adrow-${i}` }] });
      });
      return out;
    },
    [sections]
  );

  const renderItem = useCallback(
    ({ item, index, section }: any) => {
      // A native ad card — its own full-width block, outside the row-group frame.
      if (item?.__adItem) return <AdFeedCard />;
      // The polled score wins over the one the union built the row with, and
      // carries the goal light with it. Rows nobody has patched keep their own
      // props, so their memo still holds.
      const p = item?.nav?.id ? patches.get(String(item.nav.id)) : undefined;
      return (
        <View style={[
          styles.rowWrap,
          index === 0 && styles.rowWrapFirst,
          index === section.data.length - 1 && styles.rowWrapLast,
        ]}>
          {/* No onPress here: the row navigates off its own nav, so it keeps the
              same props between renders and its memo actually holds. */}
          <MatchRow
            {...item}
            // The squad, from the section's own competition — a fixture list
            // knows the club names and nothing else about them, and half the
            // feeds spell the women's side exactly like the men's, leaving the
            // competition ("Liga F") as the only thing that says which this is
            // (data/tier.ts).
            homeTier={rowTier(item?.homeName, section?.name)}
            awayTier={rowTier(item?.awayName, section?.name)}
            {...(p ? { homeScore: p.homeScore, awayScore: p.awayScore, homeRedCards: p.homeRedCards, awayRedCards: p.awayRedCards, timeLabel: p.timeLabel, live: p.live, flash: p.flash } : null)}
            last={index === section.data.length - 1}
          />
        </View>
      );
    },
    [styles, patches]
  );

  // Whatever is on screen gets its detail loaded behind it, so opening a row is a
  // cache read rather than three providers resolved by name (data/prefetch.ts).
  // `replace` drops rows that have scrolled away: on a fast flick through a
  // thousand fixtures the queue would otherwise be a minute behind the thumb.
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 40, minimumViewTime: 300 }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: any[] }) => {
    prefetchMatches(viewableItems.map((v) => v?.item?.nav?.id), true);
  }).current;

  const renderSectionHeader = useCallback(
    ({ section }: any) => (
      section.__ad ? null :
      <Pressable style={styles.secHead} onPress={() => go(section.nav)} disabled={!section.nav || section.nav.type === 'none'}>
        <CompCrest size={24} radius={7} color={section.color} label={section.mono} logo={section.logo} />
        <View style={{ flex: 1 }}>
          <Text style={styles.secName}>{section.name}</Text>
          {/* The country line gets its flag. Confederation-wide competitions
              ("Europe", "World", "Africa") have no flag to draw and the row
              simply closes up around the text. */}
          <View style={styles.secCountryRow}>
            <CountryFlag country={section.country} />
            <Text style={styles.secCountry}>{section.country}</Text>
          </View>
        </View>
        {section.nav && section.nav.type !== 'none' ? <ChevronRight size={12} color={t.mute} /> : null}
      </Pressable>
    ),
    [styles, t.mute]
  );

  return (
    <View style={styles.root}>
      <LinearGradient colors={[t.headerA, t.headerB]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 14 }}>
        {/* The gap under the title belongs to the sport pills; with one sport
            they are not drawn, and the gap left alone sat above the dates. */}
        <View style={[styles.brandRow, SPORTS_SHOWN.length > 1 && { marginBottom: 16 }]}>
          <View style={{ flex: 1 }}><Wordmark size={26} /></View>
          <Pressable ref={mark('search')} style={styles.iconBtn} onPress={() => router.push('/search')} accessibilityRole="button" accessibilityLabel="Search">
            <SearchIcon size={16} color="#fff" strokeWidth={2} />
          </Pressable>
          {/* The bell opens the notification settings — it used to be a picture
              of a button that did nothing. */}
          <Pressable ref={mark('bell')} style={styles.iconBtn} onPress={() => router.push({ pathname: '/settings', params: { open: 'notifications' } })} accessibilityRole="button" accessibilityLabel="Notifications">
            <BellIcon size={15} color="#fff" />
          </Pressable>
        </View>
        {/* One sport is not a choice: with only football enabled the row is a
            single pill that does nothing, so it is not drawn at all. It comes
            back on its own as soon as a second sport is enabled
            (ENABLED_SPORTS in data/config.ts). */}
        {SPORTS_SHOWN.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {SPORTS_SHOWN.map((sp) => (
              <Pill key={sp.id} dark active={sport === sp.id} label={sp.label} onPress={() => setSport(sp.id)} />
            ))}
          </ScrollView>
        ) : null}
      </LinearGradient>

      {/* The filter row, laid out the way the big score apps do it: All and
          Live as tabs on the left, one day at a time on the right — arrows to
          step, the date itself to open the whole fortnight. A fifteen-pill
          scrolling strip was the most home-made thing on the screen. */}
      {liveOnly ? null : <View style={styles.filterRow}>
        <View style={styles.tabs}>
          {[{ key: 'all', label: 'All' }, { key: 'live', label: 'Live' }].map((tb, i) => {
            const on = tabIdx === i;
            return (
              <Pressable
                key={tb.key}
                ref={i === 1 ? mark('livePill') : undefined}
                onLayout={(e) => {
                  const { x, width } = e.nativeEvent.layout;
                  setTabs((p) => { const n = [...p]; n[i] = { x, w: width }; return n; });
                }}
                onPress={() => {
                  if (on) return;
                  select();
                  setDateIdx(i === 1 ? -1 : day);
                }}
                style={styles.tab}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                {i === 1 ? <PulseDot color={t.live} /> : null}
                <Text style={[styles.tabTxt, { color: on ? (i === 1 ? t.live : t.text) : t.mute }]}>{tb.label}</Text>
                {i === 1 && liveCount && dateIdx !== -1 && day === TODAY_IDX ? (
                  <View style={[styles.tabCount, { backgroundColor: rgba(t.live, 0.14) }]}>
                    <Text style={[styles.tabCountTxt, { color: t.live }]}>{liveCount}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
          <Animated.View
            pointerEvents="none"
            style={[styles.tabLine, { transform: [{ translateX: indX }, { scaleX: indScaleX }], backgroundColor: tabIdx === 1 ? t.live : t.accent }]}
          />
        </View>

        <View ref={mark('dates')} collapsable={false} style={[styles.dateCtl, { backgroundColor: t.surface, opacity: dateIdx === -1 ? 0.5 : 1 }]}>
          <Pressable
            onPress={() => pickDay((dateIdx === -1 ? day : dateIdx) - 1)}
            disabled={dateIdx !== -1 && dateIdx === 0}
            hitSlop={6}
            style={styles.dateArrow}
            accessibilityLabel="Previous day"
          >
            <ChevronLeft size={13} color={t.sub} strokeWidth={2.2} />
          </Pressable>
          <Pressable onPress={() => setDaysOpen(true)} style={styles.dateMid} accessibilityLabel="Choose a day">
            <MaterialCommunityIcons name="calendar-blank-outline" size={14} color={t.sub} />
            <Text style={[styles.dateTxt, { color: t.text }]} numberOfLines={1}>{dayName(day)}</Text>
          </Pressable>
          <Pressable
            onPress={() => pickDay((dateIdx === -1 ? day : dateIdx) + 1)}
            disabled={dateIdx === DAY_SPAN * 2}
            hitSlop={6}
            style={styles.dateArrow}
            accessibilityLabel="Next day"
          >
            <ChevronRight size={11} color={t.sub} strokeWidth={2.2} />
          </Pressable>
        </View>
      </View>}

      <BottomSheet visible={daysOpen} onClose={() => setDaysOpen(false)} maxHeightRatio={0.7}>
        <Text style={styles.sheetTitle}>Choose a day</Text>
        <ScrollView showsVerticalScrollIndicator={false}>
          {days.map((d) => {
            const on = dateIdx === d.idx;
            const off = d.idx - TODAY_IDX;
            const dd = dateForIdx(d.idx);
            return (
              <Pressable
                key={d.idx}
                onPress={() => { setDaysOpen(false); pickDay(d.idx); }}
                style={[styles.dayRow, { borderBottomColor: t.divider }]}
              >
                <View style={[styles.dayBadge, { backgroundColor: on ? t.accent : t.surface }]}>
                  <Text style={[styles.dayBadgeDow, { color: on ? t.onAccent : t.mute }]}>{DOW[dd.getDay()]}</Text>
                  <Text style={[styles.dayBadgeNum, { color: on ? t.onAccent : t.text }]}>{dd.getDate()}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.dayRowTxt, { color: on ? t.accent : t.text }]}>
                    {off === 0 ? 'Today' : off === 1 ? 'Tomorrow' : off === -1 ? 'Yesterday' : `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dd.getDay()]}`}
                  </Text>
                  <Text style={[styles.dayRowSub, { color: t.mute }]}>{`${dd.getDate()} ${MON[dd.getMonth()]} ${dd.getFullYear()}`}</Text>
                </View>
                {on ? <MaterialCommunityIcons name="check" size={20} color={t.accent} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </BottomSheet>

      {/* How much football is actually on. With three sources unioned this runs
          to four figures, and it is also where the feed says more is still
          coming — the list below is already scrollable while it does. */}
      <View style={styles.countBar}>
        <Text style={styles.countTxt}>
          {countText}
          {liveCount ? <Text style={styles.countLive}>{`  ·  ${liveCount} live`}</Text> : null}
        </Text>
        {stillLoading ? (
          <View style={styles.countMore} accessibilityLabel="Loading more matches">
            <ActivityIndicator size="small" color={t.mute} />
          </View>
        ) : null}
      </View>

      {/* Virtualised: a busy Saturday is well over a thousand rows across 250-odd
          competitions, and mounting them all at once is what made the screen
          stutter however fast the fetch was. */}
      <SectionList
        sections={listSections}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={t.mute} colors={[t.accent]} progressBackgroundColor={t.card} />}
        keyExtractor={(item: any, index) => (item?.key ? String(item.key) : item?.nav?.id ? String(item.nav.id) : `row-${index}`)}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        extraData={patches}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={onViewableItemsChanged}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.body, { paddingBottom: tabInset }]}
        initialNumToRender={14}
        maxToRenderPerBatch={12}
        updateCellsBatchingPeriod={50}
        windowSize={9}
        removeClippedSubviews
        ListEmptyComponent={
          loading
            // The shape of the day rather than a spinner. The rows land where
            // the grey bars already are, so the first paint does not jump.
            ? <SkeletonRows count={9} />
            : failed
              ? (
                <View style={styles.state}>
                  <MaterialCommunityIcons name="wifi-off" size={34} color={t.mute} />
                  <Text style={styles.stateTitle}>Couldn't load matches</Text>
                  <Text style={styles.stateSub}>Check your connection and try again.</Text>
                  <Pressable onPress={onPull} style={[styles.retry, { backgroundColor: t.accent }]}>
                    <Text style={[styles.retryTxt, { color: t.onAccent }]}>Try again</Text>
                  </Pressable>
                </View>
              )
              : (
                <View style={styles.state}>
                  <MaterialCommunityIcons name={dateIdx === -1 ? 'broadcast-off' : 'calendar-blank-outline'} size={34} color={t.mute} />
                  <Text style={styles.stateTitle}>{dateIdx === -1 ? 'No live matches' : 'No matches'}</Text>
                  <Text style={styles.stateSub}>{dateIdx === -1 ? 'Matches in play will appear here.' : 'Nothing is scheduled for this day.'}</Text>
                </View>
              )
        }
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  filterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, backgroundColor: t.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.cardBorder, zIndex: 2, ...t.shadow1 },
  tabs: { flexDirection: 'row', alignSelf: 'stretch', gap: 22 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 48 },
  tabTxt: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: 0.2 },
  tabCount: { minWidth: 20, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  tabCountTxt: { fontSize: 11, fontFamily: fonts.bold, fontVariant: ['tabular-nums'] },
  // 1pt bar anchored at the left; translateX positions it and scaleX stretches
  // it to the active tab's width, both on the native driver. transformOrigin left
  // so the scale grows rightward from the bar's left edge, not from its centre.
  tabLine: { position: 'absolute', bottom: 0, left: 0, width: 1, height: 3, transformOrigin: 'left' },
  dateCtl: { flexDirection: 'row', alignItems: 'center', height: 34, borderRadius: 10 },
  dateArrow: { width: 30, height: 34, alignItems: 'center', justifyContent: 'center' },
  dateMid: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 4, minWidth: 92, justifyContent: 'center' },
  dateTxt: { fontSize: 14, fontFamily: fonts.semibold },
  sheetTitle: { fontFamily: fonts.bold, fontSize: 18, color: t.text, letterSpacing: -0.3, marginBottom: 6 },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  dayBadge: { width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  dayBadgeDow: { fontSize: 10, fontFamily: fonts.semibold, letterSpacing: 0.5, textTransform: 'uppercase' },
  dayBadgeNum: { fontSize: 16, fontFamily: fonts.bold, fontVariant: ['tabular-nums'], includeFontPadding: false },
  dayRowTxt: { fontSize: 15, fontFamily: fonts.semibold },
  dayRowSub: { fontSize: 12, fontFamily: fonts.regular, marginTop: 1 },
  body: { padding: 14, paddingBottom: 24 },
  // The Card that used to wrap each section's rows is gone — SectionList renders
  // rows as siblings, so the card's background, border and rounded ends are
  // rebuilt per row and closed off on the first and last of each section.
  rowWrap: { backgroundColor: t.card, borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: t.cardBorder },
  rowWrapFirst: { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: 12, borderTopRightRadius: 12, overflow: 'hidden' },
  rowWrapLast: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, marginBottom: 16, overflow: 'hidden' },
  countBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 2 },
  countTxt: { flex: 1, fontSize: 13, color: t.mute, fontFamily: fonts.medium },
  countLive: { color: t.live },
  countMore: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  state: { alignItems: 'center', paddingVertical: 56, paddingHorizontal: 32, gap: 6 },
  stateTitle: { color: t.text, fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  stateSub: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
  retry: { marginTop: 14, paddingHorizontal: 22, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  retryTxt: { fontSize: 14, fontFamily: fonts.semibold },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 8 },
  secName: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  secCountryRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  secCountry: { fontSize: 11, color: t.mute, letterSpacing: 0.6, textTransform: 'uppercase', fontFamily: fonts.medium },
});
