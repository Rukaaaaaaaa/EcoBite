import type { SearchResult } from './search';

/** Sort orders of Search Results (reference 3.7), limited to what the catalog data supports. */
export type SearchSort = 'relevance' | 'nearest' | 'cheapest' | 'top_rated';

export const SEARCH_SORT_OPTIONS: readonly { key: SearchSort; label: string; hint: string }[] = [
  { key: 'relevance', label: 'Phù hợp nhất', hint: 'Khớp tên quán, loại món rồi tới nội dung túi' },
  { key: 'nearest', label: 'Gần tôi nhất', hint: 'Quán có quãng đường ngắn nhất' },
  { key: 'cheapest', label: 'Giá thấp nhất', hint: 'Túi rẻ nhất lên trước' },
  { key: 'top_rated', label: 'Đánh giá cao nhất', hint: 'Theo điểm sao của quán' },
];

/**
 * Price bands (reference 3.6 "Khoảng giá"): shortcuts that fill the two price boxes
 * (Figma 24:1773). `max: null` = no upper limit. Applied to the price shown on the card (`featuredBag`).
 */
export const SEARCH_PRICE_RANGES = [
  { key: 'under_30', label: 'Dưới 30k', min: 0, max: 30000 },
  { key: '30_50', label: '30k – 50k', min: 30000, max: 50000 },
  { key: '50_80', label: '50k – 80k', min: 50000, max: 80000 },
  { key: 'over_80', label: 'Trên 80k', min: 80000, max: null },
] as const;
export type SearchPriceRangeKey = (typeof SEARCH_PRICE_RANGES)[number]['key'];

export const SEARCH_DISTANCE_OPTIONS = [
  { km: 1, label: 'Trong 1 km' },
  { km: 2, label: 'Trong 2 km' },
  { km: 3, label: 'Trong 3 km' },
] as const;

export const TOP_RATED_MIN = 4.5;

export interface SearchFilters {
  /** Lowest price in VND the customer accepts ("Tối thiểu"); `null` = the box is empty. */
  minPrice: number | null;
  /** Highest price in VND ("Tối đa"); `null` = the box is empty, no upper limit. */
  maxPrice: number | null;
  maxDistanceKm: number | null;
  topRatedOnly: boolean;
}

export const emptySearchFilters: SearchFilters = { minPrice: null, maxPrice: null, maxDistanceKm: null, topRatedOnly: false };

const hasPriceFilter = (filters: SearchFilters): boolean => (filters.minPrice ?? 0) > 0 || filters.maxPrice !== null;

/**
 * The band whose limits equal the two price boxes, or `null` for any other range (the
 * customer typed their own). An empty "Tối thiểu" counts as 0, so "– 30.000" is "Dưới 30k".
 */
export function matchPriceRange(filters: Pick<SearchFilters, 'minPrice' | 'maxPrice'>): SearchPriceRangeKey | null {
  if (filters.minPrice === null && filters.maxPrice === null) return null;
  return SEARCH_PRICE_RANGES.find((r) => r.min === (filters.minPrice ?? 0) && r.max === filters.maxPrice)?.key ?? null;
}

/** Choosing a band fills both price boxes with its limits; `null` (the selected band again) empties them. */
export function setPriceRange(filters: SearchFilters, key: SearchPriceRangeKey | null): SearchFilters {
  const range = SEARCH_PRICE_RANGES.find((r) => r.key === key);
  return { ...filters, minPrice: range ? range.min : null, maxPrice: range ? range.max : null };
}

/** Highest amount a price box accepts (VND). */
export const MAX_PRICE_INPUT = 9_999_999;

/** What the customer typed in a price box -> VND; anything but digits is ignored, empty = `null`. */
export function parsePriceInput(text: string): number | null {
  const digits = text.replace(/\D/g, '');
  return digits ? Math.min(Number(digits), MAX_PRICE_INPUT) : null;
}

/** VND -> the text of a price box ("30.000"); `null` = empty. */
export const formatPriceInput = (value: number | null): string => (value === null ? '' : String(value).replace(/\B(?=(\d{3})+$)/g, '.'));

/** Typing in a price box. The band chips follow through `matchPriceRange`. */
export const setPriceBound = (filters: SearchFilters, bound: 'minPrice' | 'maxPrice', text: string): SearchFilters => ({
  ...filters,
  [bound]: parsePriceInput(text),
});

/** "Tối thiểu" above "Tối đa": nothing can match, the sheet says why. */
export const getPriceRangeError = (filters: SearchFilters): string | undefined =>
  filters.minPrice !== null && filters.maxPrice !== null && filters.minPrice > filters.maxPrice
    ? 'Giá tối thiểu đang lớn hơn giá tối đa.'
    : undefined;

/** Number of active filters (the "Bộ lọc · N" badge). "Còn túi" is its own chip, not counted here. */
export const countActiveFilters = (filters: SearchFilters): number =>
  (hasPriceFilter(filters) ? 1 : 0) + (filters.maxDistanceKm !== null ? 1 : 0) + (filters.topRatedOnly ? 1 : 0);

/** Distance from the sample user location is a mock number (no GPS); used only for filtering / sorting. */
const priceOf = (r: SearchResult): number | null => r.listing.featuredBag?.price ?? null;

/**
 * Filters search results. Pure; returns a new array. The price range includes both
 * limits. A listing without a price (sold out) never matches a price filter.
 */
export function filterSearchResults(results: readonly SearchResult[], filters: SearchFilters): SearchResult[] {
  const priced = hasPriceFilter(filters);
  return results.filter((r) => {
    if (priced) {
      const price = priceOf(r);
      if (price === null || price < (filters.minPrice ?? 0) || (filters.maxPrice !== null && price > filters.maxPrice)) return false;
    }
    const distance = r.listing.restaurant.distanceKm;
    if (filters.maxDistanceKm !== null && (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0 || distance > filters.maxDistanceKm)) return false;
    if (filters.topRatedOnly && r.listing.restaurant.rating < TOP_RATED_MIN) return false;
    return true;
  });
}

/** Sorts search results. `relevance` keeps the ranking from `searchListings`. Stable; returns a new array. */
const distanceForSort = (distance: number | null | undefined): number =>
  typeof distance === 'number' && Number.isFinite(distance) && distance >= 0 ? distance : Number.POSITIVE_INFINITY;

export function sortSearchResults(results: readonly SearchResult[], sort: SearchSort): SearchResult[] {
  const indexed = results.map((r, index) => ({ r, index }));
  const compare: Record<SearchSort, (a: SearchResult, b: SearchResult) => number> = {
    relevance: () => 0,
    nearest: (a, b) => distanceForSort(a.listing.restaurant.distanceKm) - distanceForSort(b.listing.restaurant.distanceKm),
    // sold-out listings have no price: they go last
    cheapest: (a, b) => (priceOf(a) ?? Number.POSITIVE_INFINITY) - (priceOf(b) ?? Number.POSITIVE_INFINITY),
    top_rated: (a, b) => b.listing.restaurant.rating - a.listing.restaurant.rating,
  };
  return indexed.sort((a, b) => compare[sort](a.r, b.r) || a.index - b.index).map(({ r }) => r);
}

export const applySearchRefinements = (results: readonly SearchResult[], filters: SearchFilters, sort: SearchSort): SearchResult[] =>
  sortSearchResults(filterSearchResults(results, filters), sort);
