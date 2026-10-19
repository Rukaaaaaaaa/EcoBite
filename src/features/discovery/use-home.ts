import { useMemo } from 'react';

import { useAuth } from '@/features/auth';
import { useForYou } from '@/features/personalization';
import { useDistanceOrigin } from '@/features/location/use-distance-origin';
import { compareDistance } from '@/utils/geo';
import { nearbyListings } from '@/utils/nearby';
import { isBackendEnabled } from '@/services/http/client';

import { getHomeCategories, getHomeView, getPopularBags, swapHomeRestaurants } from './home-logic';
import { setHomeCategoryId, useHomeCategoryId } from './home-category-store';
import { useCatalog } from './use-catalog';

function randomBags(listings: Parameters<typeof getPopularBags>[0]) {
  const bags = getPopularBags(listings, Infinity);
  for (let i = bags.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [bags[i], bags[j]] = [bags[j], bags[i]];
  }
  return bags.slice(0, 6);
}

/** State for the Home screen: catalog + selected area (auth session) + category filter. */
export function useHome() {
  const { area } = useAuth();
  const origin = useDistanceOrigin();
  const { listings, categories, status, reload } = useCatalog();
  // Ranked by the backend; Home only joins it with this catalog (see features/personalization).
  const forYou = useForYou(listings);
  // Shared with the "Danh mục món ăn" screen, which can choose the category.
  const categoryId = useHomeCategoryId();
  const view = useMemo(() => getHomeView(listings, area, categoryId), [listings, area, categoryId]);
  const homeCategories = useMemo(() => getHomeCategories(categories, categoryId), [categories, categoryId]);
  const popularBags = useMemo(() => getPopularBags(listings), [listings]);
  const recommendedBags = useMemo(() => randomBags(listings), [listings]);
  const restaurants = useMemo(() => isBackendEnabled ? nearbyListings(view.restaurants) : origin ? [...view.restaurants].sort((a, b) => compareDistance(a.restaurant, b.restaurant)) : swapHomeRestaurants(view.restaurants), [view.restaurants, origin]);
  return { ...view, restaurants, categories, homeCategories, popularBags, recommendedBags, forYou, status, reload, setCategoryId: setHomeCategoryId };
}
