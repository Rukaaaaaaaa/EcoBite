import {
  Nunito_600SemiBold,
  Nunito_700Bold,
  Nunito_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/nunito';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { WebMobileFrame } from '@/components/common';
import { Colors } from '@/constants';
import { useAccountSync } from '@/features/account';
import { useAuthGate, useSessionRestored } from '@/features/auth';

SplashScreen.preventAutoHideAsync();

/** Development-only control panel (D-17). The require keeps it out of release bundles' render path. */
const DevMenu = __DEV__ ? require('@/components/dev/DevMenu').DevMenu : null;

export default function RootLayout() {
  // Nunito only (D-12). The reference uses weights 600/700/800.
  const [fontsLoaded, fontError] = useFonts({
    Nunito_600SemiBold,
    Nunito_700Bold,
    Nunito_800ExtraBold,
  });
  // The remembered login (D-26) is restored before anything is shown, so a returning
  // customer goes straight to their screen; the native splash stays up meanwhile.
  const restored = useSessionRestored();
  const ready = (fontsLoaded || fontError) && restored;
  useAuthGate();
  // The cart and favourites follow the account (D-32): loaded at login / launch, saved on every change.
  useAccountSync();

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  return (
    <WebMobileFrame>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: Colors.paper } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(main)" />
        <Stack.Screen name="search" />
        <Stack.Screen name="restaurant/[id]" />
        <Stack.Screen name="food-bag/[id]" />
        <Stack.Screen name="order" />
        <Stack.Screen name="account" />
        <Stack.Screen name="ai" />
      </Stack>
      {DevMenu ? <DevMenu /> : null}
    </WebMobileFrame>
  );
}
