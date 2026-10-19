import { describe, expect, it } from 'vitest';

import { IMPRESSION_TOKEN_TTL_MS, type ImpressionClaim, signImpression, verifyImpression } from './impression-token.js';

const NOW = new Date('2026-10-17T10:00:00.000Z');
const claim: ImpressionClaim = {
  userId: 'u1', requestId: 'rec_1', bagId: 'bag_01', restaurantId: 'res_01', position: 2, algoVersion: 'feed-rules-0.3', reasons: ['taste_match'], issuedAt: NOW.getTime(),
};

describe('impression token', () => {
  it('round-trips a genuine claim', () => {
    expect(verifyImpression(signImpression(claim, 'secret'), 'secret', NOW)).toEqual(claim);
  });

  it('rejects another secret, a tampered body or signature, and junk', () => {
    const token = signImpression(claim, 'secret');
    expect(verifyImpression(token, 'other', NOW)).toBeNull();
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claim, bagId: 'bag_99' })).toString('base64url');
    expect(verifyImpression(`${forged}.${sig}`, 'secret', NOW)).toBeNull();
    expect(verifyImpression(`${body}.${sig.slice(0, -2)}AA`, 'secret', NOW)).toBeNull();
    for (const junk of [undefined, null, 5, '', 'a.b.c', 'x'.repeat(3000)]) expect(verifyImpression(junk, 'secret', NOW)).toBeNull();
  });

  it('expires, and refuses a token from the future', () => {
    const token = signImpression(claim, 'secret');
    expect(verifyImpression(token, 'secret', new Date(NOW.getTime() + IMPRESSION_TOKEN_TTL_MS - 1000))).not.toBeNull();
    expect(verifyImpression(token, 'secret', new Date(NOW.getTime() + IMPRESSION_TOKEN_TTL_MS + 1000))).toBeNull();
    expect(verifyImpression(token, 'secret', new Date(NOW.getTime() - 10 * 60_000))).toBeNull();
  });
});
