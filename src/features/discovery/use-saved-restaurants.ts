import { useMemo, useSyncExternalStore } from 'react';

import type { RestaurantListing } from '@/types';

import { getRestaurantSubtitle } from './category-browse';
import { favoriteKey, getFavorites, subscribeFavorites } from './favorites-store';
import { useCatalog } from './use-catalog';

/** The restaurants of the catalog that have a heart, in catalog order. Pure. */
export const getSavedRestaurants = (listings: readonly RestaurantListing[], favorites: ReadonlySet<string>): RestaurantListing[] =>
  listings.filter((l) => favorites.has(favoriteKey('restaurant', l.restaurant.id)));

/**
 * State for "Nhà hàng đã lưu" and its count on Account: the account's favourite
 * restaurants (D-32) that are still in the catalog.
 */
export function useSavedRestaurants() {
  const { listings, status, reload } = useCatalog();
  const favorites = useSyncExternalStore(subscribeFavorites, getFavorites, getFavorites);
  const restaurants = useMemo(
    () => getSavedRestaurants(listings, favorites).map((listing) => ({ listing, subtitle: getRestaurantSubtitle(listing) })),
    [listings, favorites],
  );
  return { restaurants, status, reload };
}
