import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { EMAIL_CODE_LENGTH } from '../domain/index.js';

/**
 * The 4-digit email code, shared by registration (`otpchallenges`) and email
 * change (`emailverifications`): `crypto.randomInt`, stored only as an HMAC
 * keyed with the server secret and bound to who it was issued for.
 */
export const generateEmailCode = (): string =>
  String(randomInt(0, 10 ** EMAIL_CODE_LENGTH)).padStart(
    EMAIL_CODE_LENGTH,
    '0',
  );

/** `scope` binds the hash to one purpose and subject (e.g. `register:a@b.co`). */
export const hashEmailCode = (
  secret: string,
  scope: string,
  code: string,
): string =>
  createHmac('sha256', secret)
    .update(`email-code:${scope}:${code}`)
    .digest('hex');

export const emailCodeMatches = (
  secret: string,
  expectedHash: string,
  scope: string,
  code: string,
): boolean => {
  const actual = Buffer.from(hashEmailCode(secret, scope, code), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
