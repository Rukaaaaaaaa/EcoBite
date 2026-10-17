import type { TasteDoc } from './ai-data.schemas.js';
import { tasteFit } from './taste.js';

/**
 * Ranking of the personalized feed. Pure: the caller loads the candidates (already stock-, window-, price- and safety-checked), the
 * taste and what the user was shown recently. It never admits a bag: it only orders bags it was given. History is a SOFT signal
 * (a score); the hard rules (stock, pickup window, the request's budget and allergens) are applied before this runs.
 */
export const FEED_ALGO_VERSION = 'feed-rules-0.1';

/** Below this many signals a price band is too thin to trust, so price is not used for ranking at all. */
export const MIN_SIGNALS_FOR_PRICE = 3;
const WEIGHTS = {
  personalized: { fit: 0.55, restaurant: 0.15, area: 0.1, value: 0.1, urgent: 0.05 },
  coldStart: { fit: 0, restaurant: 0, area: 0.5, value: 0.4, urgent: 0.1 },
} as const;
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

export interface RankInput {
  candidates: FeedCandidate[];
  taste: TasteDoc | null;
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
  const weights = taste ? WEIGHTS.personalized : WEIGHTS.coldStart;
  const reasons: string[] = [];
  // The price band only counts when enough signals stand behind it.
  const reliable = taste ? (taste.signalCount >= MIN_SIGNALS_FOR_PRICE ? taste : { ...taste, priceBand: null }) : null;
  const fit = reliable ? tasteFit(reliable, { categoryTags: c.categoryTags, price: c.price }) : 0;
  const restaurantIndex = taste ? taste.topRestaurantIds.indexOf(c.restaurantId) : -1;
  const restaurant = restaurantIndex >= 0 ? (RESTAURANT_RANK_BONUS[restaurantIndex] ?? 0) : 0;
  const areaMatch = !!c.restaurantAreaId && (c.restaurantAreaId === input.selectedAreaId || !!taste?.areaIds.includes(c.restaurantAreaId));
  const value = Math.min(1, discountRatio(c) / FULL_VALUE_DISCOUNT);
  const urgent = c.left <= 2 ? 1 : 0;

  let score = weights.fit * fit + weights.restaurant * restaurant + weights.area * (areaMatch ? 1 : 0) + weights.value * value + weights.urgent * urgent;
  const shown = input.recentlyShown.get(c.id);
  if (shown) {
    const hours = (input.now.getTime() - shown.getTime()) / 3_600_000;
    score -= REPEAT_PENALTY.find((r) => hours < r.withinHours)?.penalty ?? 0;
  }

  if (!taste) reasons.push('cold_start');
  if (reliable && weights.fit > 0 && fit >= 0.5) reasons.push('taste_match');
  if (restaurant > 0) reasons.push('favorite_restaurant');
  if (areaMatch) reasons.push('your_area');
  if (value >= 0.4) reasons.push('good_value');
  return { score: round3(Math.max(0, score)), reasons };
}

export function rankBags(input: RankInput): RankResult {
  const taste = input.taste && input.taste.signalCount > 0 ? input.taste : null;
  const scored = input.candidates
    .map((c) => ({ c, ...scoreOf(c, input, taste) }))
    .sort((a, b) => b.score - a.score || a.c.id.localeCompare(b.c.id));

  const limit = Math.max(1, input.limit);
  const exploreSlots = limit >= 4 ? Math.min(MAX_EXPLORE, Math.floor(limit / 4)) : 0;

  // Exploration: bags the ranking would NOT have shown and the user has not seen lately, in an order that is stable for one user on
  // one day (so a refresh does not shuffle) and different on another day.
  const day = input.now.toISOString().slice(0, 10);
  const pool = scored
    .slice(limit)
    .filter((s) => !input.recentlyShown.has(s.c.id))
    .sort((a, b) => hash32(`${input.userId}|${day}|${a.c.id}`) - hash32(`${input.userId}|${day}|${b.c.id}`))
    .slice(0, exploreSlots);

  const base = scored.slice(0, limit - pool.length);
  const out = [...base];
  pool.forEach((p, i) => {
    const index = Math.min((EXPLORE_POSITIONS[i] ?? out.length + 1) - 1, out.length);
    out.splice(index, 0, { ...p, reasons: ['explore'] });
  });

  return {
    mode: taste ? 'personalized' : 'cold_start',
    considered: input.candidates.length,
    items: out.map((s, i) => ({ bagId: s.c.id, rank: i + 1, score: s.score, reasons: s.reasons })),
  };
}
