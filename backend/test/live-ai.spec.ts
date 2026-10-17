import { afterEach, describe, expect, it, vi } from 'vitest';
const catalog = vi.hoisted(() => ({
  listRestaurants: vi.fn(),
  listFoodBags: vi.fn(),
  listCategories: vi.fn(),
}));
vi.mock('../../src/services/api', () => ({ api: catalog }));
import { liveAiService } from '../../src/services/ai/live-ai';
import { setDistanceOrigin } from '../../src/services/location/origin-store';

describe('Live nearby food suggestions', () => {
  afterEach(() => {
    setDistanceOrigin(null);
    vi.resetAllMocks();
  });
  it('never substitutes canned suggestions when location is unavailable', async () => {
    const reply = await liveAiService.sendMessage({
      text: 'món gần đây',
      history: [],
    });
    expect(reply.suggestions).toEqual([]);
    expect(catalog.listRestaurants).not.toHaveBeenCalled();
  });
  it('recommends real available bags nearest first and excludes fake/distant/sold-out bags', async () => {
    setDistanceOrigin({
      point: { latitude: 0, longitude: 0 },
      source: 'gps',
      label: 'GPS',
    });
    catalog.listRestaurants.mockResolvedValue([
      { id: 'sample', distanceKm: 0.001, locationVerified: false },
      { id: 'far', distanceKm: 30, locationVerified: true },
      { id: 'r2', distanceKm: 2, locationVerified: true },
      { id: 'r1', distanceKm: 0.2, locationVerified: true },
    ]);
    catalog.listFoodBags.mockResolvedValue(
      [
        { id: 'fake', restaurantId: 'sample', left: 1 },
        { id: 'distant', restaurantId: 'far', left: 1 },
        {
          id: 'b2',
          restaurantId: 'r2',
          left: 1,
          price: 40000,
          name: 'Real bag 2',
          pickupWindow: { label: '17:00–18:00', start: '17:00', end: '18:00' },
        },
        {
          id: 'b1',
          restaurantId: 'r1',
          left: 1,
          price: 30000,
          name: 'Real bag 1',
          pickupWindow: { label: '17:00–18:00', start: '17:00', end: '18:00' },
        },
        { id: 'soldout', restaurantId: 'r1', left: 0 },
      ].map((bag) => ({
        pickupWindow: { label: '17:00–18:00', start: '17:00', end: '18:00' },
        ...bag,
      })),
    );
    catalog.listCategories.mockResolvedValue([]);
    const reply = await liveAiService.sendMessage({
      text: 'món gần đây dưới 50k',
      history: [],
    });
    expect(reply.suggestions?.map((s) => s.target?.id)).toEqual(['b1', 'b2']);
    expect(reply.text).toContain('GPS');
    const budget = await liveAiService.sendMessage({
      text: 'món gần đây dưới 35k',
      history: [],
    });
    expect(budget.suggestions?.map((s) => s.target?.id)).toEqual(['b1']);
  });
});
