import { describe, expect, it } from 'vitest';
import { nearbyListings } from '../../src/utils/nearby';
import { restaurantDistance } from '../../src/utils/geo';
import type { RestaurantListing } from '../../src/types/catalog';

describe('Live nearby recommendations', () => {
  const listing = (
    id: string,
    km: number | null,
    verified = true,
    left = 1,
  ): RestaurantListing =>
    ({
      restaurant: { id, distanceKm: km, locationVerified: verified },
      bags: [{ left }],
    }) as RestaurantListing;
  it('excludes fake/unconfirmed locations, unknown distances, sold-out food and distant restaurants', () => {
    const rows = [
      listing('far', 100),
      listing('sample', 0.01, false),
      listing('unknown', null),
      listing('sold_out', 0.1, true, 0),
      listing('near', 1),
      listing('nearest', 0.2),
    ];
    expect(nearbyListings(rows).map((l) => l.restaurant.id)).toEqual([
      'nearest',
      'near',
    ]);
  });
  it('includes food up to 10 km away and excludes food beyond the boundary', () => {
    expect(nearbyListings([
      listing('outside', 10.001),
      listing('boundary', 10),
      listing('expanded_radius', 7),
    ]).map((l) => l.restaurant.id)).toEqual(['expanded_radius', 'boundary']);
  });
  it('changes the recommended order as the GPS origin changes', () => {
    const restaurants = [
      {
        id: 'A',
        location: { latitude: 0, longitude: 0 },
        locationVerified: true,
      },
      {
        id: 'B',
        location: { latitude: 0, longitude: 0.02 },
        locationVerified: true,
      },
    ];
    const ranked = (longitude: number) =>
      nearbyListings(
        restaurants.map(
          (r) =>
            ({
              restaurant: restaurantDistance(
                r as RestaurantListing['restaurant'],
                {
                  point: { latitude: 0, longitude },
                  source: 'gps',
                  label: 'GPS',
                },
              ),
              bags: [{ left: 1 }],
            }) as RestaurantListing,
        ),
      ).map((l) => l.restaurant.id);
    expect(ranked(0)).toEqual(['A', 'B']);
    expect(ranked(0.02)).toEqual(['B', 'A']);
  });
  it('never calculates a distance from fake coordinates', () => {
    expect(
      restaurantDistance(
        {
          locationVerified: false,
          location: { latitude: 0, longitude: 0 },
        } as RestaurantListing['restaurant'],
        { point: { latitude: 0, longitude: 0 }, source: 'gps', label: 'GPS' },
      ).distanceKm,
    ).toBeNull();
  });
});
