import { ReactNode, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import { router } from 'expo-router';
import { colors, fonts, radius } from '../theme';
import { darkBadge, noDarkBadge } from '../data/look';
import { useTheme } from '../store';
import { toHref, Nav } from '../data/nav';
import { warmProfile } from '../data/player';
import { pausePlayerWarm } from '../data/playerwarm';
import { flagForCountry, flagFallback, isFlagUrl } from '../data/fmb';
import { ratingScale } from '../data/rating';

export function go(nav: Nav) {
  if (!nav || nav.type === 'none') return;
  // A profile is the slowest page in the app — five directories, and the screen
  // cannot start until it has mounted and read its params. Starting it here buys
  // the whole navigation animation as a head start, and every tap that opens a
  // player goes through this one function.
  if (nav.type === 'player') {
    // Stand the background queue down first: this lookup is the one being waited
    // on, and it must not be queued behind twenty speculative ones.
    pausePlayerWarm();
    warmProfile(nav.name, nav.teamId, nav.full, nav.pid, {
      name: nav.name,
      club: nav.teamId,
      shirt: nav.num != null ? String(nav.num) : '',
      position: nav.pos || '',
      photo: nav.photo || '',
      country: nav.country || '',
      flag: nav.flag || '',
    });
  }
  router.push(toHref(nav));
}

// Colored circle badge with monogram/short text.
export function Avatar({ size = 32, color, label, fontSize, ring }: { size?: number; color: string; label?: string; fontSize?: number; ring?: boolean }) {
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2, backgroundColor: color,
        alignItems: 'center', justifyContent: 'center',
        ...(ring ? { borderWidth: 3, borderColor: 'rgba(255,255,255,0.16)' } : null),
      }}
    >
      {label ? (
        <Text style={{ color: '#fff', fontSize: fontSize ?? Math.round(size * 0.32), fontFamily: fonts.bold, letterSpacing: 0.4 }}>{label}</Text>
      ) : null}
    </View>
  );
}

// Player faces come from two thin buckets that miss different players — FotMob
// first, ESPN's own headshot second — so they are tried in order and the caller
// falls back to a plain badge only once both have failed. The URLs arrive after
// the first render (the supplement resolves late), so the cursor resets on a
// change of URL list.
export function usePhotoChain(photo?: string, photoAlt?: string) {
  const urls = [photo, photoAlt].filter(Boolean) as string[];
  const key = urls.join('|');
  const [i, setI] = useState(0);
  useEffect(() => { setI(0); }, [key]);
  return { uri: i < urls.length ? urls[i] : undefined, onError: () => setI((n) => n + 1) };
}

// Bench player face with a corner badge. The circle falls back to the team colour
// when neither provider has a usable image.
//
// `crest` wins over `flag` when it is there, and it is only ever there on an
// international: FotMob publishes a player's club on a representative side's
// sheet and omits it on a club fixture (see FmbPerson.clubId in data/fmb.ts). On
// a national-team sheet the flag is the same flag on all twenty-two shirts and
// says nothing, while the club badge is the one thing a reader wants.
export function BenchFace({ photo, photoAlt, flag, crest, color, size = 26, num, initials }: { photo?: string; photoAlt?: string; flag?: string; crest?: string; color: string; size?: number; num?: string | number; initials?: string }) {
  const face = usePhotoChain(photo, photoAlt);
  const show = !!face.uri;
  // With a photo, the flag is a small corner badge. Without one, the flag becomes
  // the face itself rather than leaving a dim empty disc — most squads outside the
  // big leagues have no headshots at all, and a column of blank circles said
  // nothing about anybody. The corner badge is then dropped, since the same flag
  // is already filling the circle.
  const badge = crest || flag;
  // On a page's own header the circle is the person, so a big one keeps the
  // silhouette and the flag stays a corner badge: a 58pt flag in its place read
  // as a picture of a flag, not of a player.
  const big = size >= 48;
  const soloFlag = !show && !!badge && !big;
  // No picture of any kind: his shirt number says more than a blank head.
  const shirt = !show && !badge && num != null && num !== '' ? String(num) : !show && !badge && initials ? initials : '';
  // A flag is a rectangle, a crest is square — giving the crest a flag's 7:10 box
  // squashes every badge on an international sheet.
  // The corner badge. A crest is square; a country flag is a proper rectangle so
  // the whole flag is visible and the country is actually recognisable — a round
  // puck cropped it to an unreadable disc. Bigger than before, too.
  const fw = Math.round(size * (big ? 0.38 : 0.54)), fh = crest ? fw : Math.round(fw * 0.66);
  return (
    <View style={{ width: size, height: size }}>
      <View style={{
        width: size, height: size, borderRadius: size / 2, overflow: 'hidden',
        // A headshot sits on a neutral backing with a thin ring in the team
        // colour, the way the big apps frame a face; the club colour behind a
        // transparent cut-out read as a coloured blob round every head.
        backgroundColor: show ? '#E8ECF2' : big || shirt ? '#33435C' : color, opacity: show || soloFlag || big || shirt ? 1 : 0.45,
        alignItems: 'center', justifyContent: 'center',
        ...(show ? { borderWidth: Math.max(1, size / 18), borderColor: color } : null),
      }}>
        {show ? (
          <Image
            source={{ uri: face.uri }}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            contentFit="cover"
            contentPosition="top"
            transition={150}
            onError={face.onError}
          />
        ) : soloFlag && !crest ? (
          <Flag uri={badge} width={size} height={size} />
        ) : soloFlag ? (
          <Image
            source={{ uri: badge }}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            contentFit="cover"
          />
        ) : shirt ? (
          <Text style={{ color: '#fff', fontSize: Math.round(size * 0.46), fontFamily: fonts.rowBold, fontVariant: ['tabular-nums'], includeFontPadding: false }}>{shirt}</Text>
        ) : (
          <MaterialCommunityIcons name="account" size={Math.round(size * 0.78)} color={big ? 'rgba(255,255,255,0.65)' : '#fff'} style={{ position: 'absolute', bottom: -Math.round(size * 0.1), alignSelf: 'center' }} />
        )}
      </View>
      {badge && !soloFlag && !crest ? (
        <Flag
          uri={badge}
          width={fw}
          height={fh}
          style={{ position: 'absolute', bottom: big ? 2 : -2, right: big ? 0 : -4, borderRadius: 2, borderWidth: 1, borderColor: '#fff' }}
        />
      ) : badge && !soloFlag ? (
        <Image
          source={{ uri: badge }}
          style={{
            position: 'absolute', bottom: -1, right: -3, width: fw, height: fh,
            // A crest is its own shape and carries no border: the white hairline
            // exists to lift a flag off a dark shirt, and around a transparent
            // badge it draws a box with nothing in it.
            borderRadius: crest ? 0 : 2.5,
            borderWidth: crest ? 0 : 1,
            borderColor: '#fff',
          }}
          contentFit={crest ? 'contain' : 'cover'}
        />
      ) : null}
    </View>
  );
}

// Rounded-square competition monogram.
export function CompMono({ size = 24, radius = 7, color, label, fontSize }: { size?: number; radius?: number; color: string; label: string; fontSize?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: fontSize ?? 8.5, fontFamily: fonts.bold, letterSpacing: 0.2 }}>{label}</Text>
    </View>
  );
}

// The competition's real badge, with the monogram as the floor. Only some
// sections have a logo URL at all (see Sec in data/espn.ts) and a URL is not a
// promise that the file exists, so a failed load falls back to exactly what this
// header used to draw rather than leaving a hole.
export function CompCrest({ size = 24, radius = 7, color, label, logo, fontSize, onDark }: {
  size?: number; radius?: number; color: string; label: string; logo?: string; fontSize?: number; onDark?: boolean;
}) {
  const t = useTheme();
  const [broken, setBroken] = useState(false);
  const [, redraw] = useState(0);
  useEffect(() => { setBroken(false); }, [logo]);
  if (!logo || broken) return <CompMono size={size} radius={radius} color={color} label={label} fontSize={fontSize} />;
  const night = onDark || t.dark ? darkBadge(logo) : '';
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Image
        source={{ uri: night || logo }}
        style={{ width: size, height: size }}
            contentFit="contain"
        onError={() => { if (night) { noDarkBadge(night); redraw((n) => n + 1); } else setBroken(true); }}
      />
    </View>
  );
}

// Where the flag sits inside ESPN's 500×500 canvas: x 20–480 for every country,
// and centred vertically at about 313 tall (measured across a dozen flags, from
// 307 for Switzerland to 332 for England).
const FLAG_W = 460 / 500;
const FLAG_H = 313 / 500;

/**
 * A national flag, square-cornered, filling a width × height box. ESPN serves
 * the flag on a transparent square canvas, so drawn as-is it would sit small in
 * the middle of its box; it is scaled up and cropped to the flag instead. If
 * ESPN has no flag for the code, FotMob's (a disc) is drawn whole as a fallback.
 * Anything that is not a flagUrl is drawn as a plain image.
 */
export function Flag({ uri, width, height, style }: { uri: string; width: number; height: number; style?: ViewStyle }) {
  const [fallback, setFallback] = useState(false);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setFallback(false); setBroken(false); }, [uri]);
  if (!uri || broken) return null;
  const alt = flagFallback(uri);
  if (!isFlagUrl(uri) || fallback) {
    const src = fallback ? alt : uri;
    // `cover` + `overflow:hidden` so a FotMob flag disc (or any fallback) fills
    // the whole box and is clipped to the badge's rounded/circular shape —
    // `contain` without clipping left the circle part-empty around the disc.
    return (
      <View style={[{ width, height, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, style]}>
        <Image source={{ uri: src }} style={{ width, height }}
            contentFit="cover" onError={() => setBroken(true)} />
      </View>
    );
  }
  const s = Math.max(width / FLAG_W, height / FLAG_H);
  return (
    <View style={[{ width, height, overflow: 'hidden' }, style]}>
      <Image
        source={{ uri }}
        style={{ position: 'absolute', width: s, height: s, left: (width - s) / 2, top: (height - s) / 2 }}
        onError={() => (alt ? setFallback(true) : setBroken(true))}
      />
    </View>
  );
}

// The flag for a competition's country, next to the name of it. Returns nothing
// for a confederation ("Europe", "World") or a country the code table has never
// heard of, so the caller's row simply closes up rather than reserving a gap.
export function CountryFlag({ country, width = 16 }: { country?: string; width?: number }) {
  const uri = flagForCountry(country || '');
  if (!uri) return null;
  return <Flag uri={uri} width={width} height={Math.round(width * 0.68)} />;
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle | ViewStyle[] }) {
  const t = useTheme();
  return <View style={[styles.card, { backgroundColor: t.card }, style]}>{children}</View>;
}

/**
 * The line between two rows of a list, drawn the way the platforms draw it: it
 * starts where the row's text starts, not at the card's edge. `inset` is that
 * distance. Goes last inside the row; the final row has none.
 */
export function Separator({ inset = 0 }: { inset?: number }) {
  const t = useTheme();
  return <View pointerEvents="none" style={{ position: 'absolute', left: inset, right: 0, bottom: 0, height: StyleSheet.hairlineWidth, backgroundColor: t.divider }} />;
}

export function SectionLabel({ children, style }: { children: ReactNode; style?: TextStyle }) {
  const t = useTheme();
  return <Text style={[styles.sectionLabel, { color: t.text }, style]}>{children}</Text>;
}

export function Pill({ active, label, onPress, dark }: { active: boolean; label: string; onPress?: () => void; dark?: boolean }) {
  const t = useTheme();
  if (dark) {
    // Sits on the dark header.
    return (
      <Pressable onPress={onPress} style={[styles.pill, { backgroundColor: active ? '#fff' : 'rgba(255,255,255,0.14)' }]}>
        <Text style={[styles.pillTxt, { color: active ? t.header : 'rgba(255,255,255,0.82)' }]}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} style={[styles.pill, active ? { backgroundColor: t.accent } : { backgroundColor: t.surface }]}>
      <Text style={[styles.pillTxt, { color: active ? t.onAccent : t.sub }]}>{label}</Text>
    </Pressable>
  );
}

export function FormBadge({ letter, color, size = 20, fontSize = 10.5, radius = 6 }: { letter: string; color: string; size?: number; fontSize?: number; radius?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize, fontFamily: fonts.bold }}>{letter}</Text>
    </View>
  );
}

// Player of the match: the best rating on the pitch, in gold with a star. There
// is no separate "POTM" field in any of the three feeds — the highest rating is
// the award, which is how the providers pick it too.
export const POTM_GOLD = '#C8901A';

export { ratingScale };

export function RatingChip({ value, bg, fontSize = 11, potm }: { value: string; bg: string; fontSize?: number; potm?: boolean }) {
  const n = parseFloat(String(value));
  const shown = isFinite(n) ? n.toFixed(1) : value;
  const fill = isFinite(n) ? ratingScale(n) : bg;
  // A fixed height with the digits centred in it, white on every band, in the
  // heaviest cut of the body face — compared side by side against Roboto Bold
  // and the condensed face, it is the one that stays crisp at list size.
  const h = Math.round(fontSize * 1.72);
  return (
    <View style={{
      backgroundColor: fill, height: h, minWidth: Math.round(fontSize * 2.3), borderRadius: Math.round(h * 0.3),
      paddingHorizontal: Math.round(fontSize * 0.35),
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ color: '#fff', fontFamily: fonts.heavy, fontSize, letterSpacing: -0.3, fontVariant: ['tabular-nums'], includeFontPadding: false, textAlignVertical: 'center' }} allowFontScaling={false}>{shown}</Text>
      {/* Player of the match: a gold star on the chip's corner, not a gold chip
          — the number keeps the colour of its band. */}
      {potm ? (
        <View style={{ position: 'absolute', top: -fontSize * 0.45, right: -fontSize * 0.45, width: fontSize * 1.05, height: fontSize * 1.05, borderRadius: fontSize, backgroundColor: POTM_GOLD, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#fff' }}>
          <MaterialCommunityIcons name="star" size={fontSize * 0.7} color="#fff" />
        </View>
      ) : null}
    </View>
  );
}

// Two mirrored stat bars (home fills right→left, away fills left→right).
export function StatBars({ homePct, awayPct, homeVal, awayVal, homeColor, awayColor }: { homePct: number; awayPct: number; homeVal?: any; awayVal?: any; homeColor: string; awayColor: string }) {
  // Nothing happened, nothing drawn: the feeds floor a share at 5% (and call
  // 0–0 an even split), which filled in a bar for a side with none.
  const none = (x: any) => parseFloat(String(x)) === 0;
  // The empty track in the theme's inset colour — a fixed light grey drew
  // bright bars across every row of the Stats tab on the dark theme.
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: t.surface, overflow: 'hidden', flexDirection: 'row', justifyContent: 'flex-end' }}>
        <View style={{ height: '100%', borderRadius: 3, backgroundColor: homeColor, width: `${none(homeVal) ? 0 : homePct}%` }} />
      </View>
      <View style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: t.surface, overflow: 'hidden' }}>
        <View style={{ height: '100%', borderRadius: 3, backgroundColor: awayColor, width: `${none(awayVal) ? 0 : awayPct}%` }} />
      </View>
    </View>
  );
}

export const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: radius.lg },
  sectionLabel: { fontSize: 14, fontFamily: fonts.bold, letterSpacing: -0.1, color: colors.ink },
  pill: { paddingVertical: 7, paddingHorizontal: 14, borderRadius: radius.md, alignSelf: 'flex-start' },
  pillOn: { backgroundColor: colors.blue },
  pillOff: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  darkPillOn: { backgroundColor: colors.white },
  darkPillOff: { backgroundColor: 'rgba(255,255,255,0.12)' },
  pillTxt: { fontSize: 13, fontFamily: fonts.semibold },
});
