import { describe, expect, it } from 'vitest';
import { normalizeAllergens, toFoodBag } from './food-bag-format.js';
import type { FoodBagDoc } from '../database/schemas.js';

describe('Food bag public contract', () => {
  const unknown = { peanut: 'maybe', seafood: 'maybe', gluten: 'maybe', dairy: 'maybe', egg: 'maybe', spicy: 'maybe' };
  it('returns complete uncertain flags for absent or malformed declarations', () => {
    for (const value of [undefined, null, {}, [], 'invalid', { peanut: 'false', seafood: 0 }]) expect(normalizeAllergens(value)).toEqual(unknown);
  });
  it('preserves explicit declarations while filling missing keys conservatively', () => {
    expect(normalizeAllergens({ peanut: true, seafood: false, gluten: 'maybe' })).toEqual({ ...unknown, peanut: true, seafood: false });
  });
  it('repairs older catalog records on reads without changing the stored document', () => {
    const doc = { _id: 'bag_new', name: 'Mystery bag', restaurantId: 'res_new', price: 30000, originalPrice: 60000, left: 4 } as FoodBagDoc;
    const result = toFoodBag(doc);
    expect(result.allergens).toEqual(unknown);
    expect(result.contents).toEqual([]);
    expect(result.pickupWindow.start).toBeTruthy();
    expect(doc).not.toHaveProperty('allergens');
  });
});
