import { useMemo, useState } from 'react';

import { countActiveFilters, emptySearchFilters, type SearchFilters } from '@/utils/search-refine';

import {
  CATEGORY_DEFAULT_SORT,
  findCategory,
  getCategoryCountLine,
  getCategoryRestaurants,
  getCategorySortChipLabel,
  type CategorySort,
} from './category-browse';
import { getCategoryIcon } from './home-logic';
import { useCatalog } from './use-catalog';

/**
 * State for the category screen (Figma 24:1369): the category row, the restaurants of
 * the open category and the refinements (filter sheet, sort, "Còn túi", "Dưới 50k").
 * The refinements are kept while the customer switches category on the screen.
 */
export function useCategoryBrowse(categoryId: string | undefined) {
  const { listings, categories, status, reload } = useCatalog();
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [underQuickPrice, setUnderQuickPrice] = useState(false);
  const [filters, setFilters] = useState<SearchFilters>(emptySearchFilters);
  const [sort, setSort] = useState<CategorySort>(CATEGORY_DEFAULT_SORT);

  const category = useMemo(() => findCategory(categories, categoryId), [categories, categoryId]);
  const categoryRow = useMemo(() => categories.map((c) => ({ category: c, icon: getCategoryIcon(c.id) })), [categories]);
  const restaurants = useMemo(
    () => (category ? getCategoryRestaurants(listings, category.id, { onlyAvailable, underQuickPrice, filters, sort }) : []),
    [listings, category, onlyAvailable, underQuickPrice, filters, sort],
  );
  const filterCount = countActiveFilters(filters);

  return {
    status,
    reload,
    category,
    categoryRow,
    restaurants,
    countLine: getCategoryCountLine(restaurants.length, sort),
    filters,
    setFilters,
    filterCount,
    sort,
    setSort,
    sortLabel: getCategorySortChipLabel(sort),
    sortActive: sort !== CATEGORY_DEFAULT_SORT,
    onlyAvailable,
    toggleAvailable: () => setOnlyAvailable((v) => !v),
    underQuickPrice,
    toggleQuickPrice: () => setUnderQuickPrice((v) => !v),
    refined: onlyAvailable || underQuickPrice || filterCount > 0,
    resetRefinements: () => {
      setOnlyAvailable(false);
      setUnderQuickPrice(false);
      setFilters(emptySearchFilters);
    },
  };
}
