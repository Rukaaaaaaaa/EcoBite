import { useMemo } from 'react';

import { useAuth } from '@/features/auth';
import { useDistanceOrigin } from '@/features/location/use-distance-origin';
import { compareDistance } from '@/utils/geo';
import { nearbyListings } from '@/utils/nearby';
import { isBackendEnabled } from '@/services/http/client';

import { getRestaurantSubtitle } from './category-browse';
import { getHomeView, swapHomeRestaurants } from './home-logic';
import { useCatalog } from './use-catalog';

/**
 * State for "Nhà hàng gần bạn" (Figma 41:7): every restaurant, in the order of Home's
 * row (the selected area first), whatever category Home is filtered by.
 */
export function useNearbyRestaurants() {
  const { area } = useAuth();
  const origin = useDistanceOrigin();
  const { listings, status, reload } = useCatalog();
  const restaurants = useMemo(
    () => (isBackendEnabled ? nearbyListings(listings) : origin ? [...listings].sort((a, b) => compareDistance(a.restaurant, b.restaurant)) : swapHomeRestaurants(getHomeView(listings, area).restaurants)).map((listing) => ({ listing, subtitle: getRestaurantSubtitle(listing) })),
    [listings, area, origin],
  );
  return { restaurants, status, reload };
}
