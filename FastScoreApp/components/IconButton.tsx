// A bare icon you can tap: no plate behind it, a 44pt target around it.
//
// Toolbar icons on both platforms are drawn straight onto the bar. Setting each
// one in its own translucent circle is a website's idea of a button, and at 34pt
// it was also under the smallest target either platform asks for. The response is
// the platform's own: a round ripple on Android, a dim on iOS.

import { forwardRef } from 'react';
import { Platform, Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

type Props = Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> };

const IconButton = forwardRef<any, Props>(function IconButton({ style, ...rest }, ref) {
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      {...rest}
      android_ripple={{ color: 'rgba(255,255,255,0.2)', borderless: true, radius: 22 }}
      style={({ pressed }) => [styles.btn, style, pressed && Platform.OS === 'ios' && { opacity: 0.55 }]}
    />
  );
});

export default IconButton;

const styles = StyleSheet.create({
  btn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
