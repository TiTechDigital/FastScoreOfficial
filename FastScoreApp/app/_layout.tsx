import { useEffect } from 'react';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
} from '@expo-google-fonts/inter';
import { Roboto_400Regular, Roboto_500Medium, Roboto_700Bold } from '@expo-google-fonts/roboto';
import {
  BarlowCondensed_800ExtraBold_Italic,
} from '@expo-google-fonts/barlow-condensed';
import { StoreProvider, useTheme } from '../store';
import { warmUp } from '../data/warm';
import { admobModule } from '../components/ads/provider';

SplashScreen.preventAutoHideAsync();

// AdMob init + EU consent, once. admobModule() is a guarded require: null in
// Expo Go (SDK can't load), the live adapter on a real build.
admobModule()?.initAds();

// Fetching starts here, not on the Home screen. The splash and welcome screens
// are dead time the three day feeds can be loading through, so by the time the
// list is actually looked at it is already built (see data/warm.ts). Called at
// module scope so it does not even wait for the first render.
warmUp();

export default function RootLayout() {
  const [loaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
    Roboto_400Regular,
    Roboto_500Medium,
    Roboto_700Bold,
    BarlowCondensed_800ExtraBold_Italic,
  });

  useEffect(() => {
    if (loaded) SplashScreen.hideAsync();
  }, [loaded]);

  if (!loaded) return null;

  return (
    <StoreProvider>
      <Themed />
    </StoreProvider>
  );
}

// Inside the provider so the root background follows the app's own theme: the
// stack's default white background flashed between screens. The clock is always
// light, because the bar behind it is dark in both themes; the few screens with
// no header (tutorial, follow, an article) set their own.
function Themed() {
  const t = useTheme();
  return (
    <>
      <StatusBar style="light" />
      {/* The platform's own push — a slide in from the right on iOS, the
          Material transition on Android — with swipe-back from anywhere on the
          screen, not only the edge. A cross-fade between pages is what made
          moving around the app feel like a website. */}
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'default',
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
          contentStyle: { backgroundColor: t.bg },
        }}
      >
        {/* Splash → app and the first-launch flow are a hand-over, not a push. */}
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="tutorial" options={{ animation: 'fade', gestureEnabled: false }} />
      </Stack>
    </>
  );
}
