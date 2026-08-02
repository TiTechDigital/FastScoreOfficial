import { useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import TabHeader from '../../components/TabHeader';
import Stripe from '../../components/Stripe';
import { Card } from '../../components/ui';
import { NEWS } from '../../data/model';
import { fonts } from '../../theme';
import { useTheme } from '../../store';
import type { Theme } from '../../theme/theme';

export default function News() {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <View style={styles.root}>
      <TabHeader title="News" />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        {NEWS.map((n) => (
          <Card key={n.id} style={{ overflow: 'hidden' }}>
            <Stripe a={n.stripeA} b={n.stripeB} aspectRatio={2.2} label={`photo — ${n.category}`} />
            <View style={{ padding: 12, paddingTop: 12, paddingBottom: 14 }}>
              <Text style={styles.title}>{n.title}</Text>
              <Text style={styles.meta}>{n.meta}</Text>
            </View>
          </Card>
        ))}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  body: { padding: 14, paddingBottom: 24, gap: 14 },
  title: { fontSize: 15, fontFamily: fonts.semibold, color: t.text, lineHeight: 20, marginBottom: 6 },
  meta: { fontSize: 11, color: t.mute, letterSpacing: 0.4, fontFamily: fonts.regular },
});
