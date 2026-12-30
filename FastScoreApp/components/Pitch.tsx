import { memo, useState } from 'react';
import { View, Text, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { Image } from 'expo-image';
import Pressable from './Pressable';
import Svg, { Rect, Line, Circle, Path, G } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { go, usePhotoChain } from './ui';
import { RatingChip } from './ui';
import { AssistBoot } from './icons';
import { fonts } from '../theme';
import type { Nav } from '../data/nav';

type P = { x: number; y: number; num: number; name: string; rating: string; ratingBg: string; nav: Nav; subOff?: boolean; subMin?: number | null; goals?: number; assists?: number; ownGoals?: number; photo?: string; photoAlt?: string; flag?: string; potm?: boolean };

// Providers hand over "A. Sundgren" / "Heriberto Tavares". The pitch cell is only
// wide enough for one of those words, and the surname is the one that identifies
// the player — so the initial is dropped rather than the name being cut off with
// an ellipsis. Anything still too long wraps to a second line instead of being
// clipped, which is why the label is two lines with clipping disabled.
function surname(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] || '';
  // Drop leading initials ("A.", "J-P.") but keep real particles ("van Dijk").
  const rest = parts.filter((w, i) => !(i < parts.length - 1 && /^[A-Za-zÀ-ÿ]{1,2}[.\-]?$/.test(w)));
  return (rest.length ? rest : parts.slice(-1)).join(' ');
}

// The surname is shown whole, never cut short. Names run from "Cash" to
// "Papastathopoulos" and a fixed size for the longest would make every other name
// tiny, so the type shrinks with the length instead — three steps, over a cell
// wide enough for the second of them — and the label is allowed two lines with
// clipping (not ellipsis) as the last resort, so nothing ever renders a "…".
const nameSize = (n: string) => (n.length <= 10 ? 10.5 : n.length <= 14 ? 9.5 : n.length <= 19 ? 8.5 : 7.5);

// The shirt number leads the surname ("1 Alisson"), lighter than the name —
// the way the big apps label a lineup. It used to be a chip on the rim of the
// face, which collided with the rating and the badges round it.
const PlayerName = memo(function PlayerName({ name, num }: { name: string; num?: number | string }) {
  const size = nameSize(`${num ?? ''} ${name}`);
  return (
    <Text
      style={[styles.pName, { fontSize: size, lineHeight: size + 1.5 }]}
      numberOfLines={2}
      ellipsizeMode="clip"
    >
      {num != null && num !== '' ? <Text style={styles.pNum}>{`${num} `}</Text> : null}
      {name}
    </Text>
  );
});

// Half the player cell, and the room the badges hanging off the disc need past
// it. The rating chip is the widest of them: it sits at right:-16 on a 36pt disc,
// so it reaches 34pt from the middle — inside CELL_HALF, which is what makes one
// number the whole margin.
const CELL_HALF = 36;
// The disc's top edge above the anchor, and the two lines of name below it.
const CELL_TOP = 26;
const CELL_BOTTOM = 40;

// A formation's flat percentage is placed against the pitch's edges, and a row of
// five puts its outermost player at about 8% — which on a phone is 27pt from the
// left, nine short of what the cell needs. The name and the rating chip were
// hanging over the touchline, and on a 5-4-1 or a 3-5-2 that is four players a
// side. Clamping the *anchor* keeps every cell whole while leaving the spacing
// inside the row untouched, so a five-man line still reads as evenly spread.
const clamp = (v: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));

// Memoised: the detail screen re-renders on every poll, and without this all 22
// players (each with an Image and a photo-fallback hook) rebuilt every time.
const Player = memo(function Player({ p, color, box, league, onTap }: { p: P; color: string; box: { w: number; h: number }; league?: string; onTap?: () => void }) {
  // Percentages until the pitch has been measured — the first frame is then
  // right for everything except the outermost cells, which the second frame fixes.
  const placed = box.w > 0 && box.h > 0
    ? { left: clamp((p.x / 100) * box.w, CELL_HALF, box.w - CELL_HALF), top: clamp((p.y / 100) * box.h, CELL_TOP, box.h - CELL_BOTTOM) }
    : { left: `${p.x}%` as const, top: `${p.y}%` as const };
  const goals = p.goals || 0;
  const assists = p.assists || 0;
  const ownGoals = p.ownGoals || 0;
  // Photos are fetched from other providers after the lineup renders, so the
  // shirt-number disc is the base and the face is layered on once one loads.
  const face = usePhotoChain(p.photo, p.photoAlt);
  const photoOk = !!face.uri;
  return (
    <Pressable onPress={() => (onTap ? onTap() : go(league && p.nav.type === 'player' ? { ...p.nav, league } : p.nav))} style={[styles.player, placed]}>
      <View>
        {photoOk ? (
          // The face: a clean circle on a neutral backing, ringed in the team
          // colour so the two sides still read apart.
          <View style={[styles.numBadge, { backgroundColor: FACE_BG, borderColor: color, borderWidth: 2 }]}>
            <Image
              source={{ uri: face.uri }}
              style={styles.photo}
              contentFit="cover"
              contentPosition="top"
              transition={150}
              onError={face.onError}
            />
          </View>
        ) : (
          // No headshot: the shirt, in the team's colour, with the number on it —
          // what the big apps draw instead of an empty disc.
          <View style={styles.jersey}>
            <MaterialCommunityIcons name="tshirt-crew" size={41} color="rgba(255,255,255,0.9)" style={styles.jerseyTrim} />
            <MaterialCommunityIcons name="tshirt-crew" size={37} color={color} style={styles.jerseyShape} />
            <Text style={[styles.jerseyNum, { color: inkOn(color) }]}>{p.num}</Text>
          </View>
        )}
        <View style={styles.ratingAbs}>
          <RatingChip value={p.rating} bg={p.ratingBg} fontSize={11.5} potm={p.potm} />
        </View>
        {/* Each badge gets a corner of its own. Goal and assist used to share one
            anchor with the assist tucked *behind* the goal, so a player who did
            both showed a ball and a sliver of something underneath it — the boot
            was unreadable exactly when it was worth reading. The four corners are
            now: goal top-left, rating top-right, assist bottom-left, subbed-off
            bottom-right. Nothing overlaps and each corner means one thing. */}
        {goals > 0 ? (
          <View style={[styles.badge, styles.goalBadge]} pointerEvents="none">
            <MaterialCommunityIcons name="soccer" size={13} color="#0B1626" />
            {goals > 1 ? <Text style={styles.badgeCount}>×{goals}</Text> : null}
          </View>
        ) : null}
        {/* An own goal: a red ball, in the goal corner when he scored none at
            the right end, and below it when he did both. */}
        {ownGoals > 0 ? (
          <View style={[styles.badge, styles.goalBadge, goals > 0 && { top: 16 }]} pointerEvents="none">
            <MaterialCommunityIcons name="soccer" size={13} color="#E0393E" />
            {ownGoals > 1 ? <Text style={[styles.badgeCount, { color: '#E0393E' }]}>×{ownGoals}</Text> : null}
          </View>
        ) : null}
        {assists > 0 ? (
          <View style={[styles.badge, styles.assistBadge]} pointerEvents="none">
            <AssistBoot size={15} color="#0B1626" centered />
            {assists > 1 ? <Text style={styles.badgeCount}>×{assists}</Text> : null}
          </View>
        ) : null}
        {/* Subbed off: a compact red badge in its own corner. The minute lives
            in the lists below — on the pitch a wider tag ran over the shirt
            number on the bottom edge. */}
        {p.subOff ? (
          <View style={styles.subOffBadge}>
            <MaterialCommunityIcons name="arrow-down-bold" size={12} color="#fff" />
          </View>
        ) : null}
      </View>
      <PlayerName name={surname(p.name)} num={photoOk ? p.num : undefined} />
    </Pressable>
  );
});

// The pitch in metres: the real width, a length stretched to the card's shape
// (aspectRatio 0.52 below), and a margin inside the edge for the touchlines.
const PW = 68, PH = 68 / 0.52, IN = 2;
// The backing behind a player's cut-out headshot.
const FACE_BG = '#E8ECF2';
// Readable number on a shirt of any colour.
const inkOn = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.62 ? '#0B1626' : '#fff';
};
const GRASS_A = '#1E5A2C', GRASS_B = '#1B5228', CHALK = 'rgba(255,255,255,0.42)';

// `onPlayer`: a tap opens that player's match sheet on the screen holding the
// pitch (components/PlayerMatchSheet.tsx); without it a tap goes to his profile.
export default function Pitch({ home, away, homeColor, awayColor, league, onPlayer }: { home: P[]; away: P[]; homeColor: string; awayColor: string; league?: string; onPlayer?: (p: P, isHome: boolean) => void }) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox((b) => (Math.abs(b.w - width) < 1 && Math.abs(b.h - height) < 1 ? b : { w: width, h: height }));
  };
  return (
    <View style={styles.pitch} onLayout={onLayout}>
      {/* The pitch to scale: every line in metres on the real 68 m width, the
          length stretched to the card so the two elevens have room. It used to
          be fixed-size boxes laid on top in points, which drew the penalty areas
          a different shape on every phone and had no arcs, spots or goals. The
          green is the same broadcast green as the goal cards. */}
      <Svg width="100%" height="100%" viewBox={`0 0 ${PW} ${PH}`} preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
        <Rect x={0} y={0} width={PW} height={PH} fill={GRASS_B} />
        {Array.from({ length: 12 }, (_, i) => (i % 2 ? null : <Rect key={i} x={0} y={(PH / 12) * i} width={PW} height={PH / 12} fill={GRASS_A} />))}
        <Rect x={IN} y={IN} width={PW - IN * 2} height={PH - IN * 2} stroke={CHALK} strokeWidth={0.35} fill="none" />
        <Line x1={IN} y1={PH / 2} x2={PW - IN} y2={PH / 2} stroke={CHALK} strokeWidth={0.35} />
        <Circle cx={PW / 2} cy={PH / 2} r={9.15} stroke={CHALK} strokeWidth={0.35} fill="none" />
        <Circle cx={PW / 2} cy={PH / 2} r={0.55} fill={CHALK} />
        {[0, 1].map((end) => {
          // end 0: the top goal line, 1: the bottom; d points into the pitch.
          const gy = end ? PH - IN : IN, d = end ? -1 : 1;
          const box = (w: number, depth: number) => (
            <Rect x={PW / 2 - w / 2} y={end ? gy - depth : gy} width={w} height={depth} stroke={CHALK} strokeWidth={0.35} fill="none" />
          );
          return (
            <G key={end}>
              {box(40.32, 16.5)}
              {box(18.32, 5.5)}
              <Circle cx={PW / 2} cy={gy + d * 11} r={0.45} fill={CHALK} />
              <Path d={`M ${PW / 2 - 7.3} ${gy + d * 16.5} A 9.15 9.15 0 0 ${end ? 1 : 0} ${PW / 2 + 7.3} ${gy + d * 16.5}`} stroke={CHALK} strokeWidth={0.35} fill="none" />
              <Rect x={PW / 2 - 3.66} y={end ? gy : gy - 1.6} width={7.32} height={1.6} stroke={CHALK} strokeWidth={0.35} fill="rgba(255,255,255,0.1)" />
            </G>
          );
        })}
      </Svg>
      {home.map((p, i) => <Player key={'h' + i} p={p} color={homeColor} box={box} league={league} onTap={onPlayer ? () => onPlayer(p, true) : undefined} />)}
      {away.map((p, i) => <Player key={'a' + i} p={p} color={awayColor} box={box} league={league} onTap={onPlayer ? () => onPlayer(p, false) : undefined} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  pitch: { width: '100%', aspectRatio: 0.52, borderRadius: 10, overflow: 'hidden', position: 'relative' },
  // A touch wider than the widest row's spacing allows for overlap, which is
  // deliberate: the label is the only part that reaches the edges and it is
  // centred, so two long names lean into each other's whitespace rather than
  // either being cut.
  player: { position: 'absolute', width: 72, marginLeft: -36, marginTop: -26, alignItems: 'center', gap: 3 },
  numBadge: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', overflow: 'hidden' },
  numTxt: { color: '#fff', fontFamily: fonts.rowBold, fontSize: 15, lineHeight: 18, fontVariant: ['tabular-nums'], includeFontPadding: false },
  photo: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  // Centred under the disc, not in the bottom-left corner. That corner is the
  // assist badge's now, and the two were landing on top of each other on every
  // player with a photo — the shirt number sitting exactly where the boot should
  // be. Nothing else occupies the middle of the bottom edge.
  jersey: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  // The shirt laid on a slightly larger white one: a thin even trim, and the
  // whole chest left clear for a two-digit number.
  jerseyTrim: { position: 'absolute', top: -2.5, left: -2.5 },
  jerseyShape: { position: 'absolute', top: -0.5, left: -0.5 },
  jerseyNum: { fontFamily: fonts.rowBold, fontSize: 13, marginTop: 3, fontVariant: ['tabular-nums'], includeFontPadding: false },
  pNum: { fontFamily: fonts.rowMedium, color: 'rgba(255,255,255,0.7)' },
  // One corner each, nothing overlapping anything: goal top-left, rating
  // top-right, assist bottom-left, subbed-off bottom-right, shirt number centred
  // on the bottom edge between the last two.
  ratingAbs: { position: 'absolute', top: -7, right: -16 },
  // Clean white discs lifted off the grass by a soft shadow — the thick navy
  // ring they had read as clip-art.
  badge: { position: 'absolute', minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 3, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 3 },
  goalBadge: { top: -6, left: -13 },
  assistBadge: { bottom: -6, left: -13 },
  badgeCount: { fontSize: 10, fontFamily: fonts.rowBold, color: '#0B1626', marginLeft: 1, fontVariant: ['tabular-nums'] },
  subOffBadge: { position: 'absolute', bottom: -4, right: -12, width: 19, height: 19, borderRadius: 9.5, backgroundColor: '#E5484D', borderWidth: 1.5, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  // Size and line height are set per player from the name's length (nameSize).
  pName: { textAlign: 'center', fontFamily: fonts.semibold, color: '#fff', textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2 },
});
