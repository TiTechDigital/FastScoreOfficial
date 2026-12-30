// The player screen.
//
// It used to fall back to data/logic.ts's synthetic engine whenever the lookup
// came up empty — a plausible age, a plausible height, a plausible career, all
// generated from a hash of the name. That was the wrong call twice over: it made
// a network failure look identical to real data, and it meant a page of invented
// facts was the *normal* outcome whenever the resolver had a bad day.
//
// So there is no fallback any more. Either one of the four directories knows this
// player (data/player.ts) and every line on the page is real, or the screen says
// plainly that it does not.

import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Pressable from '../components/Pressable';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BackButton } from '../components/detail';
import { Card } from '../components/ui';
import RealPlayer from '../components/RealPlayer';
import PlayerSkeleton from '../components/PlayerSkeleton';
import { playerByName, onEarlyProfile, lastLookup, cachedProfile, profileKey, profileIsComplete, type PlayerView } from '../data/player';
import { pausePlayerWarm } from '../data/playerwarm';
import { isSmallFace } from '../data/fs';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

export default function PlayerScreen() {
  const params = useLocalSearchParams<{ name: string; teamId: string; num?: string; pos?: string; full?: string; pid?: string; photo?: string; country?: string; flag?: string; rating?: string; goals?: string; assists?: string; league?: string }>();
  const name = String(params.name || '');
  const teamHint = String(params.teamId || '');
  const full = String(params.full || '');
  // The listing provider's own player id, when it had one. This is what makes the
  // lookup exact rather than a name search — see data/player.ts.
  const pid = String(params.pid || '');
  // The competition the linking match was in. The club name alone does not say
  // which squad a player belongs to — a WSL side is named exactly like its men's
  // team — so this is what stops a women's lineup resolving to a men's profile.
  const league = String(params.league || '');
  // What the lineup already knew. It is the floor under the profile: even when no
  // directory recognises the name, the page still has this player's real photo,
  // nationality, shirt and position on it.
  const photo = String(params.photo || '');
  const country = String(params.country || '');
  const flag = String(params.flag || '');
  const shirt = String(params.num || '');
  const pos = String(params.pos || '');
  const rating = String(params.rating || '');
  const goals = Number(params.goals || 0) || 0;
  const assists = Number(params.assists || 0) || 0;

  // Every link into this screen carries the name as it was displayed, the club the
  // player was listed under, and — where the provider had one — the unabbreviated
  // name. All three go into the lookup; see data/player.ts for why the display
  // name alone is not enough ("B. Saka" resolves to a different man entirely).
  const [view, setView] = useState<PlayerView | null>(null);
  const [looking, setLooking] = useState(true);
  const [failed, setFailed] = useState('');
  // What each directory actually said, when none of them produced a profile.
  const [notes, setNotes] = useState('');
  // Bumped by "Try again".
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let on = true;
    // Deep links and back-navigation reach here without going through go().
    pausePlayerWarm();
    // Already warmed in the background (data/playerwarm.ts)? Draw it on the first
    // frame — but do not stop there unless it is actually complete. A profile
    // warmed while Transfermarkt was refusing has no fees and no loan labels, and
    // returning here left that on screen for good.
    const warm = cachedProfile(profileKey(name, teamHint, pid));
    if (warm) {
      setView(warm);
      setLooking(false);
      setFailed('');
      if (profileIsComplete(warm)) return;
    } else {
      setView(null);
      setLooking(true);
      setFailed('');
    }

    // A hard deadline on top of the per-request one in data/player.ts. Four
    // directories are consulted and the slow ones are chained, so the worst case
    // is longer than anyone will wait — and a spinner that never stops is the one
    // outcome this screen must never produce.
    const deadline = setTimeout(() => {
      if (!on) return;
      setLooking(false);
      setFailed('The player directories did not answer in time.');
    }, 20_000);

    // The season and the matches are drawn as soon as they are known; what comes
    // later (fees, value history) lands in the page already being read.
    const offEarly = onEarlyProfile(profileKey(name, teamHint, pid), (v) => {
      if (!on) return;
      clearTimeout(deadline);
      setView((prev) => (prev && prev.sources.length > v.sources.length ? prev : v));
      setLooking(false);
    });

    playerByName(name, teamHint, full, pid, { name, club: teamHint, shirt, position: pos, photo, country, flag, rating, goals, assists, league })
      .then((v) => {
        if (!on) return;
        clearTimeout(deadline);
        // Only replace what is on screen with something at least as good.
        if (v) setView((prev) => (prev && prev.sources.length > v.sources.length ? prev : v));
        else setView((prev) => prev);
        setLooking(false);
        if (!v) setNotes(lastLookup.map((n) => `${n.source}: ${n.outcome}`).join('\n'));
      })
      .catch((e) => {
        if (!on) return;
        clearTimeout(deadline);
        setView((prev) => prev);
        setLooking(false);
        setFailed(String(e?.message || e || 'lookup failed'));
      });
    return () => { on = false; clearTimeout(deadline); offEarly(); };
  }, [name, teamHint, full, pid, photo, country, flag, shirt, pos, rating, goals, assists, reloadKey]);

  // One face per player. The profile's own sources rank faces their own way —
  // TheSportsDB's cut-out ahead of FotMob's portrait — so a player tapped on a
  // lineup changed face as the page opened. The face that was tapped stays the
  // face; the profile's becomes the fallback. Not for Flashscore's 36px lineup
  // crop, which the profile's sharper image is better than.
  const shown = useMemo(() => {
    if (!view || !photo || isSmallFace(photo) || view.photo === photo) return view;
    return { ...view, photo, photoAlt: view.photo || view.photoAlt };
  }, [view, photo]);

  const shell = (
    <PlayerShell
      name={name}
      club={teamHint}
      looking={looking}
      failed={failed}
      notes={notes}
      onRetry={() => setReloadKey((n) => n + 1)}
      photo={photo}
      position={pos}
      shirt={shirt}
    />
  );
  if (!view) return shell;
  // The profile renders inside a boundary: a throw in there used to take the whole
  // route down to a blank screen, which is indistinguishable from "the app is
  // broken". Now it falls back to the header and says what went wrong.
  return <Boundary fallback={(msg) => <PlayerShell name={name} club={teamHint} looking={false} failed={msg} photo={photo} position={pos} shirt={shirt} />}>
    <RealPlayer view={shown!} />
  </Boundary>;
}

class Boundary extends Component<{ children: ReactNode; fallback: (msg: string) => ReactNode }, { msg: string }> {
  state = { msg: '' };
  static getDerivedStateFromError(e: any) {
    return { msg: String(e?.message || e || 'render failed') };
  }
  render() {
    return this.state.msg ? this.props.fallback(this.state.msg) : this.props.children;
  }
}

// The header on its own, while the lookup runs and if it comes back empty. The
// name and club are already known from the link, so the screen never flashes
// blank — only the body waits, and only the body admits defeat.
function PlayerShell({ name, club, looking, failed, notes, onRetry, photo, position, shirt }: {
  name: string; club: string; looking: boolean; failed?: string; notes?: string; onRetry?: () => void;
  photo?: string; position?: string; shirt?: string;
}) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <View style={styles.root}>
      <View style={{ paddingTop: insets.top + 4, paddingHorizontal: 16, paddingBottom: 18, backgroundColor: t.header }}>
        <View style={styles.topRow}>
          <BackButton />
          <View style={{ flex: 1 }} />
        </View>
        <View style={styles.idRow}>
          {/* The lineup already had a photo, a shirt number and a position. They
              travel with the tap, so the header is complete from the first frame
              and only the body below it is waiting. */}
          <View style={styles.photo}>
            {photo ? <Image source={{ uri: photo }} style={{ width: '100%', height: '100%' }} contentFit="cover" /> : <MaterialCommunityIcons name="account" size={56} color="rgba(255,255,255,0.4)" />}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{name}</Text>
            {club ? (
              <Text style={styles.club}>
                {[club, shirt ? `#${shirt}` : ''].filter(Boolean).join('  ·  ')}
              </Text>
            ) : null}
            {position ? <Text style={styles.pos}>{position}</Text> : null}
          </View>
        </View>
      </View>

      {looking ? (
        <PlayerSkeleton />
      ) : (
        // A short, plain state — not the lookup's own diagnostics. What each
        // directory answered is kept for development builds only.
        <View style={styles.state}>
          <MaterialCommunityIcons name={failed ? 'wifi-off' : 'account-outline'} size={36} color={t.mute} />
          <Text style={styles.stateTitle}>{failed ? "Couldn't load this player" : 'No player profile'}</Text>
          <Text style={styles.stateSub}>{failed ? 'Check your connection and try again.' : `We don't have details for ${name || 'this player'} yet.`}</Text>
          {failed && onRetry ? (
            <Pressable onPress={onRetry} style={[styles.retry, { backgroundColor: t.accent }]}>
              <Text style={[styles.retryTxt, { color: t.onAccent }]}>Try again</Text>
            </Pressable>
          ) : null}
          {__DEV__ && notes ? <Text style={styles.notes}>{notes}</Text> : null}
        </View>
      )}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  state: { alignItems: 'center', paddingVertical: 56, paddingHorizontal: 32, gap: 6 },
  stateTitle: { color: t.text, fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  stateSub: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
  retry: { marginTop: 14, paddingHorizontal: 22, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  retryTxt: { fontSize: 14, fontFamily: fonts.semibold },
  root: { flex: 1, backgroundColor: t.bg },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  eyebrow: { flex: 1, color: 'rgba(255,255,255,0.6)', fontSize: 11, fontFamily: fonts.medium },
  name: { color: '#fff', fontFamily: fonts.bold, fontSize: 22, letterSpacing: -0.3, lineHeight: 27 },
  club: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontFamily: fonts.semibold, marginTop: 4 },
  pos: { color: 'rgba(255,255,255,0.55)', fontSize: 12, fontFamily: fonts.regular, marginTop: 3 },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  photo: { width: 76, height: 76, borderRadius: 38, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.10)' },
  body: { padding: 14 },
  emptyCard: { paddingHorizontal: 16, paddingVertical: 18 },
  emptyTitle: { fontSize: 14, fontFamily: fonts.semibold, color: t.text, marginBottom: 6 },
  notes: { fontSize: 11, color: t.mute, fontFamily: fonts.regular, lineHeight: 17, marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.surface },
  emptyTxt: { fontSize: 13, color: t.mute, fontFamily: fonts.regular, lineHeight: 19 },
});
