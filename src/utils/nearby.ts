import type { RestaurantListing } from '@/types';
import { compareDistance, hasVerifiedDistance } from './geo';

/** Only sellable food at confirmed locations is eligible for live nearby recommendations. */
export const NEARBY_RADIUS_KM = 10;
export const nearbyListings = (listings: readonly RestaurantListing[], radiusKm = NEARBY_RADIUS_KM): RestaurantListing[] => listings
  .filter((l) => hasVerifiedDistance(l.restaurant) && l.restaurant.distanceKm! <= radiusKm && l.bags.some((b) => b.left > 0))
  .sort((a, b) => compareDistance(a.restaurant, b.restaurant));
