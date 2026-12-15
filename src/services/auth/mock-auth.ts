import { EMAIL_CODE_MAX_ATTEMPTS, EMAIL_CODE_RESEND_SECONDS, EMAIL_CODE_TTL_MINUTES } from '@/constants/policy';
import { DEMO_EMAIL_CODE, DEMO_PASSWORD, mockUsers } from '@/data/mock';
import { createId, delay } from '@/utils/async';
import { normalizePhone } from '@/utils/auth-validation';

import { sessionStorage } from '../storage/session-storage';
import { guestAccount } from './guest-account';
import type { AuthAccount, AuthService } from './types';

interface StoredAccount extends AuthAccount {
  password: string;
}

/** Accounts (seeded ones are verified). A registration only becomes an account once its code is verified. */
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

interface CodeState {
  attempts: number;
  expiresAt: number;
  resendAt: number;
}

/** Registrations waiting for their code, by lower-case email (the backend's `otpchallenges`). */
const registrations = new Map<string, CodeState & { phone: string; password: string }>();

/** Email-change codes, by account id (the mock code is always `DEMO_EMAIL_CODE`). */
const changeCodes = new Map<string, CodeState & { email: string }>();

const freshCode = (now: number): CodeState => ({
  attempts: 0,
  expiresAt: now + EMAIL_CODE_TTL_MINUTES * 60_000,
  resendAt: now + EMAIL_CODE_RESEND_SECONDS * 1000,
});

/** A registration not verified within 5 minutes is gone (the backend's TTL index). */
const liveRegistration = (email: string) => {
  const registration = registrations.get(email);
  if (registration && Date.now() >= registration.expiresAt) {
    registrations.delete(email);
    return undefined;
  }
  return registration;
};

/** Counts one guess against a code; the result for a wrong / used-up code, or `null` when it is right. */
const checkCode = (state: CodeState, code: string) => {
  if (Date.now() >= state.expiresAt) return { ok: false as const, error: 'expired' as const };
  if (state.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return { ok: false as const, error: 'locked' as const, attemptsLeft: 0 };
  state.attempts += 1;
  if (code !== DEMO_EMAIL_CODE) {
    return { ok: false as const, error: 'invalid' as const, attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS - state.attempts };
  }
  return null;
};

const publicAccount = ({ password: _password, ...account }: StoredAccount): AuthAccount => account;

/** Remembered login of the mock: the account id and when it lapses (30 days, sliding), like the backend's token. */
const SESSION_KEY = 'ecobite.mock_session';
const SESSION_DAYS = 30;
const remember = (account: StoredAccount, keep = true): { ok: true; account: AuthAccount } => {
  const expiresAt = Date.now() + SESSION_DAYS * 24 * 3600_000;
  if (keep) void sessionStorage.set(SESSION_KEY, JSON.stringify({ accountId: account.id, expiresAt }));
  else void sessionStorage.remove(SESSION_KEY); // "Ghi nhớ tôi" unticked
  return { ok: true, account: publicAccount(account) };
};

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

/** In-memory auth with the backend's registration and email-code rules; nothing is emailed. See `data/mock/auth.ts`. */
export const mockAuthService: AuthService = {
  demoHints: { emailCode: DEMO_EMAIL_CODE, email: mockUsers[0].email, password: DEMO_PASSWORD },

  async register({ phone, email, password }) {
    await delay(350);
    const normalized = normalizePhone(phone);
    const lowerEmail = email.trim().toLowerCase();
    if ([...accounts.values()].some((a) => a.phone === normalized)) return { ok: false, error: 'phone_taken' };
    if ([...accounts.values()].some((a) => a.email === lowerEmail)) return { ok: false, error: 'email_taken' };
    // Registering again replaces an unfinished registration (same email, or same phone under another email).
    for (const [key, r] of registrations) if (r.phone === normalized) registrations.delete(key);
    registrations.set(lowerEmail, { phone: normalized, password, ...freshCode(Date.now()) });
    return { ok: true, email: lowerEmail, resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS };
  },

  async resendRegistrationCode(email) {
    await delay(250);
    const lowerEmail = email.trim().toLowerCase();
    const registration = liveRegistration(lowerEmail);
    if (!registration) return { ok: false, error: 'registration_expired' };
    const now = Date.now();
    if (registration.resendAt > now) {
      return { ok: false, error: 'too_soon', retryAfterSeconds: Math.ceil((registration.resendAt - now) / 1000) };
    }
    Object.assign(registration, freshCode(now));
    return { ok: true, email: lowerEmail, resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS };
  },

  async verifyRegistration(email, code) {
    await delay(300);
    const lowerEmail = email.trim().toLowerCase();
    const registration = liveRegistration(lowerEmail);
    if (!registration) return { ok: false, error: 'registration_expired' };
    const wrong = checkCode(registration, code);
    if (wrong) return wrong.error === 'expired' ? { ok: false, error: 'registration_expired' } : wrong;
    registrations.delete(lowerEmail);
    const account: StoredAccount = {
      id: createId('usr'),
      phone: registration.phone,
      email: lowerEmail,
      emailVerified: true,
      name: '',
      areaId: null,
      password: registration.password,
    };
    accounts.set(account.id, account);
    return remember(account);
  },

  async sendEmailCode(accountId) {
    await delay(250);
    const account = requireAccount(accountId);
    if (account.emailVerified) return { ok: false, error: 'already_verified' };
    const now = Date.now();
    const pending = changeCodes.get(accountId);
    if (pending && pending.email === account.email && pending.resendAt > now) {
      return { ok: false, error: 'too_soon', retryAfterSeconds: Math.ceil((pending.resendAt - now) / 1000) };
    }
    changeCodes.set(accountId, { email: account.email, ...freshCode(now) });
    return { ok: true, email: account.email, resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS };
  },

  async verifyEmailCode(accountId, code) {
    await delay(300);
    const account = requireAccount(accountId);
    if (account.emailVerified) return { ok: true, account: publicAccount(account) };
    const pending = changeCodes.get(accountId);
    if (!pending || pending.email !== account.email) return { ok: false, error: 'missing' };
    const wrong = checkCode(pending, code);
    if (wrong) return wrong;
    changeCodes.delete(accountId);
    account.emailVerified = true;
    return { ok: true, account: publicAccount(account) };
  },

  async login(identifier, password, options) {
    await delay(400);
    const account = findByIdentifier(identifier);
    if (!account || account.password !== password) return { ok: false };
    return remember(account, options?.remember ?? true);
  },

  /** The mock always uses its demo account as the guest (D-38); `EXPO_PUBLIC_GUEST_EMAIL` only applies to the backend. */
  guest: { enabled: guestAccount.enabled, email: mockUsers[0].email },

  loginAsGuest() {
    return mockAuthService.login(mockUsers[0].email, DEMO_PASSWORD, { remember: false });
  },

  async restoreSession() {
    await delay(150);
    try {
      const stored = JSON.parse((await sessionStorage.get(SESSION_KEY)) ?? 'null') as { accountId: string; expiresAt: number } | null;
      const account = stored && Date.now() < stored.expiresAt ? accounts.get(stored.accountId) : undefined;
      if (account) return remember(account); // used again: 30 more days
    } catch {
      // unreadable: treated as not remembered
    }
    await sessionStorage.remove(SESSION_KEY);
    return { ok: false };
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
    changeCodes.delete(accountId);
    return { ok: true, account: publicAccount(account) };
  },

  signOut() {
    void sessionStorage.remove(SESSION_KEY);
  },
};
