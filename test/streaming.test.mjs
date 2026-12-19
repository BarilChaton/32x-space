import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { InputManager } from '../src/engine/input/inputManager.js';
import { ProceduralAssetRegistry } from '../src/engine/assets/proceduralAssetRegistry.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import {
  ChunkManager,
  CHUNK_STATES,
} from '../src/engine/streaming/chunkManager.js';
import { LODManager } from '../src/engine/streaming/lodManager.js';
import { World } from '../src/engine/ecs/world.js';
import { WorkerPool } from '../src/engine/streaming/workerPool.js';
import { WorldStreamer } from '../src/engine/streaming/worldStreamer.js';
import { generateTerrain } from '../src/engine/procedural/terrain.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import { StreamingDemo } from '../src/demos/streamingDemo.js';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';

class FakeWorker {
  constructor() {
    this.listeners = new Map();
    this.messages = [];
    this.terminated = false;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  postMessage(message, transfer) {
    if (this.terminated) throw new Error('Worker is terminated.');
    this.messages.push({ message, transfer });
  }

  emit(type, data) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data, error: data?.error, message: data?.message });
    }
  }

  terminate() {
    this.terminated = true;
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

function fakeGenerationPool() {
  const tasks = [];
  return {
    tasks,
    setPriority(id, priority) {
      const task = tasks.find((candidate) => candidate.id === id);
      if (!task || task.started) return false;
      task.priority = priority;
      return true;
    },
    getStats() {
      return {
        queuedTasks: tasks.filter((task) => !task.started && !task.cancelled)
          .length,
        activeWorkers: tasks.filter((task) => task.started && !task.cancelled)
          .length,
      };
    },
    submit(type, payload, options) {
      const pending = deferred();
      const task = {
        id: `fake-${tasks.length + 1}`,
        type,
        payload,
        priority: options.priority,
        started: false,
        cancelled: false,
        resolve: pending.resolve,
        reject: pending.reject,
        promise: pending.promise,
        cancel() {
          this.cancelled = true;
          return true;
        },
      };
      tasks.push(task);
      task.started = true;
      options.onStart?.({ taskId: task.id, type });
      return task;
    },
  };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

test('worker pool schedules by stable priority and transfers typed-array buffers', async () => {
  const workers = [];
  const pool = new WorkerPool({
    workerCount: 1,
    workerFactory: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  const transferable = new Float32Array([1, 2, 3]);
  const firstProgress = [];
  const first = pool.submit(
    'test.echo',
    { transferable },
    {
      transfer: [transferable.buffer],
      onProgress: (progress) => firstProgress.push(progress.percent),
    },
  );
  const lowPriority = pool.submit(
    'test.echo',
    { order: 'low' },
    { priority: 1 },
  );
  const highPriority = pool.submit(
    'test.echo',
    { order: 'high' },
    { priority: 8 },
  );

  assert.equal(first.id, 'generation-1');
  assert.equal(workers[0].messages[0].transfer[0], transferable.buffer);
  assert.deepEqual(pool.getStats(), {
    queuedTasks: 2,
    activeTasks: 1,
    activeWorkers: 1,
    workerCount: 1,
    completedTasks: 0,
    cancelledTasks: 0,
  });
  workers[0].emit('message', {
    kind: 'progress',
    taskId: first.id,
    progress: { percent: 45 },
  });
  workers[0].emit('message', {
    kind: 'result',
    taskId: first.id,
    result: { values: new Uint16Array([4, 5]) },
  });
  assert.deepEqual(await first.promise, { values: new Uint16Array([4, 5]) });
  assert.deepEqual(firstProgress, [45]);
  assert.equal(workers[0].messages[1].message.taskId, highPriority.id);
  workers[0].emit('message', {
    kind: 'result',
    taskId: highPriority.id,
    result: 'priority first',
  });
  assert.equal(await highPriority.promise, 'priority first');
  assert.equal(workers[0].messages[2].message.taskId, lowPriority.id);
  workers[0].emit('message', {
    kind: 'result',
    taskId: lowPriority.id,
    result: 'last',
  });
  assert.equal(await lowPriority.promise, 'last');
  pool.dispose();
});

test('worker pool reserves CPU capacity by default and can lower concurrency safely', async () => {
  const workers = [];
  const pool = new WorkerPool({
    workerFactory: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  const logicalCores = globalThis.navigator?.hardwareConcurrency ?? 2;
  assert.ok(pool.workerCount <= 4);
  assert.ok(pool.workerCount <= Math.max(1, logicalCores - 2));
  pool.dispose();

  const adjustable = new WorkerPool({
    workerCount: 2,
    workerFactory: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  const first = adjustable.submit('test.echo', { order: 1 });
  const second = adjustable.submit('test.echo', { order: 2 });
  const queued = adjustable.submit('test.echo', { order: 3 });
  adjustable.setWorkerCount(1);
  assert.equal(adjustable.getStats().activeTasks, 2);
  workers[0].emit('message', {
    kind: 'result',
    taskId: first.id,
    result: 1,
  });
  assert.equal(adjustable.getStats().activeTasks, 1);
  assert.equal(adjustable.getStats().queuedTasks, 1);
  workers[1].emit('message', {
    kind: 'result',
    taskId: second.id,
    result: 2,
  });
  assert.equal(adjustable.getStats().activeTasks, 1);
  assert.equal(adjustable.getStats().workerCount, 1);
  assert.equal(workers[1].messages.at(-1).message.taskId, queued.id);
  workers[1].emit('message', {
    kind: 'result',
    taskId: queued.id,
    result: 3,
  });
  assert.deepEqual(
    await Promise.all([first.promise, second.promise, queued.promise]),
    [1, 2, 3],
  );
  adjustable.dispose();
});

test('worker pool cancels queued and running tasks and reports worker errors', async () => {
  const workers = [];
  const pool = new WorkerPool({
    workerCount: 1,
    workerFactory: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  const running = pool.submit('test.slow', {});
  const queued = pool.submit('test.queued', {});
  assert.equal(queued.cancel(), true);
  await assert.rejects(queued.promise, { name: 'AbortError' });

  const next = pool.submit('test.next', {});
  assert.equal(running.cancel(), true);
  await assert.rejects(running.promise, { name: 'AbortError' });
  assert.equal(workers[0].terminated, true);
  assert.equal(workers.length, 2);
  workers[1].emit('message', {
    kind: 'error',
    taskId: next.id,
    error: { name: 'RangeError', message: 'invalid input' },
  });
  await assert.rejects(next.promise, {
    name: 'RangeError',
    message: 'invalid input',
  });

  const abortController = new AbortController();
  const aborted = pool.submit(
    'test.abort-signal',
    {},
    {
      signal: abortController.signal,
    },
  );
  abortController.abort();
  await assert.rejects(aborted.promise, { name: 'AbortError' });

  const shutdown = pool.submit('test.pending', {});
  pool.dispose();
  await assert.rejects(shutdown.promise, { name: 'AbortError' });
  assert.equal(
    workers.every((worker) => worker.terminated),
    true,
  );
  assert.throws(() => pool.submit('test.after-shutdown', {}), /disposed/);
});

test('terrain generation is deterministic and adjacent chunks share samples at every LOD', async () => {
  const options = {
    seed: 'repeatable-terrain',
    chunkX: 0,
    chunkZ: -2,
    size: 24,
    heightScale: 0.7,
    decorationCount: 12,
    yieldControl: () => Promise.resolve(),
  };
  const first = await generateTerrain(
    { ...options, segments: 12 },
    { yieldControl: options.yieldControl },
  );
  const repeat = await generateTerrain(
    { ...options, segments: 12 },
    { yieldControl: options.yieldControl },
  );
  assert.deepEqual(first.positions, repeat.positions);
  assert.deepEqual(first.normals, repeat.normals);
  assert.deepEqual(first.indices, repeat.indices);
  assert.deepEqual(first.decorations, repeat.decorations);

  const adjacentFine = await generateTerrain(
    { ...options, chunkX: 1, segments: 12 },
    { yieldControl: options.yieldControl },
  );
  const adjacentCoarse = await generateTerrain(
    { ...options, chunkX: 1, segments: 6 },
    { yieldControl: options.yieldControl },
  );
  for (const [neighbor, stride] of [
    [adjacentFine, 1],
    [adjacentCoarse, 2],
  ]) {
    const neighborRowLength = neighbor.segments + 1;
    for (let z = 0; z <= 12; z += stride) {
      const left = (z * 13 + 12) * 3;
      const right = (z / stride) * neighborRowLength * 3;
      assert.equal(first.positions[left + 1], neighbor.positions[right + 1]);
      assert.equal(first.positions[left + 2], neighbor.positions[right + 2]);
    }
  }
  assert.ok(first.indices.every((index) => index < first.positions.length / 3));

  const controller = new AbortController();
  await assert.rejects(
    generateTerrain(
      { ...options, segments: 24 },
      {
        signal: controller.signal,
        yieldControl: () => {
          controller.abort();
          return Promise.resolve();
        },
      },
    ),
    { name: 'AbortError' },
  );
});

test('chunk lifecycle deduplicates generation, budgets builds and releases resources', async () => {
  const pool = fakeGenerationPool();
  const resources = new ResourceManager();
  const owner = Symbol('chunk-owner');
  const asset = {
    disposed: 0,
    dispose() {
      this.disposed += 1;
    },
  };
  const events = [];
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
    maxBuildsPerFrame: 1,
    buildTimeBudgetMs: 100,
    onStateChange: ({ state }) => events.push(state),
    buildChunk: () => {
      resources.acquire(asset, owner);
      return { asset };
    },
    disposeChunk: (value) => resources.release(value.asset, owner),
  });
  const chunk = manager.request('0,0', { seed: 1 }, { priority: 5 });
  manager.request('0,0', { seed: 1 }, { priority: 8 });
  assert.equal(pool.tasks.length, 1);
  assert.equal(chunk.state, CHUNK_STATES.GENERATING);
  pool.tasks[0].resolve({ geometry: 'worker-data' });
  await flushPromises();
  assert.equal(manager.processFrame(), 1);
  assert.equal(chunk.state, CHUNK_STATES.ACTIVE);
  assert.equal(resources.getReferenceCount(asset), 1);
  assert.equal(manager.unload('0,0'), true);
  assert.equal(chunk.state, CHUNK_STATES.UNLOADED);
  assert.equal(asset.disposed, 1);
  assert.ok(events.includes(CHUNK_STATES.READY));
  assert.ok(events.includes(CHUNK_STATES.UNLOADING));
  manager.dispose();
  resources.dispose();
});

test('chunk manager rejects stale results after unload and cleans generated leases', async () => {
  const pool = fakeGenerationPool();
  let built = 0;
  let released = 0;
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
    buildChunk: () => {
      built += 1;
      return {};
    },
    releaseGeneration: () => released++,
  });
  const chunk = manager.request('stale', {});
  manager.unload('stale');
  pool.tasks[0].resolve({ stale: true });
  await flushPromises();
  assert.equal(chunk.state, CHUNK_STATES.UNLOADED);
  assert.equal(built, 0);
  assert.equal(released, 1);

  const next = manager.request('stale', {});
  pool.tasks[1].resolve({ fresh: true });
  await flushPromises();
  manager.processFrame();
  assert.equal(next.state, CHUNK_STATES.ACTIVE);
  manager.dispose();
  assert.equal(released, 2);
});

test('chunk generation and completed geometry survive target-plan changes in cache', async () => {
  const pool = fakeGenerationPool();
  let built = 0;
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
    maxCachedChunks: 4,
    buildChunk: () => {
      built += 1;
      return { cached: true };
    },
  });
  const original = manager.request(
    'planet/face/4/2/3',
    { resolution: 16 },
    {
      priority: 1,
      identity: 'seed-7:v2:face/4/2/3:resolution-16',
    },
  );
  manager.retain(original.id);
  assert.equal(pool.tasks[0].cancelled, false);
  assert.equal(manager.getStats().cancelledGenerationTasks, 0);

  pool.tasks[0].resolve({ generated: true });
  await flushPromises();
  manager.processFrame();
  assert.equal(original.state, CHUNK_STATES.READY);
  assert.equal(manager.getStats().cachedChunks, 1);
  assert.equal(built, 1);

  const reused = manager.request(
    original.id,
    { resolution: 16 },
    {
      priority: 100,
      identity: 'seed-7:v2:face/4/2/3:resolution-16',
    },
  );
  assert.equal(reused, original);
  assert.equal(reused.state, CHUNK_STATES.ACTIVE);
  assert.equal(manager.getStats().cachedChunks, 0);
  assert.equal(pool.tasks.length, 1);
  assert.equal(built, 1);
  manager.dispose();
});

test('cached chunk capacity remains bounded across retention and reuse', () => {
  const pool = fakeGenerationPool();
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
    maxCachedChunks: 2,
  });
  for (const id of ['one', 'two', 'three']) {
    manager.request(id, {});
    manager.retain(id);
  }
  assert.equal(manager.getStats().cachedChunks, 2);
  assert.equal(manager.get('one'), undefined);
  manager.request('two', {});
  assert.equal(manager.getStats().cachedChunks, 1);
  manager.unload('three');
  assert.equal(manager.getStats().cachedChunks, 0);
  manager.dispose();
});

test('a retained queued task can start and publish reusable geometry', async () => {
  const pending = deferred();
  let start;
  const manager = new ChunkManager({
    workerPool: {
      submit(_type, _payload, options) {
        start = options.onStart;
        return { id: 'queued', promise: pending.promise };
      },
    },
    generateTaskType: 'terrain',
  });
  const chunk = manager.request('queued', {});
  manager.retain(chunk.id);
  start();
  assert.equal(chunk.state, CHUNK_STATES.GENERATING);
  pending.resolve({ geometry: true });
  await flushPromises();
  manager.processFrame();
  assert.equal(chunk.state, CHUNK_STATES.READY);
  assert.equal(manager.request('queued', {}), chunk);
  assert.equal(chunk.state, CHUNK_STATES.ACTIVE);
  manager.dispose();
});

test('zero cache capacity evicts the retained chunk', () => {
  const manager = new ChunkManager({
    workerPool: fakeGenerationPool(),
    generateTaskType: 'unused',
    maxCachedChunks: 0,
  });
  manager.request('one', {});
  manager.retain('one');
  assert.equal(manager.getStats().cachedChunks, 0);
  assert.equal(manager.get('one'), undefined);
  manager.dispose();
});

test('chunk identity changes cancel only generation made obsolete by its inputs', () => {
  const pool = fakeGenerationPool();
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
  });
  const first = manager.request(
    'stable-address',
    { resolution: 8 },
    {
      identity: 'seed-a:generator-2:resolution-8',
    },
  );
  const replacement = manager.request(
    'stable-address',
    { resolution: 16 },
    {
      identity: 'seed-a:generator-2:resolution-16',
    },
  );
  assert.notEqual(replacement, first);
  assert.equal(pool.tasks[0].cancelled, true);
  assert.equal(pool.tasks[1].cancelled, false);
  assert.equal(manager.getStats().cancelledGenerationTasks, 1);
  manager.dispose();
});

test('chunk memory budgets defer construction until earlier chunks unload', async () => {
  const pool = fakeGenerationPool();
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
    memoryBudgetBytes: 4,
    buildChunk: (_data, chunk) => ({ id: chunk.id }),
  });
  const first = manager.request('first', {});
  const second = manager.request('second', {});
  pool.tasks[0].resolve({ bytes: new Uint8Array(4) });
  pool.tasks[1].resolve({ bytes: new Uint8Array(4) });
  await flushPromises();
  manager.processFrame();
  assert.equal(first.state, CHUNK_STATES.ACTIVE);
  assert.equal(second.state, CHUNK_STATES.GENERATING);
  assert.equal(manager.getStats().residentMemoryBytes, 4);
  manager.unload('first');
  manager.processFrame();
  assert.equal(second.state, CHUNK_STATES.ACTIVE);
  assert.equal(manager.getStats().residentMemoryBytes, 4);
  manager.dispose();
});

test('streamer hysteresis avoids boundary thrashing during rapid traversal', async () => {
  const pool = fakeGenerationPool();
  let observer = 1.9;
  let builds = 0;
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
    buildChunk: () => {
      builds += 1;
      return {};
    },
  });
  const streamer = new WorldStreamer({
    chunkManager: manager,
    spatialAdapter: {
      getCandidates: (_position, radius) =>
        Math.abs(observer) <= radius
          ? [{ id: 'boundary', distance: Math.abs(observer) }]
          : [],
      distance: (_position, candidate) => candidate.distance,
    },
    observerProvider: () => observer,
    loadDistance: 2,
    unloadDistance: 3,
    maxNewChunksPerFrame: 1,
  });
  streamer.update(0);
  observer = 2.1;
  streamer.update(0.01);
  observer = 1.95;
  streamer.update(0.01);
  assert.equal(pool.tasks.length, 1);
  pool.tasks[0].resolve({ data: true });
  await flushPromises();
  streamer.update(0.01);
  observer = 2.9;
  streamer.update(0.01);
  assert.equal(manager.get('boundary').state, CHUNK_STATES.ACTIVE);
  observer = 3.1;
  streamer.update(0.01);
  assert.equal(manager.get('boundary').state, CHUNK_STATES.UNLOADED);
  observer = 1.8;
  streamer.update(0.01);
  assert.equal(pool.tasks.length, 2);
  pool.tasks[1].resolve({ data: true });
  await flushPromises();
  streamer.update(0.01);
  assert.equal(builds, 2);
  streamer.dispose();
});

test('streamer prioritizes importance, distance, movement speed and direction', () => {
  let includeCandidates = false;
  const pool = fakeGenerationPool();
  const manager = new ChunkManager({
    workerPool: pool,
    generateTaskType: 'unused',
  });
  const streamer = new WorldStreamer({
    chunkManager: manager,
    spatialAdapter: {
      getCandidates: () =>
        includeCandidates
          ? [
              { id: 'behind', distance: 5, direction: -1 },
              { id: 'ahead', distance: 5, direction: 1 },
              { id: 'important', distance: 8, direction: 0, importance: 2 },
            ]
          : [],
      distance: (_observer, candidate) => candidate.distance,
      getMotion: () => ({ speed: 4 }),
      directionalAlignment: (motion, candidate) =>
        motion.speed * candidate.direction,
    },
    observerProvider: () => 0,
    loadDistance: 10,
    unloadDistance: 12,
    maxNewChunksPerFrame: 3,
    directionWeight: 1,
  });
  streamer.update(0.1);
  includeCandidates = true;
  streamer.update(0.1);
  assert.deepEqual(
    pool.tasks.map((task) => task.payload.id),
    ['important', 'ahead', 'behind'],
  );
  assert.ok(
    streamer.getStats().priorities.get('ahead') >
      streamer.getStats().priorities.get('behind'),
  );
  streamer.dispose();
});

test('LOD selection has hysteresis and publishes replacement before releasing old detail', async () => {
  const released = [];
  const manager = new LODManager({
    thresholds: [10, 20],
    hysteresis: 2,
    release: (value) => released.push(value.name),
  });
  assert.equal(manager.selectLevel(10), 0);
  assert.equal(manager.selectLevel(21), 2);
  assert.equal(manager.selectLevel(11, 0), 0);
  assert.equal(manager.selectLevel(13, 0), 1);
  assert.equal(manager.selectLevel(9, 1), 1);
  assert.equal(manager.selectLevel(7, 1), 0);

  const previous = { name: 'old' };
  const replacement = { name: 'new' };
  const build = deferred();
  const events = [];
  manager.adopt('terrain', 0, previous);
  manager.request('terrain', 13, {
    create: () => build.promise,
    replace: (next, current) => {
      events.push(['publish', next, current]);
    },
  });
  manager.update();
  await flushPromises();
  assert.deepEqual(released, []);
  build.resolve(replacement);
  await flushPromises();
  await flushPromises();
  assert.equal(manager.get('terrain'), replacement);
  assert.deepEqual(events, [['publish', replacement, previous]]);
  assert.deepEqual(released, ['old']);
  manager.dispose();
  assert.deepEqual(released, ['old', 'new']);
});

test('worker pool shutdown terminates workers and rejects outstanding engine work', async () => {
  const worker = new FakeWorker();
  const pool = new WorkerPool({
    workerCount: 2,
    workerFactory: () => worker,
  });
  const pending = pool.submit('test.pending', {});
  pool.dispose();
  await assert.rejects(pending.promise, { name: 'AbortError' });
  assert.equal(worker.terminated, true);
  assert.equal(pool.getStats().activeWorkers, 0);
});

test('streaming demonstration loads terrain colliders and releases all chunk resources', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = createBrowserWindow();
  globalThis.document = { pointerLockElement: null };
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const input = new InputManager(canvas, {
    gamepad: { getGamepads: () => [] },
  });
  const world = new World();
  const scene = new THREE.Scene();
  const resources = new ResourceManager();
  world.addSystem(new RenderSystem(scene, resources));
  const proceduralAssets = new ProceduralAssetRegistry(resources, {
    maxCacheEntries: 64,
  });
  const generationTasks = [];
  const workerPool = {
    submit(type, payload, options) {
      assert.equal(type, 'terrain.generate');
      options.onStart?.({ taskId: `demo-${generationTasks.length + 1}`, type });
      const task = {
        id: `demo-${generationTasks.length + 1}`,
        promise: generateTerrain(payload, {
          signal: options.signal,
          onProgress: options.onProgress,
        }),
        cancel() {},
      };
      generationTasks.push(task);
      return task;
    },
    setPriority() {
      return false;
    },
    getStats() {
      return { queuedTasks: 0, activeWorkers: 0, workerCount: 2 };
    },
  };
  const engine = {
    world,
    scene,
    input,
    camera: new THREE.PerspectiveCamera(70, 1, 0.1, 1000),
    resourceManager: resources,
    assetManager: { getStats: () => ({ cachedAssets: 0 }) },
    proceduralAssets,
    workerPool,
    renderer: {
      renderer: { info: { render: { calls: 0, triangles: 0 } } },
    },
    fpsCounter: { fps: 60 },
  };
  const demo = await StreamingDemo.create(engine, {
    stats: { textContent: '', dataset: {} },
  });
  try {
    world.initialize();
    input.beginStep();
    world.fixedUpdate(1 / 60, input);
    input.endStep();
    for (let batch = 0; batch < 3; batch += 1) {
      demo.streamer.update(0);
      await flushPromises();
      const currentTasks = generationTasks.slice(batch * 6);
      await Promise.all(currentTasks.map((task) => task.promise));
      await flushPromises();
      demo.streamer.update(0);
    }

    const terrain = demo.chunks.get('0,0');
    assert.ok(terrain);
    assert.equal(terrain.state, 'active');
    assert.ok(demo.physics.colliders.has(terrain.value.entity));
    assert.ok(demo.physics.colliders.has(demo.player));
    assert.equal(
      demo.physics.capsuleClear(
        demo.player,
        demo.playerTransform.position,
        demo.playerTransform.rotation,
        demo.character.config.standingHalfHeight,
        demo.character.config.radius,
      ),
      true,
    );

    for (let index = 0; index < 120; index += 1) {
      input.beginStep();
      world.fixedUpdate(1 / 60, input);
      input.endStep();
    }
    assert.equal(demo.character.grounded, true);

    const keyEvent = (type, code) => {
      const event = new Event(type);
      Object.defineProperty(event, 'code', { value: code });
      window.dispatchEvent(event);
    };
    const walk = async (code, count) => {
      keyEvent('keydown', code);
      for (let index = 0; index < count; index += 1) {
        input.beginStep();
        world.fixedUpdate(1 / 60, input);
        input.endStep();
        if ((index + 1) % 12 === 0) {
          world.update(0.2, input);
          await Promise.all(generationTasks.map((task) => task.promise));
          await flushPromises();
          world.update(0, input);
        }
      }
      keyEvent('keyup', code);
    };
    const startingZ = demo.playerTransform.position.z;
    await walk('KeyW', 240);
    await walk('KeyS', 240);
    await walk('KeyW', 240);
    assert.ok(demo.playerTransform.position.z < 0);
    assert.ok(demo.playerTransform.position.z < startingZ - 10);
    assert.equal(demo.character.grounded, true);
    const currentChunkId = `${Math.floor(demo.playerTransform.position.x / 24)},${Math.floor(demo.playerTransform.position.z / 24)}`;
    const currentChunk = demo.chunks.get(currentChunkId);
    assert.ok(currentChunk);
    assert.equal(currentChunk.state, 'active');
    assert.ok(demo.physics.colliders.has(currentChunk.value.entity));
    assert.equal(demo.character.support, currentChunk.value.entity);

    const retainedCollider = demo.physics.colliders.get(
      currentChunk.value.entity,
    );
    demo.playerTransform.position.x = 100;
    demo.updateLods();
    for (let index = 0; index < demo.chunks.size; index += 1) demo.lod.update();
    await Promise.all(generationTasks.map((task) => task.promise));
    await flushPromises();
    assert.equal(demo.lod.getLevel(currentChunkId), 2);
    assert.equal(
      demo.physics.colliders.get(currentChunk.value.entity),
      retainedCollider,
    );

    world.update(0, input);
    demo.dispose();
    assert.equal(demo.chunks.size, 0);
    assert.equal(demo.physics.colliders.size, 0);

    const revisitDemo = await StreamingDemo.create(engine, {
      stats: { textContent: '', dataset: {} },
    });
    input.beginStep();
    world.fixedUpdate(1 / 60, input);
    input.endStep();
    revisitDemo.dispose();
    world.update(0, input);
    assert.equal(revisitDemo.physics.physics, null);
    assert.equal(revisitDemo.chunks.size, 0);

    world.dispose();
    proceduralAssets.dispose();
    assert.equal(resources.getStats().resources, 0);
    resources.dispose();
  } finally {
    if (!demo.disposed) demo.dispose();
    input.dispose();
    if (!world.isDisposed) world.dispose();
    if (!proceduralAssets.isDisposed) proceduralAssets.dispose();
    if (!resources.isDisposed) resources.dispose();
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
