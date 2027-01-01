import assert from 'node:assert/strict';
import test from 'node:test';
import { waitForStableStart } from '../src/game/ui/startupReadiness.js';

function frames(durations) {
  let time = 0;
  let index = 0;
  return {
    nextFrame: async () => (time += durations[index++] ?? 16),
    get count() {
      return index;
    },
  };
}

test('start readiness requires consecutive ready frames without stalls', async () => {
  const clock = frames([16, 16, 16, 1500]);
  let checks = 0;
  const ready = await waitForStableStart(() => ++checks > 1, {
    requiredFrames: 3,
    nextFrame: clock.nextFrame,
  });
  assert.equal(ready, true);
  // The 1500 ms stall resets the run, so three later frames are needed.
  assert.equal(clock.count, 7);
});

test('start readiness gives up at its deadline instead of hanging', async () => {
  const clock = frames([]);
  const ready = await waitForStableStart(() => false, {
    timeoutMs: 100,
    nextFrame: clock.nextFrame,
  });
  assert.equal(ready, false);
  assert.ok(clock.count < 20);
});
