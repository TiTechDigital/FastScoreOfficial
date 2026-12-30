// The Home tour: a short walk over the real controls — each one lit in a box with
// a tip beside it (components/Tour.tsx). Started from Settings. It used to open by
// itself on the first Home, straight after five slides and the follow screen,
// which made three introductions before the first score.
//
// Screens mark what can be pointed at with `tourRef(key)`; the overlay measures
// those views when their step comes up and skips any that are not on screen.

import { useEffect, useState } from 'react';
import { Dimensions } from 'react-native';

export type TourStep = { key: string; title: string; body: string };

export const TOUR_STEPS: TourStep[] = [
  { key: 'dates', title: 'Pick a day', body: 'Step a day with the arrows, or tap the date for the calendar.' },
  { key: 'livePill', title: 'Live right now', body: 'Only the matches in play, with scores and minutes updating as they happen.' },
  { key: 'search', title: 'Find anything', body: 'Teams, players and competitions, from anywhere in the world.' },
  { key: 'bell', title: 'Your alerts', body: 'Choose which kick-offs, goals and results reach your lock screen.' },
  { key: 'tab.favorites', title: 'Your teams first', body: 'Star a club on its page and its matches collect here.' },
  { key: 'tab.settings', title: 'Make it yours', body: 'Dark or light, alerts and more. This tour is here whenever you want it.' },
];

const targets = new Map<string, any>();
const refFns = new Map<string, (node: any) => void>();

/** A stable callback ref that marks a view as the target for `key`. */
export function tourRef(key: string) {
  let fn = refFns.get(key);
  if (!fn) {
    fn = (node: any) => { if (node) targets.set(key, node); else targets.delete(key); };
    refFns.set(key, fn);
  }
  return fn;
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Where the target sits in the window, or null when it is not on screen. */
export function measureTarget(key: string): Promise<Rect | null> {
  const node = targets.get(key);
  if (!node?.measureInWindow) return Promise.resolve(null);
  return new Promise((res) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; res(null); } }, 400);
    node.measureInWindow((x: number, y: number, w: number, h: number) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      // Off the edge of the screen (scrolled away, or a tab not drawn) counts
      // as not there: a box around nothing is worse than skipping the tip.
      const win = Dimensions.get('window');
      const visible = w > 0 && h > 0 && x >= -1 && y >= -1 && x + w <= win.width + 1 && y + h <= win.height + 1;
      res(visible ? { x, y, w, h } : null);
    });
  });
}

let step = -1;
const subs = new Set<(n: number) => void>();
const emit = () => subs.forEach((f) => f(step));

export function useTourStep() {
  const [n, setN] = useState(step);
  useEffect(() => { subs.add(setN); setN(step); return () => { subs.delete(setN); }; }, []);
  return n;
}

export function startTour() {
  step = 0;
  emit();
}

export function setTourStep(n: number) {
  if (n >= TOUR_STEPS.length) return endTour();
  step = n;
  emit();
}

export function endTour() {
  step = -1;
  emit();
}

