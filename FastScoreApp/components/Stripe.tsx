import { View, Text, StyleSheet } from 'react-native';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';

let uid = 0;

// Generic diagonal two-tone stripe fill (mirrors repeating-linear-gradient(135deg,...)).
export default function Stripe({ a, b, aspectRatio, label, labelColor = 'rgba(255,255,255,0.75)', step = 20, radius }: { a: string; b: string; aspectRatio?: number; label?: string; labelColor?: string; step?: number; radius?: number }) {
  const id = `s${uid++}`;
  return (
    <View style={[{ width: '100%', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, aspectRatio ? { aspectRatio } : { flex: 1 }, radius ? { borderRadius: radius } : null]}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <Pattern id={id} width={step} height={step} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <Rect width={step} height={step} fill={a} />
            <Rect width={step / 2} height={step} fill={b} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
      {label ? <Text style={{ color: labelColor, fontSize: 11, fontFamily: 'monospace' }}>{label}</Text> : null}
    </View>
  );
}
