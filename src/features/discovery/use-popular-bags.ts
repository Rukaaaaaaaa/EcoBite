import { useMemo } from 'react';
import { isBackendEnabled } from '@/services/http/client';
import { nearbyListings } from '@/utils/nearby';
import { compareDistance } from '@/utils/geo';

import { getAllPopularBags, getPopularBagSubtitle } from './home-logic';
import { useCatalog } from './use-catalog';

/** State for the "Phổ biến hôm nay" list: every bag that can still be bought, in Home's order. */
export function usePopularBags() {
  const { listings, status, reload } = useCatalog();
  const bags = useMemo(() => { const picks = getAllPopularBags(isBackendEnabled ? nearbyListings(listings) : listings); if (isBackendEnabled) picks.sort((a, b) => compareDistance(a.restaurant, b.restaurant)); return picks.map((entry) => ({ ...entry, subtitle: getPopularBagSubtitle(entry) })); }, [listings]);
  return { bags, status, reload };
}
