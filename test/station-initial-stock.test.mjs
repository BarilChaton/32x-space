import test from 'node:test';
import assert from 'node:assert/strict';

import { generateStationInitialStock } from '../src/game/economy/stationInitialStock.js';
import { MARKET_GOODS } from '../src/game/economy/stationMarketPrices.js';
import { StationMarket } from '../src/game/economy/stationMarket.js';

test('station stock is deterministic and contains tradable goods', () => {
  const first = generateStationInitialStock('universe-1', 'station-1', 'mining');
  const second = generateStationInitialStock('universe-1', 'station-1', 'mining');

  assert.deepEqual(first, second);
  assert.deepEqual(Object.keys(first).sort(), Object.keys(MARKET_GOODS).sort());

  for (const quantity of Object.values(first)) {
    assert.ok(Number.isSafeInteger(quantity));
    assert.ok(quantity >= 0);
  }
});

test('roles produce different stock profiles', () => {
  const mining = generateStationInitialStock('seed', 'station-1', 'mining');
  const refinery = generateStationInitialStock('seed', 'station-2', 'refinery');
  const industrial = generateStationInitialStock('seed', 'station-3', 'industrial');

  assert.ok(mining.iron > industrial.iron);
  assert.ok(refinery.refined_metal > mining.refined_metal);
  assert.ok(industrial.electronics > mining.electronics);
});

test('invalid station roles are rejected', () => {
  assert.throws(
    () => generateStationInitialStock('seed', 'station-1', 'unknown'),
    TypeError,
  );
});

test('a new market uses the supplied station stock', () => {
  const market = new StationMarket({
    initialStockForStation: (stationId) =>
      generateStationInitialStock('seed', stationId, 'mining'),
  });

  const expected = generateStationInitialStock('seed', 'station-1', 'mining');

  assert.equal(market.quote('station-1', 'iron').stock, expected.iron);
  assert.equal(
    market.quote('station-1', 'refined_metal').stock,
    expected.refined_metal,
  );
});

test('restoring a market preserves saved stock instead of regenerating it', () => {
  const original = new StationMarket({
    initialStockForStation: (stationId) =>
      generateStationInitialStock('seed', stationId, 'mining'),
  });

  original.forStation('station-1').inventory.add('iron', 7);
  const saved = original.serialize();

  const restored = new StationMarket({
    initialStockForStation: () => {
      throw new Error('Saved station stock must not be regenerated');
    },
  });

  restored.restore(saved);

  assert.deepEqual(restored.serialize(), saved);
  assert.equal(
    restored.quote('station-1', 'iron').stock,
    original.quote('station-1', 'iron').stock,
  );
});