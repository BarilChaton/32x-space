import test from 'node:test';
import assert from 'node:assert/strict';

import { MarketConsumption } from '../src/game/economy/marketConsumption.js';
import { StationMarket } from '../src/game/economy/stationMarket.js';

function setup() {
  const market = new StationMarket();
  const consumption = new MarketConsumption(market, 'starter');
  return {
    market,
    consumption,
    inventory: market.forStation('starter').inventory,
  };
}

test('consumption follows simulation intervals and changes market prices without moving credits', () => {
  const { market, consumption } = setup();
  const before = market.quote('starter', 'electronics');
  const playerCredits = market.playerCredits;
  const stationCredits = market.forStation('starter').credits;

  consumption.fixedUpdate(299);
  assert.equal(market.quote('starter', 'electronics').stock, 10);
  assert.equal(market.quote('starter', 'hull_components').stock, 10);
  consumption.fixedUpdate(1);
  assert.equal(market.quote('starter', 'electronics').stock, 9);
  assert.ok(
    market.quote('starter', 'electronics').stationSellsFor >
      before.stationSellsFor,
  );
  consumption.fixedUpdate(300);
  assert.equal(market.quote('starter', 'electronics').stock, 8);
  assert.equal(market.quote('starter', 'hull_components').stock, 9);
  consumption.fixedUpdate(1200);
  assert.equal(market.quote('starter', 'electronics').stock, 4);
  assert.equal(market.quote('starter', 'hull_components').stock, 7);
  assert.equal(market.playerCredits, playerCredits);
  assert.equal(market.forStation('starter').credits, stationCredits);
});

test('fractional fixed steps reach both interval boundaries', () => {
  const { market, consumption } = setup();
  for (let i = 0; i < 36000; i += 1) consumption.fixedUpdate(1 / 60);
  assert.equal(market.quote('starter', 'electronics').stock, 8);
  assert.equal(market.quote('starter', 'hull_components').stock, 9);
});

test('unavailable stock is skipped without a backlog, including across stacks', () => {
  const { market, consumption, inventory } = setup();
  inventory.slots = inventory.slots.map((slot) =>
    slot?.resource === 'electronics' ? null : slot,
  );
  inventory.add('electronics', 30);
  consumption.fixedUpdate(9600);
  assert.equal(market.quote('starter', 'electronics').stock, 0);
  assert.equal(market.quote('starter', 'hull_components').stock, 0);
  inventory.add('electronics', 2);
  inventory.add('hull_components', 2);
  consumption.fixedUpdate(299);
  assert.equal(market.quote('starter', 'electronics').stock, 2);
  assert.equal(market.quote('starter', 'hull_components').stock, 2);
  consumption.fixedUpdate(1);
  assert.equal(market.quote('starter', 'electronics').stock, 1);
  assert.equal(market.quote('starter', 'hull_components').stock, 2);
  consumption.fixedUpdate(300);
  assert.equal(market.quote('starter', 'electronics').stock, 0);
  assert.equal(market.quote('starter', 'hull_components').stock, 1);
});

test('invalid saved timers are rejected without changing existing timers', () => {
  const { consumption } = setup();
  consumption.fixedUpdate(25);
  const before = consumption.serialize();
  for (const invalid of [-1, 600, NaN, null]) {
    assert.throws(
      () =>
        consumption.restore({
          version: 1,
          elapsedSeconds: { electronics: 10, hull_components: invalid },
        }),
      TypeError,
    );
    assert.deepEqual(consumption.serialize(), before);
  }
  assert.throws(() => consumption.fixedUpdate(-1), TypeError);
});
