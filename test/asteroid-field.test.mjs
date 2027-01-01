import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASTEROID_STREAM_RADIUS_METRES,
  asteroidFields,
  asteroidInCell,
  asteroidRotation,
  closestFieldPoint,
  fieldToWorld,
  nearestAsteroidField,
  nearbyAsteroids,
  worldToField,
} from '../src/game/universe/asteroidField.js';
import { METRES_PER_UNIT } from '../src/engine/coordinates/astronomicalCoordinates.js';

const system = {
  asteroidBelts: [
    {
      id: 'system:belt',
      seed: 42,
      innerRadiusAu: 1,
      outerRadiusAu: 2,
      inclinationRad: 0.1,
      composition: 'silicate-rich',
    },
  ],
  planets: [{ id: 'planet', radiusKm: 6000 }],
  rings: [
    {
      id: 'planet:ring',
      seed: 99,
      parentPlanetId: 'planet',
      innerRadiusPlanetRadii: 1.3,
      outerRadiusPlanetRadii: 2,
      inclinationRad: -0.12,
      composition: 'icy',
    },
  ],
};

test('field bounds retain generated belt and parent-relative ring dimensions', () => {
  const [belt, ring] = asteroidFields(system);
  assert.equal(belt.innerRadius, METRES_PER_UNIT.astronomicalUnits);
  assert.equal(belt.parentId, null);
  assert.equal(ring.parentId, 'planet');
  assert.equal(ring.innerRadius, 7_800_000);
  assert.equal(ring.outerRadius, 12_000_000);
  assert.throws(() => asteroidFields({ ...system, planets: [] }), RangeError);
});

test('field transformations and nearest points respect inclination and volume', () => {
  const field = asteroidFields(system)[1];
  const point = [10_000_000, 10_000, 0];
  const world = fieldToWorld(field, point);
  const roundTrip = worldToField(field, world);
  assert.ok(roundTrip.every((value, i) => Math.abs(value - point[i]) < 1e-8));
  const closest = closestFieldPoint(field, world);
  assert.ok(Math.abs(closest.distance - 6000) < 1e-7);
  assert.ok(Math.abs(worldToField(field, closest.point)[1] - 4000) < 1e-8);
  assert.equal(closestFieldPoint(field, [0, 0, 0]).distance, field.innerRadius);
});

test('stable bounded cell reconstruction preserves identities and rotation data', () => {
  for (const field of asteroidFields(system)) {
    const observer = [(field.innerRadius + field.outerRadius) / 2, 0, 0];
    const first = nearbyAsteroids(field, observer);
    assert.ok(first.length > 10 && first.length <= 1331);
    assert.ok(
      first.some((item) => {
        const distance = Math.hypot(
          ...item.position.map((value, i) => value - observer[i]),
        );
        return distance > 4_000 && distance <= 5_000;
      }),
    );
    assert.deepEqual(nearbyAsteroids(field, observer), first);
    const next = nearbyAsteroids(field, [observer[0] + 1000, 0, 0]);
    const byId = new Map(first.map((item) => [item.id, item]));
    const overlap = next.filter((item) => byId.has(item.id));
    assert.ok(overlap.length > 0);
    for (const item of overlap) assert.deepEqual(item, byId.get(item.id));
    for (const item of first) {
      assert.ok(
        Math.hypot(...item.position.map((value, i) => value - observer[i])) <=
          ASTEROID_STREAM_RADIUS_METRES,
      );
      assert.ok(
        item.periodSeconds > 0 &&
          Math.abs(Math.hypot(...item.axis) - 1) < 1e-12,
      );
      assert.ok(item.shape >= 0 && item.shape < 50);
    }
  }
  assert.throws(
    () => asteroidInCell(asteroidFields(system)[0], 0.5, 0, 0),
    TypeError,
  );
});

test('asteroids stream up to five kilometres away', () => {
  const field = asteroidFields(system)[1];
  const asteroid = nearbyAsteroids(field, [10_000_000, 0, 0])[0];
  const observer = (distance) => [
    asteroid.position[0] + distance,
    asteroid.position[1],
    asteroid.position[2],
  ];
  assert.ok(
    nearbyAsteroids(field, observer(4_999)).some(
      (item) => item.id === asteroid.id,
    ),
  );
  assert.ok(
    !nearbyAsteroids(field, observer(5_001)).some(
      (item) => item.id === asteroid.id,
    ),
  );
});

test('nearest selection compares inclined field bounds and moving parent positions', () => {
  const fields = asteroidFields(system);
  const planet = [5e10, 4e6, -2e6];
  const center = (field) => (field.parentId ? planet : [0, 0, 0]);
  const observer = [
    planet[0] + fields[1].innerRadius + 10_000,
    planet[1],
    planet[2],
  ];
  assert.equal(
    nearestAsteroidField(fields, observer, center).field.id,
    'planet:ring',
  );
  assert.equal(nearestAsteroidField([], observer, center), null);
  assert.throws(
    () => nearestAsteroidField(fields, observer, () => null),
    TypeError,
  );
});

test('rotation is determined by simulation time rather than cell visit history', () => {
  const field = asteroidFields(system)[1];
  const asteroid = nearbyAsteroids(field, [10_000_000, 0, 0])[0];
  const time = 1234567;
  const first = asteroidRotation(asteroid, time);
  assert.deepEqual(asteroidRotation({ ...asteroid }, time), first);
  assert.notDeepEqual(asteroidRotation(asteroid, time + 10000), first);
  const afterPeriod = asteroidRotation(asteroid, time + asteroid.periodSeconds);
  assert.ok(
    afterPeriod.every((value, index) => Math.abs(value - first[index]) < 1e-12),
  );
  assert.throws(() => asteroidRotation(asteroid, NaN), TypeError);
});
