import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import GoalIntro from '../components/GoalIntro';
import { colors } from '../theme';
import { whenReady } from '../data/warm';
import { isOnboarded } from '../data/onboarding';
import { appReady } from '../data/notify';

export default function Splash() {
  // Two things have to finish before the app is worth showing: the goal
  // animation, and the day's fixtures (data/warm.ts, which caps its own wait).
  // Whichever is slower decides — the animation is never cut short, and the
  // Home list is never walked into half-built.
  //
  // The old version was a static badge on a timer, which was both too long on a
  // warm start and too short on a cold one. This keeps the same contract and
  // spends the wait on something worth watching.
  const ready = useRef(false);
  const played = useRef(false);
  const [, force] = useState(0);

  // A first launch goes through the tutorial and then the follow screen; every
  // launch after that opens on Home. Read up front so it is already known when
  // the splash finishes.
  const [onboarded] = useState(isOnboarded);

  const go = useCallback(() => {
    if (!ready.current || !played.current) return;
    void onboarded.then((done) => {
      router.replace(done ? '/home' : '/tutorial');
      // A notification tap that launched the app opens its match on top.
      appReady();
    });
  }, [onboarded]);

  useEffect(() => {
    let on = true;
    void whenReady().then(() => {
      if (!on) return;
      ready.current = true;
      go();
      force((n) => n + 1);
    });
    return () => { on = false; };
  }, [go]);

  const onDone = useCallback(() => {
    played.current = true;
    go();
  }, [go]);

  return (
    <LinearGradient
      colors={[colors.navyDeep, colors.navyDeeper]}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={styles.root}
    >
      {/* Tapping it skips to the end — someone opening the app to check a score
          at half time should not have to sit through a goal first. */}
      <GoalIntro onDone={onDone} />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
