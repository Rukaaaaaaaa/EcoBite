import type { GeoPoint, Restaurant } from '@/types';

export function isGeoPoint(point: unknown): point is GeoPoint {
  if (!point || typeof point !== 'object') return false;
  const p = point as Partial<GeoPoint>;
  return typeof p.latitude === 'number' && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 && typeof p.longitude === 'number' && Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
}

/** Great-circle distance; not a walking/driving route or travel-time estimate. */
export function distanceKm(from: GeoPoint, to: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (to.latitude - from.latitude) * rad, dLng = (to.longitude - from.longitude) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(from.latitude * rad) * Math.cos(to.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export type DistanceOrigin = { point: GeoPoint; source: 'gps' | 'account_area' | 'account_address'; label: string };
export function restaurantDistance(restaurant: Restaurant, origin: DistanceOrigin | null): Restaurant {
  return { ...restaurant, distanceKm: origin && restaurant.locationVerified !== false && isGeoPoint(restaurant.location) ? distanceKm(origin.point, restaurant.location) : null, walkMinutes: null };
}

export const hasVerifiedDistance = (restaurant: Restaurant): boolean => restaurant.locationVerified === true && typeof restaurant.distanceKm === 'number' && Number.isFinite(restaurant.distanceKm) && restaurant.distanceKm >= 0;

export const compareDistance = (a: Restaurant, b: Restaurant): number => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
