/**
 * DEMO AUTHENTICATION VALUES (mock only, no email is sent, no backend).
 *
 *  - Email verification code (4 digits, no SMS) for every address: 1234.
 *    The backend instead emails a random code (`crypto.randomInt`).
 *  - Demo account (seed user, email already verified): duong.nguyen@email.com
 *    or 0912 345 678, password EcoBite123
 *
 * These are development/demo values and are shown as a hint on the code and
 * Login screens in __DEV__ builds only.
 */
export const DEMO_EMAIL_CODE = '1234';
export const DEMO_PASSWORD = 'EcoBite123';
