import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createPopulationFleet,
} from '../src/game/economy/traderPopulation.js';

import {
  buildExpandedPopulationFleet,
} from '../src/game/economy/expandedTraderPopulation.js';

import {
  StationTradeFleet,
} from '../src/game/economy/stationTradeFleet.js';

import {
  StationMarket,
} from '../src/game/economy/stationMarket.js';

import {
  StationPortReservations,
  generateExteriorBays,
} from '../src/game/stations/stationLayout.js';

function setup() {
  const universe = {
    seed: 'migration-test',

    settledSystemIds: ['home', 'other', 'single'],

    stations: [
      { id: 'h1', systemId: 'home' },
      { id: 'h2', systemId: 'home' },

      { id: 'o1', systemId: 'other' },
      { id: 'o2', systemId: 'other' },

      { id: 's1', systemId: 'single' },
    ],

    query: {
      findByIdentifier: (id) =>
        ['home', 'other', 'single'].includes(id) ? { id } : null,

      calculateInterstellarDistance: (a, b) =>
        a === b ? 0 : 5,
    },
  };

  const market = new StationMarket();

  const bays = new Map(
    universe.stations.map(({ id }) => [
      id,
      new StationPortReservations(
        generateExteriorBays({
          seed: 'seed',
          stationId: id,
        }),
      ),
    ]),
  );

  return {
    universe,
    market,
    bays,
    getReservations: (id) => bays.get(id),
  };
}

test('adds traders to a legacy fleet while preserving saved states and reservations', () => {
  const before = setup();

  const old = createPopulationFleet({
    ...before,
    excludedSystemIds: ['home'],
  });

  assert.equal(old.traders.length, 1);

  // Make a profitable trade so the existing trader is carrying cargo.
  before.market.forStation('o1').inventory.add('iron', 100);

  const destination = before.market.forStation('o2');

  destination.inventory.slots = destination.inventory.slots.map(
    (slot) => (slot?.resource === 'iron' ? null : slot),
  );

  old.fixedUpdate(30);
  old.fixedUpdate(old.traders[0].serviceRemaining);

  assert.equal(old.traders[0].dockingPhase, 'departure');

  assert.equal(
    old.traders[0].account.inventory.slots.filter(Boolean).length,
    1,
  );

  const saved = structuredClone(old.serialize());
  const savedMarket = structuredClone(before.market.serialize());

  const after = setup();
  after.market.restore(savedMarket);

  const fleet = buildExpandedPopulationFleet({
    ...after,
    saved,
    reservedLegacyCounts: { home: 2 },
  });

  const previous = fleet.traders.find(
    (trader) => trader.id === saved.traders[0].traderId,
  );

  // The existing trader keeps its identity, credits, cargo and bay.
  assert.deepEqual(previous.serialize(), saved.traders[0]);

  // Existing market entries keep their saved contents.
  for (const station of savedMarket.stations) {
    assert.deepEqual(
      after.market
        .serialize()
        .stations.find(
          (item) => item.stationId === station.stationId,
        ),
      station,
    );
  }

  // Constructing the fleet has not claimed any bays.
  assert.ok(
    [...after.bays.values()].every((bay) => bay.owners.size === 0),
  );

  for (const id of after.universe.settledSystemIds) {
    const populationCount = fleet.traders.filter(
      (trader) => trader.route.systemId === id,
    ).length;

    const total = populationCount + (id === 'home' ? 2 : 0);

    assert.ok(total >= 3 && total <= 8, `${id}: ${total}`);
  }

  StationTradeFleet.replaceReservations(
    new StationTradeFleet(),
    fleet,
  );

  assert.equal(
    after.bays.get(previous.stationId).owners.get(previous.bayId),
    previous.id,
  );

  const marketBefore = structuredClone(after.market.serialize());

  const ownersBefore = [...after.bays.values()].map(
    (bay) => [...bay.owners],
  );

  const bad = structuredClone(saved);
  bad.traders[0].route.sourceStationId = 'missing';

  assert.throws(
    () =>
      buildExpandedPopulationFleet({
        ...after,
        saved: bad,
        reservedLegacyCounts: { home: 2 },
      }),
    TypeError,
  );

  const missingLegacy = structuredClone(saved);
  missingLegacy.traders.pop();

  assert.throws(
    () =>
      buildExpandedPopulationFleet({
        ...after,
        saved: missingLegacy,
        reservedLegacyCounts: { home: 2 },
      }),
    TypeError,
  );

  const missingExpanded = structuredClone(fleet.serialize());
  missingExpanded.traders.pop();

  assert.throws(
    () =>
      buildExpandedPopulationFleet({
        ...after,
        saved: missingExpanded,
        reservedLegacyCounts: { home: 2 },
      }),
    TypeError,
  );

  assert.deepEqual(after.market.serialize(), marketBefore);

  assert.deepEqual(
    [...after.bays.values()].map((bay) => [...bay.owners]),
    ownersBefore,
  );
});

test('round-trips an expanded fleet from a one-station system during a jump', () => {
  const source = setup();

  source.market.initialStockForStation = (id) => ({
    iron: id === 's1' ? 200 : 1,
  });

  const fleet = buildExpandedPopulationFleet(source);

  const trader = fleet.traders.find(
    (item) => item.route.systemId === 'single',
  );

  trader.fixedUpdate(30);
  trader.fixedUpdate(trader.serviceRemaining);

  assert.equal(trader.dockingPhase, 'departure');

  trader.fixedUpdate(42);

  assert.equal(trader.dockingPhase, 'jumping');

  const saved = structuredClone(fleet.serialize());

  const destination = setup();
  destination.market.restore(source.market.serialize());

  const restored = buildExpandedPopulationFleet({
    ...destination,
    saved,
  });

  assert.deepEqual(restored.serialize(), saved);

  const found = restored.traders.find(
    (item) => item.id === trader.id,
  );

  found.fixedUpdate(18);

  assert.equal(found.phase, 'selling');
});