// The picture at the top of one of FastScore's own articles.
//
// The outlets' photographs are theirs, so an article the app wrote does not use
// them. It gets this instead: the crests (or flags) of the teams it is about, on
// the app's own navy, with the category above them. A story about no particular
// team gets the category alone.

import { View, Text, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import TeamLogo from './TeamLogo';
import { colorFor, mono } from '../data/espn';
import { colors, fonts } from '../theme';

export default function NewsArt({ teams = [], logos = [], category, height, compact = false }: {
  teams?: string[];
  /** Crest URLs in the same order as `teams`, when known; otherwise looked up by name. */
  logos?: string[];
  category?: string;
  height: number;
  compact?: boolean;
}) {
  const shown = teams.slice(0, compact ? 2 : 3);
  const crest = compact ? Math.round(height * 0.42) : Math.min(76, Math.round(height * 0.34));
  return (
    <LinearGradient
      colors={[colors.navyDeep, colors.navyDeeper]}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={[styles.root, { height }]}
    >
      {/* Faint rings, the same decoration as the match and club headers. */}
      <View style={[styles.ring, { width: height * 1.6, height: height * 1.6, borderRadius: height, right: -height * 0.6, top: -height * 0.5 }]} />
      <View style={[styles.ring, { width: height, height, borderRadius: height / 2, left: -height * 0.35, bottom: -height * 0.45 }]} />

      {shown.length ? (
        <View style={[styles.crests, { gap: compact ? 6 : 22 }]}>
          {shown.map((name, i) => (
            <View key={name} style={[styles.plate, { width: crest + (compact ? 10 : 22), height: crest + (compact ? 10 : 22), borderRadius: (crest + 22) / 2 }]}>
              <TeamLogo source={logos[i] ? { uri: logos[i] } : undefined} name={name} color={colorFor(name)} label={mono(name)} size={crest} />
            </View>
          ))}
        </View>
      ) : null}
      {category && !compact ? <Text style={styles.cat}>{category}</Text> : null}
      {category && compact && !shown.length ? <Text style={styles.catSmall} numberOfLines={2}>{category}</Text> : null}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: { width: '100%', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', gap: 12 },
  ring: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255,255,255,0.06)' },
  crests: { flexDirection: 'row', alignItems: 'center' },
  plate: { backgroundColor: 'rgba(255,255,255,0.07)', alignItems: 'center', justifyContent: 'center' },
  cat: { color: 'rgba(255,255,255,0.75)', fontFamily: fonts.bold, fontSize: 13, letterSpacing: 0.4, textTransform: 'uppercase' },
  catSmall: { color: 'rgba(255,255,255,0.8)', fontFamily: fonts.bold, fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', textAlign: 'center', paddingHorizontal: 6 },
});
