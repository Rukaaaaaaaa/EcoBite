import { describe, expect, it } from 'vitest';

import type { TasteDoc } from './ai-data.schemas.js';
import { EXPLORE_POSITIONS, FULL_TASTE_SIGNALS, type FeedCandidate, hash32, MAX_PER_RESTAURANT_COLD, MIN_TASTE_SIGNALS, rankBags, type RankInput, tasteConfidence } from './ranking.js';

const NOW = new Date('2026-10-16T11:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const bag = (id: string, tags: string[], extra: Partial<FeedCandidate> = {}): FeedCandidate => ({
  id,
  restaurantId: `res_${id}`,
  restaurantAreaId: 'area_x',
  price: 40000,
  originalPrice: 60000,
  left: 5,
  categoryTags: tags,
  ...extra,
});

const taste = (scores: Record<string, number>, extra: Partial<TasteDoc> = {}): TasteDoc => ({
  categoryScores: scores,
  priceBand: null,
  areaIds: [],
  topRestaurantIds: [],
  signalCount: 6,
  windowDays: 30,
  computedAt: NOW,
  algoVersion: 'taste-rules-0.1',
  ...extra,
});

const run = (patch: Partial<RankInput> & Pick<RankInput, 'candidates'>) =>
  rankBags({ taste: null, selectedAreaId: null, recentlyShown: new Map(), now: NOW, userId: 'u1', limit: 10, ...patch });
const ids = (r: ReturnType<typeof run>) => r.items.map((i) => i.bagId);

const CANDIDATES = [bag('rice', ['RICE']), bag('noodle', ['NOODLES']), bag('dessert', ['DESSERT']), bag('salad', ['HEALTHY'])];

describe('rankBags', () => {
  it('two users with different taste get a different order from the same candidates', () => {
    const rice = run({ candidates: CANDIDATES, taste: taste({ RICE: 0.8, NOODLES: 0.2 }) });
    const dessert = run({ candidates: CANDIDATES, taste: taste({ DESSERT: 0.9, HEALTHY: 0.1 }) });
    expect(ids(rice)[0]).toBe('rice');
    expect(ids(dessert)[0]).toBe('dessert');
    expect(ids(rice)).not.toEqual(ids(dessert));
    expect(rice.mode).toBe('personalized');
    expect(rice.items[0].reasons).toContain('taste_match');
  });

  it('COLD START: no taste (or a taste with no signals) ranks by area and value and says so', () => {
    const candidates = [bag('far', ['X'], { restaurantAreaId: 'area_far', price: 30000, originalPrice: 60000 }), bag('near', ['X'], { restaurantAreaId: 'area_me', price: 50000, originalPrice: 60000 })];
    const cold = run({ candidates, selectedAreaId: 'area_me' });
    expect(cold.mode).toBe('cold_start');
    expect(ids(cold)).toEqual(['near', 'far']); // the user's own area outweighs a better discount
    expect(cold.items[0].reasons).toEqual(expect.arrayContaining(['cold_start', 'your_area']));
    expect(run({ candidates, selectedAreaId: 'area_me', taste: taste({ X: 1 }, { signalCount: 0 }) }).mode).toBe('cold_start');
  });

  it('with no taste and no area it still returns every candidate, best value first', () => {
    const r = run({ candidates: [bag('a', [], { price: 55000 }), bag('b', [], { price: 30000 })] });
    expect(ids(r)).toEqual(['b', 'a']);
  });

  it('empty candidates give an empty list (never an invented one)', () => {
    expect(run({ candidates: [], taste: taste({ RICE: 1 }) })).toEqual({ mode: 'personalized', items: [], considered: 0 });
  });

  it('only orders what it is given: every output id is a candidate, once, with ranks 1..n', () => {
    const r = run({ candidates: CANDIDATES, taste: taste({ RICE: 1 }), limit: 3 });
    expect(r.items).toHaveLength(3);
    expect(new Set(ids(r)).size).toBe(3);
    for (const id of ids(r)) expect(CANDIDATES.map((c) => c.id)).toContain(id);
    expect(r.items.map((i) => i.rank)).toEqual([1, 2, 3]);
  });

  it('a top restaurant of the taste and the user\'s areas add to the score', () => {
    const candidates = [bag('plain', ['RICE']), bag('fav', ['RICE'])];
    const r = run({ candidates, taste: taste({ RICE: 1 }, { topRestaurantIds: ['res_fav'], areaIds: ['area_x'] }) });
    expect(ids(r)[0]).toBe('fav');
    expect(r.items[0].reasons).toContain('your_area');
  });

  describe('restaurant labels follow the source data, not the score', () => {
    const candidates = [bag('saved', ['RICE']), bag('ordered', ['RICE']), bag('both', ['RICE']), bag('neither', ['RICE'])];
    const t = taste({ RICE: 1 }, { topRestaurantIds: ['res_saved', 'res_ordered', 'res_both'] });
    const reasonsOf = (r: ReturnType<typeof run>, id: string) => r.items.find((i) => i.bagId === id)!.reasons;
    const history = { favoriteRestaurantIds: new Set(['res_saved', 'res_both']), orderedRestaurantIds: new Set(['res_ordered', 'res_both']), orderedBagCounts: new Map<string, number>() };

    it('says favourite only for a saved restaurant and ordered only for one with a paid order', () => {
      const r = run({ candidates, taste: t, history });
      expect(reasonsOf(r, 'saved')).toContain('favorite_restaurant');
      expect(reasonsOf(r, 'saved')).not.toContain('ordered_restaurant');
      expect(reasonsOf(r, 'ordered')).toContain('ordered_restaurant');
      expect(reasonsOf(r, 'ordered')).not.toContain('favorite_restaurant');
      expect(reasonsOf(r, 'both')).toEqual(expect.arrayContaining(['favorite_restaurant', 'ordered_restaurant']));
      expect(reasonsOf(r, 'neither')).not.toContain('favorite_restaurant');
      expect(reasonsOf(r, 'neither')).not.toContain('ordered_restaurant');
    });

    it('a top restaurant with no saved/ordered facts (or no facts at all) is never called a favourite', () => {
      const empty = { favoriteRestaurantIds: new Set<string>(), orderedRestaurantIds: new Set<string>(), orderedBagCounts: new Map<string, number>() };
      for (const r of [run({ candidates, taste: t }), run({ candidates, taste: t, history: empty })]) {
        for (const item of r.items) {
          expect(item.reasons).not.toContain('favorite_restaurant');
          expect(item.reasons).not.toContain('ordered_restaurant');
        }
      }
    });

    it('a saved restaurant is scored explicitly (not only through the taste) and outranks an identical unsaved one', () => {
      const two = [bag('plain', ['RICE']), bag('saved', ['RICE'])];
      const r = run({ candidates: two, taste: taste({ RICE: 1 }), history: { ...history, orderedRestaurantIds: new Set() } });
      expect(ids(r)[0]).toBe('saved');
      expect(r.items[0].score).toBeGreaterThan(r.items[1].score);
    });

    it('a user with saved/ordered facts but no taste is not a cold start: the facts label and lift their bags', () => {
      const r = run({ candidates, history });
      expect(r.mode).toBe('personalized');
      expect(reasonsOf(r, 'saved')).toContain('favorite_restaurant');
      expect(reasonsOf(r, 'saved')).not.toContain('cold_start');
      expect(reasonsOf(r, 'neither')).not.toContain('favorite_restaurant');
      expect(ids(r).indexOf('saved')).toBeLessThan(ids(r).indexOf('neither'));
    });
  });

  describe('bag-level purchase labels', () => {
    const candidates = [bag('never', ['RICE']), bag('once', ['RICE']), bag('twice', ['RICE'])];
    const counts = new Map([['once', 1], ['twice', 2], ['zero', 0]]);
    const history = { favoriteRestaurantIds: new Set<string>(), orderedRestaurantIds: new Set<string>(), orderedBagCounts: counts };
    const r = run({ candidates, taste: taste({ RICE: 1 }), history });
    const reasonsOf = (id: string) => r.items.find((i) => i.bagId === id)!.reasons;
    const scoreOf = (id: string) => r.items.find((i) => i.bagId === id)!.score;

    it('repeat_purchase needs two DISTINCT orders, ordered_bag exactly one, and a never-bought bag claims neither', () => {
      expect(reasonsOf('twice')).toContain('repeat_purchase');
      expect(reasonsOf('twice')).not.toContain('ordered_bag');
      expect(reasonsOf('once')).toContain('ordered_bag');
      expect(reasonsOf('once')).not.toContain('repeat_purchase');
      for (const code of ['repeat_purchase', 'ordered_bag']) expect(reasonsOf('never')).not.toContain(code);
    });

    it('buying a bag again and again moves it up: twice > once > never', () => {
      expect(scoreOf('twice')).toBeGreaterThan(scoreOf('once'));
      expect(scoreOf('once')).toBeGreaterThan(scoreOf('never'));
      expect(ids(r)).toEqual(['twice', 'once', 'never']);
    });

    it('claims nothing when no purchase history is given', () => {
      const none = run({ candidates, taste: taste({ RICE: 1 }) });
      for (const item of none.items) expect(item.reasons).not.toEqual(expect.arrayContaining(['repeat_purchase']));
      for (const item of none.items) expect(item.reasons).not.toContain('ordered_bag');
    });
  });

  it('the price band counts once there is a real taste behind it', () => {
    const candidates = [bag('inband', ['RICE'], { price: 40000 }), bag('outband', ['RICE'], { price: 90000, originalPrice: 100000 })];
    const thick = run({ candidates, taste: taste({ RICE: 1 }, { priceBand: { min: 35000, max: 50000 }, signalCount: 6 }) });
    expect(ids(thick)[0]).toBe('inband');
  });

  describe('a thin taste is not a profile', () => {
    const candidates = [bag('rice', ['RICE']), bag('noodle', ['NOODLES'], { price: 30000 }), bag('dessert', ['DESSERT'])];
    const withSignals = (n: number) => taste({ RICE: 1 }, { signalCount: n });

    it('confidence is 0 below the minimum, grows with the evidence and is complete at the full count', () => {
      expect(tasteConfidence(null)).toBe(0);
      expect(tasteConfidence(withSignals(MIN_TASTE_SIGNALS - 1))).toBe(0);
      const mid = tasteConfidence(withSignals(MIN_TASTE_SIGNALS + 1));
      expect(mid).toBeGreaterThan(0);
      expect(mid).toBeLessThan(1);
      expect(tasteConfidence(withSignals(FULL_TASTE_SIGNALS))).toBe(1);
      expect(tasteConfidence(withSignals(FULL_TASTE_SIGNALS * 3))).toBe(1);
    });

    it('one or two signals rank exactly like no taste at all, and say cold_start', () => {
      for (const n of [1, 2]) {
        const thin = run({ candidates, taste: withSignals(n), selectedAreaId: 'area_x' });
        const none = run({ candidates, selectedAreaId: 'area_x' });
        expect(thin.mode).toBe('cold_start');
        expect(thin.items).toEqual(none.items);
        for (const item of thin.items) expect(item.reasons).not.toContain('taste_match');
      }
    });

    it('the pull of the taste grows with the evidence behind it, never beyond the full count', () => {
      const scoreOfRice = (n: number) => run({ candidates, taste: withSignals(n) }).items.find((i) => i.bagId === 'rice')!.score;
      expect(scoreOfRice(MIN_TASTE_SIGNALS)).toBeLessThan(scoreOfRice(5));
      expect(scoreOfRice(5)).toBeLessThan(scoreOfRice(FULL_TASTE_SIGNALS));
      expect(scoreOfRice(FULL_TASTE_SIGNALS)).toBe(scoreOfRice(FULL_TASTE_SIGNALS * 3));
    });
  });

  describe('cold start gives every restaurant a fair share of the list', () => {
    const crowded = [
      ...Array.from({ length: 5 }, (_, i) => bag(`big${i}`, ['HEALTHY'], { restaurantId: 'res_big', price: 20000, originalPrice: 60000 })),
      bag('other1', ['RICE'], { restaurantId: 'res_o1', price: 45000 }),
      bag('other2', ['NOODLES'], { restaurantId: 'res_o2', price: 45000 }),
    ];

    it(`no restaurant takes more than ${MAX_PER_RESTAURANT_COLD} places of the list even when its bags are the best discounted`, () => {
      const r = run({ candidates: crowded, limit: 4 });
      expect(r.mode).toBe('cold_start');
      const owners = r.items.map((i) => crowded.find((c) => c.id === i.bagId)!.restaurantId);
      expect(owners.filter((o) => o === 'res_big')).toHaveLength(MAX_PER_RESTAURANT_COLD);
      expect(owners).toEqual(expect.arrayContaining(['res_o1', 'res_o2']));
    });

    it('when the catalog has nothing else, the capped bags still fill the list (never an invented or empty one)', () => {
      const only = crowded.slice(0, 5);
      expect(run({ candidates: only, limit: 4 }).items).toHaveLength(4);
    });

    it('a personalized list is NOT capped: someone who really loves one restaurant sees it', () => {
      const r = run({ candidates: crowded, taste: taste({ HEALTHY: 1 }, { topRestaurantIds: ['res_big'] }), limit: 4 });
      expect(r.mode).toBe('personalized');
      expect(r.items.filter((i) => crowded.find((c) => c.id === i.bagId)!.restaurantId === 'res_big').length).toBeGreaterThan(MAX_PER_RESTAURANT_COLD);
    });
  });

  it('REPETITION: a bag shown to this user lately drops below an identical unseen one, and the penalty fades with time', () => {
    const candidates = [bag('seen', ['RICE']), bag('fresh', ['RICE'])];
    const t = taste({ RICE: 1 });
    expect(ids(run({ candidates, taste: t }))).toEqual(['fresh', 'seen']); // equal score: id order
    expect(ids(run({ candidates: [bag('a', ['RICE']), bag('z', ['RICE'])], taste: t, recentlyShown: new Map([['a', hoursAgo(2)]]) }))).toEqual(['z', 'a']);
    const score = (hours: number) => run({ candidates: [bag('a', ['RICE'])], taste: t, recentlyShown: new Map([['a', hoursAgo(hours)]]) }).items[0].score;
    expect(score(2)).toBeLessThan(score(30));
    expect(score(30)).toBeLessThan(score(100));
  });

  describe('exploration', () => {
    const many = Array.from({ length: 14 }, (_, i) => bag(`b${String(i).padStart(2, '0')}`, i < 4 ? ['RICE'] : ['OTHER']));
    const t = taste({ RICE: 1 });

    it('puts bags from outside the top of the ranking at the reserved positions, labelled "explore"', () => {
      const r = run({ candidates: many, taste: t, limit: 8 });
      expect(r.items).toHaveLength(8);
      const explored = r.items.filter((i) => i.reasons.includes('explore'));
      expect(explored.map((i) => i.rank)).toEqual(EXPLORE_POSITIONS);
      const topEight = run({ candidates: many, taste: t, limit: 14 }).items.slice(0, 8).map((i) => i.bagId);
      for (const e of explored) expect(topEight).not.toContain(e.bagId); // never one the plain ranking would have shown
      expect(new Set(ids(r)).size).toBe(8);
    });

    it('is stable for one user on one day and varies across days and users', () => {
      const pick = (userId: string, day: string) => run({ candidates: many, taste: t, limit: 8, userId, now: new Date(`${day}T11:00:00.000Z`) }).items.filter((i) => i.reasons.includes('explore')).map((i) => i.bagId).join();
      expect(pick('u1', '2026-10-16')).toBe(pick('u1', '2026-10-16'));
      expect(new Set(['2026-10-16', '2026-10-17', '2026-10-18', '2026-10-19', '2026-10-20'].map((d) => pick('u1', d))).size).toBeGreaterThan(1);
      expect(new Set(['u1', 'u2', 'u3', 'u4', 'u5'].map((u) => pick(u, '2026-10-16'))).size).toBeGreaterThan(1);
    });

    it('never explores into a bag the user has just been shown, and does nothing without a pool or a long enough list', () => {
      const shownAll = new Map(many.slice(8).map((c) => [c.id, hoursAgo(1)] as const));
      const r = run({ candidates: many, taste: t, limit: 8, recentlyShown: shownAll });
      const explored = r.items.filter((i) => i.reasons.includes('explore')).map((i) => i.bagId);
      for (const id of explored) expect(shownAll.has(id)).toBe(false);
      expect(run({ candidates: many.slice(0, 5), taste: t, limit: 8 }).items.some((i) => i.reasons.includes('explore'))).toBe(false);
      expect(run({ candidates: many, taste: t, limit: 3 }).items.some((i) => i.reasons.includes('explore'))).toBe(false);
    });
  });

  it('hash32 is deterministic', () => {
    expect(hash32('abc')).toBe(hash32('abc'));
    expect(hash32('abc')).not.toBe(hash32('abd'));
  });
});
