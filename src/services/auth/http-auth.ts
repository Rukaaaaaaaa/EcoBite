import { EMAIL_CODE_RESEND_SECONDS } from '@/constants/policy';
import { DEMO_PASSWORD, mockUsers } from '@/data/mock';

import { ApiError, request, setAccessToken } from '../http/client';
import type { AuthAccount, AuthService, RegisterError, SendEmailCodeResult, VerifyEmailCodeResult } from './types';

interface AuthResponse {
  accessToken: string;
  account: AuthAccount;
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

const signIn = (response: AuthResponse): { ok: true; account: AuthAccount } => {
  setAccessToken(response.accessToken);
  return { ok: true, account: toAccount(response.account) };
};

/**
 * Auth over the backend: a JWT access token, kept in memory by `http/client`
 * and sent with every later request, and email verification with a 4-digit
 * code the server emails (SMTP from `backend/.env`; no SMS). The account id
 * arguments are implied by the token.
 */
export const httpAuthService: AuthService = {
  /** The seeded demo account. The code is random and emailed (Mailtrap / server log in development). */
  demoHints: { emailCode: null, email: mockUsers[0].email, password: DEMO_PASSWORD },

  async register(input) {
    try {
      return signIn(await request<AuthResponse>('POST', '/auth/register', input));
    } catch (error) {
      const code = errorCode(error);
      if (code === 'phone_taken' || code === 'email_taken') return { ok: false, error: code satisfies RegisterError };
      throw error;
    }
  },

  async sendEmailCode(): Promise<SendEmailCodeResult> {
    try {
      const sent = await request<{ email: string; resendAfterSeconds: number }>('POST', '/auth/email/send');
      return { ok: true, email: sent.email, resendAfterSeconds: sent.resendAfterSeconds };
    } catch (error) {
      switch (errorCode(error)) {
        case 'email_code_too_soon':
          return { ok: false, error: 'too_soon', retryAfterSeconds: errorNumber(error, 'retryAfterSeconds') ?? EMAIL_CODE_RESEND_SECONDS };
        case 'email_already_verified':
          return { ok: false, error: 'already_verified' };
        case 'email_send_failed':
          return { ok: false, error: 'send_failed' };
        default:
          throw error;
      }
    }
  },

  async verifyEmailCode(_accountId, code): Promise<VerifyEmailCodeResult> {
    try {
      return { ok: true, account: toAccount(await request<AuthAccount>('POST', '/auth/email/verify', { code })) };
    } catch (error) {
      switch (errorCode(error)) {
        case 'email_code_invalid':
          return { ok: false, error: 'invalid', attemptsLeft: errorNumber(error, 'attemptsLeft') };
        case 'email_code_locked':
          return { ok: false, error: 'locked', attemptsLeft: 0 };
        case 'email_code_expired':
          return { ok: false, error: 'expired' };
        case 'email_code_missing':
          return { ok: false, error: 'missing' };
        default:
          throw error;
      }
    }
  },

  async login(identifier, password) {
    try {
      return signIn(await request<AuthResponse>('POST', '/auth/login', { identifier, password }));
    } catch (error) {
      if (errorCode(error) === 'invalid_credentials') return { ok: false };
      throw error;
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
  },
};
