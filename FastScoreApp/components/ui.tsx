import { ReactNode, useEffect, useState } from 'react';
import { View, Text, Image, Pressable, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import { router } from 'expo-router';
import { colors, fonts } from '../theme';
import { useTheme } from '../store';
import { toHref, Nav } from '../data/nav';
import { flagForCountry } from '../data/fmb';

export function go(nav: Nav) {
  if (!nav || nav.type === 'none') return;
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

// Bench player face with the country flag as a corner badge. The circle falls
// back to the team colour when neither provider has a usable image.
export function BenchFace({ photo, photoAlt, flag, color, size = 26 }: { photo?: string; photoAlt?: string; flag?: string; color: string; size?: number }) {
  const face = usePhotoChain(photo, photoAlt);
  const show = !!face.uri;
  // With a photo, the flag is a small corner badge. Without one, the flag becomes
  // the face itself rather than leaving a dim empty disc — most squads outside the
  // big leagues have no headshots at all, and a column of blank circles said
  // nothing about anybody. The corner badge is then dropped, since the same flag
  // is already filling the circle.
  const soloFlag = !show && !!flag;
  const fw = Math.round(size * 0.52), fh = Math.round(fw * 0.7);
  return (
    <View style={{ width: size, height: size }}>
      <View style={{
        width: size, height: size, borderRadius: size / 2, overflow: 'hidden',
        backgroundColor: color, opacity: show || soloFlag ? 1 : 0.35,
      }}>
        {show ? (
          <Image
            source={{ uri: face.uri }}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, resizeMode: 'cover' }}
            onError={face.onError}
          />
        ) : soloFlag ? (
          <Image
            source={{ uri: flag }}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, resizeMode: 'cover' }}
          />
        ) : null}
      </View>
      {flag && !soloFlag ? (
        <Image
          source={{ uri: flag }}
          style={{
            position: 'absolute', bottom: -1, right: -3, width: fw, height: fh,
            borderRadius: 1.5, borderWidth: 1, borderColor: 'rgba(255,255,255,0.9)',
          }}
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
export function CompCrest({ size = 24, radius = 7, color, label, logo, fontSize }: {
  size?: number; radius?: number; color: string; label: string; logo?: string; fontSize?: number;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [logo]);
  if (!logo || broken) return <CompMono size={size} radius={radius} color={color} label={label} fontSize={fontSize} />;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Image
        source={{ uri: logo }}
        style={{ width: size, height: size, resizeMode: 'contain' }}
        onError={() => setBroken(true)}
      />
    </View>
  );
}

// The flag for a competition's country, next to the name of it. Returns nothing
// for a confederation ("Europe", "World") or a country the code table has never
// heard of, so the caller's row simply closes up rather than reserving a gap.
export function CountryFlag({ country, width = 16 }: { country?: string; width?: number }) {
  const uri = flagForCountry(country || '');
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [uri]);
  if (!uri || broken) return null;
  return (
    <Image
      source={{ uri }}
      onError={() => setBroken(true)}
      style={{ width, height: Math.round(width * 0.7), borderRadius: 2, resizeMode: 'contain' }}
    />
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle | ViewStyle[] }) {
  const t = useTheme();
  return <View style={[styles.card, { backgroundColor: t.card, borderColor: t.cardBorder }, style]}>{children}</View>;
}

export function SectionLabel({ children, style }: { children: ReactNode; style?: TextStyle }) {
  const t = useTheme();
  return <Text style={[styles.sectionLabel, { color: t.mute }, style]}>{children}</Text>;
}

export function Pill({ active, label, onPress, dark }: { active: boolean; label: string; onPress?: () => void; dark?: boolean }) {
  const t = useTheme();
  if (dark) {
    // Sits on the dark header gradient — active pill uses the team accent.
    return (
      <Pressable onPress={onPress} style={[styles.pill, { backgroundColor: active ? '#fff' : 'rgba(255,255,255,0.14)' }]}>
        <Text style={[styles.pillTxt, { color: active ? t.headerA : 'rgba(255,255,255,0.82)' }]}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} style={[styles.pill, active ? { backgroundColor: t.accent } : { backgroundColor: t.card, borderWidth: 1, borderColor: t.cardBorder }]}>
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

export function RatingChip({ value, bg, fontSize = 11, potm }: { value: string; bg: string; fontSize?: number; potm?: boolean }) {
  return (
    <View style={{
      backgroundColor: potm ? POTM_GOLD : bg, borderRadius: 4, paddingHorizontal: 3.5, paddingVertical: 1.5,
      flexDirection: 'row', alignItems: 'center', gap: 1.5,
      shadowColor: '#0B1626', shadowOpacity: 0.25, shadowRadius: 3, shadowOffset: { width: 0, height: 1 },
      // The gold border used to add a whole point of width and height on top of
      // the padding, which is what made the POTM chip read as oversized next to
      // an ordinary rating. Hairline keeps the gold edge without the bulk.
      ...(potm ? { borderWidth: StyleSheet.hairlineWidth, borderColor: '#FFE08A' } : null),
    }}>
      {potm ? <Text style={{ color: '#FFE9B0', fontSize: fontSize - 3, lineHeight: fontSize + 1 }}>★</Text> : null}
      <Text style={{ color: '#fff', fontFamily: fonts.condBold, fontSize, lineHeight: fontSize + 1 }}>{value}</Text>
    </View>
  );
}

// Two mirrored stat bars (home fills right→left, away fills left→right).
export function StatBars({ homePct, awayPct, homeColor, awayColor }: { homePct: number; awayPct: number; homeColor: string; awayColor: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: '#F1F4F9', overflow: 'hidden', flexDirection: 'row', justifyContent: 'flex-end' }}>
        <View style={{ height: '100%', borderRadius: 3, backgroundColor: homeColor, width: `${homePct}%` }} />
      </View>
      <View style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: '#F1F4F9', overflow: 'hidden' }}>
        <View style={{ height: '100%', borderRadius: 3, backgroundColor: awayColor, width: `${awayPct}%` }} />
      </View>
    </View>
  );
}

export const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.surfaceAlt },
  sectionLabel: { fontSize: 11, fontFamily: fonts.semibold, letterSpacing: 1.1, textTransform: 'uppercase', color: colors.grey },
  pill: { paddingVertical: 7, paddingHorizontal: 15, borderRadius: 20, alignSelf: 'flex-start' },
  pillOn: { backgroundColor: colors.blue },
  pillOff: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  darkPillOn: { backgroundColor: colors.white },
  darkPillOff: { backgroundColor: 'rgba(255,255,255,0.12)' },
  pillTxt: { fontSize: 13, fontFamily: fonts.semibold },
});
