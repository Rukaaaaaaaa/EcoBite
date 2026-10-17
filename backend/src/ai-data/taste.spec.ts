import { describe, expect, it } from 'vitest';

import { computeTaste, tasteFit, type TasteBag, type TasteSignal } from './taste.js';

const NOW = new Date('2026-10-14T10:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const bag = (id: string, restaurantId: string, price: number, tags: string[]): TasteBag => ({ id, restaurantId, price, categoryTags: tags });
const bags = new Map([
  ['b1', bag('b1', 'r1', 40000, ['RICE', 'LUNCH'])],
  ['b2', bag('b2', 'r1', 45000, ['RICE', 'DINNER'])],
  ['b3', bag('b3', 'r2', 25000, ['DESSERT'])],
]);
const areas = new Map<string, string | null>([['r1', 'a1'], ['r2', 'a2']]);
const run = (signals: TasteSignal[], selectedAreaId: string | null = null) => computeTaste({ signals, bags, restaurantAreas: areas, selectedAreaId, now: NOW });

describe('computeTaste', () => {
  it('cold start: no usable signal means no taste (callers fall back to the area)', () => {
    expect(run([])).toBeNull();
    expect(run([{ kind: 'view', bagId: 'missing', at: daysAgo(1) }])).toBeNull();
    expect(run([{ kind: 'view', bagId: 'b1', at: daysAgo(45) }])).toBeNull(); // outside the 30 day window
  });

  it('ranks categories by weighted signals: an order outweighs views', () => {
    const taste = run([
      { kind: 'view', bagId: 'b3', at: daysAgo(0) },
      { kind: 'view', bagId: 'b3', at: daysAgo(0) },
      { kind: 'order', bagId: 'b1', quantity: 1, at: daysAgo(0) },
    ])!;
    const scores = Object.entries(taste.categoryScores).sort((a, b) => b[1] - a[1]).map(([k]) => k);
    expect(scores.slice(0, 2)).toEqual(['LUNCH', 'RICE']);
    expect(taste.categoryScores.RICE).toBeGreaterThan(taste.categoryScores.DESSERT);
    expect(taste.signalCount).toBe(3);
    expect(taste.topRestaurantIds[0]).toBe('r1');
  });

  it('recent signals count more than old ones (half-life)', () => {
    const recentDessert = run([{ kind: 'view', bagId: 'b3', at: daysAgo(1) }, { kind: 'view', bagId: 'b1', at: daysAgo(28) }])!;
    expect(recentDessert.categoryScores.DESSERT).toBeGreaterThan(recentDessert.categoryScores.RICE);
  });

  it('price band follows the prices the user cares about, widened by 10 percent and rounded', () => {
    const taste = run([{ kind: 'order', bagId: 'b1', at: daysAgo(0) }, { kind: 'order', bagId: 'b2', at: daysAgo(0) }])!;
    expect(taste.priceBand).toEqual({ min: 36000, max: 50000 });
  });

  it('areas: the chosen area first, then the areas of the favourite restaurants, without duplicates', () => {
    const taste = run([{ kind: 'order', bagId: 'b1', at: daysAgo(0) }, { kind: 'view', bagId: 'b3', at: daysAgo(0) }], 'a3')!;
    expect(taste.areaIds).toEqual(['a3', 'a1', 'a2']);
    expect(run([{ kind: 'view', bagId: 'b1', at: daysAgo(0) }], 'a1')!.areaIds).toEqual(['a1']);
  });

  it('a favourite restaurant counts even without a bag', () => {
    const taste = run([{ kind: 'favoriteRestaurant', restaurantId: 'r2', at: daysAgo(0) }])!;
    expect(taste.topRestaurantIds).toEqual(['r2']);
    expect(taste.categoryScores).toEqual({});
    expect(taste.priceBand).toBeNull();
  });

  it('is deterministic and records how thin it is', () => {
    const signals: TasteSignal[] = [{ kind: 'view', bagId: 'b1', at: daysAgo(2) }];
    expect(run(signals)).toEqual(run(signals));
    expect(run(signals)).toMatchObject({ signalCount: 1, windowDays: 30, algoVersion: 'taste-rules-0.1' });
  });

  it('tasteFit: category overlap and price band', () => {
    const taste = run([{ kind: 'order', bagId: 'b1', at: daysAgo(0) }])!;
    expect(tasteFit(taste, { categoryTags: ['RICE', 'LUNCH'], price: 40000 })).toBeGreaterThan(0.9);
    expect(tasteFit(taste, { categoryTags: ['DESSERT'], price: 25000 })).toBeLessThan(0.1);
    expect(tasteFit(taste, { categoryTags: ['RICE'], price: 200000 })).toBeLessThan(tasteFit(taste, { categoryTags: ['RICE'], price: 40000 }));
  });
});
