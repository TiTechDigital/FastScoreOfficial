import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, SectionList, ActivityIndicator, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Bolt from '../../components/Bolt';
import MatchRow from '../../components/MatchRow';
import { Pill, CompCrest, CountryFlag, go } from '../../components/ui';
import { SearchIcon, BellIcon, ChevronRight } from '../../components/icons';
import { useStore, useTheme } from '../../store';
import { SPORTS } from '../../data/model';
import { homeSectionsFor } from '../../data/logic';
import { USE_API, USE_ESPN_FOOTBALL, USE_FB_FOOTBALL, USE_APIFY_FOOTBALL, USE_SDB_LIVE, SPORT_SLUG, DATE_CATEGORIES } from '../../data/config';
import { apiGet, ep, fbGet, fbEp, apifyItems, sdbGet, sdbEp } from '../../data/api';
import { groupSections, sortSections, fbSections, apifySections, sdbLiveSections } from '../../data/adapt';
import { daySectionsStream, liveSectionsStream, countMatches, type DayFeed } from '../../data/day';
import { watchScores, type LiveScore } from '../../data/livescores';
import { useApi, useStream } from '../../data/useApi';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';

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

export default function Home() {
  const insets = useSafeAreaInsets();
  const { sport, setSport } = useStore();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [dateIdx, setDateIdx] = useState(TODAY_IDX);

  // Rebuilt once a day so a session left open overnight does not label the wrong
  // pill 'Today'. Keyed on the date so the labels are stable within a day.
  const todayKey = new Date().toDateString();
  const days = useMemo(
    () => Array.from({ length: DAY_SPAN * 2 + 1 }, (_, i) => {
      const d = dateForIdx(i);
      // Every pill carries its date on the second line, Today included — the
      // word alone left it the only pill that didn't say which day it was.
      return { idx: i, label: i === TODAY_IDX ? 'Today' : DOW[d.getDay()], sub: `${d.getDate()} ${MON[d.getMonth()]}` };
    }),
    [todayKey]
  );

  // Centre the strip on Today on first layout — with 15 pills it would otherwise
  // open scrolled to the earliest past day.
  const stripRef = useRef<ScrollView>(null);
  const centred = useRef(false);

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

  // Fall back to the synthetic engine on error or empty API result. ESPN is
  // authoritative for football: an empty result there means "no matches", not
  // "API failed", so we must not paper over it with sample data.
  const synthetic = homeSectionsFor(sport, dateIdx, dateIdx === TODAY_IDX);
  const loading = espnActive ? feedLoading : apiLoading;
  const liveSource = espnActive ? feed?.sections ?? null : apiSections;
  const apiOk = !error && !!liveSource && (espnActive || liveSource.length > 0);
  const sections = apiOk ? liveSource! : synthetic;
  const usingApi = apiOk;

  // The count under the date strip. On the synthetic fallback it still has to be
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
  const rowsKey = `${dateIdx}|${(sections as any[]).length}|${total}`;
  useEffect(() => {
    if (!pulsing || !total) { setPatches(new Map()); return; }
    return watchScores(sections as any, setPatches);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulsing, rowsKey]);

  const countLabel = dateIdx === -1 ? 'Live' : dateIdx === TODAY_IDX ? 'Today' : 'This day';
  const countText = total === 0
    ? (dateIdx === -1 ? 'No live matches' : dateIdx === TODAY_IDX ? 'No matches today' : 'No matches for this day')
    : `${countLabel} · ${total.toLocaleString()} ${total === 1 ? 'match' : 'matches'}`;
  const stillLoading = espnActive && !!feed && !feed.done;

  // SectionList wants { data } per section; the section object itself rides along
  // so the header can still draw the crest, name and country.
  const listSections = useMemo(
    () => (sections as any[]).map((s) => ({ ...s, data: s.matches })),
    [sections]
  );

  const renderItem = useCallback(
    ({ item, index, section }: any) => {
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
            {...(p ? { homeScore: p.homeScore, awayScore: p.awayScore, homeRedCards: p.homeRedCards, awayRedCards: p.awayRedCards, timeLabel: p.timeLabel, live: p.live, flash: p.flash } : null)}
            last={index === section.data.length - 1}
          />
        </View>
      );
    },
    [styles, patches]
  );

  const renderSectionHeader = useCallback(
    ({ section }: any) => (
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
        <View style={styles.brandRow}>
          <Bolt size={20} color={t.accent2} />
          <Text style={styles.brand}>Fast Score</Text>
          <Pressable style={styles.iconBtn} onPress={() => router.push('/search')}>
            <SearchIcon size={16} color="#fff" strokeWidth={2} />
          </Pressable>
          <View style={styles.iconBtn}>
            <BellIcon size={15} color="#fff" />
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {SPORTS.map((sp) => (
            <Pill key={sp.id} dark active={sport === sp.id} label={sp.label} onPress={() => setSport(sp.id)} />
          ))}
        </ScrollView>
      </LinearGradient>

      <View style={styles.dateStrip}>
        <ScrollView ref={stripRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, alignItems: 'center' }}>
          <Pressable onPress={() => setDateIdx(-1)} style={[styles.datePill, dateIdx === -1 ? { backgroundColor: t.live } : styles.datePillOff]}>
            <Text style={[styles.datePillTxt, { color: dateIdx === -1 ? '#fff' : t.sub }]}>LIVE</Text>
          </Pressable>
          {days.map((d) => {
            const on = dateIdx === d.idx;
            return (
              <Pressable
                key={d.idx}
                onPress={() => setDateIdx(d.idx)}
                onLayout={(e) => {
                  if (d.idx !== TODAY_IDX || centred.current) return;
                  centred.current = true;
                  stripRef.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 96), animated: false });
                }}
                style={[styles.datePill, on ? { backgroundColor: t.accent } : styles.datePillOff]}
              >
                <Text style={[styles.datePillTxt, { color: on ? t.onAccent : t.sub }]}>{d.label}</Text>
                <Text style={[styles.datePillSub, { color: on ? t.onAccent : t.mute }]}>{d.sub}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* How much football is actually on. With three sources unioned this runs
          to four figures, and it is also where the feed says more is still
          coming — the list below is already scrollable while it does. */}
      <View style={styles.countBar}>
        <Text style={styles.countTxt}>
          {countText}
          {liveCount ? <Text style={styles.countLive}>{`  ·  ${liveCount} live`}</Text> : null}
        </Text>
        {stillLoading ? (
          <View style={styles.countMore}>
            <ActivityIndicator size="small" color={t.mute} />
            <Text style={styles.countMoreTxt}>loading more</Text>
          </View>
        ) : null}
      </View>

      {/* Virtualised: a busy Saturday is well over a thousand rows across 250-odd
          competitions, and mounting them all at once is what made the screen
          stutter however fast the fetch was. */}
      <SectionList
        sections={listSections}
        keyExtractor={(item: any, index) => (item?.nav?.id ? String(item.nav.id) : `row-${index}`)}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        extraData={patches}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.body}
        initialNumToRender={14}
        maxToRenderPerBatch={12}
        updateCellsBatchingPeriod={50}
        windowSize={9}
        removeClippedSubviews
        ListHeaderComponent={
          USE_API && !loading && !usingApi ? (
            <View style={styles.banner}>
              <Text style={styles.bannerTxt}>Live data unavailable (API limit) — showing sample matches.</Text>
            </View>
          ) : null
        }
        ListEmptyComponent={
          loading
            ? <ActivityIndicator color={t.accent} style={{ paddingVertical: 40 }} />
            : <Text style={styles.empty}>No matches {dateIdx === -1 ? 'live right now' : 'scheduled for this day'}.</Text>
        }
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 },
  brand: { flex: 1, color: '#fff', fontFamily: fonts.condBold, fontSize: 24, letterSpacing: 0.5, textTransform: 'uppercase' },
  iconBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  dateStrip: { paddingVertical: 12, backgroundColor: t.card, borderBottomWidth: 1, borderBottomColor: t.cardBorder },
  datePill: { paddingVertical: 7, paddingHorizontal: 13, borderRadius: 20, alignItems: 'center', minWidth: 56 },
  datePillOff: { backgroundColor: t.card, borderWidth: 1, borderColor: t.cardBorder },
  datePillTxt: { fontSize: 13, fontFamily: fonts.semibold },
  datePillSub: { fontSize: 9.5, fontFamily: fonts.medium, letterSpacing: 0.4, textTransform: 'uppercase', marginTop: -1 },
  body: { padding: 14, paddingBottom: 24 },
  // The Card that used to wrap each section's rows is gone — SectionList renders
  // rows as siblings, so the card's background, border and rounded ends are
  // rebuilt per row and closed off on the first and last of each section.
  rowWrap: { backgroundColor: t.card, borderLeftWidth: 1, borderRightWidth: 1, borderColor: t.cardBorder },
  rowWrapFirst: { borderTopWidth: 1, borderTopLeftRadius: 14, borderTopRightRadius: 14 },
  rowWrapLast: { borderBottomWidth: 1, borderBottomLeftRadius: 14, borderBottomRightRadius: 14, marginBottom: 16 },
  countBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 2 },
  countTxt: { flex: 1, fontSize: 11.5, color: t.mute, fontFamily: fonts.semibold, letterSpacing: 0.5, textTransform: 'uppercase' },
  countLive: { color: t.live },
  countMore: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  countMoreTxt: { fontSize: 10.5, color: t.mute, fontFamily: fonts.regular },
  empty: { textAlign: 'center', color: t.mute, fontSize: 13, paddingVertical: 40, fontFamily: fonts.regular },
  banner: { backgroundColor: t.accentSoft, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 4 },
  bannerTxt: { color: t.accent, fontSize: 11.5, fontFamily: fonts.medium, textAlign: 'center' },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 8 },
  secName: { fontSize: 13, fontFamily: fonts.semibold, color: t.text },
  secCountryRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  secCountry: { fontSize: 10.5, color: t.mute, letterSpacing: 0.6, textTransform: 'uppercase', fontFamily: fonts.medium },
});
