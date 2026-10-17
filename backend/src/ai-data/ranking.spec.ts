import { describe, expect, it } from 'vitest';

import type { TasteDoc } from './ai-data.schemas.js';
import { EXPLORE_POSITIONS, type FeedCandidate, hash32, rankBags, type RankInput } from './ranking.js';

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

  it('a favourite restaurant and the user\'s areas add to the score', () => {
    const candidates = [bag('plain', ['RICE']), bag('fav', ['RICE'])];
    const r = run({ candidates, taste: taste({ RICE: 1 }, { topRestaurantIds: ['res_fav'], areaIds: ['area_x'] }) });
    expect(ids(r)[0]).toBe('fav');
    expect(r.items[0].reasons).toEqual(expect.arrayContaining(['favorite_restaurant', 'your_area']));
  });

  it('the price band only counts when enough signals stand behind it', () => {
    const candidates = [bag('inband', ['RICE'], { price: 40000 }), bag('outband', ['RICE'], { price: 90000, originalPrice: 100000 })];
    const band = { min: 35000, max: 50000 };
    const thin = run({ candidates, taste: taste({ RICE: 1 }, { priceBand: band, signalCount: 2 }) });
    const thick = run({ candidates, taste: taste({ RICE: 1 }, { priceBand: band, signalCount: 6 }) });
    expect(thin.items.find((i) => i.bagId === 'outband')!.score).toBeGreaterThanOrEqual(thin.items.find((i) => i.bagId === 'inband')!.score - 0.1); // band ignored: only the discount differs
    expect(ids(thick)[0]).toBe('inband');
    const gapThick = thick.items[0].score - thick.items[1].score;
    const gapThin = thin.items.find((i) => i.bagId === 'inband')!.score - thin.items.find((i) => i.bagId === 'outband')!.score;
    expect(gapThick).toBeGreaterThan(gapThin);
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
