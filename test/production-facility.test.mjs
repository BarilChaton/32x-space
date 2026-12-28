import test from 'node:test';
import assert from 'node:assert/strict';

import { World } from '../src/engine/ecs/world.js';
import { ProductionFacility } from '../src/game/economy/productionFacility.js';
import { StationStorage } from '../src/game/stations/stationStorage.js';
import { FACILITY_TYPES } from '../src/game/resources/productionRecipes.js';

function count(inventory, goodId) {
  return inventory.slots.reduce(
    (total, slot) =>
      total + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );
}

function createRefinery() {
  return new ProductionFacility({
    id: 'test-refinery',
    type: FACILITY_TYPES.REFINERY,
  });
}

test('a refinery produces a batch only after its timer completes', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 100);

  assert.equal(
    facility.start('industrial_refined_metal').success,
    true,
  );

  const halfway = facility.update(30);

  assert.equal(halfway.status, 'running');
  assert.equal(halfway.remainingSeconds, 30);
  assert.equal(count(facility.storage, 'iron'), 100);
  assert.equal(count(facility.storage, 'refined_metal'), 0);

  const completed = facility.update(30);

  assert.equal(completed.status, 'completed');
  assert.equal(count(facility.storage, 'iron'), 0);
  assert.equal(count(facility.storage, 'refined_metal'), 50);
  assert.equal(facility.isRunning, false);
});

test('a refinery cannot start without the required inputs', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 20);

  const before = facility.storage.serialize();

  const result = facility.start('industrial_refined_metal');

  assert.equal(result.success, false);
  assert.equal(result.reason, 'missing-input');
  assert.deepEqual(facility.storage.serialize(), before);
  assert.equal(facility.isRunning, false);
});

test('a facility cannot run a recipe for a different facility', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 2);

  const result = facility.start('personal_refined_metal');

  assert.equal(result.success, false);
  assert.equal(result.reason, 'wrong-facility');
});

test('a job waits if its inputs are removed before completion', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 100);

  assert.equal(
    facility.start('industrial_refined_metal').success,
    true,
  );

  // Simulate cargo being removed while the job is running.
  facility.storage.slots = facility.storage.slots.map(() => null);

  const blocked = facility.update(60);

  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.reason, 'missing-input');
  assert.equal(facility.isRunning, true);
  assert.equal(count(facility.storage, 'refined_metal'), 0);

  // A delivery lets the waiting job complete.
  facility.storage.add('iron', 100);

  const completed = facility.update(0);

  assert.equal(completed.status, 'completed');
  assert.equal(count(facility.storage, 'refined_metal'), 50);
});

test('a job survives serialization and resumes with its remaining time', () => {
  const original = createRefinery();

  original.storage.add('iron', 100);
  original.start('industrial_refined_metal');
  original.update(20);

  const saved = original.serialize();
  const restored = ProductionFacility.fromSave(saved);

  assert.equal(restored.remainingSeconds, 40);
  assert.equal(count(restored.storage, 'iron'), 100);

  const completed = restored.update(40);

  assert.equal(completed.status, 'completed');
  assert.equal(count(restored.storage, 'refined_metal'), 50);
});

test('a cancelled job does not consume its inputs', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 100);
  facility.start('industrial_refined_metal');
  facility.update(20);

  assert.equal(facility.cancel(), true);
  assert.equal(facility.isRunning, false);
  assert.equal(count(facility.storage, 'iron'), 100);
  assert.equal(count(facility.storage, 'refined_metal'), 0);
});

test('a station refinery uses station storage and advances on fixed simulation time', () => {
  const stationStorage = new StationStorage();
  const inventory = stationStorage.forStation('starter-station:test');
  const facility = new ProductionFacility({
    id: 'starter-station:test:refinery',
    type: FACILITY_TYPES.REFINERY,
    inventory,
  });
  inventory.add('iron', 100);
  stationStorage.restore(stationStorage.serialize());
  const restoredInventory = stationStorage.forStation('starter-station:test');
  facility.setInventory(restoredInventory);

  const world = new World();
  world.addSystem(facility);

  assert.equal(facility.start('industrial_refined_metal').success, true);

  world.fixedUpdate(59);
  assert.strictEqual(facility.storage, restoredInventory);
  assert.equal(count(restoredInventory, 'iron'), 100);
  assert.equal(count(restoredInventory, 'refined_metal'), 0);

  world.fixedUpdate(1);
  assert.equal(count(restoredInventory, 'iron'), 0);
  assert.equal(count(restoredInventory, 'refined_metal'), 50);
  assert.equal(facility.isRunning, false);
  world.dispose();
});

test('a station refinery with missing inputs leaves station storage unchanged', () => {
  const stationStorage = new StationStorage();
  const inventory = stationStorage.forStation('starter-station:test');
  const facility = new ProductionFacility({
    id: 'starter-station:test:refinery',
    type: FACILITY_TYPES.REFINERY,
    inventory,
  });

  const before = inventory.serialize();
  const result = facility.start('industrial_refined_metal');

  assert.equal(result.success, false);
  assert.equal(result.reason, 'missing-input');
  assert.deepEqual(inventory.serialize(), before);
  assert.equal(facility.isRunning, false);
});
