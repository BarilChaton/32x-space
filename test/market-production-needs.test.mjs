import assert from 'node:assert/strict';
import test from 'node:test';
import { MarketProduction } from '../src/game/economy/marketProduction.js';
import { StationMarket } from '../src/game/economy/stationMarket.js';

const emptyMarket = () =>
  new StationMarket({ initialStockForStation: () => ({}) });

test('needs describe missing inputs for actual production batches', () => {
  const market = emptyMarket();
  const production = new MarketProduction(market, 'station');
  production.inventory.add('iron', 40);

  assert.deepEqual(
    production.needs().find((need) => need.recipeId === 'industrial_refined_metal'),
    {
      recipeId: 'industrial_refined_metal',
      goodId: 'iron',
      required: 100,
      available: 40,
      missing: 60,
    },
  );
  production.inventory.add('iron', 60);
  assert.equal(
    production.needs().some((need) => need.recipeId === 'industrial_refined_metal'),
    false,
  );
});

test('active jobs report their own missing inputs after save and restore', () => {
  const market = emptyMarket();
  const production = new MarketProduction(market, 'station');
  production.inventory.add('iron', 100);
  production.fixedUpdate(20);
  production.inventory.slots = production.inventory.slots.map(() => null);
  const restoredMarket = emptyMarket();
  restoredMarket.restore(market.serialize());
  const restored = new MarketProduction(restoredMarket, 'station');
  restored.restore(production.serialize());
  assert.deepEqual(restored.needs(), production.needs());
  assert.equal(restored.needs().find(
    (need) => need.recipeId === 'industrial_refined_metal',
  ).missing, 100);
});

test('an unfinished batch waits when its input is removed', () => {
  const market = emptyMarket();
  const production = new MarketProduction(market, 'station');
  production.inventory.add('iron', 100);
  production.fixedUpdate(1);
  production.inventory.slots = production.inventory.slots.map(() => null);
  production.fixedUpdate(60);

  assert.equal(production.workers[0].facility.remainingSeconds, 0);
  assert.equal(production.needs().find(
    (need) => need.recipeId === 'industrial_refined_metal',
  ).missing, 100);
  assert.equal(production.inventory.slots.filter(Boolean).length, 0);
  production.inventory.add('iron', 100);
  production.fixedUpdate(1);
  assert.equal(production.workers[0].facility.isRunning, false);
});
