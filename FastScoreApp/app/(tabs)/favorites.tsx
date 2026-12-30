// Favourites: the two things that turn notifications on, in one place.
//
// Following a team (data/follows.ts) picks up every fixture it plays on its own,
// and starring a match (data/starred.ts) picks up that one. Both end up in the
// same watched set, so this screen is the set drawn back out — the teams, and
// the matches they resolve to today with their live scores on them.
//
// Teams are searched off the day's union rather than a directory: see
// data/teamfeed.ts for why. It means the search only finds clubs that are
// playing within a day either side of today, which is also the only window in
// which following one does anything.

import { useEffect, useMemo, useState, useRef } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, Platform } from 'react-native';
import Pressable from '../../components/Pressable';
import { router, useScrollToTop } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { toggle as hapticToggle } from '../../data/haptics';
import TabHeader from '../../components/TabHeader';
import MatchRow from '../../components/MatchRow';
import TeamLogo from '../../components/TeamLogo';
import { Card, SectionLabel, go, Separator } from '../../components/ui';
import { Star, SearchIcon } from '../../components/icons';
import { useTheme } from '../../store';
import { fonts } from '../../theme';
import { colorFor, mono } from '../../data/espn';
import { tierLabel, displayTeamName, type Tier } from '../../data/tier';
import { crestFor } from '../../data/day';
import { teamNavForName } from '../../data/team';
import { followKey, isFollowed, toggleFollow, useFollowedTeams } from '../../data/follows';
import { toggleStar, useStarredEntries } from '../../data/starred';
import { searchFeedTeams, rowsForTeams, rowsById, crestForTeam, type FeedRow } from '../../data/teamfeed';
import { searchClubs, type ClubHit } from '../../data/team';
import { scoreOf, statusOf, subscribe, subscribeStatus } from '../../data/goals';
import type { Theme } from '../../theme/theme';
import { useTabBarInset } from './_layout';
import SkeletonRows from '../../components/SkeletonRows';

// The union this screen reads is filled by data/warm.ts on its own schedule, and
// on a cold start it is empty for the first second or two. Re-reading it on a
// slow tick is what makes the lists appear without this screen starting a fetch
// of its own.
const REREAD_MS = 8_000;

const kickoffOf = (r: FeedRow) => Date.parse((r as any).kickoff) || 0;
const idOf = (r: FeedRow) => String((r as any).nav?.id || '');

export default function Favorites() {
  const tabInset = useTabBarInset();
  // A second tap on the tab you are on goes back to the top.
  const listRef = useRef<any>(null);
  useScrollToTop(listRef);
  const th = useTheme();
  const styles = useMemo(() => makeStyles(th), [th]);

  const followed = useFollowedTeams();
  const starred = useStarredEntries();

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const h = setInterval(() => setTick((n) => n + 1), REREAD_MS);
    return () => clearInterval(h);
  }, []);

  // The scores on these rows come off the shared board (data/goals.ts), which
  // data/starwatch.ts is already polling every four seconds for exactly this set
  // of matches. Nothing here fetches anything.
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const bump = () => setBeat((n) => n + 1);
    const a = subscribe(bump);
    const b = subscribeStatus(bump);
    return () => { a(); b(); };
  }, []);

  const [query, setQuery] = useState('');
  const q = query.trim();
  // The union answers the instant a key is pressed and knows only the clubs
  // playing within a day of today; the directory then fills in every club that
  // is not (data/team.ts). Following a club is mostly done *before* it plays, so
  // the day's list on its own was never the whole answer.
  const feedHits = useMemo(() => (q.length >= 2 ? searchFeedTeams(q) : []), [q, tick]);
  const [wideHits, setWideHits] = useState<ClubHit[]>([]);
  const [wideLooking, setWideLooking] = useState(false);
  useEffect(() => {
    setWideHits([]);
    setWideLooking(q.length >= 2);
    if (q.length < 2) return;
    let on = true;
    // Typing is a stream of queries, so the network one is debounced and its
    // answer is dropped if the query moved on while it was in flight.
    const h = setTimeout(() => {
      searchClubs(q).then((rows) => { if (on) setWideHits(rows); }).catch(() => {}).finally(() => { if (on) setWideLooking(false); });
    }, 300);
    return () => { on = false; clearTimeout(h); };
  }, [q]);
  const hits: ClubHit[] = wideHits.length ? wideHits : feedHits;

  // Followed clubs, each qualified by the country it was followed from — the
  // name alone is not one club ("FC Barcelona" and "Barcelona SC" normalise to
  // the same thing), which is what used to put Ecuador's league on this page.
  const refs = useMemo(() => followed.map((f) => ({ name: f.name, country: f.country, tier: f.tier })), [followed]);
  const starIds = useMemo(() => new Set(starred.map(([id]) => id)), [starred]);

  // A followed team's fixtures plus every starred match, deduped — a starred
  // match between two followed teams is one row, not three.
  const rows = useMemo(() => {
    const by = new Map<string, FeedRow>();
    for (const r of rowsForTeams(refs)) { const id = idOf(r); if (id) by.set(id, r); }
    for (const [id, r] of rowsById(starIds)) by.set(id, r);
    return [...by.values()].sort((a, b) => kickoffOf(a) - kickoffOf(b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs, starIds, tick]);

  // A match starred on another day is not in any cached union, so there is no
  // row to draw. It is still starred and still being polled, so it is shown from
  // what the star itself remembers rather than dropped.
  const orphans = useMemo(() => {
    const drawn = new Set(rows.map(idOf));
    return starred.filter(([id]) => !drawn.has(id));
  }, [rows, starred]);

  // Rows with the board's reading applied. Whatever the board has beats what the
  // union was built with — it is seconds old, the union can be twenty. Rebuilt on
  // `beat` so a goal that lands while this screen is open reaches it.
  const drawn = useMemo(
    () => rows.map((r) => ({ row: r, id: idOf(r), score: scoreOf(idOf(r)), status: statusOf(idOf(r)) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, beat]
  );

  // Followed clubs, split by squad. A club's men's side, its women's side and
  // its youth sides are separate clubs that happen to share a name, so a single
  // list of them read as one club listed four times. Each group gets its own
  // heading instead, in the order they were most likely followed in.
  const groups = useMemo(() => {
    const order: Tier[] = ['senior', 'women', 'youth', 'reserve'];
    const label: Record<Tier, string> = {
      senior: 'Teams', women: "Women's teams", youth: 'Youth teams', reserve: 'Reserve teams',
    };
    return order
      .map((tier) => ({ tier, label: label[tier], teams: followed.filter((f) => (f.tier || 'senior') === tier) }))
      .filter((g) => g.teams.length);
  }, [followed]);

  const empty = !followed.length && !starred.length;

  return (
    <View style={styles.root}>
      <TabHeader title="Favourites">
        <View style={styles.searchBox}>
          <SearchIcon size={15} color="rgba(255,255,255,0.7)" strokeWidth={2} />
          <TextInput
            clearButtonMode="while-editing"
            returnKeyType="search"
            enablesReturnKeyAutomatically
            selectionColor={th.accent}
            value={query}
            onChangeText={setQuery}
            placeholder="Follow a team"
            placeholderTextColor="rgba(255,255,255,0.6)"
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as any)]}
          />
        </View>
      </TabHeader>

      <ScrollView ref={listRef} scrollIndicatorInsets={{ bottom: tabInset }} contentContainerStyle={[styles.body, { paddingBottom: tabInset }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {q.length >= 2 ? (
          <View>
            <SectionLabel style={{ marginBottom: 8 }}>Results</SectionLabel>
            <Card style={{ overflow: 'hidden' }}>
              {hits.length === 0 ? (
                wideLooking
                  ? <View style={{ padding: 6 }}><SkeletonRows count={3} /></View>
                  : <Text style={styles.note}>{`No teams found for "${q}"`}</Text>
              ) : hits.map((h, i) => {
                const on = isFollowed(h.name, h.country, h.tier);
                return (
                  <Pressable
                    key={h.key}
                    style={styles.row}
                    onPress={() => { hapticToggle(!on); toggleFollow(h.name, h.crest, h.country, h.tier); }}
                  >
                    <TeamLogo source={h.crest ? { uri: h.crest } : undefined} name={h.name} color={colorFor(h.name)} label={h.name.slice(0, 3).toUpperCase()} size={28} fontSize={9} />
                    {/* The country is the difference between two clubs with one
                        name, so it is on the row rather than left to be guessed. */}
                    <View style={{ flex: 1 }}>
                      <View style={styles.nameRow}>
                        <Text style={styles.name} numberOfLines={1}>{displayTeamName(h.name, h.tier)}</Text>
                        {/* Every squad of a club is listed, so each one has to
                            say which it is (data/tier.ts) — half the feeds spell
                            the women's side exactly like the men's, and the rest
                            mark it with a "W" that is easy to read past. */}
                        {h.tier !== 'senior' ? (
                          <View style={styles.tag}><Text style={styles.tagTxt}>{tierLabel(h.tier, h.name)}</Text></View>
                        ) : null}
                      </View>
                      {h.country ? <Text style={styles.sub}>{h.country}</Text> : null}
                    </View>
                    <Star size={19} color={on ? th.amber : th.mute} fill={on ? th.amber : 'none'} strokeWidth={1.8} />
                    {i < hits.length - 1 ? <Separator inset={55} /> : null}
                  </Pressable>
                );
              })}
            </Card>
          </View>
        ) : null}

        {empty ? (
          <View style={styles.state}>
            <MaterialCommunityIcons name="star-outline" size={40} color={th.mute} />
            <Text style={styles.stateTitle}>No favourites yet</Text>
            <Text style={styles.stateSub}>Follow teams to get their kick-offs, goals and final scores. Star any match on Home to follow just that one.</Text>
            <Pressable onPress={() => router.push('/follow')} style={[styles.cta, { backgroundColor: th.accent }]}>
              <Text style={[styles.ctaTxt, { color: th.onAccent }]}>Choose teams</Text>
            </Pressable>
          </View>
        ) : null}

        {drawn.length ? (
          <View>
            <SectionLabel style={{ marginBottom: 8 }}>Matches</SectionLabel>
            <View style={styles.matchCard}>
              {drawn.map(({ row, id, score, status }, i) => (
                <MatchRow
                  key={id || `row-${i}`}
                  {...(row as any)}
                  {...(score ? { homeScore: score.home, awayScore: score.away, homeRedCards: score.homeRedCards, awayRedCards: score.awayRedCards } : null)}
                  {...(status ? { live: status.live, timeLabel: status.label || (row as any).timeLabel } : null)}
                  last={i === drawn.length - 1}
                />
              ))}
            </View>
          </View>
        ) : null}

        {groups.map((group, gi) => (
          <View key={group.tier}>
            <SectionLabel style={{ marginBottom: 8 }}>{group.label}</SectionLabel>
            <Card style={{ overflow: 'hidden' }}>
              {group.teams.map((f, i) => {
                const key = followKey(f.name, f.country, f.tier);
                const crest = f.crest || crestForTeam(f.name, f.country, f.tier);
                // The row opens the club; only the star toggles the follow.
                return (
                  <Pressable
                    key={key}
                    style={styles.row}
                    onPress={() => go(teamNavForName(f.name, f.tier, f.country))}
                  >
                    <TeamLogo source={crest ? { uri: crest } : undefined} name={f.name} color={colorFor(f.name)} label={f.name.slice(0, 3).toUpperCase()} size={30} fontSize={9} />
                    <View style={{ flex: 1 }}>
                      <View style={styles.nameRow}>
                        <Text style={styles.name} numberOfLines={1}>{displayTeamName(f.name, group.tier)}</Text>
                        {/* The heading says which squad these are, but the feeds
                            spell half of them identically to the men's side, so
                            the row says it too. */}
                        {group.tier !== 'senior' ? (
                          <View style={styles.tag}><Text style={styles.tagTxt}>{tierLabel(group.tier, f.name)}</Text></View>
                        ) : null}
                      </View>
                      {f.country ? <Text style={styles.sub}>{f.country}</Text> : null}
                    </View>
                    <Pressable onPress={() => { hapticToggle(false); toggleFollow(f.name, f.crest, f.country, f.tier); }} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Unfollow ${f.name}`}>
                      <Star size={20} color={th.amber} fill={th.amber} strokeWidth={1.8} />
                    </Pressable>
                    {i < group.teams.length - 1 ? <Separator inset={55} /> : null}
                  </Pressable>
                );
              })}
            </Card>
          </View>
        ))}

        {orphans.length ? (
          <View>
            <SectionLabel style={{ marginBottom: 8 }}>Starred matches</SectionLabel>
            <Card style={{ overflow: 'hidden' }}>
              {orphans.map(([id, m], i) => {
                const s = scoreOf(id);
                return (
                  // The row opens the match, and its star unstars it — the same
                  // two things a feed row does. Without the star this section
                  // could only be left, never emptied: a match starred on
                  // another day has no feed row anywhere to unstar it from, so
                  // it sat here until the 36-hour cutoff swept it.
                  <Pressable
                    key={id}
                    style={styles.row}
                    onPress={() => go({ type: 'match', id })}
                  >
                    {/* A match starred on another day is not in any cached union,
                        so there is no feed row behind it — only what the star
                        itself kept. It still gets its crests: the one saved with
                        the star, then the badge this app has seen for the club
                        anywhere else (data/day.ts), and failing both, the name is
                        handed to TeamLogo so the directories can resolve one
                        (data/crest.ts). */}
                    <View style={{ flex: 1, gap: 6 }}>
                      <View style={styles.orphanTeam}>
                        <TeamLogo
                          source={orphanCrest(m.homeLogo, m.home) ? { uri: orphanCrest(m.homeLogo, m.home) } : undefined}
                          name={m.home}
                          color={colorFor(m.home)}
                          label={mono(m.home)}
                          size={18}
                          fontSize={7}
                        />
                        <Text style={styles.name}>{m.home}</Text>
                      </View>
                      <View style={styles.orphanTeam}>
                        <TeamLogo
                          source={orphanCrest(m.awayLogo, m.away) ? { uri: orphanCrest(m.awayLogo, m.away) } : undefined}
                          name={m.away}
                          color={colorFor(m.away)}
                          label={mono(m.away)}
                          size={18}
                          fontSize={7}
                        />
                        <Text style={styles.name}>{m.away}</Text>
                      </View>
                    </View>
                    <Text style={styles.orphanScore}>{s ? `${s.home} - ${s.away}` : '–'}</Text>
                    <Pressable
                      onPress={() => toggleStar(id, m.home, m.away, { home: m.homeLogo, away: m.awayLogo })}
                      hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}
                    >
                      <Star size={19} color={th.amber} fill={th.amber} strokeWidth={1.8} />
                    </Pressable>
                    {i < orphans.length - 1 ? <Separator inset={55} /> : null}
                  </Pressable>
                );
              })}
            </Card>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

// The crest a starred match kept, or the one this app has seen for that club on
// any other fixture, on any day, in any session.
const orphanCrest = (saved: string | undefined, name: string): string | undefined =>
  saved || crestFor(name);

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  searchBox: { marginTop: 12, backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 44 },
  input: { flex: 1, color: '#fff', fontSize: 14, fontFamily: fonts.regular, padding: 0 },
  body: { padding: 14, paddingBottom: 24, gap: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 12, paddingHorizontal: 14, minHeight: 56 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  tag: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 5, backgroundColor: t.surface },
  tagTxt: { fontSize: 10, fontFamily: fonts.bold, color: t.sub },
  sub: { fontSize: 11, fontFamily: fonts.regular, color: t.mute, marginTop: 1 },
  orphanTeam: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  state: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 28, gap: 6 },
  stateTitle: { color: t.text, fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  stateSub: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center', lineHeight: 19 },
  cta: { marginTop: 14, paddingHorizontal: 22, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  ctaTxt: { fontSize: 14, fontFamily: fonts.semibold },
  note: { fontSize: 13, color: t.mute, fontFamily: fonts.regular, paddingHorizontal: 14, paddingVertical: 10, lineHeight: 16 },
  matchCard: { backgroundColor: t.card, borderRadius: 12, overflow: 'hidden' },
  orphanScore: { fontFamily: fonts.rowBold, fontSize: 14, lineHeight: 17, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
});
