import { useMemo } from 'react';

import { APP_CITY } from '@/constants/policy';
import { useAuth } from '@/features/auth';

import { getCategoryOverview } from './home-logic';
import { useCatalog } from './use-catalog';

/**
 * State for "Danh mục món ăn": the catalog's categories with live counts and the city
 * the customer browses in.
 */
export function useCategories() {
  const { area } = useAuth();
  const { listings, categories, status, reload } = useCatalog();
  const overview = useMemo(() => getCategoryOverview(listings, categories), [listings, categories]);
  return { ...overview, cityName: area?.city ?? APP_CITY, status, reload };
}
