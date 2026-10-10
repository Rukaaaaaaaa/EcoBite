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
  otpAttemptsLeftMessage,
} from '@/utils/auth-validation';

import { resolveAuthRoute, type AuthRoute } from './auth-routing';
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
  | { ok: false; field: AuthErrorField; message: string };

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

/** Register (1.7): creates the account (email not verified yet) and emails the first 4-digit code → code screen. */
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
    return registered.error === 'phone_taken'
      ? fail('phone', AUTH_MESSAGES.phoneTaken)
      : fail('email', AUTH_MESSAGES.emailTaken);
  }
  dispatchAuth({ type: 'registration_completed', account: toAccountInfo(registered.account) });
  // A failed send is not fatal: the code screen offers "Gửi lại mã".
  await requestEmailCode();
  return next();
}

export type EmailCodeRequest =
  | { ok: true; resendAfterSeconds: number }
  | { ok: false; message: string; resendAfterSeconds: number };

/**
 * Emails a new 4-digit code to the signed-in account's current address and
 * records when "Gửi lại mã" becomes available (60 s). Called after register, on
 * login / email change of an unverified account, and by "Gửi lại mã".
 */
export async function requestEmailCode(): Promise<EmailCodeRequest> {
  const account = getAuthState().account;
  if (!account) return { ok: false, message: AUTH_MESSAGES.otpSendFailed, resendAfterSeconds: 0 };
  let result;
  try {
    result = await authService.sendEmailCode(account.id);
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
  }
}

/** Email code (1.8, 4 digits): correct code → the next step (Create Profile, or back to the app). */
export async function submitOtp(code: string): Promise<AuthResult> {
  const account = getAuthState().account;
  if (!account) return fail('form', AUTH_MESSAGES.otpInvalid);
  if (!isValidOtp(code)) return fail('otp', AUTH_MESSAGES.otpIncomplete);
  const result = await authService.verifyEmailCode(account.id, code);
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
    }
  }
  dispatchAuth({ type: 'email_verified' });
  return next();
}

/** "Gửi lại mã": emails a new code; the caller restarts its countdown with `resendAfterSeconds`. */
export const resendOtp = requestEmailCode;

/**
 * "Đổi email" (code screen) and Edit Profile: saves a different address, which
 * must be verified again (the account goes back to the code screen), and emails
 * a code to it. The same address changes nothing.
 */
export async function changeEmail(email: string): Promise<AuthResult> {
  const account = getAuthState().account;
  if (!account) return fail('form', AUTH_MESSAGES.emailInvalid);
  if (!isValidEmail(email)) return fail('email', AUTH_MESSAGES.emailInvalid);
  const lower = email.trim().toLowerCase();
  if (lower === account.email) return next();
  const saved = await authService.updateEmail(account.id, lower);
  if (!saved.ok) return fail('email', AUTH_MESSAGES.emailTaken);
  dispatchAuth({ type: 'email_changed', email: saved.account.email });
  await requestEmailCode();
  return next();
}

/** Login (1.6): valid credentials → Create Profile / Location Permission / Home depending on the account. */
export async function login(input: { identifier: string; password: string }): Promise<AuthResult> {
  if (!isValidIdentifier(input.identifier)) return fail('identifier', AUTH_MESSAGES.identifierInvalid);
  if (input.password.length === 0) return fail('password', AUTH_MESSAGES.passwordRequired);
  const result = await authService.login(input.identifier, input.password);
  if (!result.ok) return fail('password', AUTH_MESSAGES.credentialsWrong);
  const { account } = result;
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
