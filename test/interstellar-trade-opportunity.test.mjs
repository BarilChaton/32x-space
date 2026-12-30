import test from 'node:test';
import assert from 'node:assert/strict';

import { StationMarket } from '../src/game/economy/stationMarket.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import {
  findInterstellarTradeOpportunity,
} from '../src/game/economy/interstellarTradeOpportunity.js';

function setup() {
  const market = new StationMarket();
  const source = market.forStation('source');
  const nearby = market.forStation('nearby');
  const faraway = market.forStation('faraway');

  // Make iron plentiful at the source and scarce at both destinations.
  source.inventory.add('iron', 100);

  for (const station of [nearby, faraway]) {
    station.inventory.slots = station.inventory.slots.map((slot) =>
      slot?.resource === 'iron' ? null : slot,
    );
  }

  const distances = {
    home: 0,
    near: 5,
    far: 20,
  };

  const universe = {
    settledSystemIds: ['home', 'near', 'far'],
    stations: [
      { id: 'source', systemId: 'home' },
      { id: 'nearby', systemId: 'near' },
      { id: 'faraway', systemId: 'far' },
      { id: 'not-created', systemId: 'near' },
    ],
    query: {
      findByIdentifier: (id) =>
        Object.hasOwn(distances, id) ? { id } : null,
      calculateInterstellarDistance: (_from, to) => distances[to],
    },
  };

  const trader = {
    credits: 250,
    inventory: new SuitInventory({ slots: 4, stackSize: 25 }),
  };

  return { universe, market, trader };
}

test('selects a profitable station within jump range', () => {
  const { universe, market, trader } = setup();
  const before = JSON.stringify(market.serialize());

  const result = findInterstellarTradeOpportunity({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 10,
  });

  assert.equal(result?.destinationSystemId, 'near');
  assert.equal(result?.destinationStationId, 'nearby');
  assert.equal(result?.goodId, 'iron');
  assert.equal(result?.distanceLy, 5);
  assert.ok(result.profit > 0);

  // Selection must not change markets or create unvisited markets.
  assert.equal(JSON.stringify(market.serialize()), before);
  assert.equal(market.stations.has('not-created'), false);
});

test('returns null when the profitable systems are out of range', () => {
  const { universe, market, trader } = setup();

  const result = findInterstellarTradeOpportunity({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 4,
  });

  assert.equal(result, null);
});

test('includes an estimated jump cost in the profit calculation', () => {
  const { universe, market, trader } = setup();

  const result = findInterstellarTradeOpportunity({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 10,
    jumpCostPerLy: 0.2,
  });

  assert.equal(result?.estimatedJumpCost, 1);
  assert.equal(result?.netProfit, result.profit - 1);
  assert.equal(trader.credits, 250);
});

test('rejects a trade when its estimated jump cost removes the profit', () => {
  const { universe, market, trader } = setup();

  const result = findInterstellarTradeOpportunity({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 10,
    jumpCostPerLy: 1,
  });

  assert.equal(result, null);
});

test('previews an unvisited station without changing saved markets', () => {
  const { universe, market, trader } = setup();

  // Remove the existing nearby station's profitable iron shortage.
  market.forStation('nearby').inventory.add('iron', 100);

  // The unvisited station would start with no iron.
  market.initialStockForStation = (stationId) =>
    stationId === 'not-created' ? { iron: 0 } : null;

  const before = JSON.stringify(market.serialize());

  const result = findInterstellarTradeOpportunity({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 10,
  });

  assert.equal(result?.destinationStationId, 'not-created');
  assert.equal(result?.goodId, 'iron');

  // A preview must not permanently create or change a market.
  assert.equal(market.stations.has('not-created'), false);
  assert.equal(JSON.stringify(market.serialize()), before);
});

test('rejects invalid negative distances without changing markets', () => {
  const { universe, market, trader } = setup();

  universe.query.calculateInterstellarDistance = () => -5;

  const before = structuredClone(market.serialize());
  const credits = trader.credits;

  const result = findInterstellarTradeOpportunity({
    universe,
    sourceStationId: 'source',
    market,
    trader,
    jumpRangeLy: 10,
    jumpCostPerLy: 1,
  });

  assert.equal(result, null);
  assert.deepEqual(market.serialize(), before);
  assert.equal(trader.credits, credits);
});