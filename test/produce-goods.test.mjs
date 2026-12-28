import test from 'node:test';
import assert from 'node:assert/strict';

import { SuitInventory } from '../src/game/resources/suitInventory.js';
import { produceGoods } from '../src/game/resources/produceGoods.js';
import { FACILITY_TYPES } from '../src/game/resources/productionRecipes.js';

function count(inventory, goodId) {
  return inventory.slots.reduce(
    (total, slot) =>
      total + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );
}

test('produces a personal batch and preserves mined-rock records', () => {
  const inventory = new SuitInventory({ slots: 2 });

  inventory.add('iron', 2);
  inventory.depletedRocks.add('example-rock');

  const result = produceGoods({
    inventory,
    recipeId: 'personal_refined_metal',
    facility: FACILITY_TYPES.PERSONAL_WORKSTATION,
  });

  assert.equal(result.success, true);
  assert.equal(count(inventory, 'iron'), 0);
  assert.equal(count(inventory, 'refined_metal'), 1);
  assert.equal(inventory.isRockDepleted('example-rock'), true);
});

test('missing inputs leave the inventory unchanged', () => {
  const inventory = new SuitInventory({ slots: 2 });

  inventory.add('iron', 1);

  const before = inventory.serialize();

  const result = produceGoods({
    inventory,
    recipeId: 'personal_refined_metal',
    facility: FACILITY_TYPES.PERSONAL_WORKSTATION,
  });

  assert.equal(result.success, false);
  assert.equal(result.reason, 'missing-input');
  assert.deepEqual(inventory.serialize(), before);
});

test('insufficient output space leaves the inventory unchanged', () => {
  const inventory = new SuitInventory({ slots: 1 });

  // Consuming two units leaves iron in the only slot, so there is
  // nowhere to put the refined metal.
  inventory.add('iron', 25);

  const before = inventory.serialize();

  const result = produceGoods({
    inventory,
    recipeId: 'personal_refined_metal',
    facility: FACILITY_TYPES.PERSONAL_WORKSTATION,
  });

  assert.equal(result.success, false);
  assert.equal(result.reason, 'insufficient-output-space');
  assert.deepEqual(inventory.serialize(), before);
});

test('production requires the correct facility', () => {
  const inventory = new SuitInventory({ slots: 2 });

  inventory.add('iron', 2);

  const before = inventory.serialize();

  const result = produceGoods({
    inventory,
    recipeId: 'personal_refined_metal',
    facility: FACILITY_TYPES.REFINERY,
  });

  assert.equal(result.success, false);
  assert.equal(result.reason, 'wrong-facility');
  assert.deepEqual(inventory.serialize(), before);
});

test('industrial production consumes and produces a full batch', () => {
  const inventory = new SuitInventory({ slots: 6 });

  inventory.add('iron', 100);

  const result = produceGoods({
    inventory,
    recipeId: 'industrial_refined_metal',
    facility: FACILITY_TYPES.REFINERY,
  });

  assert.equal(result.success, true);
  assert.equal(count(inventory, 'iron'), 0);
  assert.equal(count(inventory, 'refined_metal'), 50);
});

test('unknown recipes leave the inventory unchanged', () => {
  const inventory = new SuitInventory({ slots: 2 });

  inventory.add('iron', 2);

  const before = inventory.serialize();

  const result = produceGoods({
    inventory,
    recipeId: 'not_a_recipe',
    facility: FACILITY_TYPES.PERSONAL_WORKSTATION,
  });

  assert.equal(result.success, false);
  assert.equal(result.reason, 'unknown-recipe');
  assert.deepEqual(inventory.serialize(), before);
});