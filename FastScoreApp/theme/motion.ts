// One motion language for the whole app.
//
// Apple-tier feel is less about any single animation than about every move
// sharing a signature — the same durations, the same curve, the same spring. New
// animations should pull their timing from here rather than inventing their own,
// so the app reads as one object in motion rather than a dozen components each
// doing their own thing.

import { Easing } from 'react-native';

export const duration = {
  instant: 120, // a control's own tap feedback
  fast: 180,    // a small state change (a chip, a toggle)
  base: 260,    // the default — most transitions
  slow: 420,    // a screen-scale move
} as const;

// A single family of curves. `standard` (decelerate) is the default for anything
// entering or settling; `accel` for things leaving; `inOut` for a move that both
// starts and ends on screen.
export const easing = {
  standard: Easing.bezier(0.2, 0, 0, 1),
  accel: Easing.bezier(0.3, 0, 1, 1),
  inOut: Easing.bezier(0.4, 0, 0.2, 1),
} as const;

// Two springs, both native-driver friendly: `snappy` for UI chrome (underlines,
// chips, sheets), `soft` for larger or heavier elements. Expressed for
// Animated.spring's physics API.
export const spring = {
  snappy: { stiffness: 220, damping: 26, mass: 1, useNativeDriver: true },
  soft: { stiffness: 150, damping: 22, mass: 1, useNativeDriver: true },
} as const;

// The legacy Animated.spring tuning (speed/bounciness) a few older call sites use,
// kept here so even those share one feel until they move to `spring` above.
export const springLegacy = { speed: 18, bounciness: 4 } as const;
