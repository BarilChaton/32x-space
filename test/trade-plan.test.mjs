import test from 'node:test';
import assert from 'node:assert/strict';

import { StationMarket } from '../src/game/economy/stationMarket.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import { findBestTradePlan } from '../src/game/economy/tradePlan.js';

function setup() {
  const market = new StationMarket();

  const source = market.forStation('source');
  const local = market.forStation('local');
  const remote = market.forStation('remote');

  // Source: 200 iron. Local destination: 50. Remote destination: 0.
  source.inventory.add('iron', 100);

  for (const station of [local, remote]) {
    station.inventory.slots = station.inventory.slots.map((slot) =>
      slot?.resource === 'iron' ? null : slot,
    );
  }

  local.inventory.add('iron', 50);

  const universe = {
    settledSystemIds: ['home', 'near'],
    stations: [
      { id: 'source', systemId: 'home' },
      { id: 'local', systemId: 'home' },
      { id: 'remote', systemId: 'near' },
    ],
    query: {
      findByIdentifier: (id) =>
        ['home', 'near'].includes(id) ? { id } : null,
      calculateInterstellarDistance: () => 5,
    },
  };

  const trader = {
    credits: 250,
    inventory: new SuitInventory({ slots: 4, stackSize: 25 }),
  };

  return { universe, market, trader };
}

test('chooses the interstellar trade when it has greater net profit', () => {
  const { universe, market, trader } = setup();
  const before = JSON.stringify(market.serialize());

  const plan = findBestTradePlan({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 10,
  });

  assert.equal(plan?.kind, 'interstellar');
  assert.equal(plan?.destinationStationId, 'remote');
  assert.equal(plan?.goodId, 'iron');

  assert.equal(JSON.stringify(market.serialize()), before);
  assert.equal(trader.credits, 250);
});

test('prefers a local trade when net profit is equal', () => {
  const { universe, market, trader } = setup();

  const plan = findBestTradePlan({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 10,
    jumpCostPerLy: 0.2,
  });

  assert.equal(plan?.kind, 'local');
  assert.equal(plan?.destinationStationId, 'local');
  assert.equal(plan?.goodId, 'iron');
});