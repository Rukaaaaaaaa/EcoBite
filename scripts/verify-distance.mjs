// Run: node --experimental-strip-types scripts/verify-distance.mjs
import assert from 'node:assert/strict';
import { isGeoPoint, distanceKm, restaurantDistance, compareDistance } from '../src/utils/geo.ts';
import { getDistanceOrigin, setDistanceOrigin, subscribeDistanceOrigin } from '../src/services/location/origin-store.ts';

for (const invalid of [null, {}, { latitude: NaN, longitude: 1 }, { latitude: 91, longitude: 1 }, { latitude: 1, longitude: 181 }, { latitude: '21', longitude: 105 }]) assert.equal(isGeoPoint(invalid), false);
const point = { latitude: 0, longitude: 0 };
assert.equal(isGeoPoint(point), true);
assert.equal(distanceKm(point, point), 0);
assert.ok(Math.abs(distanceKm(point, { latitude: 0, longitude: 1 }) - 111.195) < 0.001);
assert.ok(Math.abs(distanceKm({ latitude: 0, longitude: 179.9 }, { latitude: 0, longitude: -179.9 }) - 22.239) < 0.001);
const restaurant = { id: 'r1', location: { latitude: 0, longitude: 1 }, distanceKm: 5, walkMinutes: 7 };
for (const source of ['gps', 'account_address', 'account_area']) {
  const result = restaurantDistance(restaurant, { point, source, label: source });
  assert.ok(Math.abs(result.distanceKm - 111.195) < 0.001);
  assert.equal(result.walkMinutes, null);
}
assert.equal(restaurantDistance(restaurant, null).distanceKm, null);
assert.equal(restaurantDistance({ ...restaurant, location: undefined }, { point, source: 'gps', label: 'GPS' }).distanceKm, null);
assert.equal(restaurant.distanceKm, 5);
assert.deepEqual([{ distanceKm: null }, { distanceKm: 2 }, { distanceKm: 0 }].sort(compareDistance).map((r) => r.distanceKm), [0, 2, null]);
let changes = 0;
const unsubscribe = subscribeDistanceOrigin(() => changes++);
setDistanceOrigin({ point, source: 'gps', label: 'GPS' });
assert.equal(getDistanceOrigin().source, 'gps');
setDistanceOrigin(null);
assert.equal(getDistanceOrigin(), null);
assert.equal(changes, 2);
unsubscribe();
console.log('PASS: coordinate validation, great-circle distances, all origin sources, unknown coordinates, sorting and session reset');
