import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { api } from '@/services/api';
import type { Category, RestaurantListing } from '@/types';
import { buildRestaurantListings } from '@/utils/restaurant-listing';
import { useDistanceOrigin } from '@/features/location/use-distance-origin';
import { isBackendEnabled } from '@/services/http/client';
import { restaurantDistance } from '@/utils/geo';

export type CatalogStatus = 'loading' | 'ready' | 'error';

/** Loads restaurants + bags + categories from the API and joins them into listings. */
export function useCatalog() {
  const origin = useDistanceOrigin();
  const [rawListings, setListings] = useState<RestaurantListing[]>([]);
  const running = useRef(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [status, setStatus] = useState<CatalogStatus>('loading');

  const load = useCallback(async (background = false) => {
    if (running.current) return;
    running.current = true;
    if (!background) setStatus('loading');
    try {
      const [restaurants, bags, cats] = await Promise.all([
        api.listRestaurants(),
        api.listFoodBags(),
        api.listCategories(),
      ]);
      setListings(buildRestaurantListings(restaurants, bags, cats));
      setCategories(cats);
      setStatus('ready');
    } catch {
      setStatus('error');
    } finally { running.current = false; }
  }, []);

  useEffect(() => {
    void load();
    if (!isBackendEnabled) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(true); }, 15000);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void load(true); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [load]);

  const listings = useMemo(() => isBackendEnabled ? rawListings.map((listing) => ({ ...listing, restaurant: restaurantDistance(listing.restaurant, origin) })) : rawListings, [rawListings, origin]);
  return { listings, categories, status, reload: () => load() };
}
