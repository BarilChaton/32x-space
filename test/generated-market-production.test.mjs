import assert from 'node:assert/strict';
import test from 'node:test';
import { GeneratedMarketProduction } from '../src/game/economy/generatedMarketProduction.js';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import { MarketTrader } from '../src/game/economy/marketTrader.js';

const stations = [
  { id: 'mining', role: 'mining' },
  { id: 'refinery', role: 'refinery' },
  { id: 'industrial', role: 'industrial' },
  { id: 'home', role: 'industrial' },
];

const count = (inventory, resource) => inventory.slots.reduce(
  (total, slot) => total + (slot?.resource === resource ? slot.quantity : 0), 0,
);

function setup() {
  const market = new StationMarket({ initialStockForStation: () => ({}) });
  const production = new GeneratedMarketProduction(market, stations, 'home');
  return { market, production };
}

test('all supported station roles use existing industrial recipes in round-robin order', () => {
  const { production } = setup();
  for (const id of ['mining', 'refinery', 'industrial']) {
    assert.ok(production.forStation(id));
  }
  assert.equal(production.forStation('home'), null);
  const worker = production.forStation('mining');
  const inventory = worker.inventory;
  inventory.add('iron', 200);
  inventory.add('copper_ore', 200);

  production.fixedUpdate(1);
  assert.equal(worker.workers[0].facility.recipeId, 'industrial_refined_metal');
  production.fixedUpdate(59);
  assert.equal(count(inventory, 'iron'), 100);
  assert.equal(count(inventory, 'hull_components'), 5);
  production.fixedUpdate(1);
  assert.equal(worker.workers[0].facility.recipeId, 'industrial_refined_copper');
  production.fixedUpdate(59);
  assert.equal(count(inventory, 'copper_ore'), 100);
  assert.equal(count(inventory, 'hull_components'), 10);
  inventory.add('refined_metal', 10);
  production.fixedUpdate(1);
  assert.equal(worker.workers[1].facility.recipeId, 'industrial_electronics');
  production.fixedUpdate(44);
  assert.equal(count(inventory, 'electronics'), 5);
});

test('missing inputs and insufficient output space leave market stock unchanged', () => {
  const { market, production } = setup();
  const worker = production.forStation('refinery');
  worker.inventory.add('refined_metal', 25);
  worker.inventory.add('stone', 63 * 25);
  const before = market.serialize();
  production.fixedUpdate(60);
  assert.deepEqual(market.serialize(), before);
  assert.ok(worker.workers.every(({ facility }) => !facility.isRunning));
  assert.ok(worker.needs().some((need) =>
    need.recipeId === 'industrial_refined_metal' &&
    need.goodId === 'iron' && need.missing === 100,
  ));
  assert.ok(!worker.needs().some((need) => need.recipeId === 'industrial_hull_components'));
});

test('a started batch waits atomically when output space disappears', () => {
  const { market, production } = setup();
  const worker = production.forStation('industrial');
  worker.inventory.add('refined_metal', 25);
  production.fixedUpdate(1);
  assert.equal(worker.workers[1].facility.recipeId, 'industrial_hull_components');
  worker.inventory.add('stone', 63 * 25);
  const before = market.serialize();
  production.fixedUpdate(45);
  assert.deepEqual(market.serialize(), before);
  assert.equal(worker.workers[1].facility.remainingSeconds, 0);
  worker.inventory.slots[1] = null;
  production.fixedUpdate(1);
  assert.equal(count(worker.inventory, 'refined_metal'), 5);
  assert.equal(count(worker.inventory, 'hull_components'), 5);
  assert.equal(worker.workers[1].facility.isRunning, false);
});

test('production and an existing trader resume deterministically against restored markets', () => {
  const source = setup();
  const inventory = source.production.forStation('refinery').inventory;
  inventory.add('iron', 100);
  inventory.add('copper_ore', 100);
  inventory.add('refined_metal', 30);
  inventory.add('refined_copper', 20);
  const trader = new MarketTrader(source.market, 'refinery', { intervalSeconds: 10 });
  source.production.fixedUpdate(10);
  trader.fixedUpdate(10);
  const credits = source.market.playerCredits +
    source.market.forStation('refinery').credits + trader.account.credits;
  const savedMarket = structuredClone(source.market.serialize());
  const savedProduction = structuredClone(source.production.serialize());
  const savedTrader = structuredClone(trader.serialize());

  const market = new StationMarket({ initialStockForStation: () => ({}) });
  market.restore(savedMarket);
  const production = new GeneratedMarketProduction(market, stations, 'home', savedProduction);
  const restoredTrader = new MarketTrader(market, 'refinery', { intervalSeconds: 10 });
  restoredTrader.restore(savedTrader);
  assert.deepEqual(market.serialize(), savedMarket);
  assert.deepEqual(production.serialize(), savedProduction);
  assert.deepEqual(restoredTrader.serialize(), savedTrader);

  source.production.fixedUpdate(50);
  trader.fixedUpdate(10);
  production.fixedUpdate(50);
  restoredTrader.fixedUpdate(10);
  assert.deepEqual(market.serialize(), source.market.serialize());
  assert.deepEqual(production.serialize(), source.production.serialize());
  assert.deepEqual(restoredTrader.serialize(), trader.serialize());
  assert.equal(market.playerCredits + market.forStation('refinery').credits +
    restoredTrader.account.credits, credits);
});

test('saved scheduler progress is preserved and incomplete production saves are rejected', () => {
  const source = setup();
  source.production.fixedUpdate(0.5);
  const saved = structuredClone(source.production.serialize());
  const market = new StationMarket({ initialStockForStation: () => ({}) });
  market.restore(source.market.serialize());
  const restored = new GeneratedMarketProduction(market, stations, 'home', saved);
  source.production.fixedUpdate(0.5);
  restored.fixedUpdate(0.5);
  assert.deepEqual(restored.serialize(), source.production.serialize());

  const missing = structuredClone(saved);
  missing.stations.pop();
  assert.throws(() => new GeneratedMarketProduction(market, stations, 'home', missing), TypeError);
  market.stations.delete('mining');
  assert.throws(() => new GeneratedMarketProduction(market, stations, 'home', saved), TypeError);
});
