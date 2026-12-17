import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  AstronomicalCoordinateSystem,
  CameraRelativeRenderer,
  convertDistance,
  DISTANCE_UNITS,
  fromMetres,
  SegmentedPosition,
  toMetres,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import {
  TransformComponent,
  VelocityComponent,
} from '../src/engine/ecs/components.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { ChunkManager } from '../src/engine/streaming/chunkManager.js';
import { InputManager } from '../src/engine/input/inputManager.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { World } from '../src/engine/ecs/world.js';
import { WorldStreamer } from '../src/engine/streaming/worldStreamer.js';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';
import { AstronomicalDemo } from '../src/demos/astronomicalDemo.js';

test('distance conversions cover metres, kilometres, AU and light-years', () => {
  assert.equal(toMetres(1, DISTANCE_UNITS.KILOMETRES), 1_000);
  assert.equal(toMetres(1, DISTANCE_UNITS.ASTRONOMICAL_UNITS), 149_597_870_700);
  assert.equal(toMetres(1, DISTANCE_UNITS.LIGHT_YEARS), 9_460_730_472_580_800);
  assert.equal(fromMetres(2_000, 'km'), 2);
  assert.equal(convertDistance(1, 'au', 'km'), 149_597_870.7);
  assert.throws(() => convertDistance(1, 'parsecs', 'km'), /Unsupported/);
  assert.throws(() => toMetres(Number.MAX_VALUE, 'ly'), /numeric range/);
});

test('segmented positions preserve local precision at light-year distances', () => {
  const origin = SegmentedPosition.from([1, 0, 0], 'ly');
  const nearby = origin.clone().addMeters([0.125, -0.25, 0.5]);
  assert.deepEqual(nearby.relativeTo(origin).toArray(), [0.125, -0.25, 0.5]);
  assert.equal(
    nearby.distanceTo(origin),
    Math.sqrt(0.125 ** 2 + 0.25 ** 2 + 0.5 ** 2),
  );
  assert.ok(SegmentedPosition.fromJSON(nearby.toJSON()).equals(nearby));
});

test('hierarchical frame conversion composes sector, stellar and planetary offsets', () => {
  const coordinates = new AstronomicalCoordinateSystem();
  coordinates.registerFrame('test', { parent: 'universe' });
  coordinates.setFramePose('test', { position: [1, 2, 3] });
  coordinates.setFramePose('sector', { position: [2, 0, 0], unit: 'km' });
  coordinates.setFramePose('stellar', {
    position: [1, 0, 0],
    unit: DISTANCE_UNITS.ASTRONOMICAL_UNITS,
    rotation: new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI / 2,
    ),
  });
  coordinates.setFramePose('planetary', {
    position: [1, 0, 0],
    unit: 'km',
  });

  const position = SegmentedPosition.from([0, 0, -5]);
  const universe = coordinates.toUniverse(position, 'planetary');
  const roundTrip = coordinates.convert(position, 'planetary', 'local');
  const expectedUniverse = new THREE.Vector3(149_597_872_695, 0, -1_000);
  assert.ok(
    universe.relativeTo(SegmentedPosition.from(expectedUniverse)).length() <
      1e-6,
  );
  assert.ok(roundTrip.relativeTo(position).length() < 1e-6);
});

test('camera-relative rendering scales distant objects without absolute transforms', () => {
  const coordinates = new AstronomicalCoordinateSystem();
  const renderer = new CameraRelativeRenderer(coordinates, {
    renderScale: 1e-8,
    maxDistance: 1_000,
  });
  const object = new THREE.Object3D();
  renderer.update(
    object,
    SegmentedPosition.from([1, 0, 0], 'au'),
    SegmentedPosition.from([0, 0, 0]),
  );
  assert.ok(Math.abs(object.position.length() - 1_000) < 1e-9);
  assert.ok(object.position.x > 0);
});

test('floating-origin shifts roots and frame descendants without changing velocities', () => {
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const parent = world.createEntity('moving frame');
  const parentTransform = world.addComponent(parent, new TransformComponent());
  const velocity = world.addComponent(
    parent,
    new VelocityComponent(new THREE.Vector3(2, 3, 4)),
  );
  class AngularVelocity {
    constructor() {
      this.value = new THREE.Vector3(0.1, 0.2, 0.3);
    }
  }
  const angular = world.addComponent(parent, new AngularVelocity());
  const child = world.createEntity('frame child');
  const childTransform = world.addComponent(
    child,
    new TransformComponent({ position: new THREE.Vector3(5, 0, 0) }),
  );
  frames.attach(child, parent);
  const participant = {
    position: new THREE.Vector3(10, 0, 0),
    rebase(shift) {
      this.position.sub(shift);
    },
  };
  const floating = world.addSystem(
    new FloatingOriginSystem(world, {
      threshold: 100,
      gridSize: 10,
      getObserverPosition: () => parentTransform.position,
      frames,
      renderSystem,
    }),
  );
  floating.registerParticipant(participant);
  world.initialize();

  parentTransform.position.set(123, 0, 0);
  parentTransform.previousPosition.set(121, 0, 0);
  world.fixedUpdate(1 / 60);

  assert.deepEqual(parentTransform.position.toArray(), [3, 0, 0]);
  assert.deepEqual(parentTransform.previousPosition.toArray(), [3, 0, 0]);
  assert.deepEqual(childTransform.position.toArray(), [8, 0, 0]);
  assert.deepEqual(
    world.getComponent(child, ReferenceFrameComponent).position.toArray(),
    [5, 0, 0],
  );
  assert.deepEqual(velocity.velocity.toArray(), [2, 3, 4]);
  assert.deepEqual(angular.value.toArray(), [0.1, 0.2, 0.3]);
  assert.deepEqual(participant.position.toArray(), [-110, 0, 0]);
  assert.deepEqual(floating.origin.toArray(), [120, 0, 0]);
  assert.equal(floating.shiftCount, 1);
  world.dispose();
});

test('manual and repeated rebases retain relative poses and stable chunk IDs', () => {
  const world = new World();
  const entity = world.createEntity('observer');
  const transform = world.addComponent(
    entity,
    new TransformComponent({ position: new THREE.Vector3(2_500, 0, 0) }),
  );
  const floating = world.addSystem(
    new FloatingOriginSystem(world, {
      threshold: 100,
      gridSize: 100,
      getObserverPosition: () => transform.position,
    }),
  );
  world.initialize();
  const chunkManager = new ChunkManager({
    generate: () => new Promise(() => {}),
  });
  const chunkPosition = SegmentedPosition.from([1, 0, 0], 'au');
  const chunkId = 'sector-4-star-2-cell-1';
  chunkManager.request(chunkId, { position: chunkPosition.toJSON() });

  assert.equal(floating.rebaseObserver(), true);
  assert.deepEqual(transform.position.toArray(), [0, 0, 0]);
  for (let index = 0; index < 5; index += 1) {
    transform.position.x = 1_250;
    floating.fixedUpdate();
    assert.deepEqual(transform.position.toArray(), [50, 0, 0]);
  }
  assert.equal(chunkId, 'sector-4-star-2-cell-1');
  assert.equal(floating.shiftCount, 6);
  assert.equal(chunkManager.get(chunkId).id, chunkId);
  assert.deepEqual(
    chunkManager.get(chunkId).payload.position,
    chunkPosition.toJSON(),
  );
  chunkManager.dispose();
  world.dispose();
});

test('automatic rebasing can be suspended while manual shifts remain available', () => {
  const world = new World();
  const entity = world.createEntity('observer');
  const transform = world.addComponent(
    entity,
    new TransformComponent({ position: new THREE.Vector3(2_500, 0, 0) }),
  );
  const floating = world.addSystem(
    new FloatingOriginSystem(world, {
      threshold: 100,
      gridSize: 100,
      automatic: false,
      getObserverPosition: () => transform.position,
    }),
  );
  world.initialize();
  assert.equal(floating.fixedUpdate(), false);
  assert.equal(floating.rebaseObserver(), true);
  assert.deepEqual(transform.position.toArray(), [0, 0, 0]);
  world.dispose();
});

test('streamer snapshots segmented observers so local origin changes do not alter motion history', () => {
  const chunkManager = new ChunkManager({
    generate: () => new Promise(() => {}),
  });
  let observedPrevious;
  const streamer = new WorldStreamer({
    chunkManager,
    spatialAdapter: {
      getCandidates: () => [],
      distance: () => 0,
      getMotion: (previous, current) => {
        observedPrevious = previous.clone();
        return { speed: previous.distanceTo(current) };
      },
    },
    loadDistance: 10,
    unloadDistance: 20,
  });
  const observer = SegmentedPosition.from([0, 0, 0]);
  streamer.update(0, observer);
  observer.addMeters([25, 0, 0]);
  streamer.update(1, observer);

  assert.deepEqual(
    observedPrevious.relativeTo(observer).toArray(),
    [-25, 0, 0],
  );
  streamer.dispose();
});

test('physics colliders synchronize to the shifted local pose', async () => {
  const previousWindow = globalThis.window;
  globalThis.window = createBrowserWindow();
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const floating = world.addSystem(
    new FloatingOriginSystem(world, {
      threshold: 100,
      gridSize: 10,
      getObserverPosition: () => transform.position,
      frames,
    }),
  );
  const physics = await PhysicsSystem.create();
  world.addSystem(physics);
  const entity = world.createEntity('physics object');
  const transform = world.addComponent(
    entity,
    new TransformComponent({ position: new THREE.Vector3(125, 0, 0) }),
  );
  const collider = physics.createBox(
    entity,
    new THREE.Vector3(1, 1, 1),
    transform,
  );
  world.initialize();

  world.fixedUpdate(1 / 60);
  assert.deepEqual(transform.position.toArray(), [5, 0, 0]);
  assert.deepEqual(
    [
      collider.translation().x,
      collider.translation().y,
      collider.translation().z,
    ],
    [5, 0, 0],
  );
  assert.equal(floating.shiftCount, 1);
  world.dispose();
  globalThis.window = previousWindow;
});

test('astronomical demo repeatedly rebases light-year travel and keeps on-foot movement local', async () => {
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
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const engine = {
    world,
    scene,
    camera: new THREE.PerspectiveCamera(),
    input,
    coordinates: new AstronomicalCoordinateSystem(),
    renderSystem,
    fpsCounter: { fps: 60 },
  };
  const demo = await AstronomicalDemo.create(engine, {
    rebaseThreshold: 10,
    rebaseGridSize: 5,
  });
  try {
    world.initialize();
    input.keysDown.add('KeyW');
    demo.setTravelScale('lightYear');
    for (let step = 0; step < 120; step += 1) {
      input.beginStep();
      world.fixedUpdate(1 / 60, input);
      world.update(1 / 60, input);
      input.endStep();
    }

    const shipTransform = world.getComponent(demo.entity, TransformComponent);
    assert.ok(demo.floatingOrigin.shiftCount > 10);
    assert.ok(demo.travelledMetres > 9_460_730_472_580_800);
    assert.ok(
      Math.max(
        Math.abs(shipTransform.position.x),
        Math.abs(shipTransform.position.y),
        Math.abs(shipTransform.position.z),
      ) < demo.floatingOrigin.threshold,
    );
    assert.ok(Number.isFinite(demo.authoritativePosition.cells[2]));
    const authoritativeBeforeManualRebase = demo.authoritativePosition.clone();
    demo.floatingOrigin.rebaseObserver();
    assert.ok(
      demo.authoritativePosition.equals(authoritativeBeforeManualRebase),
    );

    input.keysDown.add('KeyE');
    input.beginStep();
    world.fixedUpdate(1 / 60, input);
    input.endStep();
    input.keysDown.delete('KeyE');
    const playerTransform = world.getComponent(demo.player, TransformComponent);
    const beforeWalk = playerTransform.position.clone();
    input.keysDown.add('KeyW');
    for (let step = 0; step < 60; step += 1) {
      input.beginStep();
      world.fixedUpdate(1 / 60, input);
      world.update(1 / 60, input);
      input.endStep();
    }
    assert.ok(playerTransform.position.distanceTo(beforeWalk) > 1);
    assert.ok(engine.camera.position.toArray().every(Number.isFinite));
  } finally {
    demo.dispose();
    world.dispose();
    input.dispose();
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
