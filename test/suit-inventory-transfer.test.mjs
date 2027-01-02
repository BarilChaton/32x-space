import assert from 'node:assert/strict';
import test from 'node:test';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import { StationStorage } from '../src/game/stations/stationStorage.js';

test('selected transfers work both ways and respect destination stack limits', () => {
  const source = new SuitInventory({ slots: 2, stackSize: 25 });
  const destination = new SuitInventory({ slots: 3, stackSize: 5 });
  source.add('iron', 9);
  destination.add('iron', 4);
  destination.add('stone', 5);

  assert.deepEqual(source.transferSlotTo(destination, 0, 6), {
    success: true, resource: 'iron', quantity: 6,
  });
  assert.deepEqual(source.slots, [{ resource: 'iron', quantity: 3 }, null]);
  assert.deepEqual(destination.slots, [
    { resource: 'iron', quantity: 5 },
    { resource: 'stone', quantity: 5 },
    { resource: 'iron', quantity: 5 },
  ]);
  assert.equal(destination.transferSlotTo(source, 0, 5).success, true);
  assert.equal(source.slots[0].quantity, 8);
  assert.equal(destination.slots[0], null);
});

test('invalid quantities, missing goods and capacity failures leave both sides unchanged', () => {
  const source = new SuitInventory({ slots: 2, stackSize: 25 });
  const destination = new SuitInventory({ slots: 1, stackSize: 5 });
  source.add('iron', 10);
  destination.add('stone', 5);
  const beforeSource = source.serialize();
  const beforeDestination = destination.serialize();

  for (const quantity of [0, -1, 1.5, Number.NaN]) {
    assert.equal(source.transferSlotTo(destination, 0, quantity).reason, 'invalid-quantity');
  }
  assert.equal(source.transferSlotTo(destination, 1, 1).reason, 'invalid-source');
  assert.equal(source.transferSlotTo(destination, 0, 11).reason, 'insufficient-goods');
  assert.equal(source.transferSlotTo(destination, 0, 1).reason, 'insufficient-space');
  assert.throws(() => source.transferSlotTo(source, 0, 1), /destination/i);
  assert.deepEqual(source.serialize(), beforeSource);
  assert.deepEqual(destination.serialize(), beforeDestination);
});

test('a partially fitting transfer is rejected without changing either inventory', () => {
  const source = new SuitInventory({ slots: 1 });
  const destination = new SuitInventory({ slots: 1, stackSize: 5 });
  source.add('iron', 10);
  destination.add('iron', 2);
  const beforeSource = source.serialize();
  const beforeDestination = destination.serialize();
  assert.equal(source.transferSlotTo(destination, 0, 4).reason, 'insufficient-space');
  assert.deepEqual(source.serialize(), beforeSource);
  assert.deepEqual(destination.serialize(), beforeDestination);
});

test('unsupported metadata is never lost or merged with an incompatible stack', () => {
  const source = new SuitInventory({ slots: 1 });
  const destination = new SuitInventory({ slots: 2 });
  source.slots[0] = { resource: 'iron', quantity: 3, metadata: { grade: 'A' } };
  const before = structuredClone(source.slots);
  assert.equal(source.transferSlotTo(destination, 0, 1).reason, 'unsupported-metadata');
  assert.throws(() => source.transferAllTo(destination), /metadata/);
  assert.deepEqual(source.slots, before);
  assert.deepEqual(destination.slots, [null, null]);

  source.slots[0] = { resource: 'iron', quantity: 3 };
  destination.slots[0] = { resource: 'iron', quantity: 2, metadata: { grade: 'B' } };
  assert.equal(source.transferSlotTo(destination, 0, 2).success, true);
  assert.deepEqual(destination.slots, [
    { resource: 'iron', quantity: 2, metadata: { grade: 'B' } },
    { resource: 'iron', quantity: 2 },
  ]);

  const hiddenResource = { quantity: 1 };
  Object.defineProperty(hiddenResource, 'resource', { value: 'iron' });
  source.slots[0] = hiddenResource;
  assert.equal(source.transferSlotTo(destination, 0, 1).reason, 'unsupported-metadata');
  assert.equal(source.slots[0], hiddenResource);
});

test('transferred goods retain the existing station and cargo save format', () => {
  const storage = new StationStorage();
  const personal = storage.forStation('station');
  const cargo = new SuitInventory({ slots: 2 });
  personal.add('copper_ore', 12);
  personal.depletedRocks.add('rock-a');
  assert.equal(personal.transferSlotTo(cargo, 0, 7).success, true);
  const savedStorage = storage.serialize();
  const savedCargo = cargo.serialize();
  assert.equal(savedStorage.version, 1);
  assert.equal(savedCargo.version, 1);
  const restoredStorage = new StationStorage();
  const restoredCargo = new SuitInventory({ slots: 2 });
  restoredStorage.restore(structuredClone(savedStorage));
  restoredCargo.restore(structuredClone(savedCargo));
  assert.deepEqual(restoredStorage.serialize(), savedStorage);
  assert.deepEqual(restoredCargo.serialize(), savedCargo);
  restoredStorage.restore(null);
  assert.deepEqual(restoredStorage.serialize(), { version: 1, stations: [] });
});
