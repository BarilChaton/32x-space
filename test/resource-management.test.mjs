import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { AssetManager } from '../src/engine/assets/assetManager.js';
import { Engine } from '../src/engine/core/engine.js';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../src/engine/ecs/components.js';
import { InstancedMeshManager } from '../src/engine/rendering/instancedMeshManager.js';
import { ProceduralAssetRegistry } from '../src/engine/assets/proceduralAssetRegistry.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import { World } from '../src/engine/ecs/world.js';
import { ResourceDemo } from '../src/demos/resourceDemo.js';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';

test('resource references are owner-specific and dispose after the final release', () => {
  const resources = new ResourceManager();
  const resource = {
    disposals: 0,
    dispose() {
      this.disposals += 1;
    },
  };
  const firstOwner = Symbol('first');
  const secondOwner = Symbol('second');
  resources.acquire(resource, firstOwner);
  resources.acquire(resource, firstOwner);
  resources.acquire(resource, secondOwner);
  assert.equal(resources.getReferenceCount(resource), 3);
  assert.equal(resources.getOwnerReferenceCount(resource, firstOwner), 2);
  assert.throws(
    () => resources.release(resource, Symbol('unowned')),
    /does not hold/,
  );

  resources.releaseOwner(firstOwner);
  assert.equal(resources.getReferenceCount(resource), 1);
  assert.equal(resource.disposals, 0);
  resources.release(resource, secondOwner);
  assert.equal(resources.has(resource), false);
  assert.equal(resource.disposals, 1);
  assert.throws(() => resources.acquire(resource, firstOwner), /disposed/);
});

test('RenderSystem shares ECS resources and cleans them when the final entity leaves', () => {
  const resources = new ResourceManager();
  const world = new World();
  const scene = new THREE.Scene();
  world.addSystem(new RenderSystem(scene, resources));
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  let geometryDisposals = 0;
  let materialDisposals = 0;
  geometry.addEventListener('dispose', () => geometryDisposals++);
  material.addEventListener('dispose', () => materialDisposals++);
  const entities = [world.createEntity(), world.createEntity()];
  for (const entity of entities) {
    world.addComponent(entity, new TransformComponent());
    world.addComponent(
      entity,
      new MeshRendererComponent(new THREE.Mesh(geometry, material)),
    );
  }
  world.initialize();
  world.update(0, null);
  assert.equal(resources.getReferenceCount(geometry), 2);
  assert.equal(resources.getReferenceCount(material), 2);

  world.destroyEntity(entities[0]);
  world.update(0, null);
  assert.equal(geometryDisposals, 0);
  world.destroyEntity(entities[1]);
  world.update(0, null);
  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
  world.dispose();
});

test('AssetManager deduplicates loads, retains groups and evicts unreferenced textures', async () => {
  const resources = new ResourceManager();
  let textureLoads = 0;
  const textures = new Map();
  const manager = new AssetManager(resources, {
    maxCacheEntries: 1,
    gltfLoader: { loadAsync: async () => ({}) },
    textureLoader: {
      async loadAsync(url) {
        textureLoads += 1;
        const texture = new THREE.Texture();
        texture.addEventListener('dispose', () => {
          texture.disposals = (texture.disposals ?? 0) + 1;
        });
        textures.set(url, texture);
        return texture;
      },
    },
    fetchImpl: async () =>
      new Response('{"ok":true}', {
        headers: { 'content-type': 'application/json' },
      }),
  });

  const [first, second] = await Promise.all([
    manager.load('json', '/manifest.json'),
    manager.load('json', '/manifest.json'),
  ]);
  assert.deepEqual(first, { ok: true });
  assert.strictEqual(first, second);

  const group = await manager.loadGroup('shared textures', [
    { type: 'texture', url: '/shared.png' },
    { type: 'texture', url: '/shared.png' },
  ]);
  const texture = textures.get('/shared.png');
  assert.equal(textureLoads, 1);
  assert.equal(resources.getReferenceCount(texture), 3);
  assert.equal(group.release(), true);
  assert.equal(group.release(), false);
  assert.equal(resources.getReferenceCount(texture), 1);

  await manager.load('texture', '/replacement.png');
  assert.equal(manager.getStats().cachedAssets, 1);
  assert.equal(texture.disposals, 1);

  const activeLease = await manager.acquire('texture', '/active.png');
  const activeTexture = textures.get('/active.png');
  await manager.load('texture', '/next.png');
  assert.equal(manager.getStats().cachedAssets, 2);
  assert.equal(activeTexture.disposals ?? 0, 0);
  activeLease.release();
  assert.equal(manager.getStats().cachedAssets, 1);
  assert.equal(activeTexture.disposals, 1);
  manager.dispose();
  assert.equal(textures.get('/next.png').disposals, 1);
  resources.dispose();
});

test('failed asset groups wait for outstanding loads and release partial ownership', async () => {
  const resources = new ResourceManager();
  let texture;
  const manager = new AssetManager(resources, {
    gltfLoader: { loadAsync: async () => ({}) },
    textureLoader: {
      async loadAsync() {
        await new Promise((resolve) => setTimeout(resolve, 10));
        texture = new THREE.Texture();
        texture.addEventListener('dispose', () => {
          texture.disposals = (texture.disposals ?? 0) + 1;
        });
        return texture;
      },
    },
    fetchImpl: async () =>
      new Response('missing', { status: 503, statusText: 'Unavailable' }),
  });
  await assert.rejects(
    manager.loadGroup('partial', [
      { type: 'texture', url: '/slow.png' },
      { type: 'json', url: '/missing.json' },
    ]),
    /HTTP 503/,
  );
  assert.equal(resources.getReferenceCount(texture), 1);
  assert.equal(manager.getStats().activeAssets, 0);
  manager.dispose();
  assert.equal(texture.disposals, 1);
  resources.dispose();
});

test('asset groups keep all entries pinned while a small cache is over capacity', async () => {
  const resources = new ResourceManager();
  const textures = new Map();
  const manager = new AssetManager(resources, {
    maxCacheEntries: 1,
    gltfLoader: { loadAsync: async () => ({}) },
    textureLoader: {
      async loadAsync(url) {
        const texture = new THREE.Texture();
        texture.addEventListener('dispose', () => {
          texture.disposals = (texture.disposals ?? 0) + 1;
        });
        textures.set(url, texture);
        return texture;
      },
    },
  });
  const group = await manager.loadGroup('large', [
    { type: 'texture', url: '/one.png' },
    { type: 'texture', url: '/two.png' },
    { type: 'texture', url: '/three.png' },
  ]);
  assert.equal(group.assets.length, 3);
  assert.equal(manager.getStats().activeAssets, 3);
  assert.equal(manager.getStats().cachedAssets, 3);
  group.release();
  assert.equal(manager.getStats().cachedAssets, 1);
  assert.equal(
    [...textures.values()].filter((texture) => texture.disposals === 1).length,
    2,
  );
  manager.dispose();
  resources.dispose();
});

test('procedural cache keys ignore object key order and reuse deterministic assets', async () => {
  const resources = new ResourceManager();
  const registry = new ProceduralAssetRegistry(resources, {
    maxCacheEntries: 1,
  });
  let calls = 0;
  registry.register('geometry.test', '2', () => {
    calls += 1;
    return new THREE.BoxGeometry();
  });
  const first = await registry.generate('geometry.test', 'seed', {
    size: 2,
    detail: { x: 1, y: 3 },
  });
  const second = await registry.generate('geometry.test', 'seed', {
    detail: { y: 3, x: 1 },
    size: 2,
  });
  assert.equal(calls, 1);
  assert.equal(first.key, second.key);
  assert.strictEqual(first.asset, second.asset);
  const geometry = first.asset;
  assert.equal(resources.getReferenceCount(geometry), 3);
  first.release();
  second.release();
  assert.equal(resources.getReferenceCount(geometry), 1);

  const other = await registry.generate('geometry.test', 'different-seed');
  assert.notEqual(other.key, first.key);
  assert.equal(registry.getStats().cachedAssets, 1);
  assert.equal(resources.wasDisposed(geometry), true);
  other.release();
  registry.dispose();
  resources.dispose();
});

test('InstancedMeshManager updates and compacts instances without losing stable IDs', () => {
  const resources = new ResourceManager();
  const parent = new THREE.Group();
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const material = new THREE.MeshBasicMaterial();
  const instances = new InstancedMeshManager({
    geometry,
    material,
    parent,
    resourceManager: resources,
    capacity: 2,
  });
  const first = instances.addInstance({
    position: new THREE.Vector3(1, 2, 3),
    color: 0xff0000,
  });
  const second = instances.addInstance({
    position: new THREE.Vector3(4, 5, 6),
    color: 0x00ff00,
  });
  instances.updateInstance(first, { position: new THREE.Vector3(7, 8, 9) });
  instances.mesh.getMatrixAt(0, new THREE.Matrix4());
  const matrix = new THREE.Matrix4();
  instances.mesh.getMatrixAt(0, matrix);
  const position = new THREE.Vector3();
  matrix.decompose(position, new THREE.Quaternion(), new THREE.Vector3());
  assert.deepEqual(position.toArray(), [7, 8, 9]);
  assert.equal(instances.removeInstance(first), true);
  assert.equal(instances.count, 1);
  const matrixVersion = instances.mesh.instanceMatrix.version;
  const colorVersion = instances.mesh.instanceColor.version;
  instances.updateInstance(second, { color: 0x0000ff });
  assert.equal(instances.mesh.instanceMatrix.version, matrixVersion);
  assert.ok(instances.mesh.instanceColor.version > colorVersion);
  assert.equal(instances.removeInstance(first), false);
  instances.addInstance();
  assert.throws(() => instances.addInstance(), /capacity/);
  instances.dispose();
  assert.equal(parent.children.length, 0);
  assert.equal(resources.wasDisposed(geometry), true);
  assert.equal(resources.wasDisposed(material), true);
  resources.dispose();
});

test('procedural generation aborts only after all deduplicated callers cancel', async () => {
  const resources = new ResourceManager();
  const registry = new ProceduralAssetRegistry(resources);
  let signal;
  let start;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  registry.register('cancellable', '1', ({ signal: generatorSignal }) => {
    signal = generatorSignal;
    start();
    return new Promise((_resolve, reject) => {
      const abort = () =>
        reject(generatorSignal.reason ?? new Error('aborted'));
      if (generatorSignal.aborted) abort();
      else generatorSignal.addEventListener('abort', abort, { once: true });
    });
  });
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = registry
    .generate('cancellable', 'seed', {}, { signal: firstController.signal })
    .catch((error) => error);
  const second = registry
    .generate('cancellable', 'seed', {}, { signal: secondController.signal })
    .catch((error) => error);
  await started;
  firstController.abort();
  await first;
  assert.equal(signal.aborted, false);
  secondController.abort();
  await second;
  assert.equal(signal.aborted, true);
  registry.dispose();
  resources.dispose();
});

test('resource demo creates thousands of seeded instances and releases dynamic entities', async () => {
  const resources = new ResourceManager();
  const world = new World();
  const scene = new THREE.Scene();
  world.addSystem(new RenderSystem(scene, resources));
  const proceduralAssets = new ProceduralAssetRegistry(resources);
  const dynamicButton = new EventTarget();
  const controls = {
    stats: { textContent: '' },
    toggleDynamic: Object.assign(dynamicButton, { textContent: '' }),
  };
  const engine = {
    world,
    scene,
    resourceManager: resources,
    proceduralAssets,
    assetManager: { getStats: () => ({ cachedAssets: 0 }) },
    camera: new THREE.PerspectiveCamera(),
    renderer: { renderer: { info: { render: { calls: 0, triangles: 0 } } } },
    fpsCounter: { fps: 60 },
  };
  const demo = await ResourceDemo.create(engine, controls);
  assert.equal(demo.instances.length, 8);
  assert.equal(
    demo.instances.reduce((count, manager) => count + manager.count, 0),
    5600,
  );
  world.initialize();
  world.update(0, null);
  demo.setDynamic(true);
  assert.equal(demo.dynamicEntities.length, 64);
  world.update(0, null);
  demo.setDynamic(false);
  assert.equal(demo.dynamicEntities.length, 0);
  demo.dispose();
  world.update(0, null);
  assert.equal(world.query(MeshRendererComponent).length, 0);
  assert.equal(controls.stats.textContent, '');
  world.dispose();
  proceduralAssets.dispose();
  resources.dispose();
});

test('Engine disposal releases ECS, cached and scene resources once', async () => {
  const previousWindow = globalThis.window;
  globalThis.window = createBrowserWindow();
  const scene = new THREE.Scene();
  const resourceManager = new ResourceManager();
  const world = new World();
  world.addSystem(new RenderSystem(scene, resourceManager));
  const assetManager = new AssetManager(resourceManager, {
    textureLoader: {
      async loadAsync() {
        const texture = new THREE.Texture();
        texture.addEventListener('dispose', () => {
          texture.disposals = (texture.disposals ?? 0) + 1;
        });
        return texture;
      },
    },
  });
  const assetLease = await assetManager.acquire('texture', '/shutdown.png');
  const proceduralAssets = new ProceduralAssetRegistry(resourceManager);
  proceduralAssets.register('shutdown', '1', () => new THREE.BoxGeometry());
  const proceduralLease = await proceduralAssets.generate('shutdown', 'seed');
  const proceduralGeometry = proceduralLease.asset;
  let proceduralDisposals = 0;
  proceduralGeometry.addEventListener('dispose', () => proceduralDisposals++);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  let geometryDisposals = 0;
  let materialDisposals = 0;
  geometry.addEventListener('dispose', () => geometryDisposals++);
  material.addEventListener('dispose', () => materialDisposals++);
  const entity = world.createEntity();
  world.addComponent(entity, new TransformComponent());
  world.addComponent(
    entity,
    new MeshRendererComponent(new THREE.Mesh(geometry, material)),
  );
  world.initialize();
  world.update(0, null);

  let workerPoolDisposals = 0;
  const engine = {
    isDisposed: false,
    isRunning: false,
    scene,
    world,
    resourceManager,
    input: { dispose() {} },
    assetManager,
    proceduralAssets,
    workerPool: {
      dispose() {
        workerPoolDisposals += 1;
      },
    },
    renderer: { dispose() {} },
    handleResize() {},
    stop() {},
  };
  Engine.prototype.dispose.call(engine);
  Engine.prototype.dispose.call(engine);
  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
  assert.equal(assetLease.asset.disposals, 1);
  assert.equal(proceduralDisposals, 1);
  assert.equal(workerPoolDisposals, 1);
  assert.equal(resourceManager.isDisposed, true);
  assert.equal(scene.children.length, 0);
  globalThis.window = previousWindow;
});
