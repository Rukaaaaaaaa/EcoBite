import { randomBytes } from 'node:crypto';

/** `ord_k3j…`: readable prefix + random part. Not a secret. */
export const createId = (prefix: string): string => `${prefix}_${randomBytes(9).toString('base64url')}`;

/** Unguessable secret (pickup QR token). */
export const createSecretToken = (prefix: string): string => `${prefix}_${randomBytes(24).toString('base64url')}`;
