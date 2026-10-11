import type { Area, AuthProfile } from '@/types';

/**
 * Session auth state (session-level only: it survives navigation but not an
 * app reload; no AsyncStorage).
 *
 * Stages a customer moves through (see `getAuthStage`):
 *   unauthenticated → registration_pending → authenticated → profile_created → location_selected
 * Register keeps the registration on the server (no account yet) and emails a
 * 4-digit code; the right code creates the account, already verified (D-25).
 * A registration not verified within 5 minutes is gone: register again.
 * Changing the email in Edit Profile moves a signed-in customer to
 * `email_unverified` until the new address is verified.
 */
export type AuthStatus = 'unauthenticated' | 'registration_pending' | 'authenticated';

export type AuthStage =
  | 'unauthenticated'
  | 'registration_pending'
  | 'email_unverified'
  | 'authenticated'
  | 'profile_created'
  | 'location_selected';

export interface AuthAccountInfo {
  id: string;
  phone: string;
  email: string;
  /** True for new accounts; false after an email change until the new address is confirmed. */
  emailVerified: boolean;
}

export interface AuthState {
  status: AuthStatus;
  /** True once the customer finished (or skipped) the onboarding slides this session. */
  hasSeenOnboarding: boolean;
  /** A registration waiting for its code (no account yet). */
  pendingRegistration: { email: string; phone: string } | null;
  /** The signed-in account (set once authenticated). */
  account: AuthAccountInfo | null;
  /** Display name; `null` until Create Profile is completed. */
  name: string | null;
  /** Selected area; `null` until Select Location is completed. Read by Home / discovery. */
  area: Area | null;
  /** When "Gửi lại mã" becomes available again (epoch ms), `null` when no code was sent this session. */
  emailCodeResendAt: number | null;
  /** Why the registration ended without an account (not verified in 5 minutes); Register shows it. */
  endedBecause: 'registration_expired' | null;
}

export type AuthEvent =
  | { type: 'onboarding_completed' }
  | { type: 'registration_started'; email: string; phone: string; resendAt: number }
  | { type: 'registration_verified'; account: AuthAccountInfo }
  | { type: 'registration_cancelled'; reason?: 'registration_expired' }
  | { type: 'login_succeeded'; account: AuthAccountInfo; name: string | null; area: Area | null }
  | { type: 'email_code_sent'; resendAt: number }
  | { type: 'email_verified' }
  | { type: 'email_changed'; email: string }
  | { type: 'profile_created'; name: string }
  | { type: 'profile_updated'; name: string }
  | { type: 'area_selected'; area: Area }
  | { type: 'signed_out' };

export const initialAuthState: AuthState = {
  status: 'unauthenticated',
  hasSeenOnboarding: false,
  pendingRegistration: null,
  account: null,
  name: null,
  area: null,
  emailCodeResendAt: null,
  endedBecause: null,
};

const isVerified = (state: AuthState): boolean => state.account?.emailVerified === true;

/** Pure transition function. Events that do not apply to the current state are ignored. */
export const authReducer = (state: AuthState, event: AuthEvent): AuthState => {
  switch (event.type) {
    case 'onboarding_completed':
      return { ...state, hasSeenOnboarding: true };
    case 'registration_started':
      // Also from `registration_pending`: registering again replaces the unfinished one.
      if (state.status === 'authenticated') return state;
      return {
        ...state,
        status: 'registration_pending',
        hasSeenOnboarding: true,
        pendingRegistration: { email: event.email, phone: event.phone },
        emailCodeResendAt: event.resendAt,
        endedBecause: null,
      };
    case 'registration_verified':
      if (state.status !== 'registration_pending') return state;
      return {
        ...state,
        status: 'authenticated',
        pendingRegistration: null,
        account: event.account,
        name: null,
        area: null,
        emailCodeResendAt: null,
      };
    case 'registration_cancelled':
      if (state.status !== 'registration_pending') return state;
      return { ...initialAuthState, hasSeenOnboarding: true, endedBecause: event.reason ?? null };
    case 'login_succeeded':
      return {
        ...state,
        status: 'authenticated',
        pendingRegistration: null,
        account: event.account,
        name: event.name && event.name.trim().length > 0 ? event.name : null,
        area: event.area,
        hasSeenOnboarding: true,
        emailCodeResendAt: null,
        endedBecause: null,
      };
    case 'email_code_sent':
      if (state.status === 'registration_pending') return { ...state, emailCodeResendAt: event.resendAt };
      if (state.status !== 'authenticated' || isVerified(state)) return state;
      return { ...state, emailCodeResendAt: event.resendAt };
    case 'email_verified':
      if (state.status !== 'authenticated' || !state.account) return state;
      return { ...state, account: { ...state.account, emailVerified: true }, emailCodeResendAt: null };
    case 'email_changed':
      if (state.status !== 'authenticated' || !state.account) return state;
      if (event.email === state.account.email) return state;
      return { ...state, account: { ...state.account, email: event.email, emailVerified: false }, emailCodeResendAt: null };
    case 'profile_created':
      if (state.status !== 'authenticated' || !isVerified(state)) return state;
      return { ...state, name: event.name };
    case 'profile_updated':
      // Edit Profile: only a fully signed-in customer (name already set) can rename.
      if (state.status !== 'authenticated' || state.name === null) return state;
      return { ...state, name: event.name };
    case 'area_selected':
      if (state.status !== 'authenticated' || state.name === null || !isVerified(state)) return state;
      return { ...state, area: event.area };
    case 'signed_out':
      return { ...initialAuthState, hasSeenOnboarding: true };
  }
};

export const getAuthStage = (state: AuthState): AuthStage => {
  if (state.status === 'registration_pending') return 'registration_pending';
  if (state.status === 'unauthenticated' || !state.account) return 'unauthenticated';
  // An unverified email (after an email change) blocks every later stage.
  if (!state.account.emailVerified) return 'email_unverified';
  if (state.name === null) return 'authenticated';
  return state.area === null ? 'profile_created' : 'location_selected';
};

/** Profile of the signed-in customer, or `null` before Create Profile is done. */
export const getAuthProfile = (state: AuthState): AuthProfile | null =>
  state.account && state.name !== null
    ? { id: state.account.id, name: state.name, phone: state.account.phone, email: state.account.email }
    : null;
