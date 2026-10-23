import { useEffect, useState } from 'react';
import { View, Image, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useLeagueLogo } from '../data/day';

// The competition's real badge on an Honours row, with the gold trophy glyph
// as the fallback — while a badge for it hasn't been seen yet, and for
// whatever competition this app has no fixture (recent, current or upcoming)
// for at all. See data/day.ts's leagueLogoFor: this only ever knows what the
// Home list's own feeds have already turned up, so a rare or long-retired
// competition on someone's honours list keeps the glyph for good, which is
// fine — it degrades to exactly what this row used to always look like.
//
// `plain` skips the badge and always draws the cup — for a list where only some
// competitions would have a badge and the mix looks worse than none.
export default function TrophyLogo({ name, size = 26, plain = false }: { name: string; size?: number; plain?: boolean }) {
  const [dead, setDead] = useState(false);
  const found = useLeagueLogo(name);
  const url = plain ? '' : found;

  // A new competition in the same mounted row (list recycling) starts clean.
  useEffect(() => { setDead(false); }, [name]);

  if (url && !dead) {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Image
          source={{ uri: url }}
          style={{ width: size, height: size }}
          resizeMode="contain"
          onError={() => setDead(true)}
        />
      </View>
    );
  }
  return (
    <View style={[styles.fallback, { width: size, height: size, borderRadius: Math.round(size / 4) }]}>
      <MaterialCommunityIcons name="trophy" size={Math.round(size * 0.55)} color="#C8901A" />
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { backgroundColor: 'rgba(200,144,26,0.18)', alignItems: 'center', justifyContent: 'center' },
});
