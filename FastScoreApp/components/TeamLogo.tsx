import { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { fonts } from '../theme';
import { teamImage } from '../data/api';
import { useCrest } from '../data/crest';
import { nationalFlag } from '../data/fmb';
import { useTheme } from '../store';
import { darkBadge, nightCrest, noDarkBadge } from '../data/look';
import { Flag } from './ui';

const urlOfSrc = (src: any): string => (typeof src === 'string' ? src : String(src?.uri || ''));

// The same badge at the resolution that is always published. Only FotMob serves
// per-size files, and only its largest is ever missing.
const fallbackOf = (src: any): any => {
  const url = typeof src === 'string' ? src : src?.uri;
  return url && /_large\.png$/.test(url) ? { uri: url.replace('_large.png', '.png') } : null;
};

// Real club crest with a coloured-monogram fallback (used when there's no API
// id, or the image fails to load). Matches the old Avatar footprint.
//
// `name` is optional and only used to improve the badge: Flashscore serves its
// crests at 30×30, which is smaller than this draws them, so a club named here
// gets a 256×256 one resolved in the background (data/crest.ts). Without a name
// the row simply keeps whatever its feed gave it.
//
// `ring` outlines the monogram on a match header; a real crest has its own shape
// and gets no circle. `onDark`: the badge sits on a dark surface whatever the
// theme (every header does), so its dark-background artwork is the one to draw.
export default function TeamLogo({ id, source, name, color, label, size = 32, fontSize, ring, onDark }: { id?: number | string | null; source?: any; name?: string; color: string; label?: string; size?: number; fontSize?: number; ring?: boolean; onDark?: boolean }) {
  // `failed`: the badge the feed gave 404'd, so the smaller variant is being
  // tried. `dead`: that failed too, and the monogram is all that is left.
  const [failed, setFailed] = useState(false);
  const [dead, setDead] = useState(false);
  // Tracked separately from `failed`: a resolved badge that 404s must fall back
  // to the small one the feed supplied, not all the way to the monogram.
  const [upgradeFailed, setUpgradeFailed] = useState(false);
  const [, redraw] = useState(0);
  const t = useTheme();
  const ringStyle = ring ? { borderWidth: 3, borderColor: 'rgba(255,255,255,0.16)' } : null;

  const better = useCrest(name, source);
  const own = source ?? (id != null ? teamImage(id) : null);
  const chosen = better && !upgradeFailed ? { uri: better } : own;
  // FotMob's 256×256 file is missing for a minority of clubs (403, while the
  // plain id serves 200), and a row built straight from a fixture feed carries
  // that URL without anyone having checked it. Rather than dropping to a
  // monogram, the smaller file of the same badge is tried first.
  const feed = failed ? fallbackOf(chosen) : chosen;
  const night = onDark || ring || t.dark ? nightCrest(name) || darkBadge(urlOfSrc(feed)) : '';
  const src = night ? { uri: night } : feed;

  // A new club in the same mounted row (list recycling) starts clean.
  useEffect(() => { setFailed(false); setDead(false); setUpgradeFailed(false); }, [name]);
  // A resolved badge arriving after the feed's own one failed — or after there
  // never was one — has to un-fail the row. Without this the monogram drawn
  // while the lookup was still running stayed for the life of the screen, which
  // is exactly the case data/crest.ts exists to fix.
  useEffect(() => { if (better) { setFailed(false); setDead(false); } }, [better]);

  // A national side is drawn as its flag, a square-cornered rectangle, rather
  // than whatever badge the feed carried — FotMob's are discs.
  const flag = nationalFlag(name || '');
  if (flag) {
    return (
      <View style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }]}>
        <Flag uri={flag} width={size} height={Math.round(size * 0.68)} />
      </View>
    );
  }

  if (src && !dead) {
    // No plate behind the crest. Every source serves these as PNGs with a
    // transparent background, so the white disc was drawing a circle the badge
    // did not have — and clipping the corners off the square ones that overflowed
    // it. The image also gets the full box now rather than 82% of it, which is
    // free resolution on a badge that was already being upscaled.
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {/* expo-image, not the core Image: it downsamples a 500px crest to a
            20pt badge at full quality, where the core one's Android resize was
            what left badges soft. Cached to disk, so scrolling back past a row
            does not fetch it again. */}
        <Image
          source={src as any}
          style={{ width: size, height: size }}
          contentFit="contain"
          cachePolicy="memory-disk"
          recyclingKey={name || urlOfSrc(src)}
          transition={120}
          onError={() => {
            if (night) { noDarkBadge(night); redraw((n) => n + 1); }
            else if (better && !upgradeFailed) setUpgradeFailed(true);
            else if (!failed && fallbackOf(chosen)) setFailed(true);
            else setDead(true);
          }}
        />
      </View>
    );
  }
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }, ringStyle]}>
      {label ? <Text style={[styles.txt, { fontSize: fontSize ?? Math.round(size * 0.32) }]}>{label}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  txt: { color: '#fff', fontFamily: fonts.bold, letterSpacing: 0.4 },
});
