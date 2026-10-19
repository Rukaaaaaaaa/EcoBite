import { request } from '../http/client';

import type { ForYouFeed, ForYouItem, PersonalizationService, ShownReceipt } from './types';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * An item without a bag id, an impression id, a name or numeric prices is dropped: a card is never shown half-filled. The impression
 * token is optional: an older backend that does not send one still ranks, its cards simply cannot be reported as seen (dropping them
 * would silently replace the customer's ranking with the neutral list).
 */
export function parseForYouItem(raw: unknown): ForYouItem | null {
  if (!isObject(raw)) return null;
  const { bagId, impressionId, name, price } = raw;
  if (typeof bagId !== 'string' || typeof impressionId !== 'string' || typeof name !== 'string' || !isNumber(price)) return null;
  return {
    rank: isNumber(raw.rank) ? raw.rank : 0,
    bagId,
    restaurantId: typeof raw.restaurantId === 'string' ? raw.restaurantId : '',
    restaurantName: typeof raw.restaurantName === 'string' ? raw.restaurantName : '',
    name,
    price,
    originalPrice: isNumber(raw.originalPrice) ? raw.originalPrice : price,
    left: isNumber(raw.left) ? raw.left : 0,
    reasons: strings(raw.reasons),
    impressionId,
    impressionToken: typeof raw.impressionToken === 'string' && raw.impressionToken.length > 0 ? raw.impressionToken : null,
  };
}

/** `null` when the reply is not a feed at all (Home then uses its neutral list). */
export function parseForYouFeed(raw: unknown): ForYouFeed | null {
  if (!isObject(raw) || typeof raw.requestId !== 'string' || !Array.isArray(raw.items)) return null;
  const items = raw.items.map(parseForYouItem).filter((i): i is ForYouItem => i !== null);
  return { requestId: raw.requestId, mode: raw.mode === 'personalized' ? 'personalized' : 'cold_start', items };
}

export function parseShownReceipts(raw: unknown): ShownReceipt[] {
  if (!isObject(raw) || !Array.isArray(raw.items)) return [];
  return raw.items.flatMap((item) => (isObject(item) && typeof item.bagId === 'string' && typeof item.impressionId === 'string' ? [{ bagId: item.bagId, impressionId: item.impressionId }] : []));
}

/**
 * Sends NO user id and NO allergy or budget: the backend takes the user from the token and names no safety claim without an `avoid`
 * in the request. Home therefore must not present this list as allergy-safe.
 */
export const httpPersonalizationService: PersonalizationService = {
  async getForYou(limit = 10) {
    return parseForYouFeed(await request<unknown>('GET', `/ai-data/recommendations?limit=${encodeURIComponent(String(limit))}`));
  },
  async reportShown(tokens) {
    if (tokens.length === 0) return [];
    return parseShownReceipts(await request<unknown>('POST', '/ai-data/recommendations/impressions', { tokens }));
  },
};
