// Accessibility signals the UI reacts to.
//
// Reduce Motion is an explicit platform accessibility setting (iOS: Settings →
// Accessibility → Motion; Android: Remove animations). Honouring it — swapping
// looping/▶springing animations for a still resting state — is something Apple's
// design juries look for, and it is the right thing regardless: continuous motion
// is nauseating or distracting for some people.
//
// The value is cached module-wide so a component has the right answer on its very
// first render, not a frame of animation before the listener fires.

import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

let cached = false;
AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { cached = v; }).catch(() => {});

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(cached);
  useEffect(() => {
    let on = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (on) { cached = v; setReduced(v); } }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => { cached = v; setReduced(v); });
    return () => { on = false; sub.remove(); };
  }, []);
  return reduced;
}
