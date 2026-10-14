import { useEffect, useSyncExternalStore } from 'react';

import { api } from '@/services/api';
import { authService } from '@/services/auth';

import { dispatchAuth } from './auth-store';

/**
 * "Remember me" (D-26). When the app opens, a login remembered on the device
 * (30 days, renewed on every launch) signs the customer in again, so they land
 * on the screen their account is at (normally Home) without logging in.
 *
 * It runs ONCE per app launch. Until it has finished nothing is routed: the
 * root layout keeps the native splash, and the root guard does not redirect,
 * so a remembered customer never sees the login screen flash by.
 */

/** A slow / unreachable server must not hold the app on the splash screen. */
const RESTORE_TIMEOUT_MS = 5000;

let restored = false;
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();

const finish = (): void => {
  restored = true;
  listeners.forEach((listener) => listener());
};

async function restore(): Promise<void> {
  try {
    const result = await Promise.race([
      authService.restoreSession(),
      new Promise<{ ok: false }>((resolve) => setTimeout(() => resolve({ ok: false }), RESTORE_TIMEOUT_MS)),
    ]);
    if (!result.ok) return;
    const { account } = result;
    const areas = account.areaId ? await api.listAreas() : [];
    dispatchAuth({
      type: 'login_succeeded',
      account: { id: account.id, phone: account.phone, email: account.email, emailVerified: account.emailVerified },
      name: account.name,
      area: areas.find((a) => a.id === account.areaId) ?? null,
    });
  } catch {
    // Not restored: the customer signs in as usual.
  }
}

/** Restores the remembered login (idempotent: the first call does the work, later calls wait for it). */
export function restoreSession(): Promise<void> {
  running ??= restore().finally(finish);
  return running;
}

export const isSessionRestored = (): boolean => restored;

/** Tests: a fresh app launch. */
export const resetSessionRestore = (): void => {
  restored = false;
  running = null;
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Starts the restore on mount and tells when it is done (root layout / root guard). */
export function useSessionRestored(): boolean {
  useEffect(() => {
    void restoreSession();
  }, []);
  return useSyncExternalStore(subscribe, isSessionRestored, isSessionRestored);
}
