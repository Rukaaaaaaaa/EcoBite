import type { TasteDoc } from './ai-data.schemas.js';
import { tasteFit } from './taste.js';

/**
 * Ranking of the personalized feed. Pure: the caller loads the candidates (already stock-, window-, price- and safety-checked), the
 * taste and what the user was shown recently. It never admits a bag: it only orders bags it was given. History is a SOFT signal
 * (a score); the hard rules (stock, pickup window, the request's budget and allergens) are applied before this runs.
 */
export const FEED_ALGO_VERSION = 'feed-rules-0.4';

/** Below this many signals a price band is too thin to trust, so price is not used for ranking at all. */
export const MIN_SIGNALS_FOR_PRICE = 3;
/**
 * A taste built from one or two views is not a profile. Below MIN_TASTE_SIGNALS it is ignored; from there its weight grows with the
 * evidence and is complete at FULL_TASTE_SIGNALS. The weight the taste does not use stays with the context terms (area, discount,
 * scarcity), so a thin profile degrades smoothly into the cold-start ranking instead of acting as a full one.
 */
export const MIN_TASTE_SIGNALS = 3;
export const FULL_TASTE_SIGNALS = 8;
export const tasteConfidence = (taste: TasteDoc | null): number => (!taste || taste.signalCount < MIN_TASTE_SIGNALS ? 0 : Math.min(1, taste.signalCount / FULL_TASTE_SIGNALS));

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
/**
 * fit = category / price match and restaurant = the taste's top restaurants (both scaled by the taste's confidence `taste`);
 * favorite = a restaurant the user saved and bag = the user already bought THIS bag (0.5 once, 1 from two distinct orders): explicit
 * actions, always at full weight when they exist; area / value / urgent = context, from the cold-start mix (`context` = 0) to the
 * personalized mix (1). `context` follows the taste's confidence, but is complete as soon as the customer has an explicit action
 * (a paid order or a saved restaurant): then the bag they bought must not be drowned by the discount of a stranger's bag.
 */
const weightsFor = (taste: number, context: number) =>
  ({ fit: 0.4 * taste, restaurant: 0.1 * taste, favorite: 0.12, bag: 0.2, area: lerp(0.5, 0.1, context), value: lerp(0.4, 0.1, context), urgent: lerp(0.1, 0.05, context) }) as const;

/** In a cold start the same few best-discounted bags of one restaurant would fill the whole list, so each restaurant gets at most this many places (the rest follow if nothing else exists). */
export const MAX_PER_RESTAURANT_COLD = 2;
const RESTAURANT_RANK_BONUS = [1, 0.6, 0.3];
/** A bag shown to this user in the feed lately is pushed down a little, so the list does not repeat itself. */
const REPEAT_PENALTY = [
  { withinHours: 24, penalty: 0.12 },
  { withinHours: 72, penalty: 0.06 },
];
/** 1-based feed positions kept for exploration (bags outside the top of the ranking). */
export const EXPLORE_POSITIONS = [4, 8];
const MAX_EXPLORE = 2;
const FULL_VALUE_DISCOUNT = 0.7;

export interface FeedCandidate {
  id: string;
  restaurantId: string;
  restaurantAreaId: string | null;
  price: number;
  originalPrice: number;
  left: number;
  categoryTags: string[];
}

/**
 * What the user really saved / ordered (all time, paid orders only). The scores AND the labels `favorite_restaurant`,
 * `ordered_restaurant`, `ordered_bag`, `repeat_purchase` come only from here; absent = none of them is claimed.
 */
export interface RankHistory {
  favoriteRestaurantIds: ReadonlySet<string>;
  orderedRestaurantIds: ReadonlySet<string>;
  /** Bag id -> number of DISTINCT paid orders that contain it (quantity inside one order does not count twice). */
  orderedBagCounts: ReadonlyMap<string, number>;
}

export interface RankInput {
  candidates: FeedCandidate[];
  taste: TasteDoc | null;
  history?: RankHistory;
  selectedAreaId: string | null;
  /** bag id -> when this user was last shown it in the feed. */
  recentlyShown: Map<string, Date>;
  now: Date;
  userId: string;
  limit: number;
}

export interface RankedItem {
  bagId: string;
  rank: number;
  score: number;
  /** Closed list of codes (never free text). */
  reasons: string[];
}

export interface RankResult {
  mode: 'personalized' | 'cold_start';
  items: RankedItem[];
  considered: number;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** A user with saved restaurants or paid orders is not a cold start, even when the 30-day taste is empty (an old order still says something). */
const hasHistory = (history: RankHistory | undefined): boolean =>
  !!history && (history.favoriteRestaurantIds.size > 0 || history.orderedRestaurantIds.size > 0 || history.orderedBagCounts.size > 0);

/** FNV-1a: a stable, dependency-free hash for the seeded exploration order. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const discountRatio = (c: FeedCandidate): number => (c.originalPrice > 0 ? Math.min(1, Math.max(0, 1 - c.price / c.originalPrice)) : 0);

function scoreOf(c: FeedCandidate, input: RankInput, taste: TasteDoc | null): { score: number; reasons: string[] } {
  const confidence = tasteConfidence(taste);
  const explicit = hasHistory(input.history);
  const personal = confidence > 0 || explicit;
  const weights = weightsFor(confidence, explicit ? 1 : confidence);
  const reasons: string[] = [];
  // A taste with too little behind it is not used at all (its area list neither).
  taste = confidence > 0 ? taste : null;
  // The price band only counts when enough signals stand behind it.
  const reliable = taste ? (taste.signalCount >= MIN_SIGNALS_FOR_PRICE ? taste : { ...taste, priceBand: null }) : null;
  const fit = reliable ? tasteFit(reliable, { categoryTags: c.categoryTags, price: c.price }) : 0;
  const restaurantIndex = taste ? taste.topRestaurantIds.indexOf(c.restaurantId) : -1;
  const restaurant = restaurantIndex >= 0 ? (RESTAURANT_RANK_BONUS[restaurantIndex] ?? 0) : 0;
  const areaMatch = !!c.restaurantAreaId && (c.restaurantAreaId === input.selectedAreaId || !!taste?.areaIds.includes(c.restaurantAreaId));
  const value = Math.min(1, discountRatio(c) / FULL_VALUE_DISCOUNT);
  const urgent = c.left <= 2 ? 1 : 0;
  const favorite = input.history?.favoriteRestaurantIds.has(c.restaurantId) ? 1 : 0;
  const bagOrders = input.history?.orderedBagCounts.get(c.id) ?? 0;
  const bag = bagOrders >= 2 ? 1 : bagOrders === 1 ? 0.5 : 0;

  let score = weights.fit * fit + weights.restaurant * restaurant + weights.favorite * favorite + weights.bag * bag + weights.area * (areaMatch ? 1 : 0) + weights.value * value + weights.urgent * urgent;
  const shown = input.recentlyShown.get(c.id);
  if (shown) {
    const hours = (input.now.getTime() - shown.getTime()) / 3_600_000;
    score -= REPEAT_PENALTY.find((r) => hours < r.withinHours)?.penalty ?? 0;
  }

  if (!personal) reasons.push('cold_start');
  if (reliable && fit >= 0.5) reasons.push('taste_match');
  // Labels follow the source data only (the taste's top restaurants mix views, carts, orders and saves, so they prove nothing alone).
  if (bagOrders >= 2) reasons.push('repeat_purchase');
  else if (bagOrders === 1) reasons.push('ordered_bag');
  if (favorite) reasons.push('favorite_restaurant');
  if (input.history?.orderedRestaurantIds.has(c.restaurantId)) reasons.push('ordered_restaurant');
  if (areaMatch) reasons.push('your_area');
  if (value >= 0.4) reasons.push('good_value');
  return { score: round3(Math.min(1, Math.max(0, score))), reasons };
}

/** Highest scores first, but no restaurant takes more than `max` of the first `limit` places; if the catalog cannot fill them otherwise, the skipped ones follow in score order. */
function capPerRestaurant<T extends { c: FeedCandidate }>(sorted: T[], limit: number, max: number): T[] {
  const taken: T[] = [];
  const skipped: T[] = [];
  const perRestaurant = new Map<string, number>();
  for (const s of sorted) {
    const used = perRestaurant.get(s.c.restaurantId) ?? 0;
    if (taken.length < limit && used < max) {
      taken.push(s);
      perRestaurant.set(s.c.restaurantId, used + 1);
    } else skipped.push(s);
  }
  while (taken.length < limit && skipped.length > 0) taken.push(skipped.shift()!);
  return [...taken, ...skipped];
}

export function rankBags(input: RankInput): RankResult {
  const taste = input.taste && input.taste.signalCount > 0 ? input.taste : null;
  const mode: RankResult['mode'] = tasteConfidence(taste) > 0 || hasHistory(input.history) ? 'personalized' : 'cold_start';
  const sorted = input.candidates
    .map((c) => ({ c, ...scoreOf(c, input, taste) }))
    .sort((a, b) => b.score - a.score || a.c.id.localeCompare(b.c.id));
  const scored = mode === 'cold_start' ? capPerRestaurant(sorted, Math.max(1, input.limit), MAX_PER_RESTAURANT_COLD) : sorted;

  const limit = Math.max(1, input.limit);
  const exploreSlots = limit >= 4 ? Math.min(MAX_EXPLORE, Math.floor(limit / 4)) : 0;

  // Exploration: bags the ranking would NOT have shown and the user has not seen lately, in an order that is stable for one user on
  // one day (so a refresh does not shuffle) and different on another day.
  const day = input.now.toISOString().slice(0, 10);
  // In a cold start exploration must not bring back a restaurant that already has its share of the list.
  const inTop = new Map<string, number>();
  for (const s of scored.slice(0, limit)) inTop.set(s.c.restaurantId, (inTop.get(s.c.restaurantId) ?? 0) + 1);
  const pool = scored
    .slice(limit)
    .filter((s) => !input.recentlyShown.has(s.c.id))
    .filter((s) => mode !== 'cold_start' || (inTop.get(s.c.restaurantId) ?? 0) < MAX_PER_RESTAURANT_COLD)
    .sort((a, b) => hash32(`${input.userId}|${day}|${a.c.id}`) - hash32(`${input.userId}|${day}|${b.c.id}`))
    .slice(0, exploreSlots);

  const base = scored.slice(0, limit - pool.length);
  const out = [...base];
  pool.forEach((p, i) => {
    const index = Math.min((EXPLORE_POSITIONS[i] ?? out.length + 1) - 1, out.length);
    out.splice(index, 0, { ...p, reasons: ['explore'] });
  });

  return {
    mode,
    considered: input.candidates.length,
    items: out.map((s, i) => ({ bagId: s.c.id, rank: i + 1, score: s.score, reasons: s.reasons })),
  };
}
