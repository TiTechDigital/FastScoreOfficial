import { View, Text, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import StripeBox from '../components/StripeBox';
import Button from '../components/Button';
import { colors, fonts } from '../theme';

export default function Welcome() {
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.top}>
        <StripeBox label="app preview illustration" />
        <View style={styles.textWrap}>
          <Text style={styles.title}>Every score.{'\n'}Every sport.</Text>
          <Text style={styles.subtitle}>
            Live scores, stats, lineups and news for football, basketball, tennis and hockey — the
            moment it happens.
          </Text>
        </View>
      </View>
      <View style={styles.actions}>
        <Button label="Get Started" onPress={() => router.push('/signup')} />
        <Button label="I already have an account" variant="ghost" onPress={() => router.push('/signin')} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.white },
  top: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
    paddingHorizontal: 28,
    paddingTop: 36,
  },
  textWrap: { alignItems: 'center' },
  title: {
    fontFamily: fonts.condBold,
    fontSize: 34,
    lineHeight: 35,
    color: colors.ink,
    marginBottom: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    textAlign: 'center',
  },
  subtitle: { fontSize: 15, color: colors.slate, lineHeight: 22, textAlign: 'center', fontFamily: fonts.regular },
  actions: { paddingHorizontal: 24, paddingTop: 20, paddingBottom: 14, gap: 8 },
});
