import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';
import { World } from '../src/engine/ecs/world.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { SaveManager } from '../src/engine/persistence/saveManager.js';
import { InputManager } from '../src/engine/input/inputManager.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import { generateTerrain } from '../src/engine/procedural/terrain.js';
import { PlayerControllerComponent } from '../src/engine/controllers/controllerOwnership.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
} from '../src/engine/controllers/flightSystem.js';
import { EnvironmentDemo } from '../src/demos/environmentDemo.js';

test('environment demo flies, lands, walks and returns with the same entities', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = createBrowserWindow();
  globalThis.document = { pointerLockElement: null };
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  let padEnabled = false;
  const pad = {
    connected: true,
    mapping: 'standard',
    index: 0,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => ({ value: 0 })),
  };
  const input = new InputManager(canvas, {
    gamepad: { deadzone: 0, getGamepads: () => (padEnabled ? [pad] : []) },
  });
  const world = new World();
  const scene = new THREE.Scene();
  const resources = new ResourceManager();
  const renderSystem = world.addSystem(new RenderSystem(scene, resources));
  const saves = new Map();
  const storage = {
    async list() {
      return [...saves.keys()];
    },
    async read(id) {
      if (!saves.has(id)) throw new Error(`Missing save: ${id}`);
      return structuredClone(saves.get(id));
    },
    async write(id, document) {
      saves.set(id, structuredClone(document));
    },
    async backup(id) {
      return this.read(id);
    },
  };
  const engine = {
    world,
    scene,
    input,
    resourceManager: resources,
    renderSystem,
    coordinates: new AstronomicalCoordinateSystem(),
    serialization: createDefaultSerializationRegistry(),
    simulationPaused: false,
    pauseSimulation() {
      this.simulationPaused = true;
    },
    resumeSimulation() {
      this.simulationPaused = false;
    },
    camera: new THREE.PerspectiveCamera(70, 1, 0.1, 1000),
    fpsCounter: { fps: 60 },
    workerPool: {
      submit(_type, payload, options) {
        options.onStart?.();
        return {
          id: `${payload.chunkX},${payload.chunkZ}`,
          promise: generateTerrain(payload, {
            signal: options.signal,
            yieldControl: () => Promise.resolve(),
          }),
          cancel() {},
        };
      },
      setPriority() {},
    },
  };
  engine.saveManager = new SaveManager({
    storage,
    serializationRegistry: engine.serialization,
    world,
    coordinates: engine.coordinates,
  });
  const physics = await PhysicsSystem.create();
  const debug = { textContent: '' };
  const demo = new EnvironmentDemo(
    engine,
    { speed: {}, state: {}, device: {}, prompt: {} },
    physics,
    debug,
  );
  const key = (type, code) => {
    const event = new Event(type);
    Object.defineProperty(event, 'code', { value: code });
    window.dispatchEvent(event);
  };
  const step = async (count = 1) => {
    for (let i = 0; i < count; i++) {
      input.beginStep();
      world.fixedUpdate(1 / 60, input);
      input.endStep();
      world.update(1 / 60, input);
      await Promise.resolve();
    }
  };
  const until = async (predicate, limit, label) => {
    for (let i = 0; i < limit; i++) {
      if (predicate()) return;
      await step();
    }
    assert.fail(
      `${label}: z=${demo.base.shipTransform.position.z}, location=${demo.current}, state=${demo.base.shipState.state}, error=${demo.failure}`,
    );
  };
  const turnTo = async (target) => {
    key('keydown', 'KeyW');
    await until(
      () => demo.base.shipTransform.position.y >= 4,
      150,
      'takeoff lift',
    );
    key('keyup', 'KeyW');
    key('keydown', 'KeyS');
    padEnabled = true;
    const flight = world.getComponent(
      demo.base.shipEntity,
      SpaceshipFlightComponent,
    );
    let aligned = false;
    for (let i = 0; i < 500; i++) {
      const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(
        demo.base.shipTransform.rotation,
      );
      const angle = Math.atan2(-direction.x, -direction.z);
      const difference =
        THREE.MathUtils.euclideanModulo(target - angle + Math.PI, 2 * Math.PI) -
        Math.PI;
      pad.axes[0] = -THREE.MathUtils.clamp(difference * 2, -1, 1);
      if (Math.abs(difference) < 0.003 && Math.abs(flight.steering.y) < 0.02) {
        aligned = true;
        break;
      }
      await step();
    }
    assert.equal(aligned, true, 'ship can turn with standard gamepad steering');
    pad.axes[0] = 0;
    await step(15);
    padEnabled = false;
    key('keyup', 'KeyS');
  };
  try {
    world.initialize();
    await demo.initialize();
    const player = demo.base.player;
    const ship = demo.base.shipEntity;
    await step(10);
    const savedShipPosition = demo.base.shipTransform.position.clone();
    const persistentEntityCount = world.entities.size;
    demo.modifyTestBeacon();
    await demo.saveSelectedSlot();
    demo.base.shipTransform.position.set(800, 900, 1000);
    await demo.restoreEnvironment('local space');
    assert.equal(demo.current, 'local space');
    demo.modifyTestBeacon();
    await demo.loadSelectedSlot();
    assert.ok(
      demo.base.shipTransform.position.distanceTo(savedShipPosition) < 1e-8,
    );
    assert.equal(demo.current, 'hangar');
    assert.equal(demo.testBeaconEdits, 1);
    assert.equal(world.entities.size, persistentEntityCount);
    assert.equal(engine.simulationPaused, false);
    await demo.restoreEnvironment('local space');
    assert.equal(demo.current, 'local space');
    await demo.restoreEnvironment('hangar');
    assert.equal(demo.current, 'hangar');
    key('keydown', 'KeyW');
    await step(132);
    key('keyup', 'KeyW');
    await step(3);
    assert.equal(demo.base.interactionSystem.currentTarget, ship);
    key('keydown', 'KeyE');
    await step();
    key('keyup', 'KeyE');
    await step();
    assert.equal(
      world.getComponent(player, PlayerControllerComponent).target,
      ship,
    );
    for (let trip = 0; trip < 2; trip++) {
      if (trip) await turnTo(0);
      key('keydown', 'KeyW');
      await until(() => demo.current === 'terrain', 1500, 'enter terrain');
      assert.ok(demo.terrain.isReady());
      assert.ok(demo.terrain.manager.getStats().activeChunks >= 9);
      await until(
        () => demo.base.shipTransform.position.z < -251,
        600,
        'approach pad',
      );
      key('keyup', 'KeyW');
      key('keydown', 'KeyL');
      await step();
      key('keyup', 'KeyL');
      await until(
        () => demo.base.shipState.state === SpaceshipStateComponent.LANDED,
        600,
        'land',
      );
      await until(
        () =>
          demo.base.interactionSystem.currentTarget === demo.base.exitEntity,
        120,
        'exit prompt',
      );
      key('keydown', 'KeyE');
      await step();
      key('keyup', 'KeyE');
      await step();
      assert.equal(
        world.getComponent(player, PlayerControllerComponent).target,
        player,
      );

      const starting = demo.base.playerTransform.position.clone();
      key('keydown', 'KeyW');
      await step(150);
      key('keyup', 'KeyW');
      assert.ok(demo.base.playerTransform.position.distanceTo(starting) > 2);
      assert.equal(demo.base.character.grounded, true);
      assert.match(debug.textContent, /TERRAIN CHUNKS [1-9]/);
      assert.equal(
        world.getComponent(player, PlayerControllerComponent).target,
        player,
      );
      key('keydown', 'KeyS');
      await step(150);
      key('keyup', 'KeyS');
      await step(20);
      padEnabled = true;
      pad.axes[2] = -1;
      await until(
        () => demo.base.interactionSystem.currentTarget === ship,
        100,
        'look at ship',
      );
      pad.axes[2] = 0;
      padEnabled = false;
      key('keydown', 'KeyE');
      await step();
      key('keyup', 'KeyE');
      await step();
      assert.equal(
        world.getComponent(player, PlayerControllerComponent).target,
        ship,
      );
      await turnTo(Math.PI);
      key('keydown', 'KeyW');
      await until(() => demo.current === 'hangar', 1800, 'return to hangar');
      assert.equal(demo.base.player, player);
      assert.equal(demo.base.shipEntity, ship);
      assert.equal(
        world.getComponent(player, PlayerControllerComponent).target,
        ship,
      );
      key('keyup', 'KeyW');
      key('keydown', 'KeyW');
      await until(
        () => demo.base.shipTransform.position.z > -10,
        300,
        'approach hangar pad',
      );
      key('keyup', 'KeyW');
      key('keydown', 'KeyL');
      await step();
      key('keyup', 'KeyL');
      await until(
        () => demo.base.shipState.state === SpaceshipStateComponent.LANDED,
        600,
        'land in hangar',
      );
      assert.equal(demo.environments.get('terrain').state, 'Unloaded');
    }
    demo.dispose();
    world.update(0, input);
    assert.equal(resources.getStats().resources, 0);
    assert.equal(physics.physics, null);
    const revisitPhysics = await PhysicsSystem.create();
    const revisit = new EnvironmentDemo(
      engine,
      { speed: {}, state: {}, device: {}, prompt: {} },
      revisitPhysics,
      debug,
    );
    await revisit.initialize();
    await step(2);
    revisit.dispose();
    world.update(0, input);
    assert.equal(resources.getStats().resources, 0);
  } finally {
    if (!demo.disposed) demo.dispose();
    engine.saveManager.dispose();
    if (!world.isDisposed) world.dispose();
    input.dispose();
    resources.dispose();
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('terrain entry waits for colliders and recovers after generation failure', async () => {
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
  const renderSystem = world.addSystem(new RenderSystem(scene, resources));
  let release;
  let failOnce = true;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const engine = {
    world,
    scene,
    input,
    resourceManager: resources,
    renderSystem,
    camera: new THREE.PerspectiveCamera(70, 1, 0.1, 1000),
    fpsCounter: { fps: 60 },
    workerPool: {
      submit(_type, payload, options) {
        options.onStart?.();
        return {
          id: `${payload.chunkX},${payload.chunkZ}`,
          promise: waiting.then(() => {
            if (failOnce) {
              failOnce = false;
              throw new Error('test generation failure');
            }
            return generateTerrain(payload, {
              signal: options.signal,
              yieldControl: () => Promise.resolve(),
            });
          }),
          cancel() {},
        };
      },
      setPriority() {},
    },
  };
  const physics = await PhysicsSystem.create();
  const demo = new EnvironmentDemo(
    engine,
    { speed: {}, state: {}, device: {}, prompt: {} },
    physics,
    { textContent: '' },
  );
  const step = async (count) => {
    for (let i = 0; i < count; i++) {
      input.beginStep();
      world.fixedUpdate(1 / 60, input);
      input.endStep();
      world.update(1 / 60, input);
      await Promise.resolve();
    }
  };
  try {
    world.initialize();
    await demo.initialize();
    demo.base.ownership.enterVehicle(demo.base.player, demo.base.shipEntity);
    demo.base.shipTransform.teleport({
      position: new THREE.Vector3(0, 0.65, -125),
    });
    const down = new Event('keydown');
    Object.defineProperty(down, 'code', { value: 'KeyW' });
    window.dispatchEvent(down);
    await step(900);
    assert.equal(demo.current, 'local space');
    assert.equal(demo.environments.get('terrain').state, 'Preparing');
    assert.ok(demo.base.shipTransform.position.z > -185);
    assert.equal(physics.colliders.has(demo.terrainGate.entity), true);
    release();
    for (let i = 0; i < 200 && !demo.failure; i++) await step(1);
    assert.match(demo.failure, /test generation failure/);
    assert.equal(demo.current, 'local space');
    assert.equal(physics.colliders.has(demo.terrainGate.entity), true);
    demo.base.shipTransform.teleport({
      position: new THREE.Vector3(0, 0.65, -80),
    });
    await step(5);
    assert.equal(demo.failure, null);
    demo.base.shipTransform.teleport({
      position: new THREE.Vector3(0, 0.65, -125),
    });
    for (let i = 0; i < 400 && demo.current !== 'terrain'; i++) await step(1);
    assert.equal(demo.current, 'terrain');
    assert.ok(demo.terrain.isReady());
    assert.equal(physics.colliders.has(demo.terrainGate.entity), false);
  } finally {
    release();
    demo.dispose();
    world.update(0, input);
    world.dispose();
    input.dispose();
    resources.dispose();
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
