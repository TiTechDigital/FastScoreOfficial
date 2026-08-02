import { memo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Image, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, Pattern, Rect, Line, Circle, Path } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { go, usePhotoChain } from './ui';
import { RatingChip } from './ui';
import { AssistBoot } from './icons';
import { fonts } from '../theme';
import type { Nav } from '../data/nav';

type P = { x: number; y: number; num: number; name: string; rating: string; ratingBg: string; nav: Nav; subOff?: boolean; subMin?: number | null; goals?: number; assists?: number; photo?: string; photoAlt?: string; flag?: string; potm?: boolean };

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

const PlayerName = memo(function PlayerName({ name }: { name: string }) {
  const size = nameSize(name);
  return (
    <Text
      style={[styles.pName, { fontSize: size, lineHeight: size + 1.5 }]}
      numberOfLines={2}
      ellipsizeMode="clip"
    >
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
const Player = memo(function Player({ p, color, box }: { p: P; color: string; box: { w: number; h: number } }) {
  // Percentages until the pitch has been measured — the first frame is then
  // right for everything except the outermost cells, which the second frame fixes.
  const placed = box.w > 0 && box.h > 0
    ? { left: clamp((p.x / 100) * box.w, CELL_HALF, box.w - CELL_HALF), top: clamp((p.y / 100) * box.h, CELL_TOP, box.h - CELL_BOTTOM) }
    : { left: `${p.x}%` as const, top: `${p.y}%` as const };
  const goals = p.goals || 0;
  const assists = p.assists || 0;
  // Photos are fetched from other providers after the lineup renders, so the
  // shirt-number disc is the base and the face is layered on once one loads.
  const face = usePhotoChain(p.photo, p.photoAlt);
  const photoOk = !!face.uri;
  return (
    <Pressable onPress={() => go(p.nav)} style={[styles.player, placed]}>
      <View>
        <View style={[styles.numBadge, { backgroundColor: color }]}>
          <Text style={styles.numTxt}>{p.num}</Text>
          {photoOk ? (
            <Image
              source={{ uri: face.uri }}
              style={styles.photo}
              onError={face.onError}
            />
          ) : null}
        </View>
        {photoOk ? (
          <View style={[styles.numChip, { backgroundColor: color }]}>
            <Text style={styles.numChipTxt}>{p.num}</Text>
          </View>
        ) : null}
        <View style={styles.ratingAbs}>
          <RatingChip value={p.rating} bg={p.ratingBg} fontSize={12.5} potm={p.potm} />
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
        {assists > 0 ? (
          <View style={[styles.badge, styles.assistBadge]} pointerEvents="none">
            <AssistBoot size={15} color="#0B1626" centered />
            {assists > 1 ? <Text style={styles.badgeCount}>×{assists}</Text> : null}
          </View>
        ) : null}
        {p.subOff ? (
          <View style={styles.subOffBadge}>
            <Svg width={13} height={13} viewBox="0 0 24 24">
              <Path d="M12 4L12 19M12 19L6.5 13.5M12 19L17.5 13.5" stroke="#fff" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            </Svg>
          </View>
        ) : null}
      </View>
      <PlayerName name={surname(p.name)} />
    </Pressable>
  );
});

export default function Pitch({ home, away, homeColor, awayColor }: { home: P[]; away: P[]; homeColor: string; awayColor: string }) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox((b) => (Math.abs(b.w - width) < 1 && Math.abs(b.h - height) < 1 ? b : { w: width, h: height }));
  };
  return (
    <View style={styles.pitch} onLayout={onLayout}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <Pattern id="grass" width={68} height={68} patternUnits="userSpaceOnUse">
            <Rect width={68} height={34} fill="#1F8C4D" />
            <Rect y={34} width={68} height={34} fill="#1D8248" />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#grass)" />
        <Rect x="3%" y="2%" width="94%" height="96%" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth={1.5} rx={3} />
        <Line x1="3%" y1="50%" x2="97%" y2="50%" stroke="rgba(255,255,255,0.35)" strokeWidth={1.5} />
        <Circle cx="50%" cy="50%" r={37} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth={1.5} />
        <Circle cx="50%" cy="50%" r={3} fill="rgba(255,255,255,0.5)" />
      </Svg>
      {/* penalty boxes */}
      <View style={[styles.box, styles.boxTop]} />
      <View style={[styles.sixBox, styles.sixTop]} />
      <View style={[styles.box, styles.boxBottom]} />
      <View style={[styles.sixBox, styles.sixBottom]} />
      {home.map((p, i) => <Player key={'h' + i} p={p} color={homeColor} box={box} />)}
      {away.map((p, i) => <Player key={'a' + i} p={p} color={awayColor} box={box} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  pitch: { width: '100%', aspectRatio: 0.52, borderRadius: 10, overflow: 'hidden', position: 'relative' },
  box: { position: 'absolute', left: '50%', width: 132, height: 52, marginLeft: -66, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.35)' },
  boxTop: { top: 8, borderTopWidth: 0 },
  boxBottom: { bottom: 8, borderBottomWidth: 0 },
  sixBox: { position: 'absolute', left: '50%', width: 62, height: 22, marginLeft: -31, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.3)' },
  sixTop: { top: 8, borderTopWidth: 0 },
  sixBottom: { bottom: 8, borderBottomWidth: 0 },
  // A touch wider than the widest row's spacing allows for overlap, which is
  // deliberate: the label is the only part that reaches the edges and it is
  // centred, so two long names lean into each other's whitespace rather than
  // either being cut.
  player: { position: 'absolute', width: 72, marginLeft: -36, marginTop: -26, alignItems: 'center', gap: 3 },
  numBadge: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', overflow: 'hidden' },
  numTxt: { color: '#fff', fontFamily: fonts.condBold, fontSize: 17 },
  photo: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, resizeMode: 'cover' },
  // Centred under the disc, not in the bottom-left corner. That corner is the
  // assist badge's now, and the two were landing on top of each other on every
  // player with a photo — the shirt number sitting exactly where the boot should
  // be. Nothing else occupies the middle of the bottom edge.
  numChip: { position: 'absolute', bottom: -5, left: 10, minWidth: 17, height: 16, borderRadius: 8, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.9)' },
  numChipTxt: { color: '#fff', fontFamily: fonts.condBold, fontSize: 10.5 },
  // One corner each, nothing overlapping anything: goal top-left, rating
  // top-right, assist bottom-left, subbed-off bottom-right, shirt number centred
  // on the bottom edge between the last two.
  ratingAbs: { position: 'absolute', top: -7, right: -16 },
  badge: { position: 'absolute', minWidth: 21, height: 21, borderRadius: 10.5, paddingHorizontal: 3, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#0B1626', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  goalBadge: { top: -6, left: -13 },
  assistBadge: { bottom: -6, left: -13 },
  badgeCount: { fontSize: 10, fontFamily: fonts.bold, color: '#0B1626', marginLeft: 1, fontVariant: ['tabular-nums'] },
  subOffBadge: { position: 'absolute', bottom: -4, right: -12, width: 19, height: 19, borderRadius: 9.5, backgroundColor: '#E0483E', borderWidth: 1.5, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  // Size and line height are set per player from the name's length (nameSize).
  pName: { textAlign: 'center', fontFamily: fonts.semibold, color: '#fff', textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2 },
});
