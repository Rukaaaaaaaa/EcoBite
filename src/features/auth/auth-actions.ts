import { authService, type AuthAccount } from '@/services/auth';
import { api } from '@/services/api';
import {
  AUTH_MESSAGES,
  isValidEmail,
  isValidIdentifier,
  isValidName,
  isValidOtp,
  isValidPassword,
  isValidPhone,
  normalizePhone,
  otpAttemptsLeftMessage,
} from '@/utils/auth-validation';

import { REGISTER_ROUTE, resolveAuthRoute, type AuthRoute } from './auth-routing';
import type { AuthAccountInfo } from './auth-state';
import { dispatchAuth, getAuthState } from './auth-store';

export type AuthErrorField =
  | 'identifier'
  | 'phone'
  | 'email'
  | 'password'
  | 'terms'
  | 'name'
  | 'otp'
  | 'area'
  | 'form';

export type AuthResult =
  | { ok: true; route: AuthRoute }
  /** `route`: the registration ended (expired): go there instead of showing the error in place. */
  | { ok: false; field: AuthErrorField; message: string; route?: AuthRoute };

const fail = (field: AuthErrorField, message: string): AuthResult => ({ ok: false, field, message });
const toAccountInfo = (account: AuthAccount): AuthAccountInfo => ({
  id: account.id,
  phone: account.phone,
  email: account.email,
  emailVerified: account.emailVerified,
});
const next = (): AuthResult => ({ ok: true, route: resolveAuthRoute(getAuthState()) });

/**
 * Orchestration of the auth flow. Every function validates input (pure
 * rules in `utils/auth-validation`), calls `authService`, updates the
 * session store and returns where to go next. UI components only call these.
 */

/** Demo values for the __DEV__ hints on Login / the code screen (`emailCode` only for the mock). */
export const getDemoHints = () => authService.demoHints;

/** Onboarding finished or skipped → Welcome. */
export const completeOnboarding = (): AuthResult => {
  dispatchAuth({ type: 'onboarding_completed' });
  return next();
};

/**
 * Register (1.7): the server keeps the registration (no account yet) and emails
 * a 4-digit code → code screen. The account is created by the right code.
 */
export async function startRegistration(input: {
  phone: string;
  email: string;
  password: string;
  acceptedTerms: boolean;
}): Promise<AuthResult> {
  if (!isValidPhone(input.phone)) return fail('phone', AUTH_MESSAGES.phoneInvalid);
  if (!isValidEmail(input.email)) return fail('email', AUTH_MESSAGES.emailInvalid);
  if (!isValidPassword(input.password)) return fail('password', AUTH_MESSAGES.passwordWeak);
  if (!input.acceptedTerms) return fail('terms', AUTH_MESSAGES.termsRequired);

  const registered = await authService.register({
    phone: input.phone,
    email: input.email,
    password: input.password,
  });
  if (!registered.ok) {
    switch (registered.error) {
      case 'phone_taken':
        return fail('phone', AUTH_MESSAGES.phoneTaken);
      case 'email_taken':
        return fail('email', AUTH_MESSAGES.emailTaken);
      case 'send_failed':
        return fail('email', AUTH_MESSAGES.otpSendFailed);
    }
  }
  dispatchAuth({
    type: 'registration_started',
    email: registered.email,
    phone: normalizePhone(input.phone),
    resendAt: Date.now() + registered.resendAfterSeconds * 1000,
  });
  return next();
}

export type EmailCodeRequest =
  | { ok: true; resendAfterSeconds: number }
  | { ok: false; message: string; resendAfterSeconds: number; route?: AuthRoute };

/** The registration was not verified within 5 minutes and is gone: back to Register (which explains why). */
const endExpiredRegistration = (): AuthRoute => {
  dispatchAuth({ type: 'registration_cancelled', reason: 'registration_expired' });
  return REGISTER_ROUTE;
};

/**
 * Emails a new 4-digit code and records when "Gửi lại mã" becomes available
 * (60 s): for the pending registration, or for a signed-in account's changed
 * email (also right after Edit Profile / login with an unverified email).
 */
export async function requestEmailCode(): Promise<EmailCodeRequest> {
  const { pendingRegistration, account } = getAuthState();
  if (!pendingRegistration && !account) return { ok: false, message: AUTH_MESSAGES.otpSendFailed, resendAfterSeconds: 0 };
  let result;
  try {
    result = pendingRegistration
      ? await authService.resendRegistrationCode(pendingRegistration.email)
      : await authService.sendEmailCode(account!.id);
  } catch {
    return { ok: false, message: AUTH_MESSAGES.otpSendFailed, resendAfterSeconds: 0 };
  }
  if (result.ok) {
    dispatchAuth({ type: 'email_code_sent', resendAt: Date.now() + result.resendAfterSeconds * 1000 });
    return { ok: true, resendAfterSeconds: result.resendAfterSeconds };
  }
  switch (result.error) {
    case 'too_soon':
      // The previous code is still valid: just wait out the rest of the 60 s.
      dispatchAuth({ type: 'email_code_sent', resendAt: Date.now() + result.retryAfterSeconds * 1000 });
      return { ok: false, message: AUTH_MESSAGES.otpTooSoon, resendAfterSeconds: result.retryAfterSeconds };
    case 'already_verified':
      dispatchAuth({ type: 'email_verified' });
      return { ok: true, resendAfterSeconds: 0 };
    case 'send_failed':
      return { ok: false, message: AUTH_MESSAGES.otpSendFailed, resendAfterSeconds: 0 };
    case 'registration_expired':
      return { ok: false, message: AUTH_MESSAGES.registrationExpired, resendAfterSeconds: 0, route: endExpiredRegistration() };
  }
}

/**
 * Email code (1.8, 4 digits). A pending registration: the right code creates the
 * account → Create Profile. A changed email: the right code confirms it → back to the app.
 */
export async function submitOtp(code: string): Promise<AuthResult> {
  const { pendingRegistration, account } = getAuthState();
  if (!pendingRegistration && !account) return fail('form', AUTH_MESSAGES.otpInvalid);
  if (!isValidOtp(code)) return fail('otp', AUTH_MESSAGES.otpIncomplete);
  const result = pendingRegistration
    ? await authService.verifyRegistration(pendingRegistration.email, code)
    : await authService.verifyEmailCode(account!.id, code);
  if (!result.ok) {
    switch (result.error) {
      case 'invalid':
        return fail(
          'otp',
          result.attemptsLeft !== undefined && result.attemptsLeft > 0
            ? otpAttemptsLeftMessage(result.attemptsLeft)
            : AUTH_MESSAGES.otpLocked,
        );
      case 'locked':
        return fail('otp', AUTH_MESSAGES.otpLocked);
      case 'expired':
        return fail('otp', AUTH_MESSAGES.otpExpired);
      case 'missing':
        return fail('otp', AUTH_MESSAGES.otpMissing);
      case 'registration_expired':
        return { ok: false, field: 'form', message: AUTH_MESSAGES.registrationExpired, route: endExpiredRegistration() };
    }
  }
  if (pendingRegistration) dispatchAuth({ type: 'registration_verified', account: toAccountInfo(result.account) });
  else dispatchAuth({ type: 'email_verified' });
  return next();
}

/** "Gửi lại mã": emails a new code; the caller restarts its countdown with `resendAfterSeconds`. */
export const resendOtp = requestEmailCode;

/**
 * Leaves the pending registration (code screen "Đổi email" / "Huỷ đăng ký"):
 * nothing was created, the customer fills Register again.
 */
export function cancelRegistration(): { ok: true; route: AuthRoute } {
  dispatchAuth({ type: 'registration_cancelled' });
  return { ok: true, route: REGISTER_ROUTE };
}

/**
 * Edit Profile (and "Đổi email" on the code screen for a signed-in account):
 * saves a different address, which must be verified again (the account goes
 * back to the code screen), and emails a code to it. The same address changes nothing.
 */
export async function changeEmail(email: string): Promise<AuthResult> {
  const account = getAuthState().account;
  if (!account) return fail('form', AUTH_MESSAGES.emailInvalid);
  if (!isValidEmail(email)) return fail('email', AUTH_MESSAGES.emailInvalid);
  const lower = email.trim().toLowerCase();
  if (lower === account.email) return next();
  // The shared guest account must stay usable for the next person: its email never changes (D-38).
  if (isGuestAccount(account.email)) return fail('email', AUTH_MESSAGES.guestEmailLocked);
  const saved = await authService.updateEmail(account.id, lower);
  if (!saved.ok) return fail('email', AUTH_MESSAGES.emailTaken);
  dispatchAuth({ type: 'email_changed', email: saved.account.email });
  await requestEmailCode();
  return next();
}

/**
 * Login (1.6): valid credentials → Create Profile / Location Permission / Home depending on the account.
 * `remember` is the "Ghi nhớ tôi" checkbox (default on): the login is kept on the device for 30 days,
 * renewed each time the app opens (D-26); off = signed in until the app is closed.
 */
export async function login(input: { identifier: string; password: string; remember?: boolean }): Promise<AuthResult> {
  if (!isValidIdentifier(input.identifier)) return fail('identifier', AUTH_MESSAGES.identifierInvalid);
  if (input.password.length === 0) return fail('password', AUTH_MESSAGES.passwordRequired);
  const result = await authService.login(input.identifier, input.password, { remember: input.remember ?? true });
  if (!result.ok) return fail('password', AUTH_MESSAGES.credentialsWrong);
  return completeLogin(result.account);
}

/** Shows "Trải nghiệm bằng tài khoản khách" on Login (D-38; `EXPO_PUBLIC_GUEST_LOGIN=1`). */
export const GUEST_LOGIN_ENABLED = authService.guest.enabled;

/** True for the shared guest account while the guest login is on. */
export const isGuestAccount = (email: string | undefined): boolean =>
  GUEST_LOGIN_ENABLED && !!email && email.trim().toLowerCase() === authService.guest.email;

/**
 * "Trải nghiệm bằng tài khoản khách" (D-38): one tap into the shared demo account, which already has orders,
 * so a jury can try the app without credentials. Same routing as Login; nothing is remembered on the device.
 */
export async function loginAsGuest(): Promise<AuthResult> {
  if (!GUEST_LOGIN_ENABLED) return fail('form', AUTH_MESSAGES.guestUnavailable);
  try {
    const result = await authService.loginAsGuest();
    if (!result.ok) return fail('form', AUTH_MESSAGES.guestUnavailable);
    return await completeLogin(result.account);
  } catch {
    // Server unreachable: stay on Login with a message instead of failing silently.
    return fail('form', AUTH_MESSAGES.guestUnavailable);
  }
}

/** After any successful login: the session store learns the account, then the route it belongs on. */
async function completeLogin(account: AuthAccount): Promise<AuthResult> {
  const areas = account.areaId ? await api.listAreas() : [];
  dispatchAuth({
    type: 'login_succeeded',
    account: toAccountInfo(account),
    name: account.name,
    area: areas.find((a) => a.id === account.areaId) ?? null,
  });
  // An unverified email goes to the code screen: send a code for it right away.
  if (!account.emailVerified) await requestEmailCode();
  return next();
}

/** Create Profile: stores the display name → Location Permission. */
export async function createProfile(input: { name: string }): Promise<AuthResult> {
  const account = getAuthState().account;
  if (!account) return fail('form', AUTH_MESSAGES.nameRequired);
  if (input.name.trim().length === 0) return fail('name', AUTH_MESSAGES.nameRequired);
  if (!isValidName(input.name)) return fail('name', AUTH_MESSAGES.nameTooShort);
  const saved = await authService.updateName(account.id, input.name);
  dispatchAuth({ type: 'profile_created', name: saved.name });
  return next();
}

/** Select Location: stores the area in the session → Home. */
export async function selectArea(areaId: string): Promise<AuthResult> {
  const account = getAuthState().account;
  const area = (await api.listAreas()).find((a) => a.id === areaId);
  if (!account || !area) return fail('area', AUTH_MESSAGES.areaRequired);
  await authService.saveArea(account.id, area.id);
  dispatchAuth({ type: 'area_selected', area });
  return next();
}
