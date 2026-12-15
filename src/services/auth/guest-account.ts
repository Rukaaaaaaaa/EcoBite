import { DEMO_PASSWORD, mockUsers } from '@/data/mock';

/**
 * Demo guest login (D-38): the one shared account behind "Trải nghiệm bằng tài khoản khách" on Login, so a
 * jury can try the app without typing credentials. It is an ordinary account signed in through the normal
 * login (no backend change, works with the deployed API); guest preview without an account stays off (D-9).
 *
 * `EXPO_PUBLIC_GUEST_LOGIN=1` shows the button (set in `.env` and the EAS `preview` profile). The account is the
 * demo account unless `EXPO_PUBLIC_GUEST_EMAIL` / `EXPO_PUBLIC_GUEST_PASSWORD` name another one. Its password
 * ends up in the app bundle, so only a shared demo account may ever be used here.
 */
export const guestAccount = {
  enabled: process.env.EXPO_PUBLIC_GUEST_LOGIN?.trim() === '1',
  email: (process.env.EXPO_PUBLIC_GUEST_EMAIL?.trim() || mockUsers[0].email).toLowerCase(),
  password: process.env.EXPO_PUBLIC_GUEST_PASSWORD || DEMO_PASSWORD,
} as const;
