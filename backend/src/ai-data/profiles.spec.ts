import { describe, expect, it } from 'vitest';

import { type FeedCandidate, MAX_PER_RESTAURANT_COLD, rankBags, type RankInput } from './ranking.js';
import {
  computeTaste,
  DIET_TAG,
  hasVegetarianPreference,
  MIN_MEAL_BAGS_FOR_DIET,
  tasteFit,
  type TasteBag,
  type TasteSignal,
} from './taste.js';

/**
 * Regression for "three accounts get almost the same, mostly vegetarian feed". Local fixtures only (no database): a small catalog
 * shaped like the real one (the same tags, discounts and restaurant sizes) and three customers who really differ. The real defects
 * were: one dessert view made a "vegetarian" profile (the tag belongs to dishes), a thin taste ran at full strength, and a cold start
 * handed one restaurant's best-discounted salads to everybody in the same area.
 */
const NOW = new Date('2026-10-17T09:00:00.000Z');
const AREA: Record<string, string> = { salad: 'area_cg', dessert: 'area_cg', vrice: 'area_cg', noodle: 'area_dd', mrice: 'area_tx', sushi: 'area_bd' };

interface Fixture { id: string; r: keyof typeof AREA; price: number; was: number; tags: string[]; left?: number }
const CATALOG: Fixture[] = [
  { id: 'salad_chay', r: 'salad', price: 45000, was: 58000, tags: ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'] },
  { id: 'salad_hat', r: 'salad', price: 48000, was: 90000, tags: ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'] },
  { id: 'salad_nuong', r: 'salad', price: 36000, was: 68000, tags: ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'] },
  { id: 'bowl_trung', r: 'salad', price: 50000, was: 94000, tags: ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'] },
  { id: 'salad_ga', r: 'salad', price: 52000, was: 98000, tags: ['HEALTHY', 'HIGH_PROTEIN', 'LIGHT_MEAL', 'DINNER'] },
  { id: 'salad_tom', r: 'salad', price: 60000, was: 110000, tags: ['HEALTHY', 'SEAFOOD', 'LIGHT_MEAL', 'DINNER'] },
  { id: 'che_xanh', r: 'dessert', price: 18000, was: 36000, tags: ['DESSERT', 'VEGETARIAN'] },
  { id: 'flan', r: 'dessert', price: 20000, was: 40000, tags: ['DESSERT', 'VEGETARIAN'] },
  { id: 'kem_dua', r: 'dessert', price: 22000, was: 44000, tags: ['DESSERT', 'VEGETARIAN'] },
  { id: 'tra_dao', r: 'dessert', price: 25000, was: 45000, tags: ['DRINK', 'VEGETARIAN'] },
  { id: 'com_chay_1', r: 'vrice', price: 36000, was: 68000, tags: ['RICE', 'VEGETARIAN', 'LIGHT_MEAL', 'DINNER'] },
  { id: 'com_chay_2', r: 'vrice', price: 38000, was: 70000, tags: ['RICE', 'VEGETARIAN', 'LUNCH'] },
  { id: 'com_chay_3', r: 'vrice', price: 40000, was: 75000, tags: ['RICE', 'VEGETARIAN', 'SPICY', 'LUNCH'] },
  { id: 'bun_bo', r: 'noodle', price: 45000, was: 55000, tags: ['NOODLES', 'SPICY', 'SOUP_WARM', 'DINNER'] },
  { id: 'bun_cha', r: 'noodle', price: 48000, was: 58000, tags: ['NOODLES', 'LUNCH', 'DINNER'] },
  { id: 'mien_ga', r: 'noodle', price: 40000, was: 50000, tags: ['NOODLES', 'SOUP_WARM', 'LIGHT_MEAL', 'DINNER'] },
  { id: 'bun_rieu', r: 'noodle', price: 46000, was: 56000, tags: ['NOODLES', 'SEAFOOD', 'SOUP_WARM', 'DINNER'] },
  { id: 'com_suon', r: 'mrice', price: 42000, was: 60000, tags: ['RICE', 'FILLING', 'DINNER'] },
  { id: 'com_ga', r: 'mrice', price: 40000, was: 58000, tags: ['RICE', 'HIGH_PROTEIN', 'FILLING', 'LUNCH'] },
  { id: 'com_bo', r: 'mrice', price: 48000, was: 70000, tags: ['RICE', 'HIGH_PROTEIN', 'DINNER'] },
  { id: 'com_ca', r: 'mrice', price: 40000, was: 60000, tags: ['RICE', 'SEAFOOD', 'DINNER'] },
  { id: 'sushi_hoi', r: 'sushi', price: 55000, was: 100000, tags: ['RICE', 'SEAFOOD', 'DINNER'] },
  { id: 'sushi_tom', r: 'sushi', price: 62000, was: 110000, tags: ['RICE', 'SEAFOOD', 'DINNER'] },
  { id: 'teriyaki', r: 'sushi', price: 68000, was: 120000, tags: ['RICE', 'HIGH_PROTEIN', 'FILLING', 'DINNER'] },
];
const byId = new Map(CATALOG.map((f) => [f.id, f]));
const bagsForTaste = new Map<string, TasteBag>(CATALOG.map((f) => [f.id, { id: f.id, restaurantId: `res_${f.r}`, price: f.price, categoryTags: f.tags }]));
const restaurantAreas = new Map<string, string | null>(Object.entries(AREA).map(([r, a]) => [`res_${r}`, a]));
const toCandidate = (f: Fixture): FeedCandidate => ({ id: f.id, restaurantId: `res_${f.r}`, restaurantAreaId: AREA[f.r], price: f.price, originalPrice: f.was, left: f.left ?? 5, categoryTags: f.tags });
const isVegetarian = (id: string) => byId.get(id)!.tags.includes(DIET_TAG);

const view = (bagId: string): TasteSignal => ({ kind: 'view', bagId, at: NOW });
const cart = (bagId: string): TasteSignal => ({ kind: 'cart', bagId, quantity: 1, at: NOW });
const order = (bagId: string): TasteSignal => ({ kind: 'order', bagId, quantity: 1, at: NOW });
const tasteOf = (signals: TasteSignal[], area: string | null = 'area_cg') => computeTaste({ signals, bags: bagsForTaste, restaurantAreas, selectedAreaId: area, now: NOW });

/** The three customers. */
const SIGNALS = {
  vegetarian: [order('salad_chay'), order('com_chay_1'), cart('com_chay_2'), cart('salad_hat'), view('salad_nuong'), view('com_chay_3'), view('bowl_trung'), view('com_chay_1')],
  meat: [order('com_suon'), order('com_ga'), cart('com_bo'), cart('sushi_hoi'), view('com_ca'), view('teriyaki'), view('bun_bo'), view('com_suon')],
  sparse: [view('che_xanh')],
};
const feedFor = (userId: string, signals: TasteSignal[], area: string | null = 'area_cg', patch: Partial<RankInput> = {}) => {
  const taste = tasteOf(signals, area);
  const ranked = rankBags({ candidates: CATALOG.map(toCandidate), taste, selectedAreaId: area, recentlyShown: new Map(), now: NOW, userId, limit: 6, ...patch });
  // `core` = the bags the ranking chose; the exploration slots (4 and 8) deliberately hold something outside the customer's usual taste.
  const core = ranked.items.filter((i) => !i.reasons.includes('explore')).map((i) => i.bagId);
  return { taste, ranked, ids: ranked.items.map((i) => i.bagId), core };
};

describe('three customers who really differ', () => {
  const veg = feedFor('user_veg', SIGNALS.vegetarian);
  const meat = feedFor('user_meat', SIGNALS.meat, 'area_tx');
  const sparse = feedFor('user_new', SIGNALS.sparse);

  it('each has an independent preference, computed from their own signals only', () => {
    const [a, b, c] = [veg.taste, meat.taste, sparse.taste].map((t) => JSON.stringify(t));
    expect(new Set([a, b, c]).size).toBe(3);
    // nothing of one customer's signals appears in another's profile
    expect(veg.taste!.topRestaurantIds).not.toEqual(expect.arrayContaining(['res_mrice']));
    expect(meat.taste!.topRestaurantIds).not.toEqual(expect.arrayContaining(['res_salad']));
    expect(Object.keys(meat.taste!.categoryScores)).not.toContain('HEALTHY');
    expect(Object.keys(veg.taste!.categoryScores)).not.toContain('HIGH_PROTEIN');
    // computing again, or in another order, changes nothing (no shared state or cache between customers)
    const again = [tasteOf(SIGNALS.sparse), tasteOf(SIGNALS.meat, 'area_tx'), tasteOf(SIGNALS.vegetarian)];
    expect(JSON.stringify(again[2])).toBe(a);
    expect(JSON.stringify(again[1])).toBe(b);
    expect(JSON.stringify(again[0])).toBe(c);
  });

  it('the vegetarian eater really is recognised, the meat/fish eater is not, and one dessert view is neither', () => {
    expect(Object.keys(veg.taste!.categoryScores)).toContain(DIET_TAG);
    expect(Object.keys(meat.taste!.categoryScores)).not.toContain(DIET_TAG);
    expect(Object.keys(sparse.taste!.categoryScores)).not.toContain(DIET_TAG);
  });

  it('the vegetarian feed is mostly vegetarian meals; the meat/fish feed has none', () => {
    expect(veg.ranked.mode).toBe('personalized');
    expect(veg.core.filter(isVegetarian).length).toBeGreaterThanOrEqual(4);
    expect(meat.ranked.mode).toBe('personalized');
    expect(meat.core.filter(isVegetarian)).toEqual([]);
  });

  it('the feeds fit their own customer clearly better than the other one\'s feed does', () => {
    const fit = (taste: NonNullable<typeof veg.taste>, ids: string[]) => ids.reduce((sum, id) => sum + tasteFit(taste, { categoryTags: byId.get(id)!.tags, price: byId.get(id)!.price }), 0) / ids.length;
    expect(fit(veg.taste!, veg.core)).toBeGreaterThan(fit(veg.taste!, meat.core) + 0.2);
    expect(fit(meat.taste!, meat.core)).toBeGreaterThan(fit(meat.taste!, veg.core) + 0.1);
    expect(veg.ids.filter((id) => meat.ids.includes(id)).length).toBeLessThanOrEqual(1);
  });

  it('the customer without enough history gets an honest cold start, not a profile built from one view', () => {
    expect(sparse.ranked.mode).toBe('cold_start');
    for (const item of sparse.ranked.items) expect(item.reasons).not.toContain('taste_match');
    const owners = sparse.ids.map((id) => byId.get(id)!.r);
    for (const owner of new Set(owners)) expect(owners.filter((o) => o === owner).length).toBeLessThanOrEqual(MAX_PER_RESTAURANT_COLD);
    expect(sparse.ids.filter(isVegetarian).length).toBeLessThan(5); // before: 5 of 6
  });

  it('two cold-start customers in the same area see the same honest list (only exploration differs); no difference is invented', () => {
    const other = feedFor('another_new_user', [], 'area_cg');
    const explored = (f: typeof other) => new Set(f.ranked.items.filter((i) => i.reasons.includes('explore')).map((i) => i.bagId));
    const stable = (f: typeof other) => f.ids.filter((id) => !explored(f).has(id));
    expect(other.ranked.mode).toBe('cold_start');
    const a = stable(sparse);
    const b = stable(other);
    expect(a.filter((id) => b.includes(id)).length).toBeGreaterThanOrEqual(Math.min(a.length, b.length) - 1);
  });

  it('hard constraints come first: whatever the profile likes, a bag the request excludes can never appear', () => {
    // the service removes bags before ranking (budget, allergen filter); the ranker only orders what it is given
    const noSeafood = CATALOG.filter((f) => !f.tags.includes('SEAFOOD')).map(toCandidate);
    const cheap = CATALOG.filter((f) => f.price <= 40000).map(toCandidate);
    for (const [name, signals, area] of [['meat', SIGNALS.meat, 'area_tx'], ['veg', SIGNALS.vegetarian, 'area_cg']] as const) {
      const taste = tasteOf([...signals], area);
      const base = { taste, selectedAreaId: area, recentlyShown: new Map(), now: NOW, userId: name, limit: 6 };
      for (const id of rankBags({ ...base, candidates: noSeafood }).items.map((i) => i.bagId)) expect(byId.get(id)!.tags).not.toContain('SEAFOOD');
      for (const id of rankBags({ ...base, candidates: cheap }).items.map((i) => i.bagId)) expect(byId.get(id)!.price).toBeLessThanOrEqual(40000);
    }
  });

  it('sold-out bags are never ranked', () => {
    const soldOut = CATALOG.map((f) => toCandidate({ ...f, left: f.id === 'com_suon' ? 0 : f.left })).filter((c) => c.left > 0);
    expect(rankBags({ candidates: soldOut, taste: meat.taste, selectedAreaId: 'area_tx', recentlyShown: new Map(), now: NOW, userId: 'm', limit: 10 }).items.map((i) => i.bagId)).not.toContain('com_suon');
  });
});

describe('"vegetarian" is a diet with evidence, not a tag a dessert happens to carry', () => {
  const engaged = (...pairs: [string, string[]][]) => new Map(pairs.map(([id, tags]) => [id, tags]));
  const VEG_MEAL = ['RICE', 'VEGETARIAN', 'LUNCH'];
  const MEAT_MEAL = ['RICE', 'HIGH_PROTEIN', 'DINNER'];

  it('one view of a dessert, a whole day of desserts and drinks, or one salad say nothing about a diet', () => {
    expect(Object.keys(tasteOf([view('che_xanh')])!.categoryScores)).not.toContain(DIET_TAG);
    expect(Object.keys(tasteOf([view('che_xanh'), view('flan'), view('kem_dua'), view('tra_dao'), cart('che_xanh')])!.categoryScores)).not.toContain(DIET_TAG);
    expect(Object.keys(tasteOf([order('salad_chay')])!.categoryScores)).not.toContain(DIET_TAG);
  });

  it(`it needs ${MIN_MEAL_BAGS_FOR_DIET} DIFFERENT meal bags: the same bag seen ten times is one`, () => {
    expect(hasVegetarianPreference(engaged(['a', VEG_MEAL], ['b', VEG_MEAL], ['c', VEG_MEAL]))).toBe(false);
    expect(hasVegetarianPreference(engaged(['a', VEG_MEAL], ['b', VEG_MEAL], ['c', VEG_MEAL], ['d', VEG_MEAL]))).toBe(true);
    expect(Object.keys(tasteOf(Array.from({ length: 10 }, () => view('salad_chay')))!.categoryScores)).not.toContain(DIET_TAG);
  });

  it('and almost all of them vegetarian: a mixed eater is not labelled', () => {
    expect(hasVegetarianPreference(engaged(['a', VEG_MEAL], ['b', VEG_MEAL], ['c', MEAT_MEAL], ['d', MEAT_MEAL]))).toBe(false);
    expect(hasVegetarianPreference(engaged(['a', VEG_MEAL], ['b', VEG_MEAL], ['c', VEG_MEAL], ['d', VEG_MEAL], ['e', MEAT_MEAL]))).toBe(true);
    expect(hasVegetarianPreference(engaged())).toBe(false);
  });

  it('desserts and drinks do not count as meals, so a dessert lover is never promoted to vegetarian by them', () => {
    expect(hasVegetarianPreference(engaged(['a', ['DESSERT', 'VEGETARIAN']], ['b', ['DESSERT', 'VEGETARIAN']], ['c', ['DRINK', 'VEGETARIAN']], ['d', ['DESSERT', 'VEGETARIAN']], ['e', ['DESSERT', 'VEGETARIAN']]))).toBe(false);
    expect(hasVegetarianPreference(engaged(['a', VEG_MEAL], ['b', VEG_MEAL], ['c', VEG_MEAL], ['x', ['DESSERT', 'VEGETARIAN']], ['y', ['DRINK', 'VEGETARIAN']]))).toBe(false); // only 3 meals
  });
});
