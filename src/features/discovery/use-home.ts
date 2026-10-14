import { useMemo } from 'react';

import { useAuth } from '@/features/auth';

import { getHomeCategories, getHomeView, getPopularBags, swapHomeRestaurants } from './home-logic';
import { setHomeCategoryId, useHomeCategoryId } from './home-category-store';
import { useCatalog } from './use-catalog';

/** State for the Home screen: catalog + selected area (auth session) + category filter. */
export function useHome() {
  const { area } = useAuth();
  const { listings, categories, status, reload } = useCatalog();
  // Shared with the "Danh mục món ăn" screen, which can choose the category.
  const categoryId = useHomeCategoryId();
  const view = useMemo(() => getHomeView(listings, area, categoryId), [listings, area, categoryId]);
  const homeCategories = useMemo(() => getHomeCategories(categories, categoryId), [categories, categoryId]);
  const popularBags = useMemo(() => getPopularBags(listings), [listings]);
  const restaurants = useMemo(() => swapHomeRestaurants(view.restaurants), [view.restaurants]);
  return { ...view, restaurants, categories, homeCategories, popularBags, status, reload, setCategoryId: setHomeCategoryId };
}
