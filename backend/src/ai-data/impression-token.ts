import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * A signed receipt for one card of the personalized feed. The feed endpoint only READS; the app reports which cards were really
 * rendered by sending these receipts back, and the server records exactly those. Signing keeps the record honest without any server
 * state (it survives a restart and works across instances): a client can neither invent a card nor report one for another user.
 */
export const IMPRESSION_TOKEN_TTL_MS = 2 * 3_600_000;

export interface ImpressionClaim {
  userId: string;
  requestId: string;
  bagId: string;
  restaurantId: string;
  /** 1-based position in the feed the user was given. */
  position: number;
  algoVersion: string;
  reasons: string[];
  /** When the feed was generated (ms since epoch). */
  issuedAt: number;
}

const b64 = (buffer: Buffer): string => buffer.toString('base64url');
const mac = (body: string, secret: string): Buffer => createHmac('sha256', `${secret}:personalized_feed_impression`).update(body).digest();

export function signImpression(claim: ImpressionClaim, secret: string): string {
  const body = b64(Buffer.from(JSON.stringify(claim)));
  return `${body}.${b64(mac(body, secret))}`;
}

/** The claim when the token is genuine, unexpired and not from the future; `null` otherwise (the caller cannot tell why, on purpose). */
export function verifyImpression(token: unknown, secret: string, now: Date): ImpressionClaim | null {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const [body, signature, ...rest] = token.split('.');
  if (!body || !signature || rest.length > 0) return null;
  const expected = mac(body, secret);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claim = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ImpressionClaim;
    const age = now.getTime() - claim.issuedAt;
    if (typeof claim.userId !== 'string' || typeof claim.bagId !== 'string' || typeof claim.requestId !== 'string') return null;
    if (!Number.isFinite(age) || age < -60_000 || age > IMPRESSION_TOKEN_TTL_MS) return null;
    return claim;
  } catch {
    return null;
  }
}
