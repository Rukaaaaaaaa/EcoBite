/** A signed-up customer as the auth backend (mock or `backend/`) knows it. */
export interface AuthAccount {
  id: string;
  /** Normalised phone, e.g. `0912345678` (collected, not verified: there is no SMS). */
  phone: string;
  email: string;
  /** False until the current email was confirmed with a 4-digit code; reset when the email changes. */
  emailVerified: boolean;
  /** Empty until the customer completes Create Profile. */
  name: string;
  /** Area chosen on Select Location, `null` until then. */
  areaId: string | null;
}

export type RegisterError = 'phone_taken' | 'email_taken';

export type SendEmailCodeResult =
  | { ok: true; email: string; resendAfterSeconds: number }
  /** Asked again within 60 s of the last code: the current code still works. */
  | { ok: false; error: 'too_soon'; retryAfterSeconds: number }
  | { ok: false; error: 'already_verified' }
  /** The mail server refused it; asking again is allowed right away. */
  | { ok: false; error: 'send_failed' };

export type VerifyEmailCodeResult =
  | { ok: true; account: AuthAccount }
  /**
   * `invalid`: wrong code (`attemptsLeft` more tries). The others need a new code:
   * `locked` after 5 wrong tries, `expired` after 10 minutes, `missing` = no code for the current email.
   */
  | { ok: false; error: 'invalid' | 'locked' | 'expired' | 'missing'; attemptsLeft?: number };

/**
 * Authentication contract: in-memory mock (no email sent), or the backend
 * (`http-auth.ts`, when `EXPO_PUBLIC_API_URL` is set) behind the same interface.
 *
 * Register creates the account right away with an UNVERIFIED email; the email
 * is then confirmed with a 4-digit code (valid 10 min, 5 tries, a new code at
 * most every 60 s). The app keeps an unverified account on the code screen.
 */
export interface AuthService {
  /** Demo values for the __DEV__ hints. `emailCode` is known only for the mock (the backend emails a random code). */
  readonly demoHints: { emailCode: string | null; email: string; password: string };
  /** Creates and signs in the account (email not verified yet). */
  register(input: {
    phone: string;
    email: string;
    password: string;
  }): Promise<{ ok: true; account: AuthAccount } | { ok: false; error: RegisterError }>;
  /** Emails a new 4-digit code to the account's current address. */
  sendEmailCode(accountId: string): Promise<SendEmailCodeResult>;
  /** Checks a code; success marks the email verified. */
  verifyEmailCode(accountId: string, code: string): Promise<VerifyEmailCodeResult>;
  /** Email/phone + password. */
  login(identifier: string, password: string): Promise<{ ok: true; account: AuthAccount } | { ok: false }>;
  updateName(accountId: string, name: string): Promise<AuthAccount>;
  saveArea(accountId: string, areaId: string): Promise<AuthAccount>;
  /** A different address resets `emailVerified` (it must be verified again). */
  updateEmail(accountId: string, email: string): Promise<{ ok: true; account: AuthAccount } | { ok: false; error: 'email_taken' }>;
  /** Forgets the session credentials (the backend's access token). Local only, never fails. */
  signOut(): void;
}
