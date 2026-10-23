// The app's Pressable: React Native's, with the press response a native app has
// built in. The core one gives no sign at all that a touch landed, which is the
// single most "web page" thing about a screen — a card or a chip that does not
// react under the finger reads as an image of a button.
//
// A drop-in: same props, same ref. It dims while pressed (the iOS idiom) and
// ripples on Android. A caller that styles its own pressed state — passes
// `style` as a function, or an `android_ripple` — is left exactly as it was, so
// the match rows keep their highlight. A Pressable with nothing to do (no
// handler, or disabled) does not react either.

import { forwardRef } from 'react';
import { Pressable as RNPressable, Platform, type PressableProps } from 'react-native';

const PRESSED_OPACITY = 0.55;

// The ref is typed loosely on purpose: this RN version types a View instance
// differently from what callers hold, and a ref is only ever passed through.
const Pressable = forwardRef<any, PressableProps>(function Pressable(props, ref) {
  const { style, android_ripple, disabled, onPress, onLongPress } = props;
  const owns = typeof style === 'function' || !!android_ripple;
  const reacts = !disabled && (!!onPress || !!onLongPress);
  if (owns || !reacts) return <RNPressable ref={ref} {...props} />;
  return (
    <RNPressable
      ref={ref}
      {...props}
      // Android's ripple reads as the platform; on iOS the dim is the idiom.
      android_ripple={Platform.OS === 'android' ? { color: 'rgba(127,127,127,0.18)', foreground: true } : undefined}
      style={({ pressed }) => [style as any, pressed && Platform.OS === 'ios' && { opacity: PRESSED_OPACITY }]}
    />
  );
});

export default Pressable;
