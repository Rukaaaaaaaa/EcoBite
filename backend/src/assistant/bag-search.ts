import { type Area, type FoodBag, type Restaurant, toMinutes } from '../domain/index.js';
import type { SearchQuery } from './assistant.types.js';

/**
 * Maps the AI's `search_query` (contract section 4 and the plan's section 5) to the candidate bags of the live catalog.
 * Pure: the caller loads the bags, restaurants and areas. It never applies `avoid` / `diet`: that is the final safety filter's job
 * (`/filter` of the AI service), so a bug here can never be the only thing between an allergen and the user.
 */

export interface Candidate {
  bag: FoodBag;
  restaurant: Restaurant;
  /** How many of the wanted foods / intents the bag's own text or `categoryTags` matches. */
  score: number;
}

export const MAX_CANDIDATES = 30;

/** Words (with accents on purpose: "cơm chay" and "cơm cháy" are different foods) that make a bag match an intent. Intents not listed filter nothing. */
const INTENT_WORDS: Record<string, string[]> = {
  RICE: ['cơm', 'xôi'],
  NOODLES: ['bún', 'phở', 'mì', 'miến', 'hủ tiếu', 'nui'],
  SPICY: ['cay'],
  VEGETARIAN: ['chay', 'rau củ', 'salad'],
  SEAFOOD: ['hải sản', 'tôm', 'cá', 'mực', 'cua', 'ghẹ', 'sò'],
  SOUP_WARM: ['súp', 'canh', 'cháo', 'lẩu'],
  DESSERT: ['chè', 'kem', 'bánh ngọt', 'tráng miệng', 'flan'],
  DRINK: ['trà', 'cà phê', 'nước', 'sinh tố'],
  BREAD_SNACK: ['bánh mì', 'ăn vặt', 'bánh'],
  LIGHT_MEAL: ['salad', 'rau'],
  HEALTHY: ['salad', 'rau', 'healthy'],
  HIGH_PROTEIN: ['gà', 'thịt', 'trứng', 'bò'],
};

const stripAccents = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whole-word match. `exact` (used for the intent word lists): the accents are always significant, so "chay" never matches "cháy".
 * Otherwise (food names the AI extracted from the user's text): a term typed with accents must match them, a term without accents matches either spelling.
 */
export function textHas(text: string, term: string, exact = false): boolean {
  const t = term.normalize('NFC').toLowerCase().trim();
  if (!t) return false;
  const accentSensitive = exact || stripAccents(t) !== t;
  const haystack = accentSensitive ? text.normalize('NFC').toLowerCase() : stripAccents(text).toLowerCase();
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(t)}(?![\\p{L}\\p{N}])`, 'u').test(haystack);
}

export const sameName = (a: string, b: string): boolean => stripAccents(a).toLowerCase().trim() === stripAccents(b).toLowerCase().trim();

const bagText = (bag: FoodBag): string => [bag.name, bag.summary, ...(Array.isArray(bag.contents) ? bag.contents : [])].join(' ');

const categoryTags = (bag: FoodBag): string[] => {
  const tags = (bag as unknown as { categoryTags?: unknown }).categoryTags;
  return Array.isArray(tags) ? tags.map((t) => String(t).toUpperCase()) : [];
};

/** The bag the user means by "cái đầu tiên", "cái cuối", "2": an index into the bags shown last turn. */
export function resolveFocus(focus: string | null, lastShown: string[]): string | null {
  if (!focus || lastShown.length === 0) return null;
  if (focus === 'last') return lastShown[lastShown.length - 1] ?? null;
  const index = Number(focus);
  return Number.isInteger(index) && index >= 1 ? (lastShown[index - 1] ?? null) : null;
}

/** True once the bag's daily pickup window has ended (`now` is a Vietnam-time `HH:mm`). */
export const isWindowOver = (bag: FoodBag, nowHm: string): boolean => toMinutes(bag.pickupWindow.end) <= toMinutes(nowHm);

export interface SearchContext {
  bags: FoodBag[];
  restaurants: Map<string, Restaurant>;
  areas: Map<string, Area>;
  /** Bag ids shown on the previous turn, in display order. */
  lastShown: string[];
  /** Vietnam-time `HH:mm`. */
  nowHm: string;
}

export function searchBags(query: SearchQuery, ctx: SearchContext): Candidate[] {
  const focused = resolveFocus(query.focus, ctx.lastShown);
  const excluded = new Set(query.excl.flatMap((e) => (e === 'last' ? ctx.lastShown : [e])));

  const wantedWords = [
    ...query.food,
    ...query.intent.flatMap((i) => INTENT_WORDS[i] ?? []),
  ];
  const filtersByText = query.food.length > 0 || query.intent.some((i) => INTENT_WORDS[i]);

  const out: Candidate[] = [];
  for (const bag of ctx.bags) {
    const restaurant = ctx.restaurants.get(bag.restaurantId);
    if (!restaurant) continue;
    if (focused && bag.id !== focused) continue;
    if (excluded.has(bag.id)) continue;
    if (!(bag.left > 0) || isWindowOver(bag, ctx.nowHm)) continue;
    if (query.price !== null && bag.price > query.price) continue;
    if (query.minprice !== null && bag.price < query.minprice) continue;
    if (query.loc) {
      const area = ctx.areas.get(restaurant.areaId);
      if (!area || !sameName(area.name, query.loc)) continue;
    }
    let score = 0;
    if (!focused && filtersByText) {
      const text = bagText(bag);
      const tags = categoryTags(bag);
      score = query.food.filter((f) => textHas(text, f)).length;
      for (const intent of query.intent) {
        if (tags.includes(intent) || (INTENT_WORDS[intent] ?? []).some((w) => textHas(text, w, true))) score += 1;
      }
      if (score === 0 && wantedWords.length > 0) continue;
    }
    out.push({ bag, restaurant, score });
  }

  const cheapFirst = query.pprice !== null || query.intent.includes('BUDGET');
  out.sort((a, b) => b.score - a.score || (cheapFirst ? a.bag.price - b.bag.price : 0) || a.bag.id.localeCompare(b.bag.id));
  return out.slice(0, MAX_CANDIDATES);
}
