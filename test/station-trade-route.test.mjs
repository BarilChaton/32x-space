import test from 'node:test';
import assert from 'node:assert/strict';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import {
  selectStationTradeRoute,
  StationTradeRoute,
} from '../src/game/economy/stationTradeRoute.js';

const route = {
  systemId: 'settled',
  sourceStationId: 'source',
  destinationStationId: 'destination',
};

function setup(options = { travelSeconds: 20, intervalSeconds: 10 }) {
  const market = new StationMarket();
  const trader = new StationTradeRoute(market, route, options);
  return {
    market,
    trader,
    source: market.forStation('source'),
    destination: market.forStation('destination'),
  };
}

function count(inventory, goodId = 'refined_metal') {
  return inventory.slots.reduce(
    (total, slot) => total + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );
}

function totals({ market, trader }) {
  const accounts = [...market.stations.values(), trader.account];
  const goods = {};
  for (const { inventory } of accounts) {
    for (const slot of inventory.slots) {
      if (slot)
        goods[slot.resource] = (goods[slot.resource] ?? 0) + slot.quantity;
    }
  }
  return {
    credits: accounts.reduce((total, account) => total + account.credits, 0),
    playerCredits: market.playerCredits,
    goods,
  };
}

function economicState({ market, trader }) {
  return {
    market: market.serialize(),
    credits: trader.account.credits,
    inventory: trader.account.inventory.serialize(),
  };
}

test('one route chooses distinct stations in a settled system and prefers non-starter markets', () => {
  const universe = {
    settledSystemIds: ['single', 'settled'],
    stations: [
      { id: 'outside-a', systemId: 'unsettled' },
      { id: 'outside-b', systemId: 'unsettled' },
      { id: 'starter', systemId: 'single' },
      { id: 'source', systemId: 'settled' },
      { id: 'destination', systemId: 'settled' },
    ],
  };
  assert.deepEqual(selectStationTradeRoute(universe, 'starter'), route);
  universe.settledSystemIds = ['single'];
  assert.equal(selectStationTradeRoute(universe, 'starter'), null);
  universe.stations.push({ id: 'partner', systemId: 'single' });
  assert.deepEqual(selectStationTradeRoute(universe, 'starter'), {
    systemId: 'single',
    sourceStationId: 'starter',
    destinationStationId: 'partner',
  });
});

test('full round trip uses market pricing, finite cargo and conserved station/trader accounts', () => {
  const context = setup();
  const { market, trader, source, destination } = context;
  const before = totals(context);
  const buyPrice = market.quote('source', 'refined_metal').stationSellsFor;
  // Quote the atomic sale at the resulting destination stock.
  const { market: pricingMarket, trader: pricingTrader } = setup();
  pricingTrader.account.inventory.add('refined_metal', 1);
  const sale = pricingMarket.tradeForAccount(
    'destination',
    pricingTrader.account,
    'refined_metal',
    1,
    'sell',
  );
  assert.equal(sale.success, true);

  trader.fixedUpdate(9);
  assert.equal(count(source.inventory), 50);
  trader.fixedUpdate(1);
  assert.equal(trader.phase, 'outbound');
  assert.equal(count(source.inventory), 49);
  assert.equal(count(trader.account.inventory), 1);
  assert.equal(trader.account.credits, 250 - buyPrice);
  assert.equal(source.credits, 10000 + buyPrice);
  assert.deepEqual(totals(context), before);
  trader.fixedUpdate(19);
  assert.equal(count(destination.inventory), 50);
  assert.equal(trader.elapsedSeconds, 19);
  trader.fixedUpdate(1);
  assert.equal(trader.phase, 'returning');
  assert.equal(count(destination.inventory), 51);
  assert.equal(count(trader.account.inventory), 0);
  assert.equal(destination.credits, 10000 - sale.total);
  assert.equal(trader.account.credits, 250 - buyPrice + sale.total);
  assert.deepEqual(totals(context), before);
  trader.fixedUpdate(20);
  assert.equal(trader.phase, 'buying');
  assert.equal(count(source.inventory), 49);
  trader.fixedUpdate(10);
  assert.equal(trader.phase, 'outbound');
  assert.equal(count(source.inventory), 48);
  assert.deepEqual(totals(context), before);
});

test('blocked purchases retry without moving goods, credits or departing', () => {
  const scenarios = [
    ({ source }) => {
      source.inventory.slots = source.inventory.slots.map((slot) =>
        slot?.resource === 'refined_metal' ? null : slot,
      );
    },
    ({ trader }) => {
      trader.account.credits = 0;
    },
    ({ trader }) => {
      trader.account.inventory.add('copper_ore', 100);
    },
    ({ source }) => {
      source.credits = Number.MAX_SAFE_INTEGER;
    },
  ];
  for (const prepare of scenarios) {
    const context = setup();
    prepare(context);
    const before = economicState(context);
    context.trader.fixedUpdate(30);
    assert.equal(context.trader.phase, 'buying');
    assert.equal(context.trader.lastTradeResult.success, false);
    assert.deepEqual(economicState(context), before);
  }
  const context = setup();
  context.trader.account.credits = 0;
  context.trader.fixedUpdate(10);
  context.trader.account.credits = 250;
  context.trader.fixedUpdate(10);
  assert.equal(context.trader.phase, 'outbound');
});

test('blocked destination sales retain cargo and retry until the atomic sale succeeds', () => {
  for (const prepare of [
    ({ destination }) => {
      destination.credits = 0;
    },
    ({ destination }) => {
      destination.inventory.slots = destination.inventory.slots.map(() => ({
        resource: 'copper_ore',
        quantity: 25,
      }));
    },
    ({ trader }) => {
      trader.account.credits = Number.MAX_SAFE_INTEGER;
    },
  ]) {
    const context = setup();
    const { trader } = context;
    trader.fixedUpdate(10);
    prepare(context);
    const before = economicState(context);
    trader.fixedUpdate(20);
    assert.equal(trader.phase, 'selling');
    assert.equal(trader.lastTradeResult.success, false);
    assert.deepEqual(economicState(context), before);
    trader.fixedUpdate(30);
    assert.equal(trader.phase, 'selling');
    assert.deepEqual(economicState(context), before);
  }
  const context = setup();
  context.trader.fixedUpdate(10);
  const destinationCredits = context.destination.credits;
  context.destination.credits = 0;
  context.trader.fixedUpdate(20);
  context.destination.credits = destinationCredits;
  const before = totals(context);
  context.trader.fixedUpdate(10);
  assert.equal(context.trader.phase, 'returning');
  assert.equal(count(context.trader.account.inventory), 0);
  assert.deepEqual(totals(context), before);
});

test('fractional fixed steps and a batched delta produce the same route and economic state', () => {
  const batched = setup();
  const stepped = setup();
  batched.trader.fixedUpdate(180);
  for (let index = 0; index < 180 * 60; index += 1) {
    stepped.trader.fixedUpdate(1 / 60);
  }
  assert.ok(
    Math.abs(stepped.trader.elapsedSeconds - batched.trader.elapsedSeconds) <
      1e-9,
  );
  assert.deepEqual(
    { ...stepped.trader.serialize(), elapsedSeconds: 0 },
    { ...batched.trader.serialize(), elapsedSeconds: 0 },
  );
  assert.deepEqual(stepped.market.serialize(), batched.market.serialize());
});

test('travel and blocked-sale saves resume exactly, preserving configuration without offline progress', () => {
  for (const seconds of [17, 37, 77]) {
    const original = setup();
    if (seconds === 77) original.destination.credits = 0;
    original.trader.fixedUpdate(seconds);
    const saved = JSON.parse(
      JSON.stringify({
        market: original.market.serialize(),
        trader: original.trader.serialize(),
      }),
    );
    const restored = setup({ travelSeconds: 100, intervalSeconds: 50 });
    restored.market.restore(saved.market);
    restored.trader.restore(saved.trader);
    assert.deepEqual(restored.trader.serialize(), saved.trader);
    assert.deepEqual(restored.market.serialize(), saved.market);
    const before = totals(restored);
    for (const delta of [1, 7, 42, 3]) {
      original.trader.fixedUpdate(delta);
      restored.trader.fixedUpdate(delta);
      assert.deepEqual(
        restored.trader.serialize(),
        original.trader.serialize(),
      );
      assert.deepEqual(
        restored.market.serialize(),
        original.market.serialize(),
      );
      assert.deepEqual(totals(restored), before);
    }
    restored.trader.restore(null);
    assert.equal(restored.trader.phase, 'buying');
    assert.equal(restored.trader.travelSeconds, 100);
    assert.equal(restored.trader.account.credits, 250);
  }
});

test('malformed saves and deltas fail without replacing live trader state', () => {
  const { trader } = setup();
  trader.fixedUpdate(17);
  const before = trader.serialize();
  for (const invalid of [
    { ...before, version: 2 },
    { ...before, route: { ...route, systemId: 'elsewhere' } },
    { ...before, route: { ...route, destinationStationId: 'source' } },
    { ...before, credits: -1 },
    { ...before, travelSeconds: 0 },
    { ...before, intervalSeconds: NaN },
    { ...before, phase: 'teleporting' },
    { ...before, elapsedSeconds: 20 },
    { ...before, elapsedSeconds: -1 },
    { ...before, inventory: null },
    { ...before, inventory: { ...before.inventory, slots: [] } },
    { ...before, phase: 'returning' },
  ]) {
    assert.throws(() => trader.restore(invalid), TypeError);
    assert.deepEqual(trader.serialize(), before);
  }
  for (const delta of [-1, Infinity, NaN, Number.MAX_VALUE]) {
    assert.throws(() => trader.fixedUpdate(delta), TypeError);
    assert.deepEqual(trader.serialize(), before);
  }
});
