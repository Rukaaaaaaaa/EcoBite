import {
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_SECONDS,
  EMAIL_CODE_TTL_MINUTES,
} from '@/constants/policy';
import { DEMO_EMAIL_CODE, DEMO_PASSWORD, mockUsers } from '@/data/mock';
import { createId, delay } from '@/utils/async';
import { normalizePhone } from '@/utils/auth-validation';

import type { AuthAccount, AuthService } from './types';

interface StoredAccount extends AuthAccount {
  password: string;
}

/** Seeded accounts have a verified email. */
const accounts = new Map<string, StoredAccount>(
  mockUsers.map((u) => [
    u.id,
    {
      id: u.id,
      phone: normalizePhone(u.phone),
      email: u.email.toLowerCase(),
      emailVerified: true,
      name: u.name,
      areaId: null,
      password: DEMO_PASSWORD,
    },
  ]),
);

/** The pending email code per account (the mock code is always `DEMO_EMAIL_CODE`). */
const codes = new Map<string, { email: string; attempts: number; expiresAt: number; resendAt: number }>();

const publicAccount = ({ password: _password, ...account }: StoredAccount): AuthAccount => account;

const findByIdentifier = (identifier: string): StoredAccount | undefined => {
  const trimmed = identifier.trim();
  const phone = normalizePhone(trimmed);
  return [...accounts.values()].find(
    (a) => a.email === trimmed.toLowerCase() || (phone.length > 0 && a.phone === phone),
  );
};

const requireAccount = (id: string): StoredAccount => {
  const account = accounts.get(id);
  if (!account) throw new Error(`Account not found: ${id}`);
  return account;
};

/** In-memory auth with the backend's email-code rules; nothing is emailed. See `data/mock/auth.ts`. */
export const mockAuthService: AuthService = {
  demoHints: { emailCode: DEMO_EMAIL_CODE, email: mockUsers[0].email, password: DEMO_PASSWORD },

  async register({ phone, email, password }) {
    await delay(350);
    const normalized = normalizePhone(phone);
    const lowerEmail = email.trim().toLowerCase();
    if ([...accounts.values()].some((a) => a.phone === normalized)) return { ok: false, error: 'phone_taken' };
    if ([...accounts.values()].some((a) => a.email === lowerEmail)) return { ok: false, error: 'email_taken' };
    const account: StoredAccount = {
      id: createId('usr'),
      phone: normalized,
      email: lowerEmail,
      emailVerified: false,
      name: '',
      areaId: null,
      password,
    };
    accounts.set(account.id, account);
    return { ok: true, account: publicAccount(account) };
  },

  async sendEmailCode(accountId) {
    await delay(250);
    const account = requireAccount(accountId);
    if (account.emailVerified) return { ok: false, error: 'already_verified' };
    const now = Date.now();
    const pending = codes.get(accountId);
    if (pending && pending.email === account.email && pending.resendAt > now) {
      return { ok: false, error: 'too_soon', retryAfterSeconds: Math.ceil((pending.resendAt - now) / 1000) };
    }
    codes.set(accountId, {
      email: account.email,
      attempts: 0,
      expiresAt: now + EMAIL_CODE_TTL_MINUTES * 60_000,
      resendAt: now + EMAIL_CODE_RESEND_SECONDS * 1000,
    });
    return { ok: true, email: account.email, resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS };
  },

  async verifyEmailCode(accountId, code) {
    await delay(300);
    const account = requireAccount(accountId);
    if (account.emailVerified) return { ok: true, account: publicAccount(account) };
    const pending = codes.get(accountId);
    if (!pending || pending.email !== account.email) return { ok: false, error: 'missing' };
    if (Date.now() >= pending.expiresAt) return { ok: false, error: 'expired' };
    if (pending.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return { ok: false, error: 'locked', attemptsLeft: 0 };
    pending.attempts += 1;
    if (code !== DEMO_EMAIL_CODE) {
      return { ok: false, error: 'invalid', attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS - pending.attempts };
    }
    codes.delete(accountId);
    account.emailVerified = true;
    return { ok: true, account: publicAccount(account) };
  },

  async login(identifier, password) {
    await delay(400);
    const account = findByIdentifier(identifier);
    if (!account || account.password !== password) return { ok: false };
    return { ok: true, account: publicAccount(account) };
  },

  async updateName(accountId, name) {
    await delay(250);
    const account = requireAccount(accountId);
    account.name = name.trim();
    return publicAccount(account);
  },

  async saveArea(accountId, areaId) {
    await delay(200);
    const account = requireAccount(accountId);
    account.areaId = areaId;
    return publicAccount(account);
  },

  async updateEmail(accountId, email) {
    await delay(250);
    const account = requireAccount(accountId);
    const lowerEmail = email.trim().toLowerCase();
    if (lowerEmail === account.email) return { ok: true, account: publicAccount(account) };
    if ([...accounts.values()].some((a) => a.email === lowerEmail)) return { ok: false, error: 'email_taken' };
    account.email = lowerEmail;
    account.emailVerified = false;
    codes.delete(accountId);
    return { ok: true, account: publicAccount(account) };
  },

  signOut() {
    // No credentials are kept by the mock.
  },
};
