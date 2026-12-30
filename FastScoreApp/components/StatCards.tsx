import { View, Text, StyleSheet } from 'react-native';
import { fonts, radius } from '../theme';
import { useTheme } from '../store';

export type StatCard = { label: string; value: string | number; accent?: boolean; color?: string };

// Up to four figures side by side: one surface, split by hairlines. A box per
// figure made four cards out of one fact line.
export default function StatCards({ cards, valueSize = 24 }: { cards: StatCard[]; valueSize?: number }) {
  const t = useTheme();
  return (
    <View style={[styles.group, { backgroundColor: t.card }]}>
      {cards.map((c, i) => (
        <View key={i} style={[styles.cell, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.divider }]}>
          <Text style={[styles.value, { fontSize: valueSize, color: c.color ?? (c.accent ? t.accent : t.text) }]}>{c.value}</Text>
          <Text style={[styles.label, { color: t.mute }]}>{c.label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', borderRadius: radius.lg, paddingVertical: 12 },
  cell: { flex: 1, paddingHorizontal: 6, alignItems: 'center' },
  value: { fontFamily: fonts.rowBold, marginBottom: 2 },
  label: { fontSize: 12, fontFamily: fonts.medium, textAlign: 'center' },
});
