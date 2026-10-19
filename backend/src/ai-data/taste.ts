import { TASTE_ALGO_VERSION, TASTE_HALF_LIFE_DAYS, TASTE_WINDOW_DAYS } from './ai-data.constants.js';
import type { TasteDoc } from './ai-data.schemas.js';

/**
 * Basic taste by simple rules (no learning): every signal adds a weight to the tags / price / restaurant of the bag it is about,
 * halved every TASTE_HALF_LIFE_DAYS. Pure: the caller loads the signals and the bags. The result says how many signals it rests on.
 */
export const SIGNAL_WEIGHT = { view: 1, cart: 3, order: 5, favoriteBag: 2, favoriteRestaurant: 2 } as const;
const MAX_CATEGORIES = 8;
const MAX_RESTAURANTS = 3;

/**
 * `VEGETARIAN` describes a dish (every chè, drink and salad carries it); it is not a kind of food the customer chose. Counting it as a
 * taste turned one dessert view into "this customer is vegetarian". It becomes a preference only on real evidence: enough DIFFERENT
 * meal bags (desserts and drinks say nothing about a diet) and almost all of them vegetarian. Even then it is a soft score, never a
 * filter: hard dietary needs are the request's own `avoid`.
 */
export const DIET_TAG = 'VEGETARIAN';
export const MIN_MEAL_BAGS_FOR_DIET = 4;
export const MIN_VEGETARIAN_SHARE = 0.75;
const NOT_A_MEAL_TAGS = ['DESSERT', 'DRINK'];

/** True when the bags the customer engaged with (distinct, from `signals`) show a consistent vegetarian diet. */
export function hasVegetarianPreference(engaged: ReadonlyMap<string, readonly string[]>): boolean {
  const meals = [...engaged.values()].filter((tags) => tags.length > 0 && !tags.some((t) => NOT_A_MEAL_TAGS.includes(t.toUpperCase())));
  if (meals.length < MIN_MEAL_BAGS_FOR_DIET) return false;
  const vegetarian = meals.filter((tags) => tags.some((t) => t.toUpperCase() === DIET_TAG)).length;
  return vegetarian / meals.length >= MIN_VEGETARIAN_SHARE;
}

/** `categoryTags` is an AI-side field the catalog schema does not declare; a missing or malformed value is no tags. */
export const categoryTagsOf = (doc: unknown): string[] => {
  const tags = (doc as { categoryTags?: unknown } | null)?.categoryTags;
  return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [];
};

export interface TasteBag {
  id: string;
  restaurantId: string;
  price: number;
  categoryTags: string[];
}

export interface TasteSignal {
  kind: keyof typeof SIGNAL_WEIGHT;
  bagId?: string;
  restaurantId?: string;
  /** Orders: the number of bags bought (capped at 3 so one big order does not dominate). */
  quantity?: number;
  at: Date;
}

export interface TasteInput {
  signals: TasteSignal[];
  bags: Map<string, TasteBag>;
  /** Restaurant id -> area id. */
  restaurantAreas: Map<string, string | null>;
  selectedAreaId: string | null;
  now: Date;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const roundThousand = (n: number): number => Math.round(n / 1000) * 1000;

/** `null` when there is nothing to learn from (a cold start): callers then fall back to the user's area only. */
export function computeTaste(input: TasteInput): TasteDoc | null {
  const { signals, bags, restaurantAreas, selectedAreaId, now } = input;
  const categories = new Map<string, number>();
  const restaurants = new Map<string, number>();
  const prices: { price: number; weight: number }[] = [];
  const engaged = new Map<string, readonly string[]>();
  let used = 0;

  for (const signal of signals) {
    const ageDays = Math.max(0, (now.getTime() - signal.at.getTime()) / 86_400_000);
    if (ageDays > TASTE_WINDOW_DAYS) continue;
    const weight = SIGNAL_WEIGHT[signal.kind] * Math.min(3, Math.max(1, signal.quantity ?? 1)) * Math.pow(0.5, ageDays / TASTE_HALF_LIFE_DAYS);
    const bag = signal.bagId ? bags.get(signal.bagId) : undefined;
    const restaurantId = bag?.restaurantId ?? signal.restaurantId;
    if (!bag && !restaurantId) continue;
    used += 1;
    if (restaurantId) restaurants.set(restaurantId, (restaurants.get(restaurantId) ?? 0) + weight);
    if (bag) {
      engaged.set(bag.id, bag.categoryTags);
      for (const tag of new Set(bag.categoryTags.map((t) => String(t).toUpperCase()))) categories.set(tag, (categories.get(tag) ?? 0) + weight);
      prices.push({ price: bag.price, weight });
    }
  }
  if (used === 0) return null;
  if (!hasVegetarianPreference(engaged)) categories.delete(DIET_TAG);

  const top = [...categories.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_CATEGORIES);
  const total = top.reduce((sum, [, w]) => sum + w, 0);
  const categoryScores = Object.fromEntries(top.map(([tag, w]) => [tag, round3(total > 0 ? w / total : 0)]));

  const topRestaurantIds = [...restaurants.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_RESTAURANTS).map(([id]) => id);
  const areaIds = [...new Set([selectedAreaId, ...topRestaurantIds.map((id) => restaurantAreas.get(id) ?? null)].filter((a): a is string => !!a))];

  return {
    categoryScores,
    priceBand: priceBand(prices),
    areaIds,
    topRestaurantIds,
    signalCount: used,
    windowDays: TASTE_WINDOW_DAYS,
    computedAt: now,
    algoVersion: TASTE_ALGO_VERSION,
  };
}

/** Weighted 25th to 75th percentile of the prices the user looked at / bought, widened by 10 % and rounded to 1 000 VND. */
function priceBand(prices: { price: number; weight: number }[]): { min: number; max: number } | null {
  if (prices.length === 0) return null;
  const sorted = [...prices].sort((a, b) => a.price - b.price);
  const total = sorted.reduce((s, p) => s + p.weight, 0);
  const at = (q: number): number => {
    let acc = 0;
    for (const p of sorted) {
      acc += p.weight;
      if (acc >= total * q) return p.price;
    }
    return sorted[sorted.length - 1].price;
  };
  return { min: Math.max(0, roundThousand(at(0.25) * 0.9)), max: roundThousand(at(0.75) * 1.1) };
}

/** 0..1: how well a bag fits a taste (category overlap 70 %, price band 30 %). Used by the notification planner. */
export function tasteFit(taste: TasteDoc, bag: { categoryTags: string[]; price: number }): number {
  const tags = new Set(bag.categoryTags.map((t) => String(t).toUpperCase()));
  const category = Object.entries(taste.categoryScores).reduce((sum, [tag, score]) => sum + (tags.has(tag) ? score : 0), 0);
  const inBand = !taste.priceBand || (bag.price >= taste.priceBand.min && bag.price <= taste.priceBand.max) ? 1 : 0;
  return round3(Math.min(1, category) * 0.7 + inBand * 0.3);
}
