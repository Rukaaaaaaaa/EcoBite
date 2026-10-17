import { describe, expect, it } from 'vitest';
import { personalizeBags } from '../../src/features/discovery/personalized-logic';
import type { Order, RestaurantListing } from '../../src/types';

const listing = (id: string, category = 'rice', left = 2) => ({ restaurant: { id, categoryId: category, rating: 4 }, bags: [{ id: `bag_${id}`, left }] }) as RestaurantListing;
const order = (id: string, status = 'picked_up') => ({ restaurantId: id, status, items: [{ foodBagId: `bag_${id}`, quantity: 1 }] }) as Order;

describe('Personalized home recommendations', () => {
  it('ranks repeat purchases before discovery and excludes sold-out food', () => {
    const result = personalizeBags([listing('new'), listing('repeat'), listing('sold', 'rice', 0)], new Set(), [order('repeat'), order('repeat')]);
    expect(result.map((item) => item.bag.id)).toEqual(['bag_repeat', 'bag_new']);
    expect(result[0].reason).toBe('Bạn thường đặt');
  });
  it('uses favorites and similar categories even without order history', () => {
    const result = personalizeBags([listing('other', 'bread'), listing('similar'), listing('liked')], new Set(['restaurant:liked']), []);
    expect(result.map((item) => item.restaurant.id)).toEqual(['liked', 'similar', 'other']);
    expect(result[0].reason).toBe('Quán bạn yêu thích');
    expect(result[1].reason).toBe('Hợp sở thích');
  });
  it('ignores cancelled, expired and unpaid orders', () => {
    const result = personalizeBags([listing('a')], new Set(), [order('a', 'cancelled'), order('a', 'expired'), order('a', 'placed')]);
    expect(result[0].personalized).toBe(false);
    expect(result[0].reason).toBe('Khám phá món mới');
  });
  it('keeps distant food eligible and does not mutate source data', () => {
    const rows = [listing('a')];
    rows[0].restaurant.distanceKm = 50;
    const before = JSON.stringify(rows);
    expect(personalizeBags(rows, new Set(['restaurant:a']), [])).toHaveLength(1);
    expect(JSON.stringify(rows)).toBe(before);
  });
});
