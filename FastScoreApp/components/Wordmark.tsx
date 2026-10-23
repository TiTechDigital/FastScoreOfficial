// The FastScore wordmark: one word, heavy condensed italic, the second half in
// the brand blue. Set as a single Text so the slanted letters keep their own
// spacing — split into one Text per letter, italic glyphs collide or gap.

import { Text, StyleSheet, type TextStyle } from 'react-native';
import { colors, fonts } from '../theme';

type Props = { size?: number; color?: string; accent?: string; style?: TextStyle };

export default function Wordmark({ size = 52, color = colors.white, accent = colors.blueBright, style }: Props) {
  return (
    <Text
      style={[styles.word, { fontSize: size, lineHeight: size * 1.1, color }, style]}
      accessibilityRole="header"
      accessibilityLabel="FastScore"
      allowFontScaling={false}
    >
      FAST<Text style={{ color: accent }}>SCORE</Text>
    </Text>
  );
}

const styles = StyleSheet.create({
  // The right padding is room for the last letter's slant, which otherwise
  // overhangs the box and gets clipped by anything with overflow hidden.
  word: { fontFamily: fonts.brand, letterSpacing: -0.5, paddingRight: 6, includeFontPadding: false },
});
