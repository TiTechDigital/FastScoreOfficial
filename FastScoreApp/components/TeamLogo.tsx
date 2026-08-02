import { useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { fonts } from '../theme';
import { teamImage } from '../data/api';

// Real club crest with a coloured-monogram fallback (used when there's no API
// id, or the image fails to load). Matches the old Avatar footprint.
export default function TeamLogo({ id, source, color, label, size = 32, fontSize, ring }: { id?: number | string | null; source?: any; color: string; label?: string; size?: number; fontSize?: number; ring?: boolean }) {
  const [failed, setFailed] = useState(false);
  const ringStyle = ring ? { borderWidth: 3, borderColor: 'rgba(255,255,255,0.16)' } : null;
  const src = source ?? (id != null ? teamImage(id) : null);

  if (src && !failed) {
    return (
      <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, ringStyle]}>
        <Image
          source={src as any}
          style={{ width: size * 0.82, height: size * 0.82 }}
          resizeMode="contain"
          onError={() => setFailed(true)}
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
