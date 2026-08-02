import { View, Text, Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Field from '../components/Field';
import Button from '../components/Button';
import { ChevronLeft } from '../components/icons';
import { useStore } from '../store';
import { colors, fonts } from '../theme';

export default function Signin() {
  const { email, setEmail } = useStore();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <Pressable style={styles.back} onPress={() => router.back()} hitSlop={8}>
        <ChevronLeft size={15} color={colors.ink} />
      </Pressable>
      <Text style={styles.title}>Welcome back</Text>
      <Text style={styles.subtitle}>Sign in to pick up where you left off.</Text>
      <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@email.com" keyboardType="email-address" />
      <Field label="Password" placeholder="••••••••" secure />
      <Text style={styles.forgot}>Forgot password?</Text>
      <View style={{ flex: 1 }} />
      <Button label="Sign In" onPress={() => router.replace('/home')} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.white, paddingHorizontal: 24, paddingTop: 10, paddingBottom: 20 },
  back: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  title: { fontFamily: fonts.condBold, fontSize: 30, textTransform: 'uppercase', letterSpacing: 0.4, color: colors.ink, marginBottom: 4 },
  subtitle: { fontSize: 14, color: colors.slate, marginBottom: 26, fontFamily: fonts.regular },
  forgot: { fontSize: 13, color: colors.blue, fontFamily: fonts.semibold, textAlign: 'right' },
});
