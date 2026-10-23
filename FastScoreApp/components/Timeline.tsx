import { View, Text, StyleSheet } from 'react-native';
import Pressable from './Pressable';
import Svg, { Path } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { go } from './ui';
import { VarIcon } from './icons';
import { formatMinuteLabel, type TimelineRow } from '../data/logic';
import { fonts } from '../theme';
import { rgba } from '../theme/theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

// Key moments: one event per full-width row, home events from the left edge and
// away events mirrored from the right — minute, icon, name, and an optional
// second line. Kept deliberately plain; the only colour is a goal, tinted in the
// app's blue with its score. Colours come from the theme.

const scoreStr = (s: string) => s.replace(/-/g, '–');

const minStr = (m: string | number | null | undefined) => {
  const norm = formatMinuteLabel(m);
  if (!norm) return '—';
  if (norm.includes('+')) return norm;
  return norm.replace(/'$/g, '′');
};

// Surname particles that belong with the surname: "van Dijk", "De Bruyne",
// "Mac Allister".
const PARTICLES = new Set(['de', 'da', 'das', 'do', 'dos', 'di', 'du', 'van', 'von', 'der', 'den', 'del', 'della', 'le', 'la', 'el', 'al', 'ben', 'mac', 'ter', 'ten', 'st', 'st.']);

/**
 * A long name as scoreboards print it: first names cut to an initial, the
 * surname kept whole — "Kevin De Bruyne" → "K. De Bruyne". Each side of the
 * timeline is under half the card, and a cut-off surname is the one part of
 * the name nobody can do without. Short names are left alone.
 */
export function shortName(name: string, max = 22): string {
  const full = name.trim().replace(/\s+/g, ' ');
  if (full.length <= max) return full;
  const parts = full.split(' ');
  if (parts.length < 2 || /\.$/.test(parts[0])) return full;
  let s = parts.length - 1;
  while (s > 1 && PARTICLES.has(parts[s - 1].toLowerCase())) s--;
  return `${parts[0][0]}. ${parts.slice(s).join(' ')}`;
}

// Substitution arrows: player in (green, up) over player out (red, down).
function SubIcon({ size = 16, up, down }: { size?: number; up: string; down: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M8 15L8 4M8 4L4.5 7.5M8 4L11.5 7.5" stroke={up} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M16 9L16 20M16 20L19.5 16.5M16 20L12.5 16.5" stroke={down} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

// The event's icon, drawn plain — no badge behind it. A fixed-width slot keeps
// the names lined up down the card whatever the icon.
function EventIcon({ type, t, own }: { type: string; t: Theme; own?: boolean }) {
  const inner =
    // An own goal: the ball in red, as the score apps draw it.
    type === 'goal' ? <MaterialCommunityIcons name="soccer" size={17} color={own ? t.red : t.text} />
    // A shootout kick that was saved or put wide: still a ball, in red.
    : type === 'pen-missed' ? <MaterialCommunityIcons name="soccer" size={17} color={t.red} />
    : type === 'goal-cancelled' ? <VarIcon size={14} color={t.text} knock={t.card} strikeColor={t.red} />
    : type === 'yellow' ? <View style={[styles.card, { backgroundColor: '#F2C230' }]} />
    : type === 'red' ? <View style={[styles.card, { backgroundColor: t.red }]} />
    : <SubIcon size={17} up={t.green} down={t.red} />;
  return <View style={styles.icon}>{inner}</View>;
}

// Secondary line under the scorer/sub. `name` (when set) is the tappable player
// on the same team — the assister, or the player subbed off.
function secondaryInfo(e: Extract<TimelineRow, { kind: 'event' }>): { text: string; name: string | null } | null {
  if (e.isGoal && e.assist) return { text: 'Assist · ' + shortName(e.assist), name: e.assist };
  if (e.eventType === 'sub' && e.detail) {
    const off = e.detail.replace(/^for\s+/i, '').trim();
    return { text: off ? 'Out · ' + shortName(off) : e.detail, name: off || null };
  }
  return e.detail ? { text: e.detail, name: null } : null;
}

function Event({ e, right, t, club }: { e: Extract<TimelineRow, { kind: 'event' }>; right: boolean; t: Theme; club: string }) {
  const goal = e.isGoal;
  const own = goal && /own goal/i.test(e.detail || '');
  const sec = secondaryInfo(e);
  const textAlign = right ? 'right' as const : 'left' as const;
  const detail = sec ? (
    <Text style={[styles.detail, { color: own ? t.red : t.mute, textAlign }]} numberOfLines={2}>{sec.text}</Text>
  ) : null;

  return (
    <View style={[
      styles.event,
      right && styles.rowRev,
      goal && { backgroundColor: rgba(t.accent, t.dark ? 0.12 : 0.07) },
    ]}>
      <Text style={[styles.minute, { color: goal ? t.accent : t.sub }]}>{minStr(e.minute)}</Text>
      <EventIcon type={e.eventType} t={t} own={own} />
      {goal ? (
        // The one splash of colour: the score after a goal, in the app's blue.
        <View style={[styles.score, { backgroundColor: t.accent }]}>
          <Text style={[styles.scoreTxt, { color: t.onAccent }]}>{scoreStr(e.scoreAfter)}</Text>
        </View>
      ) : null}
      <View style={[styles.textCol, { alignItems: right ? 'flex-end' : 'flex-start' }]}>
        <Pressable style={styles.stretch} hitSlop={4} onPress={() => go({ type: 'player', name: e.player, teamId: club })} accessibilityLabel={e.player}>
          <Text style={[styles.player, { color: t.text, textAlign }, goal && styles.playerGoal]} numberOfLines={2}>
            {shortName(e.player)}
            {own ? <Text style={[styles.og, { color: t.red }]}>{'  (OG)'}</Text> : null}
          </Text>
        </Pressable>
        {sec?.name ? (
          <Pressable style={styles.stretch} hitSlop={6} onPress={() => go({ type: 'player', name: sec.name!, teamId: club })}>
            {detail}
          </Pressable>
        ) : detail}
      </View>
    </View>
  );
}

// `homeName`/`awayName` are what a tap hands the player screen as the club to
// disambiguate on. A timeline row only knows which *side* it belongs to, and
// "home" is not a club (data/player.ts).
//
// One event per full-width row, home events reading in from the left edge and
// away events from the right. A split down the middle gave each name under half
// the card, which is what kept cutting off scorers and assists.
export default function Timeline({ rows, homeName = '', awayName = '' }: { rows: TimelineRow[]; liveMinute?: number | null; homeName?: string; awayName?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 2 }}>
      {rows.map((r, i) => {
        if (r.kind === 'divider') {
          return (
            <View key={i} style={[styles.divider, { backgroundColor: t.surface }]}>
              <Text style={[styles.dividerLabel, { color: t.sub }]}>{r.label}</Text>
            </View>
          );
        }
        // An own goal sits under the side it counts for, but its scorer plays
        // for the other one — and that is the club his profile is found under.
        const own = r.isGoal && /own goal/i.test(r.detail || '');
        const side = own ? !r.isHome : r.isHome;
        return <Event key={i} e={r} right={!r.isHome} t={t} club={side ? homeName : awayName} />;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  divider: { borderRadius: 8, paddingVertical: 6, marginVertical: 6, alignItems: 'center' },
  dividerLabel: { fontSize: 12, fontFamily: fonts.rowBold, letterSpacing: 0.4, textTransform: 'uppercase', fontVariant: ['tabular-nums'] },

  event: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 10 },
  rowRev: { flexDirection: 'row-reverse' },
  // Wide enough for "90+12′", so the icons line up down the card.
  minute: { width: 34, textAlign: 'center', fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 16, fontVariant: ['tabular-nums'], includeFontPadding: false },
  icon: { width: 24, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  card: { width: 11, height: 15, borderRadius: 2 },
  score: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1, flexShrink: 0 },
  scoreTxt: { fontFamily: fonts.rowBold, fontSize: 13, lineHeight: 16, fontVariant: ['tabular-nums'], includeFontPadding: false },
  textCol: { flex: 1, minWidth: 0 },
  player: { fontSize: 14, lineHeight: 18, fontFamily: fonts.semibold },
  playerGoal: { fontFamily: fonts.bold },
  og: { fontSize: 12, fontFamily: fonts.bold },
  detail: { fontSize: 12, lineHeight: 15, fontFamily: fonts.medium, marginTop: 1 },
  stretch: { alignSelf: 'stretch' },
});
