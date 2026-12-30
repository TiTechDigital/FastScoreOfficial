import { useState, useMemo, useEffect, useRef } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, Platform } from 'react-native';
import { useScrollToTop } from 'expo-router';
import { Image } from 'expo-image';
import Pressable from '../../components/Pressable';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import SkeletonRows from '../../components/SkeletonRows';
import { useRecent, rememberRecent, clearRecent, type RecentItem } from '../../data/recent';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, SectionLabel, CompCrest, go, Separator } from '../../components/ui';
import { SearchIcon, ChevronRight } from '../../components/icons';
import TeamLogo from '../../components/TeamLogo';
import { famousTeams } from '../../data/famous';
import { teamNavForName } from '../../data/team';
import { searchPlayers, type PlayerHit } from '../../data/player';
import { searchTeams, teamNavForId, type TeamHit } from '../../data/team';
import { searchLeagues, leagueNavForId, type LeagueHit } from '../../data/league';
import { colorFor, mono } from '../../data/espn';
import { rowTier, tierLabel, displayTeamName } from '../../data/tier';
import { fonts } from '../../theme';
import { useTheme } from '../../store';
import type { Theme } from '../../theme/theme';
import { useTabBarInset } from './_layout';

// How many clubs the empty state offers, and how long it keeps asking the feed
// for them. The union is fetched at launch (data/warm.ts) but the search tab can
// be opened before it lands, so this retries rather than drawing an empty card.
const POPULAR_COUNT = 8;
const POPULAR_RETRY_MS = 1_500;
const POPULAR_GIVE_UP_MS = 15_000;

export default function Search() {
  const insets = useSafeAreaInsets();
  const tabInset = useTabBarInset();
  // A second tap on the tab you are on goes back to the top.
  const listRef = useRef<any>(null);
  useScrollToTop(listRef);
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [query, setQuery] = useState('');
  // What was opened from here before, newest first (data/recent.ts).
  const recent = useRecent();
  const open = (item: RecentItem) => { rememberRecent(item); go(item.nav); };
  const q = query.trim().toLowerCase();

  // Players are searched for real, against the two directories that index them
  // (data/player.ts). Typing is a stream of queries, so it is debounced and every
  // answer is checked against the query it was asked for — without that, a slow
  // "sa" landing after a fast "saka" would put Saka's results under the wrong
  // word.
  // Clubs playing today, in competition-importance order — the real version of
  // what used to be four hardcoded ids pointing at synthetic pages.
  const [popular, setPopular] = useState(() => famousTeams(POPULAR_COUNT));
  useEffect(() => {
    if (popular.length) return;
    let on = true;
    const started = Date.now();
    const tick = () => {
      if (!on) return;
      const rows = famousTeams(POPULAR_COUNT);
      if (rows.length) { setPopular(rows); return; }
      if (Date.now() - started < POPULAR_GIVE_UP_MS) setTimeout(tick, POPULAR_RETRY_MS);
    };
    const h = setTimeout(tick, POPULAR_RETRY_MS);
    return () => { on = false; clearTimeout(h); };
  }, [popular.length]);

  const [players, setPlayers] = useState<PlayerHit[]>([]);
  const [teams, setTeams] = useState<TeamHit[]>([]);
  const [leagues, setLeagues] = useState<LeagueHit[]>([]);
  const [looking, setLooking] = useState(false);
  const [down, setDown] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) { setPlayers([]); setTeams([]); setLeagues([]); setLooking(false); setDown(false); return; }
    let on = true;
    setLooking(true);
    const h = setTimeout(() => {
      // Both directories, one debounce. They come back independently so the
      // clubs can draw while the players are still resolving.
      searchTeams(term).then((hits) => { if (on) { setTeams(hits); setDown(false); } }).catch(() => { if (on) { setTeams([]); setDown(true); } });
      searchLeagues(term).then((hits) => { if (on) setLeagues(hits); }).catch(() => { if (on) setLeagues([]); });
      searchPlayers(term)
        .then((hits) => { if (on) { setPlayers(hits); setLooking(false); } })
        .catch(() => { if (on) { setPlayers([]); setLooking(false); } });
    }, 300);
    return () => { on = false; clearTimeout(h); };
  }, [query, retry]);

  return (
    <View style={styles.root}>
      <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 14, backgroundColor: t.header }}>
        <View style={styles.searchBox}>
          <SearchIcon size={15} color="rgba(255,255,255,0.7)" strokeWidth={2} />
          <TextInput
            clearButtonMode="while-editing"
            returnKeyType="search"
            enablesReturnKeyAutomatically
            selectionColor={t.accent}
            value={query}
            onChangeText={setQuery}
            placeholder="Search teams, leagues, players"
            placeholderTextColor="rgba(255,255,255,0.6)"
            autoCapitalize="none"
            autoCorrect={false}
            // The browser build draws its own focus box inside ours.
            style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as any)]}
          />
        </View>
      </View>

      <ScrollView ref={listRef} scrollIndicatorInsets={{ bottom: tabInset }} contentContainerStyle={[styles.body, { paddingBottom: tabInset }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {q.length < 2 ? (
          <>
            {recent.length ? (
              <>
                <View style={styles.recentHead}>
                  <SectionLabel style={{ marginBottom: 0 }}>Recent</SectionLabel>
                  <Pressable onPress={clearRecent} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear recent searches">
                    <Text style={[styles.clear, { color: t.accent }]}>Clear</Text>
                  </Pressable>
                </View>
                <Card style={{ overflow: 'hidden', marginBottom: 16 }}>
                  {recent.map((r, i) => (
                    <Pressable key={r.key} style={styles.row} onPress={() => open(r)}>
                      {r.kind === 'league'
                        ? <CompCrest size={28} radius={8} color={r.color || t.accent} label={mono(r.name)} logo={r.img} fontSize={9} />
                        : <TeamLogo source={r.img ? { uri: r.img } : undefined} name={r.kind === 'team' ? r.name : undefined} color={r.color || t.accent} label={mono(r.name)} size={28} fontSize={9} />}
                      <View style={styles.texts}>
                        <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
                        {r.sub?.trim() ? <Text style={styles.sub} numberOfLines={1}>{r.sub}</Text> : null}
                      </View>
                      <MaterialCommunityIcons name="history" size={16} color={t.mute} />
                      {i < recent.length - 1 ? <Separator inset={53} /> : null}
                    </Pressable>
                  ))}
                </Card>
              </>
            ) : null}
            <SectionLabel style={{ marginBottom: 8 }}>Popular teams</SectionLabel>
            {popular.length ? (
              <Card style={{ overflow: 'hidden' }}>
                {popular.map((c, i) => (
                  <Pressable
                    key={c.key}
                    style={styles.row}
                    onPress={() => open({ key: `t:${c.name}`, kind: 'team', name: c.name, sub: c.country, img: c.crest, color: colorFor(c.name), nav: teamNavForName(c.name, c.tier, c.country) })}
                  >
                    <TeamLogo
                      source={c.crest ? { uri: c.crest } : undefined}
                      name={c.name}
                      color={colorFor(c.name)}
                      label={mono(c.name)}
                      size={28}
                      fontSize={9}
                    />
                    <View style={styles.texts}>
                      <Text style={styles.name}>{c.name}</Text>
                      {c.country ? <Text style={styles.sub}>{c.country}</Text> : null}
                    </View>
                    <ChevronRight size={12} color={t.mute} />
                    {i < popular.length - 1 ? <Separator inset={53} /> : null}
                  </Pressable>
                ))}
              </Card>
            ) : (
              <Card style={{ overflow: 'hidden', padding: 8 }}><SkeletonRows count={6} /></Card>
            )}
          </>
        ) : players.length > 0 || teams.length > 0 || leagues.length > 0 || looking ? (
          <>
            {teams.length > 0 ? (
              <>
                <SectionLabel style={{ marginBottom: 8 }}>Clubs</SectionLabel>
                <Card style={{ overflow: 'hidden', marginBottom: 14 }}>
                  {teams.map((c, i) => (
                    <Pressable
                      key={c.id}
                      style={styles.row}
                      onPress={() => open({ key: `t:${c.id}`, kind: 'team', name: displayTeamName(c.name, rowTier(c.name, c.league)), sub: [c.league, c.country].filter(Boolean).join(' · '), img: c.crest, color: colorFor(c.name), nav: c.nav || teamNavForId(c.id) })}
                    >
                      <TeamLogo source={{ uri: c.crest }} name={c.name} color={colorFor(c.name)} label={mono(c.name)} size={28} fontSize={9} />
                      <View style={styles.texts}>
                        <View style={styles.nameRow}>
                          <Text style={styles.name} numberOfLines={1}>{displayTeamName(c.name, rowTier(c.name, c.league)).replace(/ \(?W\)?$/, '')}</Text>
                          {/* The directory names a club's women's and youth
                              sides the same as its first team and leaves the
                              competition to say which is which (data/tier.ts),
                              so the row says it outright. */}
                          {rowTier(c.name, c.league) !== 'senior' && !c.name.endsWith(tierLabel(rowTier(c.name, c.league), c.name)) ? (
                            <View style={styles.tag}>
                              <Text style={styles.tagTxt}>{tierLabel(rowTier(c.name, c.league), c.name)}</Text>
                            </View>
                          ) : null}
                        </View>
                        {/* The league is what tells two clubs of one name apart. */}
                        {c.league || c.country ? (
                          <Text style={styles.sub}>{[c.league, c.country].filter(Boolean).join('  ·  ')}</Text>
                        ) : null}
                      </View>
                      <ChevronRight size={12} color={t.mute} />
                      {i < teams.length - 1 ? <Separator inset={53} /> : null}
                    </Pressable>
                  ))}
                </Card>
              </>
            ) : null}
            {players.length > 0 || looking ? (
              <>
                <SectionLabel style={{ marginBottom: 8 }}>Players</SectionLabel>
                <Card style={{ overflow: 'hidden', marginBottom: 14 }}>
                  {looking && players.length === 0 ? (
                    <View style={styles.searching}><SkeletonRows count={3} /></View>
                  ) : (
                    players.map((p, i) => (
                      <Pressable
                        key={(p.pid || p.name) + i}
                        style={styles.row}
                        onPress={() => open({ key: `p:${p.pid || p.name}`, kind: 'player', name: p.name, sub: p.club, img: p.photo || p.badge, color: colorFor(p.name), nav: { type: 'player', name: p.name, teamId: p.club, full: p.name, pid: p.pid, photo: p.photo } as any })}
                      >
                        <PlayerFace hit={p} />
                        <View style={styles.texts}>
                          <Text style={styles.name}>{p.name}</Text>
                          <Text style={styles.sub}>{p.club || 'Player'}</Text>
                        </View>
                        <ChevronRight size={12} color={t.mute} />
                        {i < players.length - 1 ? <Separator inset={53} /> : null}
                      </Pressable>
                    ))
                  )}
                </Card>
              </>
            ) : null}
            {leagues.length > 0 ? (
              <>
                <SectionLabel style={{ marginBottom: 8 }}>Competitions</SectionLabel>
                <Card style={{ overflow: 'hidden' }}>
                  {leagues.map((l, i) => (
                    <Pressable
                      key={l.id}
                      style={styles.row}
                      // A row standing for several divisions carries its own
                      // `name:` nav, which is what makes the competition page
                      // merge them. Everything else opens by id, as before.
                      onPress={() => open({ key: `l:${l.id}`, kind: 'league', name: l.name, sub: l.country, img: l.logo, color: colorFor(l.name), nav: l.nav || leagueNavForId(l.id) })}
                    >
                      <CompCrest size={28} radius={8} color={colorFor(l.name)} label={mono(l.name)} logo={l.logo} fontSize={9} />
                      <View style={styles.texts}>
                        <Text style={styles.name}>{l.name}</Text>
                        {/* The country is the identity: half the divisions on
                            earth are called "Premier League". */}
                        {l.country ? <Text style={styles.sub}>{l.country}</Text> : null}
                      </View>
                      <ChevronRight size={12} color={t.mute} />
                      {i < leagues.length - 1 ? <Separator inset={53} /> : null}
                    </Pressable>
                  ))}
                </Card>
              </>
            ) : null}
          </>
        ) : down ? (
          <View style={styles.state}>
            <MaterialCommunityIcons name="cloud-off-outline" size={36} color={t.mute} />
            <Text style={styles.stateTitle}>Unable to search</Text>
            <Text style={styles.stateSub}>Search isn't answering right now.</Text>
            <Pressable onPress={() => setRetry((n) => n + 1)} style={[styles.retry, { backgroundColor: t.accent }]} accessibilityRole="button">
              <Text style={[styles.retryTxt, { color: t.onAccent }]}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.state}>
            <MaterialCommunityIcons name="magnify-close" size={36} color={t.mute} />
            <Text style={styles.stateTitle}>No results</Text>
            <Text style={styles.stateSub}>{`Nothing matches "${query.trim()}". Check the spelling or try a shorter name.`}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

// The player's photograph where a directory had one, falling back to a coloured
// monogram — the same shape a result row draws for a club, so a list of both
// reads as one list.
function PlayerFace({ hit }: { hit: PlayerHit }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [hit.photo]);
  const src = !failed && hit.photo ? hit.photo : hit.badge && !failed ? hit.badge : '';
  if (src) {
    return (
      <View style={{ width: 28, height: 28, borderRadius: 14, overflow: 'hidden', backgroundColor: 'rgba(127,127,127,0.14)' }}>
        <Image source={{ uri: src }} style={{ width: 28, height: 28 }} contentFit="cover" onError={() => setFailed(true)} />
      </View>
    );
  }
  return (
    <View style={{ width: 28, height: 28, borderRadius: 14, overflow: 'hidden', backgroundColor: 'rgba(127,127,127,0.22)', alignItems: 'center', justifyContent: 'flex-end' }}>
      <MaterialCommunityIcons name="account" size={24} color="rgba(255,255,255,0.75)" style={{ marginBottom: -3 }} />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  searchBox: { backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 44 },
  input: { flex: 1, color: '#fff', fontSize: 14, fontFamily: fonts.regular, padding: 0 },
  body: { padding: 14, paddingBottom: 24 },
  texts: { flex: 1, minWidth: 0, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 12, paddingHorizontal: 14, minHeight: 56 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  // No flex here: inside a column it stretched the line on Android and pinned
  // a name with no subtitle under it to the top of the row.
  name: { flexShrink: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text, includeFontPadding: false },
  tag: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 5, backgroundColor: t.surface },
  tagTxt: { fontSize: 10, fontFamily: fonts.bold, color: t.sub },
  sub: { fontSize: 11, color: t.mute, fontFamily: fonts.regular, marginTop: 2, includeFontPadding: false },
  searching: { padding: 10 },
  recentHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  clear: { fontSize: 13, fontFamily: fonts.semibold },
  state: { alignItems: 'center', paddingVertical: 56, paddingHorizontal: 32, gap: 6 },
  retry: { marginTop: 14, paddingHorizontal: 22, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  retryTxt: { fontSize: 14, fontFamily: fonts.semibold },
  stateTitle: { color: t.text, fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  stateSub: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
});
