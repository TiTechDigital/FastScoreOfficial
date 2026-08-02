import { useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import Bolt from '../components/Bolt';
import LoadingDots from '../components/LoadingDots';
import { colors, fonts } from '../theme';

export default function Splash() {
  useEffect(() => {
    const t = setTimeout(() => router.replace('/welcome'), 1900);
    return () => clearTimeout(t);
  }, []);

  return (
    <LinearGradient
      colors={[colors.navyDeep, colors.navyDeeper]}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={styles.root}
    >
      <Bolt size={52} color={colors.blueBright} />
      <Text style={styles.title}>Fast Score</Text>
      <LoadingDots />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  title: {
    color: colors.white,
    fontSize: 32,
    fontFamily: fonts.condBold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
});
