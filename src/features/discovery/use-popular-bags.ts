import { useMemo } from 'react';

import { getAllPopularBags, getPopularBagSubtitle } from './home-logic';
import { useCatalog } from './use-catalog';

/** State for the "Phổ biến hôm nay" list: every bag that can still be bought, in Home's order. */
export function usePopularBags() {
  const { listings, status, reload } = useCatalog();
  const bags = useMemo(() => getAllPopularBags(listings).map((entry) => ({ ...entry, subtitle: getPopularBagSubtitle(entry) })), [listings]);
  return { bags, status, reload };
}
