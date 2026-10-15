import type { Area, FoodBag, Restaurant } from '../domain/index.js';
import type { SearchQuery } from './assistant.types.js';
import { resolveFocus, searchBags, textHas } from './bag-search.js';

const bag = (id: string, name: string, extra: Partial<FoodBag> = {}): FoodBag =>
  ({
    id, restaurantId: 'r1', name, summary: '', originalPrice: 90000, price: 40000, left: 3, art: 'rice',
    pickupWindow: { label: '17:00 – 21:00', start: '17:00', end: '21:00' }, contents: [], allergens: {}, ...extra,
  }) as unknown as FoodBag;

const restaurants = new Map<string, Restaurant>([
  ['r1', { id: 'r1', name: 'Quán 1', areaId: 'a1' } as Restaurant],
  ['r2', { id: 'r2', name: 'Quán 2', areaId: 'a2' } as Restaurant],
]);
const areas = new Map<string, Area>([
  ['a1', { id: 'a1', name: 'Cầu Giấy' } as Area],
  ['a2', { id: 'a2', name: 'Đống Đa' } as Area],
]);

const query = (patch: Partial<SearchQuery> = {}): SearchQuery => ({
  intent: [], food: [], meal: [], diet: [], avoid: [], excl: [], price: null, minprice: null, pprice: null, loc: null, focus: null, ...patch,
});
const run = (bags: FoodBag[], q: SearchQuery, extra: { lastShown?: string[]; nowHm?: string } = {}) =>
  searchBags(q, { bags, restaurants, areas, lastShown: extra.lastShown ?? [], nowHm: extra.nowHm ?? '18:00' }).map((c) => c.bag.id);

describe('textHas', () => {
  it('exact mode: cơm chay is not cơm cháy', () => {
    expect(textHas('Cơm chay thập cẩm', 'chay', true)).toBe(true);
    expect(textHas('Cơm cháy chà bông', 'chay', true)).toBe(false);
  });
  it('a food typed with accents must match them', () => {
    expect(textHas('Cơm cháy chà bông', 'chảy')).toBe(false);
    expect(textHas('Cơm cháy chà bông', 'cháy')).toBe(true);
  });
  it('a term typed without accents matches either spelling', () => {
    expect(textHas('Túi cơm niêu', 'com')).toBe(true);
  });
  it('matches whole words only: "cá" is not inside "các"', () => {
    expect(textHas('các món ngon', 'cá')).toBe(false);
    expect(textHas('cá kho tộ', 'cá')).toBe(true);
  });
});

describe('searchBags', () => {
  const bags = [
    bag('b1', 'Túi cơm chiều', { price: 45000 }),
    bag('b2', 'Túi bún bò cay', { price: 30000 }),
    bag('b3', 'Túi chè', { restaurantId: 'r2', price: 25000 }),
    bag('b4', 'Túi cơm hết', { left: 0 }),
    bag('b5', 'Túi cơm trưa', { pickupWindow: { label: '11:00 – 14:00', start: '11:00', end: '14:00' } }),
  ];

  it('never offers a sold-out bag or one whose pickup window is over', () => {
    expect(run(bags, query({ intent: ['RICE'] }))).toEqual(['b1']);
  });
  it('filters by price ceiling and floor', () => {
    expect(run(bags, query({ price: 30000 }))).toEqual(['b2', 'b3']);
    expect(run(bags, query({ minprice: 40000 }))).toEqual(['b1']);
  });
  it('filters by area name, accent-insensitively', () => {
    expect(run(bags, query({ loc: 'Dong Da' }))).toEqual(['b3']);
  });
  it('the VEGETARIAN intent does not pick up "cơm cháy"', () => {
    const burnt = bag('c1', 'Túi cơm cháy chà bông');
    const veg = bag('c2', 'Túi cơm chay');
    expect(run([burnt, veg], query({ intent: ['VEGETARIAN'] }))).toEqual(['c2']);
  });
  it('matches intents on the bag text', () => {
    expect(run(bags, query({ intent: ['NOODLES'] }))).toEqual(['b2']);
    expect(run(bags, query({ food: ['chè'] }))).toEqual(['b3']);
  });
  it('matches intents on categoryTags too', () => {
    const tagged = bag('t1', 'Túi bất ngờ', { categoryTags: ['RICE'] } as unknown as Partial<FoodBag>);
    expect(run([tagged], query({ intent: ['RICE'] }))).toEqual(['t1']);
  });
  it('orders cheapest first for a cheaper request', () => {
    expect(run(bags, query({ pprice: 'cheaper' }))).toEqual(['b3', 'b2', 'b1']);
  });
  it('excludes what the user threw away', () => {
    expect(run(bags, query({ excl: ['last'] }), { lastShown: ['b1', 'b2'] })).toEqual(['b3']);
    expect(run(bags, query({ excl: ['b3'] }))).toEqual(['b1', 'b2']);
  });
  it('resolves a reference to a shown bag', () => {
    expect(run(bags, query({ focus: '2' }), { lastShown: ['b1', 'b2'] })).toEqual(['b2']);
    expect(run(bags, query({ focus: 'last' }), { lastShown: ['b1', 'b3'] })).toEqual(['b3']);
    expect(resolveFocus('4', ['b1'])).toBeNull();
  });
  it('does NOT apply avoid or diet itself: that is the final safety filter, so a bug here is never the only guard', () => {
    const peanut = bag('p1', 'Túi cơm đậu phộng', { allergens: { peanut: true } } as unknown as Partial<FoodBag>);
    expect(run([peanut], query({ intent: ['RICE'], avoid: ['PEANUT'] }))).toEqual(['p1']);
  });
  it('returns nothing for a food nobody sells instead of the whole catalog', () => {
    expect(run(bags, query({ food: ['sushi'] }))).toEqual([]);
  });
});
