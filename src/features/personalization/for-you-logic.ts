import type { ForYouFeed } from '@/services/personalization';
import type { FoodBag, Restaurant, RestaurantListing } from '@/types';

/** What a "Dành cho bạn" card needs from the catalog; the feed itself only names the bag. */
export interface ForYouCardData {
  impressionId: string;
  bag: FoodBag;
  restaurant: Restaurant;
  /** A short Vietnamese label for the main reason, or null (cold start has none to claim). */
  reason: string | null;
}

/** Most specific reason first. `cold_start` has no label: nothing is claimed about taste. */
const REASON_LABEL: [code: string, label: string][] = [
  ['explore', 'Thử món mới'],
  ['taste_match', 'Hợp sở thích'],
  ['favorite_restaurant', 'Quán bạn thích'],
  ['good_value', 'Giá tốt'],
  ['your_area', 'Khu vực của bạn'],
];

export function getReasonLabel(reasons: string[]): string | null {
  return REASON_LABEL.find(([code]) => reasons.includes(code))?.[1] ?? null;
}

export interface ForYouCopy {
  pill: string;
  title: string;
  subtitle: string;
  /** Only when the list really is personalized. */
  footer: string | null;
}

/** Honest wording: "cá nhân hóa" only when the backend says the list rests on this user's history. */
export function getForYouCopy(mode: ForYouFeed['mode']): ForYouCopy {
  return mode === 'personalized'
    ? { pill: 'AI CÁ NHÂN HÓA', title: 'Dành riêng cho bạn', subtitle: 'Gợi ý từ những món bạn đã xem và đặt', footer: 'Cá nhân hóa từ lịch sử xem và mua của bạn' }
    : { pill: 'GỢI Ý HÔM NAY', title: 'Gợi ý hôm nay', subtitle: 'Chọn theo khu vực và ưu đãi, chưa đủ lịch sử để cá nhân hóa', footer: null };
}

/**
 * Joins the feed with the catalog Home already loaded. A bag the catalog no longer has (or that sold out since) is dropped rather than
 * drawn from the feed's own numbers, so a card always matches what the bag detail will show. Feed order is kept.
 */
export function resolveForYouCards(feed: ForYouFeed, listings: RestaurantListing[], max = 6): ForYouCardData[] {
  const byBag = new Map<string, { bag: FoodBag; restaurant: Restaurant }>();
  for (const { restaurant, bags } of listings) for (const bag of bags) byBag.set(bag.id, { bag, restaurant });
  const cards: ForYouCardData[] = [];
  for (const item of feed.items) {
    const found = byBag.get(item.bagId);
    if (!found || !(found.bag.left > 0)) continue;
    cards.push({ impressionId: item.impressionId, ...found, reason: getReasonLabel(item.reasons) });
    if (cards.length >= max) break;
  }
  return cards;
}
