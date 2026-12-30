// The picture at the top of one of FastScore's own articles.
//
// The outlets' photographs are theirs, so an article the app wrote does not use
// them. It gets this instead: the crests (or flags) of the teams it is about, on
// the app's own navy, with the category above them. A story about no particular
// team gets the category alone.

import { View, Text, StyleSheet } from 'react-native';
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
    <View style={[styles.root, { height }]}>
      {shown.length ? (
        <View style={[styles.crests, { gap: compact ? 10 : 32 }]}>
          {shown.map((name, i) => (
            <TeamLogo key={name} source={logos[i] ? { uri: logos[i] } : undefined} name={name} color={colorFor(name)} label={mono(name)} size={crest} />
          ))}
        </View>
      ) : null}
      {category && !compact ? <Text style={styles.cat}>{category}</Text> : null}
      {category && compact && !shown.length ? <Text style={styles.catSmall} numberOfLines={2}>{category}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: '100%', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', gap: 12, backgroundColor: colors.navyDeep },
  crests: { flexDirection: 'row', alignItems: 'center' },
  cat: { color: 'rgba(255,255,255,0.75)', fontFamily: fonts.bold, fontSize: 13 },
  catSmall: { color: 'rgba(255,255,255,0.8)', fontFamily: fonts.bold, fontSize: 11, textAlign: 'center', paddingHorizontal: 6 },
});
