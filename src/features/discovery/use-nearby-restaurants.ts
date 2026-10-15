import { useMemo } from 'react';

import { useAuth } from '@/features/auth';

import { getRestaurantSubtitle } from './category-browse';
import { getHomeView, swapHomeRestaurants } from './home-logic';
import { useCatalog } from './use-catalog';

/**
 * State for "Nhà hàng gần bạn" (Figma 41:7): every restaurant, in the order of Home's
 * row (the selected area first), whatever category Home is filtered by.
 */
export function useNearbyRestaurants() {
  const { area } = useAuth();
  const { listings, status, reload } = useCatalog();
  const restaurants = useMemo(
    () => swapHomeRestaurants(getHomeView(listings, area).restaurants).map((listing) => ({ listing, subtitle: getRestaurantSubtitle(listing) })),
    [listings, area],
  );
  return { restaurants, status, reload };
}
