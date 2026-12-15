/** A signed-up customer as the auth backend (mock or `backend/`) knows it. */
export interface AuthAccount {
  id: string;
  /** Normalised phone, e.g. `0912345678` (collected, not verified: there is no SMS). */
  phone: string;
  email: string;
  /** True for every new account (verified before it exists); false again after an email change until re-verified. */
  emailVerified: boolean;
  /** Empty until the customer completes Create Profile. */
  name: string;
  /** Area chosen on Select Location, `null` until then. */
  areaId: string | null;
}

/** `send_failed`: the code email could not be sent (nothing was kept; try again). */
export type RegisterError = 'phone_taken' | 'email_taken' | 'send_failed';

export type SendEmailCodeResult =
  | { ok: true; email: string; resendAfterSeconds: number }
  /** Asked again within 60 s of the last code: the current code still works. */
  | { ok: false; error: 'too_soon'; retryAfterSeconds: number }
  | { ok: false; error: 'already_verified' }
  /** The mail server refused it; asking again is allowed right away. */
  | { ok: false; error: 'send_failed' }
  /** Registration only: it was not verified within 5 minutes and is gone. Register again. */
  | { ok: false; error: 'registration_expired' };

export type VerifyEmailCodeResult =
  | { ok: true; account: AuthAccount }
  /**
   * `invalid`: wrong code (`attemptsLeft` more tries). The others need a new code:
   * `locked` after 5 wrong tries, `expired` after 5 minutes, `missing` = no code for the current email.
   */
  | { ok: false; error: 'invalid' | 'locked' | 'expired' | 'missing'; attemptsLeft?: number }
  /** Registration only: it was not verified within 5 minutes and is gone. Register again. */
  | { ok: false; error: 'registration_expired' };

/**
 * Authentication contract: in-memory mock (no email sent), or the backend
 * (`http-auth.ts`, when `EXPO_PUBLIC_API_URL` is set) behind the same interface.
 *
 * Registration is verified BEFORE the account exists: `register` keeps the
 * registration (the backend's `otpchallenges`) and emails a 4-digit code;
 * `verifyRegistration` with the right code creates the account (email verified)
 * and signs it in. A registration not verified within 5 minutes disappears:
 * register again. Code rules: 5 minutes, 5 tries, a new code at most every 60 s.
 * The same codes confirm a NEW email after Edit Profile (`sendEmailCode` /
 * `verifyEmailCode`, signed in).
 */
export interface AuthService {
  /** Demo values for the __DEV__ hints. `emailCode` is known only for the mock (the backend emails a random code). */
  readonly demoHints: { emailCode: string | null; email: string; password: string };
  /** Keeps the registration (no account yet) and emails the first code. */
  register(input: {
    phone: string;
    email: string;
    password: string;
  }): Promise<{ ok: true; email: string; resendAfterSeconds: number } | { ok: false; error: RegisterError }>;
  /** "Gửi lại mã" during registration. */
  resendRegistrationCode(email: string): Promise<SendEmailCodeResult>;
  /** The right code creates the account (email verified) and signs it in. */
  verifyRegistration(email: string, code: string): Promise<VerifyEmailCodeResult>;
  /** Email change: emails a new code to the signed-in account's new address. */
  sendEmailCode(accountId: string): Promise<SendEmailCodeResult>;
  /** Email change: checks a code; success marks the new email verified. */
  verifyEmailCode(accountId: string, code: string): Promise<VerifyEmailCodeResult>;
  /**
   * Email/phone + password. Only accounts (verified registrations) can log in.
   * `remember` ("Ghi nhớ tôi", default true): keep the login on the device (see `restoreSession`);
   * false = signed in until the app is closed.
   */
  login(
    identifier: string,
    password: string,
    options?: { remember?: boolean },
  ): Promise<{ ok: true; account: AuthAccount } | { ok: false }>;
  /**
   * Demo guest login (D-38): `enabled` shows the Login button, `email` is the shared account it signs into.
   * `loginAsGuest` signs it in without remembering it on the device. `ok: false` = the account refused the login.
   */
  readonly guest: { enabled: boolean; email: string };
  loginAsGuest(): Promise<{ ok: true; account: AuthAccount } | { ok: false }>;
  /**
   * Remembered login, called when the app opens. A login (or a verified registration) is
   * remembered on the device for 30 days, and every successful restore starts the 30 days
   * again (sliding): only a customer away for longer logs in again. `ok: false` = nothing
   * remembered, expired, or the server could not be reached.
   */
  restoreSession(): Promise<{ ok: true; account: AuthAccount } | { ok: false }>;
  updateName(accountId: string, name: string): Promise<AuthAccount>;
  saveArea(accountId: string, areaId: string): Promise<AuthAccount>;
  /** A different address resets `emailVerified` (it must be verified again). */
  updateEmail(accountId: string, email: string): Promise<{ ok: true; account: AuthAccount } | { ok: false; error: 'email_taken' }>;
  /** Forgets the session: the access token in memory and the remembered login on the device. Never fails. */
  signOut(): void;
}
