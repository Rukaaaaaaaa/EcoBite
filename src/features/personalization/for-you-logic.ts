import type { ForYouFeed } from '@/services/personalization';
import type { FoodBag, Restaurant, RestaurantListing } from '@/types';

/** What a "Dành riêng cho bạn" card needs from the catalog; the feed itself only names the bag. */
export interface ForYouCardData {
  bag: FoodBag;
  restaurant: Restaurant;
  /** One Vietnamese label. Only the codes below are claims about the customer; everything else reads "Khám phá món mới". */
  reason: string;
  /** True when `reason` rests on this customer's own data (orders, saved restaurants, taste). */
  personal: boolean;
  /** Signed receipt for the impression; null for the neutral list, which is never reported. */
  impressionToken: string | null;
}

export const DISCOVER_LABEL = 'Khám phá món mới';

/**
 * Most specific proof first (same precedence as the old Home: bought the bag > saved the restaurant > ordered at the restaurant >
 * similar taste). The backend only emits a code when its source data proves it, so a label here is never invented.
 */
const REASON_LABEL: [code: string, label: string][] = [
  ['repeat_purchase', 'Bạn thường đặt'],
  ['ordered_bag', 'Bạn đã từng đặt'],
  ['favorite_restaurant', 'Quán bạn yêu thích'],
  ['ordered_restaurant', 'Từ quán bạn từng đặt'],
  ['taste_match', 'Hợp sở thích'],
];

export function getReasonLabel(reasons: readonly string[]): { label: string; personal: boolean } {
  const found = REASON_LABEL.find(([code]) => reasons.includes(code));
  return found ? { label: found[1], personal: true } : { label: DISCOVER_LABEL, personal: false };
}

export type ForYouMode = 'personalized' | 'cold_start' | 'fallback';

export interface ForYouCopy {
  pill: string;
  title: string;
  subtitle: string;
  footer: string;
}

/** Honest wording: "cá nhân hóa" only when the backend ranked this customer's list from their own history. */
export function getForYouCopy(mode: ForYouMode, degraded = false): ForYouCopy {
  if (mode === 'personalized') {
    return { pill: 'AI CÁ NHÂN HÓA', title: 'Dành riêng cho bạn', subtitle: 'Gợi ý từ món yêu thích và thói quen đặt món của bạn', footer: 'Cá nhân hóa từ yêu thích và lịch sử mua hàng' };
  }
  if (mode === 'cold_start') {
    return { pill: 'GỢI Ý HÔM NAY', title: 'Gợi ý hôm nay', subtitle: 'Khám phá món ngon · lưu yêu thích để nhận gợi ý phù hợp hơn', footer: 'Chưa đủ lịch sử để cá nhân hóa · xếp theo khu vực và ưu đãi' };
  }
  return {
    pill: 'GỢI Ý HÔM NAY',
    title: 'Món đang bán hôm nay',
    subtitle: 'Khám phá món ngon · lưu yêu thích để nhận gợi ý phù hợp hơn',
    footer: degraded ? 'Chưa tải được gợi ý cá nhân hóa · đang hiện danh sách chung' : 'Danh sách chung, chưa cá nhân hóa',
  };
}

const byBag = (listings: readonly RestaurantListing[]) => {
  const map = new Map<string, { bag: FoodBag; restaurant: Restaurant }>();
  for (const { restaurant, bags } of listings) for (const bag of bags) map.set(bag.id, { bag, restaurant });
  return map;
};

/**
 * Joins the feed with the catalog Home already loaded. The backend's order is the ranking and is kept as is; this function never
 * sorts or scores. A bag the catalog no longer has (or that sold out since) is dropped rather than drawn from the feed's own
 * numbers, so a card always matches what the bag detail will show.
 */
export function resolveForYouCards(feed: ForYouFeed, listings: readonly RestaurantListing[], max = 10): ForYouCardData[] {
  const catalog = byBag(listings);
  const cards: ForYouCardData[] = [];
  for (const item of feed.items) {
    const found = catalog.get(item.bagId);
    if (!found || !(found.bag.left > 0)) continue;
    const { label, personal } = getReasonLabel(item.reasons);
    cards.push({ ...found, reason: label, personal, impressionToken: item.impressionToken });
    if (cards.length >= max) break;
  }
  return cards;
}

/**
 * The list Home shows when the backend cannot rank (mock mode, offline, an error): the buyable bags in catalog order. It is NOT a
 * ranking and claims nothing about the customer: every card reads "Khám phá món mới" and none is ever reported as an impression.
 */
export function neutralForYouCards(listings: readonly RestaurantListing[], max = 10): ForYouCardData[] {
  return listings
    .flatMap(({ restaurant, bags }) => bags.filter((bag) => bag.left > 0).map((bag) => ({ bag, restaurant, reason: DISCOVER_LABEL, personal: false, impressionToken: null })))
    .slice(0, max);
}
