import { Text, StyleSheet, ViewStyle } from 'react-native';
import Pressable from './Pressable';
import { colors, fonts, radius } from '../theme';
import { useTheme } from '../store';

type Props = {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'ghost' | 'soft';
  style?: ViewStyle;
};

export default function Button({ label, onPress, variant = 'primary', style }: Props) {
  const t = useTheme();
  const primary = variant === 'primary';
  const soft = variant === 'soft';
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        primary ? [styles.primary, { backgroundColor: t.accent }] : soft ? [styles.soft, { backgroundColor: t.surface }] : styles.ghost,
        pressed && { opacity: 0.85 },
        style,
      ]}
    >
      <Text
        style={[
          styles.label,
          primary ? [styles.labelPrimary, { color: t.onAccent }] : soft ? [styles.labelSoft, { color: t.sub }] : [styles.labelGhost, { color: t.accent }],
        ]}
      >{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  primary: { height: 52, backgroundColor: colors.blue },
  ghost: { height: 48, backgroundColor: 'transparent' },
  soft: { height: 52, backgroundColor: colors.surface },
  label: { fontFamily: fonts.semibold },
  labelPrimary: { color: colors.white, fontSize: 16 },
  labelGhost: { color: colors.blue, fontSize: 15 },
  labelSoft: { color: colors.slate, fontSize: 15 },
});
