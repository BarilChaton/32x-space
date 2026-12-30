import test from 'node:test';
import assert from 'node:assert/strict';

import { TraderJump } from '../src/game/economy/traderJump.js';

function universe() {
  const positions = {
    home: [0, 0, 0],
    near: [5, 0, 0],
    far: [20, 0, 0],
  };

  return {
    settledSystemIds: Object.keys(positions),
    query: {
      findByIdentifier: (id) =>
        positions[id] ? { id, positionLy: positions[id] } : null,

      calculateInterstellarDistance: (from, to) =>
        Math.abs(positions[to][0] - positions[from][0]),
    },
  };
}

test('a jump advances on simulation time and arrives once', () => {
  const jump = new TraderJump(universe(), 'home');

  jump.start('near', { jumpRangeLy: 10, durationSeconds: 30 });

  assert.equal(jump.fixedUpdate(10), 0);
  assert.equal(jump.currentSystemId, 'home');
  assert.equal(jump.jump.elapsedSeconds, 10);

  // The extra two seconds can be used by the next simulation phase.
  assert.equal(jump.fixedUpdate(22), 2);
  assert.equal(jump.currentSystemId, 'near');
  assert.equal(jump.jump, null);
});

test('a jump resumes after save and load', () => {
  const original = new TraderJump(universe(), 'home');

  original.start('near', { jumpRangeLy: 10, durationSeconds: 30 });
  original.fixedUpdate(12);

  const saved = original.serialize();

  const restored = new TraderJump(universe(), 'home');
  restored.restore(saved);

  assert.deepEqual(restored.serialize(), saved);

  restored.fixedUpdate(18);

  assert.equal(restored.currentSystemId, 'near');
  assert.equal(restored.jump, null);
});

test('an out-of-range jump is rejected without changing state', () => {
  const jump = new TraderJump(universe(), 'home');
  const before = jump.serialize();

  assert.throws(
    () => jump.start('far', { jumpRangeLy: 10, durationSeconds: 30 }),
    RangeError,
  );

  assert.deepEqual(jump.serialize(), before);
});

test('a jump can be validated without starting it', () => {
  const jump = new TraderJump(universe(), 'home');
  const before = jump.serialize();
  const options = { jumpRangeLy: 10, durationSeconds: 30 };

  assert.equal(jump.validateStart('near', options), 5);
  assert.deepEqual(jump.serialize(), before);

  assert.throws(() => jump.validateStart('far', options), RangeError);
  assert.deepEqual(jump.serialize(), before);

  jump.start('near', options);
  assert.throws(
    () => jump.validateStart('near', options),
    /already jumping/,
  );
});

test('a jump preserves and validates its destination station', () => {
  const world = universe();
  world.stations = [{ id: 'remote-station', systemId: 'near' }];

  const original = new TraderJump(world, 'home');
  original.start('near', {
    jumpRangeLy: 10,
    durationSeconds: 30,
    destinationStationId: 'remote-station',
  });
  original.fixedUpdate(12);

  const saved = original.serialize();
  const restored = new TraderJump(world, 'home');
  restored.restore(saved);

  assert.equal(restored.jump.destinationStationId, 'remote-station');
  assert.deepEqual(restored.serialize(), saved);

  const invalid = structuredClone(saved);
  invalid.jump.destinationStationId = 'missing';

  assert.throws(() => restored.restore(invalid), TypeError);
  assert.deepEqual(restored.serialize(), saved);

  const before = new TraderJump(world, 'home');
  assert.throws(
    () =>
      before.start('near', {
        jumpRangeLy: 10,
        durationSeconds: 30,
        destinationStationId: 'missing',
      }),
    TypeError,
  );
  assert.equal(before.jump, null);
});