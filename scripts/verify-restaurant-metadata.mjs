// Run with: node --experimental-strip-types scripts/verify-restaurant-metadata.mjs
import assert from 'node:assert/strict';
import { formatDistance, formatRating, formatWalkMinutes } from '../src/utils/format.ts';
import { emptySearchFilters, filterSearchResults, sortSearchResults } from '../src/utils/search-refine.ts';
import { summarizeAllergens } from '../src/features/food-bag/food-bag-logic.ts';

for (const value of [undefined, null, NaN, Infinity, -1]) {
  assert.equal(formatDistance(value), 'Chưa rõ khoảng cách');
  assert.equal(formatWalkMinutes(value), 'Chưa rõ thời gian');
  assert.equal(formatRating(value), 'Chưa đánh giá');
}
assert.equal(formatDistance(1.2), '1.2 km');
assert.equal(formatDistance(0), '0.0 km');
assert.equal(formatWalkMinutes(12), '12 phút');
assert.equal(formatRating(4.8), '4.8');

const rows = [null, 2, 0, undefined, NaN].map((distanceKm, id) => ({ listing: { restaurant: { id, distanceKm } } }));
assert.deepEqual(sortSearchResults(rows, 'nearest').map((r) => r.listing.restaurant.id), [2, 1, 0, 3, 4]);
assert.deepEqual(filterSearchResults(rows, { ...emptySearchFilters, maxDistanceKm: 1 }).map((r) => r.listing.restaurant.id), [2]);
console.log('PASS: missing restaurant metadata formatting, distance sorting and filtering');

for (const value of [undefined, null]) assert.equal(summarizeAllergens(value), 'Quán chưa cung cấp thông tin dị ứng');
assert.match(summarizeAllergens({}), /chưa có thông tin về đậu phộng/);
assert.match(summarizeAllergens({ peanut: true, seafood: false }), /^Có đậu phộng · chưa có thông tin/);
assert.equal(summarizeAllergens({ peanut: true, seafood: true, gluten: 'maybe', dairy: false, egg: false, spicy: false }), 'Có đậu phộng, hải sản · có thể có gluten');
console.log('PASS: missing/partial allergen declarations and existing declared allergens');
