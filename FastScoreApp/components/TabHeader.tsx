import { ReactNode } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts } from '../theme';
import { useTheme } from '../store';

export default function TabHeader({ title, children, paddingBottom = 14 }: { title?: string; children?: ReactNode; paddingBottom?: number }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  return (
    <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom, backgroundColor: t.header }}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { color: '#fff', fontFamily: fonts.bold, fontSize: 24, letterSpacing: -0.3 },
});
