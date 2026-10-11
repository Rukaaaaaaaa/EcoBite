import { useRootNavigationState, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';

import { getProtectedRedirect } from './auth-routing';
import { useSessionRestored } from './session-restore';
import { useAuth } from './use-auth';

/**
 * Root guard (mounted once in the root layout): a signed-out or half-set-up
 * customer cannot stay on any protected route (Orders, Account, Cart, …). After
 * logout the session is fresh, so this sends the customer back to the auth flow.
 * It waits for the remembered login to be restored first (D-26), so a returning
 * customer is not bounced to the login screen while that is still loading.
 */
export function useAuthGate(): void {
  const router = useRouter();
  const segments = useSegments();
  const navigationReady = useRootNavigationState()?.key !== undefined;
  const state = useAuth();
  const restored = useSessionRestored();
  const redirect = getProtectedRedirect(state, segments);
  useEffect(() => {
    if (navigationReady && restored && redirect) router.replace(redirect);
  }, [navigationReady, restored, redirect, router]);
}
