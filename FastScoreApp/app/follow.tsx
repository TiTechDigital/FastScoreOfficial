// Onboarding: pick the teams to follow.
//
// This is the same follow as the star on the Favourites page and on a club's
// own page — data/follows.ts — not a separate onboarding selection. A team
// picked here is written to the same store, resolved to fixtures by
// data/followwatch.ts, and alerted on by data/notify.ts from the moment the app
// reaches Home. Skipping simply follows nothing.
//
// Before anything is typed the screen offers the famous clubs, in order
// (data/famous.ts) — a curated list resolved at build time, so it is instant,
// never empty, and the same on a Tuesday in June as on a Saturday in April. It
// used to offer whoever was playing today, which meant the first thing the app
// ever asked some people was whether they would like to follow a team in the
// Norwegian second tier.
//
// The list is deliberately not complete. Anything not on it is found by typing,
// which searches the day's union first and then FotMob's directory
// (data/team.ts) — the union answers instantly but only knows clubs playing
// within a day of today, and following a club is precisely the thing you do
// before it plays.

import { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Pressable from '../components/Pressable';
import { Separator } from '../components/ui';
import SkeletonRows from '../components/SkeletonRows';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Button from '../components/Button';
import TeamLogo from '../components/TeamLogo';
import { Star, SearchIcon } from '../components/icons';
import { isFollowed, toggleFollow, useFollowedTeams } from '../data/follows';
import { feedRows, searchFeedTeams, type TeamHit } from '../data/teamfeed';
import { famousTeams } from '../data/famous';
import { searchClubs, type ClubHit } from '../data/team';
import { colorFor, mono } from '../data/espn';
import { tierLabel, displayTeamName } from '../data/tier';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';
import { markOnboarded } from '../data/onboarding';

// The famous list stands on its own, but a club playing today is better
// described by the fixtures than by the directory — its crest and the exact
// spelling the watcher will match against both come from there. The union is
// fetched at launch and signing up can outrun it, so the list is rebuilt once
// the union lands. Nothing is waited for: this only ever improves rows that are
// already on screen.
const RETRY_MS = 1_000;
const GIVE_UP_MS = 20_000;

export default function Follow() {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  // Reached at first launch, and from Settings when no team is followed yet.
  // Either way, leaving it means onboarding is done.
  const finish = () => {
    markOnboarded();
    if (router.canGoBack()) router.back();
    else router.replace('/home');
  };
  const [query, setQuery] = useState('');
  const q = query.trim();

  // Re-renders on every follow and unfollow, which is what repaints the stars.
  const followed = useFollowedTeams();

  const [suggested, setSuggested] = useState<TeamHit[]>(() => famousTeams());
  useEffect(() => {
    if (feedRows().length) return;
    let on = true;
    const started = Date.now();
    const tick = () => {
      if (!on) return;
      if (feedRows().length) { setSuggested(famousTeams()); return; }
      if (Date.now() - started < GIVE_UP_MS) setTimeout(tick, RETRY_MS);
    };
    const h = setTimeout(tick, RETRY_MS);
    return () => { on = false; clearTimeout(h); };
  }, []);

  // The union is already in memory, so it answers as fast as the key is pressed
  // — but it only knows the clubs playing within a day of today. The directory
  // fills in the rest (data/team.ts), which matters most here: following a club
  // at sign-up is done before it plays anything.
  const [wide, setWide] = useState<ClubHit[]>([]);
  const [looking, setLooking] = useState(false);
  useEffect(() => {
    setWide([]);
    setLooking(q.length >= 2);
    if (q.length < 2) return;
    let on = true;
    const h = setTimeout(() => {
      searchClubs(q).then((r) => { if (on) setWide(r); }).catch(() => {}).finally(() => { if (on) setLooking(false); });
    }, 300);
    return () => { on = false; clearTimeout(h); };
  }, [q]);

  const rows: (TeamHit | ClubHit)[] = useMemo(
    () => (q.length < 2 ? suggested : wide.length ? wide : searchFeedTeams(q)),
    [q, suggested, wide],
  );

  const count = followed.length;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <Text style={styles.title}>Follow your teams</Text>
      <Text style={styles.subtitle}>Get kick-off times, goals and results for the teams you pick.</Text>

      <View style={styles.searchBox}>
        <SearchIcon size={15} color={t.mute} strokeWidth={2} />
        <TextInput
          clearButtonMode="while-editing"
          returnKeyType="search"
          enablesReturnKeyAutomatically
          selectionColor={t.accent}
          value={query}
          onChangeText={setQuery}
          placeholder="Search any team"
          placeholderTextColor={t.mute}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as any)]}
        />
      </View>

      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {q.length < 2 && rows.length ? <Text style={styles.label}>Suggested</Text> : null}
        {rows.length ? (
          rows.map((tm) => {
            const active = isFollowed(tm.name, tm.country, tm.tier);
            return (
              <Pressable key={tm.key} style={styles.row} onPress={() => toggleFollow(tm.name, tm.crest, tm.country, tm.tier)}>
                <TeamLogo
                  source={tm.crest ? { uri: tm.crest } : undefined}
                  name={tm.name}
                  color={colorFor(tm.name)}
                  label={mono(tm.name)}
                  size={36}
                  fontSize={11}
                />
                {/* The country is the difference between two clubs with one
                    name — Barcelona of Spain and Barcelona SC — so it is on the
                    row rather than left to be guessed. */}
                <View style={{ flex: 1 }}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name} numberOfLines={1}>{displayTeamName(tm.name, tm.tier)}</Text>
                    {/* Every squad of a club is listed, so each one has to say
                        which it is (data/tier.ts) — half the feeds spell the
                        women's side exactly like the men's, and the rest mark it
                        with a "W" that is easy to read past. */}
                    {tm.tier !== 'senior' ? (
                      <View style={styles.tag}><Text style={styles.tagTxt}>{tierLabel(tm.tier, tm.name)}</Text></View>
                    ) : null}
                  </View>
                  {tm.country ? <Text style={styles.sub}>{tm.country}</Text> : null}
                </View>
                <Star size={22} color={active ? t.amber : t.mute} fill={active ? t.amber : undefined} />
                <Separator inset={52} />
              </Pressable>
            );
          })
        ) : q.length >= 2 && !looking ? (
          <Text style={styles.note}>{`No teams found for "${q}"`}</Text>
        ) : (
          // The famous list cannot be empty, so this is only reached while a
          // search is still resolving.
          <View style={styles.loading}>
            <SkeletonRows count={4} />
          </View>
        )}
      </ScrollView>

      <View style={styles.actions}>
        <Button label="Skip" variant="soft" style={styles.skip} onPress={finish} />
        <Button
          label={count ? `Continue (${count})` : 'Continue'}
          style={styles.cont}
          onPress={finish}
        />
      </View>
    </SafeAreaView>
  );
}

// Themed like every other screen: it sits between the dark tutorial and the
// dark app, and a fixed white page flashed between them.
const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg, paddingHorizontal: 24, paddingTop: 28, paddingBottom: 20 },
  title: { fontFamily: fonts.bold, fontSize: 26, letterSpacing: -0.3, color: t.text, marginBottom: 4 },
  subtitle: { fontSize: 14, color: t.sub, marginBottom: 14, fontFamily: fonts.regular },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderRadius: 12, paddingHorizontal: 12, backgroundColor: t.surface, marginBottom: 6 },
  input: { flex: 1, fontSize: 14, color: t.text, fontFamily: fonts.medium, padding: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 4, minHeight: 56 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontSize: 15, fontFamily: fonts.semibold, color: t.text },
  tag: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 5, backgroundColor: t.surface },
  tagTxt: { fontSize: 10, fontFamily: fonts.bold, color: t.sub },
  sub: { fontSize: 12, fontFamily: fonts.medium, color: t.mute, marginTop: 1 },
  note: { fontSize: 13, color: t.sub, fontFamily: fonts.regular, paddingVertical: 16, textAlign: 'center' },
  label: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, color: t.text, marginTop: 12, marginBottom: 2 },
  loading: { alignSelf: 'stretch', paddingTop: 8 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  skip: { flex: 1, height: 50, backgroundColor: t.surface },
  cont: { flex: 1, height: 50 },
});
