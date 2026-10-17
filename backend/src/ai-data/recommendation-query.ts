import { DomainError } from '../domain/index.js';

/**
 * The CURRENT request's own conditions. They are hard rules the history can never override: `maxPrice` (budget) and `avoid`
 * (allergen / unwanted items, treated as an allergy: a bag whose data cannot settle it is not shown). The user is never a parameter.
 */
export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 20;
export const MAX_AVOID = 10;

/** The AI service's canonical ingredient list (docs/ai-assistant-database.txt). An unknown name would silently filter nothing, so it is refused. */
export const CANONICAL_ITEMS = [
  'SHRIMP', 'SHELLFISH', 'FISH', 'SEAFOOD', 'BEEF', 'PORK', 'CHICKEN', 'MEAT', 'EGG', 'DAIRY', 'PEANUT', 'TREE_NUT', 'SOY', 'GLUTEN',
  'CILANTRO', 'ONION_GARLIC', 'ALCOHOL', 'SPICY', 'OILY', 'SWEET', 'SALTY', 'SOUR', 'COLD', 'RAW', 'HARD_CRUNCHY',
] as const;

export interface RecommendationQuery {
  limit: number;
  maxPrice: number | null;
  avoid: string[];
}

const invalid = (message: string): never => {
  throw new DomainError('invalid_query', message, 400);
};

const integer = (raw: unknown, name: string, min: number, max: number): number | null => {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (typeof raw === 'object' || !Number.isInteger(n) || n < min || n > max) return invalid(`${name} must be an integer from ${min} to ${max}`);
  return n;
};

export function parseRecommendationQuery(raw: { limit?: unknown; maxPrice?: unknown; avoid?: unknown }): RecommendationQuery {
  const limit = integer(raw.limit, 'limit', 1, MAX_LIMIT) ?? DEFAULT_LIMIT;
  const maxPrice = integer(raw.maxPrice, 'maxPrice', 1000, 2_000_000);
  let avoid: string[] = [];
  if (raw.avoid !== undefined && raw.avoid !== null && raw.avoid !== '') {
    if (typeof raw.avoid !== 'string') return invalid('avoid must be a comma separated list');
    avoid = [...new Set(raw.avoid.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))];
    if (avoid.length > MAX_AVOID) return invalid(`avoid accepts at most ${MAX_AVOID} items`);
    const unknown = avoid.filter((a) => !(CANONICAL_ITEMS as readonly string[]).includes(a));
    if (unknown.length > 0) return invalid(`unknown avoid item(s): ${unknown.join(', ')}`);
  }
  return { limit, maxPrice, avoid };
}
