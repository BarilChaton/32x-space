import test from 'node:test';
import assert from 'node:assert/strict';

import {
  planTraderPopulation,
} from '../src/game/economy/traderPopulationPlan.js';

test('seeded system populations are stable, varied and between 3 and 8', () => {
  const settledSystemIds = Array.from(
    { length: 30 },
    (_, index) => `system-${index}`,
  );

  const stations = settledSystemIds.flatMap((id) => [
    { id: `${id}:a`, systemId: id },
    { id: `${id}:b`, systemId: id },
  ]);

  const universe = {
    seed: 'population-test',
    settledSystemIds,
    stations,
  };

  const before = structuredClone(universe);

  const options = {
    reservedLegacyCounts: { 'system-0': 2 },
  };

  const plans = planTraderPopulation(universe, options);

  const counts = settledSystemIds.map((id) => {
    const populationCount = plans.filter(
      (item) => item.route.systemId === id,
    ).length;

    return populationCount + (id === 'system-0' ? 2 : 0);
  });

  assert.ok(counts.every((count) => count >= 3 && count <= 8));
  assert.ok(new Set(counts).size > 1);

  // Every trader must have a unique identity.
  assert.equal(
    new Set(plans.map((item) => item.traderId)).size,
    plans.length,
  );

  // The original population identity remains available.
  assert.ok(
    plans.some(
      (item) => item.traderId === 'population-trader:system-1',
    ),
  );

  assert.ok(
    plans.every(
      (item) =>
        item.route.sourceStationId !== item.route.destinationStationId,
    ),
  );

  assert.deepEqual(universe, before);

  // Reordering generated records must not change the result.
  assert.deepEqual(
    planTraderPopulation(
      {
        ...universe,
        settledSystemIds: [...settledSystemIds].reverse(),
        stations: [...stations].reverse(),
      },
      options,
    ),
    plans,
  );
});

test('distributes traders among local stations and covers one-station systems', () => {
  const universe = {
    seed: 'test',
    settledSystemIds: ['multi', 'single'],
    stations: [
      { id: 'm1', systemId: 'multi' },
      { id: 'm2', systemId: 'multi' },
      { id: 's1', systemId: 'single' },
    ],
  };

  const plans = planTraderPopulation(universe);

  const multi = plans.filter(
    (plan) => plan.route.systemId === 'multi',
  );

  const single = plans.filter(
    (plan) => plan.route.systemId === 'single',
  );

  assert.deepEqual(
    new Set(multi.map((plan) => plan.route.sourceStationId)),
    new Set(['m1', 'm2']),
  );

  assert.ok(single.length >= 3 && single.length <= 8);

  assert.ok(
    single.every(
      (plan) =>
        plan.route.sourceStationId === 's1' &&
        plan.route.destinationStationId !== 's1',
    ),
  );

  // A universe with only one station has no distinct route endpoint yet.
  assert.deepEqual(
    planTraderPopulation({
      seed: 'alone',
      settledSystemIds: ['single'],
      stations: [{ id: 's1', systemId: 'single' }],
    }),
    [],
  );
});

test('expanded trader IDs do not collide with older IDs containing colons', () => {
  const universe = {
    seed: 'collision-test',
    settledSystemIds: ['a', 'a:2'],
    stations: [
      { id: 's1', systemId: 'a' },
      { id: 's2', systemId: 'a' },
      { id: 's3', systemId: 'a:2' },
      { id: 's4', systemId: 'a:2' },
    ],
  };

  const plans = planTraderPopulation(universe);

  assert.equal(
    new Set(plans.map((item) => item.traderId)).size,
    plans.length,
  );
});