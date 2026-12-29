import test from 'node:test';
import assert from 'node:assert/strict';

import { StationMarket } from '../src/game/economy/stationMarket.js';
import { findTradeOpportunity } from '../src/game/economy/tradeOpportunity.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';

function setup() {
  const market = new StationMarket();
  const source = market.forStation('source');
  const destination = market.forStation('destination');

  // Increase iron supply at the source and remove it from the destination.
  source.inventory.add('iron', 100);
  destination.inventory.slots = destination.inventory.slots.map((slot) =>
    slot?.resource === 'iron' ? null : slot,
  );

  const trader = {
    credits: 250,
    inventory: new SuitInventory({ slots: 4, stackSize: 25 }),
  };

  return { source, destination, trader };
}

test('selects a profitable good without moving goods or credits', () => {
  const { source, destination, trader } = setup();

  const before = JSON.stringify({
    source: source.inventory.serialize(),
    destination: destination.inventory.serialize(),
    trader: trader.inventory.serialize(),
    credits: trader.credits,
  });

  const opportunity = findTradeOpportunity(source, destination, trader);

  assert.equal(opportunity?.goodId, 'iron');
  assert.ok(opportunity.profit > 0);

  const after = JSON.stringify({
    source: source.inventory.serialize(),
    destination: destination.inventory.serialize(),
    trader: trader.inventory.serialize(),
    credits: trader.credits,
  });

  assert.equal(after, before);
});

test('does not select a trade the trader cannot afford', () => {
  const { source, destination, trader } = setup();
  trader.credits = 0;

  assert.equal(findTradeOpportunity(source, destination, trader), null);
});

test('does not select a trade the destination cannot pay for', () => {
  const { source, destination, trader } = setup();
  destination.credits = 0;

  assert.equal(findTradeOpportunity(source, destination, trader), null);
});