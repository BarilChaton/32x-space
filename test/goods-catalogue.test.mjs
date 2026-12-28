import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GOODS,
  STORAGE_TYPES,
  getGood,
  isKnownGood,
} from '../src/game/resources/goodsCatalogue.js';

test('every good has a valid identity and storage definition', () => {
  const validStorageTypes = new Set(Object.values(STORAGE_TYPES));

  for (const [id, good] of Object.entries(GOODS)) {
    assert.equal(good.id, id);
    assert.ok(good.name.length > 0);
    assert.ok(Number.isInteger(good.stackSize));
    assert.ok(good.stackSize > 0);
    assert.ok(validStorageTypes.has(good.storageType));
    assert.ok(Number.isFinite(good.cargoVolume));
    assert.ok(good.cargoVolume > 0);
  }
});

test('existing saved IDs remain available', () => {
  for (const id of ['stone', 'iron', 'crystal']) {
    assert.equal(isKnownGood(id), true);
    assert.equal(getGood(id).id, id);
  }

  assert.equal(getGood('unknown_good'), undefined);
});