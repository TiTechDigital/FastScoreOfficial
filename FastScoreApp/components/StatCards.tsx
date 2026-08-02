import { View, Text, StyleSheet } from 'react-native';
import { fonts } from '../theme';
import { useTheme } from '../store';

export type StatCard = { label: string; value: string | number; accent?: boolean; color?: string };

// 4-up grid of small stat cards.
export default function StatCards({ cards, valueSize = 24 }: { cards: StatCard[]; valueSize?: number }) {
  const t = useTheme();
  return (
    <View style={styles.grid}>
      {cards.map((c, i) => (
        <View key={i} style={[styles.card, { backgroundColor: t.card, borderColor: t.cardBorder }]}>
          <Text style={[styles.value, { fontSize: valueSize, color: c.color ?? (c.accent ? t.accent : t.text) }]}>{c.value}</Text>
          <Text style={[styles.label, { color: t.mute }]}>{c.label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', gap: 8 },
  card: { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center' },
  value: { fontFamily: fonts.condBold, marginBottom: 2 },
  label: { fontSize: 9.5, letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: fonts.medium, textAlign: 'center' },
});
