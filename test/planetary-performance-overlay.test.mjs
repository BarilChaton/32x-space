import assert from 'node:assert/strict';
import test from 'node:test';
import { PlanetaryPerformanceOverlay } from '../src/demos/planetaryPerformanceOverlay.js';

test('slow-frame report records bounded context even when the overlay is hidden', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const previousWindow = globalThis.window;
  const events = new EventTarget();
  globalThis.window = events;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  const originalRender = () => {};
  const renderer = {
    render: originalRender,
    renderer: {
      getContext: () => ({}),
      info: { memory: { geometries: 7, textures: 2 } },
    },
  };
  const demo = {
    currentVisibleIds: new Set(['a', 'b']),
    floraStream: { regions: new Map([['a', {}]]) },
    chunkManager: { chunks: new Map([['failed', { state: 'failed' }]]) },
    exploration: {
      getPerformanceSnapshot: () => ({
        onFoot: true,
        shipDistanceMetres: 12,
        floraColliders: 4,
      }),
    },
  };
  const overlay = new PlanetaryPerformanceOverlay({
    engine: { renderer, simulationPaused: false },
    demo,
  });
  overlay.update(1);
  now = 249;
  overlay.update(2);
  assert.equal(JSON.parse(overlay.getSlowFrameReport()).total, 0);

  overlay.lastRenderCpuMs = 3;
  for (let index = 0; index < 10; index += 1) {
    now += 300;
    overlay.update(index + 4);
  }
  events.dispatchEvent(
    Object.assign(new Event('error'), { message: 'test error' }),
  );
  const report = JSON.parse(overlay.getSlowFrameReport());
  assert.equal(report.total, 10);
  assert.equal(report.runtimeErrorCount, 1);
  assert.equal(report.lastRuntimeError, 'test error');
  assert.equal(report.recent.length, 8);
  assert.equal(report.recent[0].intervalMs, 300);
  assert.equal(report.recent[0].previousRenderCpuMs, 3);
  assert.equal(report.recent[0].intervalPartitionMs, null);
  assert.equal(report.recent[0].intervalCpuMs.physicsMs, null);
  assert.equal(report.recent[0].floraRegions, 1);
  assert.equal(report.recent[0].failedTerrainChunks, 1);
  assert.equal(report.recent[0].context.shipDistanceMetres, 12);
  assert.equal(report.recent[0].context.floraColliders, 4);
  overlay.dispose();
  events.dispatchEvent(
    Object.assign(new Event('error'), { message: 'after disposal' }),
  );
  assert.equal(JSON.parse(overlay.getSlowFrameReport()).runtimeErrorCount, 1);
  assert.equal(renderer.render, originalRender);
});

test('slow-frame timings cover both frame callbacks and all fixed steps', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const physics = { fixedUpdate: () => { now += 3; } };
  const collisionOwner = {
    updateCollisionCover: () => { now += 2; },
    updateRockColliders: () => { now += 1; },
    updateFloraColliders: () => { now += 1; },
  };
  const world = {
    fixedUpdate() {
      physics.fixedUpdate();
      collisionOwner.updateCollisionCover();
      collisionOwner.updateRockColliders();
      collisionOwner.updateFloraColliders();
      now += 1;
    },
  };
  const renderer = {
    render() {},
    renderer: {
      getContext: () => ({}),
      info: { memory: { geometries: 0, textures: 0 } },
    },
  };
  const demo = {
    currentVisibleIds: new Set(),
    exploration: {
      getPerformanceTimingSources: () => ({ physics, collisionOwner }),
    },
  };
  let overlay;
  let steps = 1;
  const engine = {
    world,
    renderer,
    frame() {
      for (let index = 0; index < steps; index += 1) world.fixedUpdate();
      overlay.update(2);
      now += 4;
    },
  };
  const originalFrame = engine.frame;
  const originalFixedUpdate = world.fixedUpdate;
  const originalPhysics = physics.fixedUpdate;
  const originalCollision = collisionOwner.updateCollisionCover;
  overlay = new PlanetaryPerformanceOverlay({ engine, demo });
  engine.frame();
  now += 250;
  steps = 2;
  engine.frame();

  const report = JSON.parse(overlay.getSlowFrameReport());
  assert.equal(report.total, 1);
  const frame = report.recent[0];
  assert.equal(frame.intervalMs, 270);
  assert.deepEqual(frame.intervalPartitionMs, {
    previousFrameTailMs: 4,
    betweenFrameCallbacksMs: 250,
    currentFrameBeforeSampleMs: 16,
  });
  assert.deepEqual(frame.intervalCpuMs, {
    fixedSteps: 2,
    fixedWorldMs: 16,
    physicsSteps: 2,
    physicsMs: 6,
    terrainCollisionMs: 4,
    rockCollisionMs: 2,
    floraCollisionMs: 2,
  });
  overlay.dispose();
  assert.equal(engine.frame, originalFrame);
  assert.equal(world.fixedUpdate, originalFixedUpdate);
  assert.equal(physics.fixedUpdate, originalPhysics);
  assert.equal(collisionOwner.updateCollisionCover, originalCollision);
});
