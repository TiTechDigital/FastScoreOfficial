import { ReactNode } from 'react';
import { Text, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts } from '../theme';
import { useTheme } from '../store';

export default function TabHeader({ title, children, paddingBottom = 18 }: { title?: string; children?: ReactNode; paddingBottom?: number }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  return (
    <LinearGradient colors={[t.headerA, t.headerB]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom }}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      {children}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  title: { color: '#fff', fontFamily: fonts.condBold, fontSize: 26, textTransform: 'uppercase', letterSpacing: 0.5 },
});
