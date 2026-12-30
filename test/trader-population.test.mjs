import test from 'node:test';
import assert from 'node:assert/strict';

import {
  selectPopulationRoutes,
} from '../src/game/economy/traderPopulation.js';

test('selects one distinct route per eligible settled system', () => {
  const universe = {
    settledSystemIds: ['beta', 'alpha', 'single'],
    stations: [
      { id: 'b2', systemId: 'beta' },
      { id: 'a2', systemId: 'alpha' },
      { id: 'a1', systemId: 'alpha' },
      { id: 'b1', systemId: 'beta' },
      { id: 'only', systemId: 'single' },
      { id: 'ignored', systemId: 'unsettled' },
    ],
  };

  const before = structuredClone(universe);
  const routes = selectPopulationRoutes(universe);

  assert.deepEqual(routes, [
    {
      traderId: 'population-trader:alpha',
      route: {
        systemId: 'alpha',
        sourceStationId: 'a1',
        destinationStationId: 'a2',
      },
    },
    {
      traderId: 'population-trader:beta',
      route: {
        systemId: 'beta',
        sourceStationId: 'b1',
        destinationStationId: 'b2',
      },
    },
  ]);

  // Route selection must not modify the universe.
  assert.deepEqual(universe, before);

  // Reordering generated records must not change the result.
  assert.deepEqual(
    selectPopulationRoutes({
      ...universe,
      settledSystemIds: [...universe.settledSystemIds].reverse(),
      stations: [...universe.stations].reverse(),
    }),
    routes,
  );
});

test('rejects malformed inputs and ignores duplicate stations', () => {
  assert.throws(() => selectPopulationRoutes(null), TypeError);

  assert.throws(
    () => selectPopulationRoutes({ settledSystemIds: [''], stations: [] }),
    TypeError,
  );

  assert.throws(
    () =>
      selectPopulationRoutes({
        settledSystemIds: ['alpha'],
        stations: [{ systemId: 'alpha' }],
      }),
    TypeError,
  );

  assert.deepEqual(
    selectPopulationRoutes({
      settledSystemIds: ['alpha', 'alpha'],
      stations: [
        { id: 'a', systemId: 'alpha' },
        { id: 'a', systemId: 'alpha' },
      ],
    }),
    [],
  );
});

test('creates independently identified traders without claiming bays', async () => {
  const { createPopulationFleet } = await import(
    '../src/game/economy/traderPopulation.js'
  );
  const { StationMarket } = await import(
    '../src/game/economy/stationMarket.js'
  );
  const {
    StationPortReservations,
    generateExteriorBays,
  } = await import('../src/game/stations/stationLayout.js');

  const universe = {
    settledSystemIds: ['alpha', 'beta'],
    stations: [
      { id: 'a1', systemId: 'alpha' },
      { id: 'a2', systemId: 'alpha' },
      { id: 'b1', systemId: 'beta' },
      { id: 'b2', systemId: 'beta' },
    ],
    query: {
      findByIdentifier: (id) =>
        ['alpha', 'beta'].includes(id) ? { id } : null,
      calculateInterstellarDistance: (a, b) => (a === b ? 0 : 5),
    },
  };

  const market = new StationMarket();

  const reservations = new Map(
    universe.stations.map(({ id }) => [
      id,
      new StationPortReservations(
        generateExteriorBays({ seed: 'seed', stationId: id }),
      ),
    ]),
  );

  const fleet = createPopulationFleet({
    universe,
    market,
    getReservations: (id) => reservations.get(id),
  });

  assert.deepEqual(
    fleet.traders.map((trader) => trader.id),
    ['population-trader:alpha', 'population-trader:beta'],
  );

  assert.notStrictEqual(
    fleet.traders[0].account,
    fleet.traders[1].account,
  );

  assert.ok(
    fleet.traders.every(
      (trader) =>
        trader.chooseProfitableGoods && trader.interstellarEnabled,
    ),
  );

  // Creating the fleet does not reserve any bays.
  assert.ok(
    [...reservations.values()].every((item) => item.owners.size === 0),
  );

  fleet.fixedUpdate(1);

  assert.ok(fleet.traders.every((trader) => trader.bayId !== null));

  const filtered = createPopulationFleet({
    universe,
    market,
    getReservations: (id) => reservations.get(id),
    excludedSystemIds: ['alpha'],
  });

  assert.deepEqual(
    filtered.traders.map((trader) => trader.id),
    ['population-trader:beta'],
  );
});

test('restores a population without reserving bays and rejects malformed saves', async () => {
  const {
    createPopulationFleet,
    restorePopulationFleet,
  } = await import('../src/game/economy/traderPopulation.js');

  const { StationTradeFleet } = await import(
    '../src/game/economy/stationTradeFleet.js'
  );

  const { StationMarket } = await import(
    '../src/game/economy/stationMarket.js'
  );

  const {
    StationPortReservations,
    generateExteriorBays,
  } = await import('../src/game/stations/stationLayout.js');

  const universe = {
    settledSystemIds: ['alpha', 'beta'],
    stations: [
      { id: 'a1', systemId: 'alpha' },
      { id: 'a2', systemId: 'alpha' },
      { id: 'b1', systemId: 'beta' },
      { id: 'b2', systemId: 'beta' },
    ],
    query: {
      findByIdentifier: (id) =>
        ['alpha', 'beta'].includes(id) ? { id } : null,
      calculateInterstellarDistance: (a, b) => (a === b ? 0 : 5),
    },
  };

  const makeReservations = () =>
    new Map(
      universe.stations.map(({ id }) => [
        id,
        new StationPortReservations(
          generateExteriorBays({ seed: 'seed', stationId: id }),
        ),
      ]),
    );

  const initialMarket = new StationMarket();
  const initialBays = makeReservations();

  const original = createPopulationFleet({
    universe,
    market: initialMarket,
    getReservations: (id) => initialBays.get(id),
  });

  original.fixedUpdate(10);

  const saved = structuredClone(original.serialize());

  const restoredMarket = new StationMarket();
  restoredMarket.restore(initialMarket.serialize());

  const restoredBays = makeReservations();

  const args = {
    universe,
    market: restoredMarket,
    getReservations: (id) => restoredBays.get(id),
    saved,
  };

  const restored = restorePopulationFleet(args);

  assert.deepEqual(restored.serialize(), saved);

  // Reconstruction has not yet claimed any live bays.
  assert.ok(
    [...restoredBays.values()].every((item) => item.owners.size === 0),
  );

  StationTradeFleet.replaceReservations(
    new StationTradeFleet(),
    restored,
  );

  assert.ok(
    restored.traders.every(
      (trader) =>
        restoredBays.get(trader.stationId).owners.get(trader.bayId) ===
        trader.id,
    ),
  );

  const bad = structuredClone(saved);
  bad.traders[0].route.sourceStationId = 'missing';

  const marketBefore = structuredClone(restoredMarket.serialize());
  const ownersBefore = [...restoredBays.values()].map(
    (item) => [...item.owners],
  );

  assert.throws(
    () => restorePopulationFleet({ ...args, saved: bad }),
    TypeError,
  );

  assert.deepEqual(restoredMarket.serialize(), marketBefore);

  assert.deepEqual(
    [...restoredBays.values()].map((item) => [...item.owners]),
    ownersBefore,
  );
});