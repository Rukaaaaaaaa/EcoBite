import { describe, expect, it } from 'vitest';

import { parseRecommendationQuery } from './recommendation-query.js';

const bad = (raw: Record<string, unknown>) => {
  try {
    parseRecommendationQuery(raw);
    return null;
  } catch (e) {
    return e as { code: string; status: number };
  }
};

describe('parseRecommendationQuery', () => {
  it('defaults', () => {
    expect(parseRecommendationQuery({})).toEqual({ limit: 10, maxPrice: null, avoid: [] });
  });

  it('parses limit, budget and avoid (case-insensitive, trimmed, de-duplicated)', () => {
    expect(parseRecommendationQuery({ limit: '5', maxPrice: '50000', avoid: ' peanut, Shrimp ,PEANUT' })).toEqual({ limit: 5, maxPrice: 50000, avoid: ['PEANUT', 'SHRIMP'] });
  });

  it('SAFETY: an unknown avoid item is refused (it would silently filter nothing), as is a malformed or oversized list', () => {
    expect(bad({ avoid: 'PEANUTS' })).toMatchObject({ code: 'invalid_query', status: 400 });
    expect(bad({ avoid: 'PEANUT,<script>' })).toMatchObject({ code: 'invalid_query' });
    expect(bad({ avoid: ['PEANUT'] })).toMatchObject({ code: 'invalid_query' });
    expect(bad({ avoid: 'EGG,DAIRY,PEANUT,SOY,GLUTEN,FISH,SHRIMP,BEEF,PORK,MEAT,CHICKEN' })).toMatchObject({ code: 'invalid_query' }); // 11 items
  });

  it('rejects out-of-range or non-integer numbers', () => {
    for (const raw of [{ limit: '0' }, { limit: '21' }, { limit: '2.5' }, { limit: 'abc' }, { maxPrice: '10' }, { maxPrice: '-5' }, { maxPrice: '1e9' }, { maxPrice: { $gt: 0 } }]) {
      expect(bad(raw), JSON.stringify(raw)).toMatchObject({ code: 'invalid_query', status: 400 });
    }
  });
});
