// The launch animation: the strike, the ball into the angle, and the goal
// becoming the badge.
//
// The two moving parts are the supplied clips, traced to vector frames by
// scripts/gen-intro-frames.js Ã¢â‚¬â€ change the art there, not here. What this file
// owns is the staging: where each clip sits on the screen, when it runs, and how
// the second one hands over to the badge.
//
// The clips play as a strip, not a flipbook. Every frame is mounted once, side
// by side in a row as wide as all of them, behind a window one frame across; the
// animation is a translate on that row, snapped to frame boundaries. That is the
// whole trick, and it is what makes this affordable: no state changes, no
// remounting, nothing for React to do once the strip exists. The alternative Ã¢â‚¬â€
// swapping the current frame on a timer Ã¢â‚¬â€ is a JS render per frame on the one
// thread that is already busy, because data/warm.ts is fetching the whole day
// underneath this and saturating it for the animation's full length. Everything
// animated below is a transform or an opacity on the native driver for the same
// reason.
//
// Core RN Animated, because reanimated v4 crashes this app in Expo Go (see the
// note in components/MatchRow.tsx).

import { memo, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, Animated, Easing, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useAudioPlayer, setAudioModeAsync } from 'expo-audio';
import Wordmark from './Wordmark';
import { colors, fonts } from '../theme';
import intro from '../assets/intro-frames.json';

export const BRAND_INTRO_MS = 2600;

// The beats, as fractions of the run. Keeping them in one place is what lets the
// timing be read at a glance and the whole thing be retimed by changing the
// duration above.
const KICK_FROM = 0.02;
const KICK_TO = 0.42;   // the clip at roughly its own speed
const NET_FROM = 0.40;  // the ball arrives as the boot is still following through
const NET_TO = 0.56;
const FLASH_AT = 0.56;

// Where inside the goal clip's own square the ball comes to rest, as a fraction
// of it. The flash starts there, so the light comes out of the net rather than
// the middle of the screen.
const NET_BALL = [0.30, 0.32];

// The two hits. The boot meets the ball as the strike clip opens Ã¢â‚¬â€ the ball is
// already leaving by its second frame Ã¢â‚¬â€ and the net takes it the moment the goal
// clip cuts in.
const STRIKE_AT = 0.045;

// What the generator writes: a viewBox size, a paint per palette entry, and per
// frame a list of [paint index, path data].
type Paint = {
  fill: string;
  opacity: number;
  // The figure is ink on navy, so its shapes carry a cool rim to separate them
  // from the background. Only some paints have one.
  stroke?: string;
  strokeWidth?: number;
  strokeOpacity?: number;
};
type Clip = {
  size: number;
  paint: Paint[];
  frames: [number, string][][];
};
// Via unknown: the JSON's [index, path] pairs widen to (string | number)[] on
// import, which no cast can narrow directly.
const KICK = intro.kick as unknown as Clip;
const NET = intro.net as unknown as Clip;

// One clip, played by sliding its strip of frames behind a one-frame window.
//
// The slide is a staircase: each frame's interpolation holds its value for that
// frame's whole length and jumps at the boundary, which is what the pair of
// points per frame buys. Interpolating smoothly instead would leave the window
// straddling two frames for most of the run.
function Clip({
  clip, size, from, to, t, style,
}: {
  clip: Clip;
  size: number;
  from: number;
  to: number;
  t: Animated.Value;
  style?: any;
}) {
  const n = clip.frames.length;
  const step = (to - from) / n;

  const [input, output] = useMemo(() => {
    const i: number[] = [];
    const x: number[] = [];
    for (let f = 0; f < n; f++) {
      // The tiny gap before the next frame's start keeps the input range
      // strictly increasing, which Animated requires.
      i.push(from + f * step, from + (f + 1) * step - 1e-5);
      x.push(-f * size, -f * size);
    }
    return [i, x];
  }, [from, n, size, step]);

  const translateX = t.interpolate({ inputRange: input, outputRange: output, extrapolate: 'clamp' });

  return (
    <Animated.View style={[{ width: size, height: size, overflow: 'hidden' }, style]}>
      <Animated.View style={{ flexDirection: 'row', width: size * n, transform: [{ translateX }] }}>
        {clip.frames.map((frame, f) => (
          <Svg key={f} width={size} height={size} viewBox={`0 0 ${clip.size} ${clip.size}`}>
            {frame.map(([p, d], k) => (
              <Path
                key={k}
                d={d}
                fill={clip.paint[p].fill}
                fillOpacity={clip.paint[p].opacity}
                stroke={clip.paint[p].stroke}
                strokeWidth={clip.paint[p].strokeWidth}
                strokeOpacity={clip.paint[p].strokeOpacity}
                fillRule="evenodd"
              />
            ))}
          </Svg>
        ))}
      </Animated.View>
    </Animated.View>
  );
}

type Props = { onDone: () => void };

function BrandIntro({ onDone }: Props) {
  const { width, height } = useWindowDimensions();

  // Staging. The strike sits low and slightly left, standing on its own strip of
  // grass; the ball leaves the boot towards the top left, which is where the
  // goal is, so the two clips read as one shot without anything being drawn
  // between them.
  const kickSize = width * 0.95;
  const kickLeft = width * 0.02;
  const kickTop = height * 0.50;

  const netSize = width * 0.74;
  const netLeft = width * 0.16;
  const netTop = height * 0.15;

  const flashX = netLeft + NET_BALL[0] * netSize;
  const flashY = netTop + NET_BALL[1] * netSize;
  // Far enough to cover the screen's furthest corner from wherever the ball is.
  const flashR = Math.hypot(Math.max(flashX, width - flashX), Math.max(flashY, height - flashY));

  const t = useRef(new Animated.Value(0)).current;
  const done = useRef(false);

  const finish = useMemo(() => () => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  // Two one-shot hits, cut from a CC0 recording of a ball being kicked (see
  // scripts/gen-intro-sfx.js). They are scheduled against the same clock as the
  // picture rather than fired from an animation callback, because the callback
  // fires when a tween ends and the sounds land in the middle of one.
  const strike = useAudioPlayer(require('../assets/sfx-strike.mp3'));
  const netHit = useAudioPlayer(require('../assets/sfx-net.mp3'));

  useEffect(() => {
    // playsInSilentMode defaults to true, which would mean a splash making noise
    // on a phone its owner has deliberately silenced. mixWithOthers is already
    // the default and is restated because it is the other half of not being
    // rude: whatever they were listening to keeps playing under this.
    setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' }).catch(() => {});

    const cue = (player: { play: () => void }, at: number) => setTimeout(() => {
      // A splash effect is never worth a crash.
      try { player.play(); } catch { /* no sound, carry on */ }
    }, at * BRAND_INTRO_MS);

    const timers = [cue(strike, STRIKE_AT), cue(netHit, NET_FROM)];
    return () => timers.forEach(clearTimeout);
  }, [strike, netHit]);

  useEffect(() => {
    Animated.timing(t, {
      toValue: 1,
      duration: BRAND_INTRO_MS,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start(({ finished }) => { if (finished) finish(); });
  }, [t, finish]);

  const num = (input: number[], out: number[]) => t.interpolate({ inputRange: input, outputRange: out, extrapolate: 'clamp' });

  // The scene arrives, is knocked by the ball hitting the net, and is gone by
  // the time the badge lands.
  const sceneFade = num([0, 0.05, 0.60, 0.68], [0, 1, 1, 0]);
  const shakeX = num([NET_FROM, 0.43, 0.46, 0.49, 0.52], [0, -7, 6, -3, 0]);
  const shakeY = num([NET_FROM, 0.43, 0.46, 0.49, 0.52], [0, 5, -4, 2, 0]);
  // A slow push through the strike, so the frame is still moving when it lands.
  const push = num([0, 0.42, 0.56], [1, 1.04, 1.07]);

  const kickFade = num([0, 0.05, 0.50, 0.58], [0, 1, 1, 0]);
  const netFade = num([NET_FROM - 0.02, NET_FROM, 0.62, 0.68], [0, 1, 1, 0]);
  // The net takes the ball: the corner recoils rather than the clip simply
  // appearing.
  const netPop = num([NET_FROM, 0.44, 0.50], [0.92, 1.05, 1]);

  // The corner opening up: light out of the goal, over the whole frame.
  const flashScale = num([FLASH_AT, 0.74], [0.04, 1]);
  const flashFade = num([FLASH_AT, 0.62, 0.74, 0.84], [0, 1, 1, 0]);

  // What it leaves behind: the wordmark, driven in from the left the way the
  // italic leans, overshooting a touch and settling.
  const wordFade = num([0.70, 0.76], [0, 1]);
  const wordX = num([0.70, 0.80, 0.86], [-60, 6, 0]);
  const wordScale = num([0.70, 0.80, 0.86], [1.1, 0.98, 1]);
  const shineX = num([0.90, 0.99], [-200, 320]);
  const shineFade = num([0.90, 0.92, 0.97, 0.99], [0, 1, 1, 0]);
  const ruleScale = num([0.89, 0.96], [0, 1]);
  const tagFade = num([0.93, 1], [0, 1]);

  return (
    <View style={styles.root} pointerEvents="none">
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { opacity: sceneFade, transform: [{ translateX: shakeX }, { translateY: shakeY }, { scale: push }] },
        ]}
      >
        <Clip
          clip={KICK}
          size={kickSize}
          from={KICK_FROM}
          to={KICK_TO}
          t={t}
          style={{ position: 'absolute', left: kickLeft, top: kickTop, opacity: kickFade }}
        />

        <Clip
          clip={NET}
          size={netSize}
          from={NET_FROM}
          to={NET_TO}
          t={t}
          style={{
            position: 'absolute',
            left: netLeft,
            top: netTop,
            opacity: netFade,
            transform: [{ scale: netPop }],
          }}
        />
      </Animated.View>

      <Animated.View
        style={[
          styles.flash,
          {
            left: flashX - flashR,
            top: flashY - flashR,
            width: flashR * 2,
            height: flashR * 2,
            borderRadius: flashR,
            opacity: flashFade,
            transform: [{ scale: flashScale }],
          },
        ]}
      />

      <View style={styles.stack}>
        <View style={styles.wordWrap}>
          <Animated.View style={{ opacity: wordFade, transform: [{ translateX: wordX }, { scale: wordScale }] }}>
            <Wordmark size={56} />
          </Animated.View>
          <Animated.View style={[styles.shine, { opacity: shineFade, transform: [{ translateX: shineX }, { rotate: '18deg' }] }]} />
        </View>

        <Animated.View style={[styles.rule, { transform: [{ scaleX: ruleScale }] }]} />
        <Animated.Text style={[styles.tag, { opacity: tagFade }]}>Live scores, the moment they happen</Animated.Text>
      </View>
    </View>
  );
}

export default memo(BrandIntro);

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  flash: { position: 'absolute', backgroundColor: '#FFFFFF' },
  stack: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 14 },
  wordWrap: { overflow: 'hidden', paddingHorizontal: 4 },
  shine: { position: 'absolute', top: -16, bottom: -16, width: 46, backgroundColor: 'rgba(255,255,255,0.3)' },
  rule: { width: 108, height: 2, borderRadius: 1, backgroundColor: colors.blueBright, opacity: 0.7 },
  tag: { color: 'rgba(255,255,255,0.6)', fontSize: 13, fontFamily: fonts.medium, letterSpacing: 0.3 },
});
