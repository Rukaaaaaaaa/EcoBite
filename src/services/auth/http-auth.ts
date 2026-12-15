import { EMAIL_CODE_RESEND_SECONDS } from '@/constants/policy';
import { DEMO_PASSWORD, mockUsers } from '@/data/mock';

import { ApiError, request, setAccessToken } from '../http/client';
import { sessionStorage } from '../storage/session-storage';
import { guestAccount } from './guest-account';
import type { AuthAccount, AuthService, SendEmailCodeResult, VerifyEmailCodeResult } from './types';

interface AuthResponse {
  accessToken: string;
  account: AuthAccount;
}

interface CodeSent {
  email: string;
  resendAfterSeconds: number;
}

const errorCode = (error: unknown): string | null => (error instanceof ApiError ? error.code : null);

/** A numeric extra field of the backend's error body (`retryAfterSeconds`, `attemptsLeft`). */
const errorNumber = (error: unknown, field: string): number | undefined => {
  const value = error instanceof ApiError ? error.body[field] : undefined;
  return typeof value === 'number' ? value : undefined;
};

/** The account fields the app keeps (the backend also sends `memberSince`). */
const toAccount = ({ id, phone, email, emailVerified, name, areaId }: AuthAccount): AuthAccount => ({
  id,
  phone,
  email,
  emailVerified: emailVerified === true,
  name,
  areaId,
});

/** Device key of the remembered access token (the server decides its 30-day lifetime). */
const TOKEN_KEY = 'ecobite.access_token';

const signIn = (response: AuthResponse, remember = true): { ok: true; account: AuthAccount } => {
  setAccessToken(response.accessToken);
  // Remembered for the next launch, unless "Ghi nhớ tôi" was unticked (then nothing stays on the device).
  if (remember) void sessionStorage.set(TOKEN_KEY, response.accessToken);
  else void sessionStorage.remove(TOKEN_KEY);
  return { ok: true, account: toAccount(response.account) };
};

/** Backend errors of "send a code" (registration resend and email change) → the service result. */
const sendFailure = (error: unknown): SendEmailCodeResult => {
  switch (errorCode(error)) {
    case 'email_code_too_soon':
      return { ok: false, error: 'too_soon', retryAfterSeconds: errorNumber(error, 'retryAfterSeconds') ?? EMAIL_CODE_RESEND_SECONDS };
    case 'email_already_verified':
      return { ok: false, error: 'already_verified' };
    case 'email_send_failed':
      return { ok: false, error: 'send_failed' };
    case 'registration_expired':
      return { ok: false, error: 'registration_expired' };
    default:
      throw error;
  }
};

/** Backend errors of "check a code" → the service result. */
const verifyFailure = (error: unknown): VerifyEmailCodeResult => {
  switch (errorCode(error)) {
    case 'email_code_invalid':
      return { ok: false, error: 'invalid', attemptsLeft: errorNumber(error, 'attemptsLeft') };
    case 'email_code_locked':
      return { ok: false, error: 'locked', attemptsLeft: 0 };
    case 'email_code_expired':
      return { ok: false, error: 'expired' };
    case 'email_code_missing':
      return { ok: false, error: 'missing' };
    case 'registration_expired':
      return { ok: false, error: 'registration_expired' };
    default:
      throw error;
  }
};

/**
 * Auth over the backend: a JWT access token, kept in memory by `http/client`
 * and sent with every later request. Registration is verified before the
 * account exists (`/auth/register`, `/register/resend`, `/register/verify`, no
 * token); an email change is verified signed in (`/auth/email/send|verify`).
 * The 4-digit code is emailed over SMTP from `backend/.env` (no SMS).
 */
export const httpAuthService: AuthService = {
  /** The seeded demo account. The code is random and emailed (Gmail / Mailtrap / server log in development). */
  demoHints: { emailCode: null, email: mockUsers[0].email, password: DEMO_PASSWORD },

  async register(input) {
    try {
      const sent = await request<CodeSent>('POST', '/auth/register', input);
      return { ok: true, email: sent.email, resendAfterSeconds: sent.resendAfterSeconds };
    } catch (error) {
      const code = errorCode(error);
      if (code === 'phone_taken' || code === 'email_taken') return { ok: false, error: code };
      if (code === 'email_send_failed') return { ok: false, error: 'send_failed' };
      throw error;
    }
  },

  async resendRegistrationCode(email) {
    try {
      const sent = await request<CodeSent>('POST', '/auth/register/resend', { email });
      return { ok: true, email: sent.email, resendAfterSeconds: sent.resendAfterSeconds };
    } catch (error) {
      return sendFailure(error);
    }
  },

  async verifyRegistration(email, code) {
    try {
      return signIn(await request<AuthResponse>('POST', '/auth/register/verify', { email, code }));
    } catch (error) {
      return verifyFailure(error);
    }
  },

  async sendEmailCode() {
    try {
      const sent = await request<CodeSent>('POST', '/auth/email/send');
      return { ok: true, email: sent.email, resendAfterSeconds: sent.resendAfterSeconds };
    } catch (error) {
      return sendFailure(error);
    }
  },

  async verifyEmailCode(_accountId, code) {
    try {
      return { ok: true, account: toAccount(await request<AuthAccount>('POST', '/auth/email/verify', { code })) };
    } catch (error) {
      return verifyFailure(error);
    }
  },

  async login(identifier, password, options) {
    try {
      return signIn(await request<AuthResponse>('POST', '/auth/login', { identifier, password }), options?.remember ?? true);
    } catch (error) {
      if (errorCode(error) === 'invalid_credentials') return { ok: false };
      throw error;
    }
  },

  guest: { enabled: guestAccount.enabled, email: guestAccount.email },

  /** The shared guest account through the normal `/auth/login` (D-38); never remembered on the device. */
  loginAsGuest() {
    return httpAuthService.login(guestAccount.email, guestAccount.password, { remember: false });
  },

  async restoreSession() {
    const token = await sessionStorage.get(TOKEN_KEY);
    if (!token) return { ok: false };
    setAccessToken(token);
    try {
      // A still-valid token is exchanged for a fresh 30-day one (sliding window).
      return signIn(await request<AuthResponse>('POST', '/auth/refresh'));
    } catch (error) {
      setAccessToken(null);
      // Expired / invalid: forget it. Server unreachable: keep it for the next launch.
      if (error instanceof ApiError && error.status === 401) await sessionStorage.remove(TOKEN_KEY);
      return { ok: false };
    }
  },

  updateName: async (_accountId, name) => toAccount(await request<AuthAccount>('PATCH', '/me', { name })),

  saveArea: async (_accountId, areaId) => toAccount(await request<AuthAccount>('PATCH', '/me', { areaId })),

  async updateEmail(_accountId, email) {
    try {
      return { ok: true, account: toAccount(await request<AuthAccount>('PATCH', '/me', { email })) };
    } catch (error) {
      if (errorCode(error) === 'email_taken') return { ok: false, error: 'email_taken' };
      throw error;
    }
  },

  signOut() {
    setAccessToken(null);
    void sessionStorage.remove(TOKEN_KEY);
  },
};
