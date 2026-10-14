import type { Category, RestaurantListing } from '@/types';
import { formatDistance } from '@/utils/format';
import { ALL_CATEGORY_ID, filterByCategory } from '@/utils/restaurant-listing';
import { SEARCH_SORT_OPTIONS, applySearchRefinements, type SearchFilters, type SearchSort } from '@/utils/search-refine';

/** Sort orders of a category's restaurant list: Search's orders without "relevance" (there is no query). */
export type CategorySort = Exclude<SearchSort, 'relevance'>;

/** The list opens sorted by distance (Figma 24:1369, "sắp xếp theo khoảng cách"). */
export const CATEGORY_DEFAULT_SORT: CategorySort = 'nearest';

/** Short chip label and the phrase of the count line, per order. */
const SORT_TEXT: Record<CategorySort, { chip: string; phrase: string }> = {
  nearest: { chip: 'Gần nhất', phrase: 'khoảng cách' },
  cheapest: { chip: 'Giá thấp', phrase: 'giá thấp nhất' },
  top_rated: { chip: 'Đánh giá cao', phrase: 'đánh giá' },
};

export const CATEGORY_SORT_OPTIONS = SEARCH_SORT_OPTIONS.flatMap((option) =>
  option.key === 'relevance' ? [] : [{ ...option, key: option.key as CategorySort }],
);

export const getCategorySortChipLabel = (sort: CategorySort): string => SORT_TEXT[sort].chip;

/** The quick "Dưới 50k" chip: the price shown on the card is below this. */
export const CATEGORY_QUICK_PRICE = { label: 'Dưới 50k', max: 50000 } as const;

export interface CategoryBrowseOptions {
  onlyAvailable: boolean;
  underQuickPrice: boolean;
  filters: SearchFilters;
  sort: CategorySort;
}

export interface CategoryBrowseItem {
  listing: RestaurantListing;
  /** "Còn 3 túi · 0.8 km · nhận 17:30 – 19:00"; a sold-out restaurant shows its category instead. */
  subtitle: string;
}

/** The second line of a restaurant row: stock, distance and the earliest pickup window. */
export const getRestaurantSubtitle = (listing: RestaurantListing): string => {
  const distance = formatDistance(listing.restaurant.distanceKm);
  if (listing.soldOut) return `${listing.categoryName} · ${distance}`;
  const window = listing.pickupWindowLabel ? ` · nhận ${listing.pickupWindowLabel}` : '';
  return `Còn ${listing.availableCount} túi · ${distance}${window}`;
};

/**
 * The restaurants of one category ("Tất cả" = every restaurant), refined with the same
 * filter and sort rules as Search Results (`utils/search-refine`). Pure.
 */
export function getCategoryRestaurants(
  listings: readonly RestaurantListing[],
  categoryId: string,
  options: CategoryBrowseOptions,
): CategoryBrowseItem[] {
  const inCategory = filterByCategory([...listings], categoryId).filter((listing) => {
    if (options.onlyAvailable && listing.soldOut) return false;
    if (options.underQuickPrice && !(listing.featuredBag && listing.featuredBag.price < CATEGORY_QUICK_PRICE.max)) return false;
    return true;
  });
  const refined = applySearchRefinements(
    inCategory.map((listing) => ({ listing, matchedBy: [], matchedBags: [] })),
    options.filters,
    options.sort,
  );
  return refined.map(({ listing }) => ({ listing, subtitle: getRestaurantSubtitle(listing) }));
}

/** "7 nhà hàng · sắp xếp theo khoảng cách". */
export const getCategoryCountLine = (count: number, sort: CategorySort): string =>
  `${count} nhà hàng · sắp xếp theo ${SORT_TEXT[sort].phrase}`;

/** The category of the route's `id`; `null` when the catalog has no such category. */
export const findCategory = (categories: readonly Category[], categoryId: string | undefined): Category | null =>
  categories.find((c) => c.id === (categoryId ?? ALL_CATEGORY_ID)) ?? null;
