import { View, Text, StyleSheet } from 'react-native';
import Svg, { Defs, Pattern, Path, Rect } from 'react-native-svg';

// Diagonal-stripe placeholder box — mirrors the repeating-linear-gradient in the design.
export default function StripeBox({ label }: { label: string }) {
  return (
    <View style={styles.box}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <Pattern id="stripe" width={20} height={20} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <Rect width={20} height={20} fill="#E8F0FE" />
            <Rect width={10} height={20} fill="#DCE9FD" />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#stripe)" />
      </Svg>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: '100%',
    aspectRatio: 1.1,
    borderRadius: 24,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { color: '#4F71A6', fontSize: 12, fontFamily: 'monospace' },
});
