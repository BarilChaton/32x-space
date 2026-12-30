import test from 'node:test';
import assert from 'node:assert/strict';

import { StationMarket } from '../src/game/economy/stationMarket.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import { findTradeDestination } from '../src/game/economy/tradeDestination.js';

test('selects a profitable destination in the current system', () => {
  const market = new StationMarket();
  const source = market.forStation('source');
  const destination = market.forStation('destination');

  source.inventory.add('iron', 100);
  destination.inventory.slots = destination.inventory.slots.map((slot) =>
    slot?.resource === 'iron' ? null : slot,
  );

  const trader = {
    credits: 250,
    inventory: new SuitInventory({ slots: 4, stackSize: 25 }),
  };

  const result = findTradeDestination({
    stations: [
      { id: 'source', systemId: 'system-a' },
      { id: 'destination', systemId: 'system-a' },
      { id: 'other-system', systemId: 'system-b' },
    ],
    systemId: 'system-a',
    sourceStationId: 'source',
    market,
    trader,
  });

  assert.equal(result?.destinationStationId, 'destination');
  assert.equal(result?.goodId, 'iron');
  assert.ok(result.profit > 0);

  // Looking for an opportunity must not create another market.
  assert.equal(market.stations.has('other-system'), false);
});

test('returns null when no profitable destination exists', () => {
  const market = new StationMarket();
  market.forStation('source');
  market.forStation('destination');

  const trader = {
    credits: 250,
    inventory: new SuitInventory({ slots: 4, stackSize: 25 }),
  };

  const result = findTradeDestination({
    stations: [
      { id: 'source', systemId: 'system-a' },
      { id: 'destination', systemId: 'system-a' },
    ],
    systemId: 'system-a',
    sourceStationId: 'source',
    market,
    trader,
  });

  assert.equal(result, null);
});