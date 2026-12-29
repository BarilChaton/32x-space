import test from 'node:test';
import assert from 'node:assert/strict';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import { MarketTrader } from '../src/game/economy/marketTrader.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';

function setup(intervalSeconds = 10) {
  const market = new StationMarket();
  const trader = new MarketTrader(market, 'starter', { intervalSeconds });
  return { market, trader, station: market.forStation('starter') };
}

test('trader buys and sells on simulation intervals using market prices and its own funds', () => {
  const { market, trader, station } = setup();
  const buyPrice = market.quote('starter', 'refined_metal').stationSellsFor;
  const playerCredits = market.playerCredits;
  trader.fixedUpdate(9);
  assert.equal(market.quote('starter', 'refined_metal').stock, 50);
  trader.fixedUpdate(1);
  assert.equal(market.quote('starter', 'refined_metal').stock, 49);
  assert.equal(trader.account.inventory.slots[0].quantity, 1);
  assert.equal(trader.account.credits, 250 - buyPrice);
  assert.equal(station.credits, 10000 + buyPrice);
  const sellPrice = market.quote('starter', 'refined_metal').stationBuysFor;
  // The sale is priced at the resulting stock level.
  const expectedSellPrice = new StationMarket().quote(
    'starter',
    'refined_metal',
  ).stationBuysFor;
  assert.ok(sellPrice >= expectedSellPrice);
  trader.fixedUpdate(10);
  assert.equal(market.quote('starter', 'refined_metal').stock, 50);
  assert.equal(trader.account.inventory.slots[0], null);
  assert.equal(trader.account.credits, 250 - buyPrice + expectedSellPrice);
  assert.equal(station.credits, 10000 + buyPrice - expectedSellPrice);
  assert.equal(market.playerCredits, playerCredits);
});

test('blocked trades leave both inventories and accounts unchanged', () => {
  const scenarios = [
    ({ station }) => {
      station.inventory.slots = station.inventory.slots.map((slot) =>
        slot?.resource === 'refined_metal' ? null : slot,
      );
    },
    ({ trader }) => {
      trader.account.credits = 0;
    },
    ({ trader }) => {
      trader.account.inventory.add('copper_ore', 100);
    },
    ({ trader }) => {
      trader.nextDirection = 'sell';
    },
    ({ trader, station }) => {
      trader.nextDirection = 'sell';
      trader.account.inventory.add('refined_metal', 1);
      station.credits = 0;
    },
    ({ trader, station }) => {
      trader.nextDirection = 'sell';
      trader.account.inventory.add('refined_metal', 1);
      station.inventory.slots = station.inventory.slots.map(() => ({
        resource: 'copper_ore',
        quantity: 25,
      }));
    },
    ({ station }) => {
      station.credits = Number.MAX_SAFE_INTEGER;
    },
    ({ trader, station }) => {
      trader.nextDirection = 'sell';
      trader.account.inventory.add('refined_metal', 1);
      trader.account.credits = Number.MAX_SAFE_INTEGER;
      station.credits = 10000;
    },
  ];
  for (const prepare of scenarios) {
    const context = setup();
    prepare(context);
    const beforeMarket = context.market.serialize();
    const beforeAccount = {
      credits: context.trader.account.credits,
      inventory: context.trader.account.inventory.serialize(),
    };
    context.trader.fixedUpdate(10);
    assert.deepEqual(context.market.serialize(), beforeMarket);
    assert.deepEqual(
      {
        credits: context.trader.account.credits,
        inventory: context.trader.account.inventory.serialize(),
      },
      beforeAccount,
    );
    assert.equal(context.trader.elapsedSeconds, 0);
  }
});

test('fractional steps and multiple intervals execute each scheduled attempt', () => {
  const { market, trader } = setup(10);
  for (let index = 0; index < 600; index += 1) trader.fixedUpdate(1 / 60);
  assert.equal(market.quote('starter', 'refined_metal').stock, 49);
  assert.equal(trader.nextDirection, 'sell');
  trader.fixedUpdate(20);
  assert.equal(market.quote('starter', 'refined_metal').stock, 49);
  assert.equal(trader.nextDirection, 'sell');
  assert.ok(trader.elapsedSeconds < 1e-9);
});

test('player and trader transactions share multi-unit pricing and reject partial trades', () => {
  const playerMarket = new StationMarket();
  const traderMarket = new StationMarket();
  const cargo = new SuitInventory();
  const account = {
    credits: playerMarket.playerCredits,
    inventory: new SuitInventory(),
  };
  const playerResult = playerMarket.trade(
    'starter',
    cargo,
    'refined_metal',
    3,
    'buy',
  );
  const traderResult = traderMarket.tradeForAccount(
    'starter',
    account,
    'refined_metal',
    3,
    'buy',
  );
  assert.deepEqual(traderResult, playerResult);
  assert.equal(account.credits, playerMarket.playerCredits);
  assert.deepEqual(account.inventory.serialize(), cargo.serialize());
  assert.deepEqual(
    traderMarket.forStation('starter').inventory.serialize(),
    playerMarket.forStation('starter').inventory.serialize(),
  );
  const before = traderMarket.serialize();
  const beforeAccount = {
    credits: account.credits,
    inventory: account.inventory.serialize(),
  };
  assert.equal(
    traderMarket.tradeForAccount('starter', account, 'refined_metal', 48, 'buy')
      .success,
    false,
  );
  assert.deepEqual(traderMarket.serialize(), before);
  assert.deepEqual(
    { credits: account.credits, inventory: account.inventory.serialize() },
    beforeAccount,
  );
});

test('saved trader restores its account, timer and next action without offline progress', () => {
  const source = setup();
  source.trader.fixedUpdate(14);
  const marketSave = JSON.parse(JSON.stringify(source.market.serialize()));
  const traderSave = JSON.parse(JSON.stringify(source.trader.serialize()));
  const restored = setup(20);
  restored.market.restore(marketSave);
  restored.trader.restore(traderSave);
  assert.deepEqual(restored.trader.serialize(), traderSave);
  restored.trader.fixedUpdate(5);
  assert.deepEqual(restored.trader.serialize(), {
    ...traderSave,
    elapsedSeconds: 9,
  });
  restored.trader.fixedUpdate(1);
  source.trader.fixedUpdate(6);
  assert.deepEqual(restored.trader.serialize(), source.trader.serialize());
  assert.deepEqual(restored.market.serialize(), source.market.serialize());
  restored.trader.restore(null);
  assert.equal(restored.trader.intervalSeconds, 20);
  assert.equal(restored.trader.account.credits, 250);
  assert.equal(restored.trader.elapsedSeconds, 0);
});

test('invalid saved trader state is rejected without changing its account or timer', () => {
  const { trader } = setup();
  trader.fixedUpdate(12);
  const before = trader.serialize();
  for (const invalid of [
    { ...before, elapsedSeconds: 10 },
    { ...before, credits: -1 },
    { ...before, nextDirection: 'invalid' },
    { ...before, inventory: null },
    { ...before, inventory: { ...before.inventory, slots: [] } },
  ]) {
    assert.throws(() => trader.restore(invalid), TypeError);
    assert.deepEqual(trader.serialize(), before);
  }
  assert.throws(() => trader.fixedUpdate(-1), TypeError);
});
