import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeocodingService } from './location.module.js';

describe('Address lookup', () => {
  afterEach(() => vi.unstubAllGlobals());
  const makeService = (cached: unknown = null) => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    return {
      service: new GeocodingService({
        findOne: () => ({ lean: async () => cached }),
        updateOne,
      } as never),
      updateOne,
    };
  };
  it('uses cached results without contacting the geocoder', async () => {
    const matches = [
      { point: { latitude: 21.03, longitude: 105.83 }, label: 'Hanoi' },
    ];
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(await makeService({ matches }).service.search('Hanoi')).toEqual(
      matches,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('validates address input before making requests', async () => {
    const { service } = makeService();
    for (const input of [null, '', 'a', 'x'.repeat(501)])
      await expect(service.search(input)).rejects.toMatchObject({
        code: 'invalid_address',
      });
  });
  it('deduplicates concurrent requests and drops malformed coordinates', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        features: [
          {
            geometry: { coordinates: [105.83, 21.03] },
            properties: { name: 'Hanoi', country: 'Vietnam' },
          },
          {
            geometry: { coordinates: [999, 999] },
            properties: { name: 'Bad' },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetcher);
    const { service, updateOne } = makeService();
    const results = await Promise.all([
      service.search('Hanoi'),
      service.search('Hanoi'),
    ]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(results[0]).toEqual([
      {
        point: { latitude: 21.03, longitude: 105.83 },
        label: 'Hanoi, Vietnam',
      },
    ]);
    expect(results[1]).toEqual(results[0]);
    expect(updateOne).toHaveBeenCalledOnce();
  });
  it('returns a recoverable error on provider failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(makeService().service.search('Hanoi')).rejects.toMatchObject({
      code: 'geocoder_unavailable',
    });
  });
});
