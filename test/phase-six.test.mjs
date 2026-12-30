import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../src/engine/ecs/components.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import { InputManager } from '../src/engine/input/inputManager.js';
import {
  InteractionComponent,
  InteractionSystem,
} from '../src/engine/interactions/interactionSystem.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { World } from '../src/engine/ecs/world.js';
import { IntegratedDemo } from '../src/demos/integratedDemo.js';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';

function setupInput() {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = createBrowserWindow();
  globalThis.document = { pointerLockElement: null };
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const input = new InputManager(canvas, {
    gamepad: { getGamepads: () => [] },
  });
  return {
    input,
    restore() {
      input.dispose();
      globalThis.window = previousWindow;
      globalThis.document = previousDocument;
    },
  };
}

test('interaction prompts honor availability and activate from the interact action', () => {
  const world = new World();
  const scene = new THREE.Scene();
  world.addSystem(new RenderSystem(scene));
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  const entity = world.createEntity('console');
  world.addComponent(
    entity,
    new TransformComponent({
      position: new THREE.Vector3(0, 0, -4),
    }),
  );
  world.addComponent(
    entity,
    new MeshRendererComponent(
      new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial(),
      ),
    ),
  );
  let available = false;
  let activations = 0;
  const target = world.addComponent(
    entity,
    new InteractionComponent({
      prompt: 'USE CONSOLE',
      distance: 5,
      available: () => available,
      interact: () => activations++,
    }),
  );
  const prompts = [];
  const system = world.addSystem(
    new InteractionSystem(world, camera, {
      getActor: () => entity,
      onPrompt: (prompt) => prompts.push(prompt),
    }),
  );
  world.initialize();
  world.update(0, {});
  assert.equal(system.currentTarget, null);
  available = true;
  world.update(0, {});
  assert.equal(system.currentTarget, entity);
  assert.equal(prompts.at(-1), target.prompt);
  system.fixedUpdate(1 / 60, {
    getAction: () => ({ pressed: true }),
  });
  assert.equal(activations, 1);
  available = false;
  system.fixedUpdate(1 / 60, {
    getAction: () => ({ pressed: true }),
  });
  assert.equal(activations, 1);
  world.dispose();
});

test('vehicle ownership rejects unsafe exits and preserves the character on valid exit', () => {
  const fixture = setupInput();
  fixture.input.registerContext('walk', {});
  fixture.input.registerContext('flight', {});
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const ownership = world.addSystem(
    new ControllerOwnership(world, fixture.input, frames),
  );
  const character = world.createEntity('pilot');
  const characterTransform = world.addComponent(
    character,
    new TransformComponent(),
  );
  world.addComponent(character, new PlayerControllerComponent('walk'));
  world.addComponent(character, new ControlTargetComponent());
  const vehicle = world.createEntity('ship');
  world.addComponent(vehicle, new TransformComponent());
  const seat = world.addComponent(
    vehicle,
    new PilotSeatComponent({ context: 'flight' }),
  );
  const vehicleTarget = world.addComponent(
    vehicle,
    new ControlTargetComponent(),
  );
  world.initialize();
  ownership.claimCharacter(character);
  ownership.enterVehicle(character, vehicle);
  const safe = () => false;
  assert.equal(
    ownership.canExitVehicle(character, { isSafePosition: safe }),
    false,
  );
  assert.throws(
    () => ownership.exitVehicle(character, { isSafePosition: safe }),
    /No safe exit/,
  );
  assert.equal(seat.occupant, character);
  assert.equal(vehicleTarget.owner, character);
  assert.equal(fixture.input.activeContext, 'flight');

  const exitPosition = new THREE.Vector3(4, 0, 0);
  ownership.exitVehicle(character, {
    position: exitPosition,
    isSafePosition: (position) => position.equals(exitPosition),
  });
  assert.equal(world.entities.has(character), true);
  assert.equal(seat.occupant, null);
  assert.equal(vehicleTarget.owner, null);
  assert.equal(fixture.input.activeContext, 'walk');
  assert.deepEqual(characterTransform.position.toArray(), [4, 0, 0]);
  world.dispose();
  fixture.restore();
});

test('render interpolation composes local frame motion without mutating physics poses', () => {
  const world = new World();
  const scene = new THREE.Scene();
  const render = world.addSystem(new RenderSystem(scene));
  const frames = new ReferenceFrameSystem(world);
  const parent = world.createEntity('moving frame');
  const parentTransform = world.addComponent(parent, new TransformComponent());
  const child = world.createEntity('camera target');
  const childTransform = world.addComponent(
    child,
    new TransformComponent({ position: new THREE.Vector3(2, 0, 0) }),
  );
  const object = new THREE.Mesh(
    new THREE.BoxGeometry(),
    new THREE.MeshBasicMaterial(),
  );
  world.addComponent(child, new MeshRendererComponent(object));
  frames.attach(child, parent);
  world.addSystem({
    fixedUpdate() {
      parentTransform.rotation.setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.PI / 2,
      );
    },
  });
  world.addSystem(frames);
  world.initialize();
  world.fixedUpdate(1 / 60);
  world.update(1 / 60, null, 0.5);
  const pose = render.getInterpolatedTransform(child, 0.5);
  assert.ok(Math.abs(pose.position.x - Math.SQRT2) < 1e-8);
  assert.ok(Math.abs(pose.position.z + Math.SQRT2) < 1e-8);
  assert.ok(
    childTransform.position.distanceTo(new THREE.Vector3(0, 0, -2)) < 1e-8,
  );
  assert.ok(object.position.distanceTo(pose.position) < 1e-8);

  parentTransform.teleport({ position: new THREE.Vector3(20, 0, 0) });
  assert.ok(render.getInterpolatedTransform(parent, 0).position.x === 20);
  frames.teleport(child, {
    position: new THREE.Vector3(25, 0, -2),
  });
  assert.ok(
    render
      .getInterpolatedTransform(child, 0)
      .position.distanceTo(new THREE.Vector3(25, 0, -2)) < 1e-8,
  );
  world.dispose();
});

test('spaceship collision keeps the ECS transform and physics collider synchronized', async () => {
  const physics = await PhysicsSystem.create();
  const world = new World();
  world.addSystem(new RenderSystem(new THREE.Scene()));
  world.addSystem(physics);
  const ship = world.createEntity('ship');
  const transform = world.addComponent(ship, new TransformComponent());
  const flight = world.addComponent(
    ship,
    new SpaceshipFlightComponent({
      maxSpeed: 30,
      acceleration: 100,
      autoBank: 0,
    }),
  );
  world.addComponent(
    ship,
    new VehicleCollisionComponent({
      halfExtents: new THREE.Vector3(0.5, 0.5, 0.5),
      maxSweepStep: 0.1,
    }),
  );
  physics.createBox(ship, new THREE.Vector3(0.5, 0.5, 0.5), transform);
  const wall = world.createEntity('wall');
  const wallTransform = world.addComponent(
    wall,
    new TransformComponent({ position: new THREE.Vector3(0, 0, -2) }),
  );
  physics.createBox(wall, new THREE.Vector3(3, 3, 0.1), wallTransform);
  world.addSystem(new FlightSystem(physics));
  world.initialize();
  flight.controls.thrust = 1;
  for (let index = 0; index < 180; index++) world.fixedUpdate(1 / 60);
  const collider = physics.requireCollider(ship);
  assert.ok(transform.position.z > -1.6);
  assert.ok(Math.abs(collider.translation().z - transform.position.z) < 1e-5);
  world.dispose();
});

test('lateral flight sweeps against a wall and leaves no stored collision velocity', async () => {
  const physics = await PhysicsSystem.create();
  const world = new World();
  world.addSystem(physics);
  const ship = world.createEntity('ship');
  const transform = world.addComponent(ship, new TransformComponent());
  const flight = world.addComponent(
    ship,
    new SpaceshipFlightComponent({ autoBank: 0 }),
  );
  const extents = new THREE.Vector3(0.5, 0.5, 0.5);
  world.addComponent(
    ship,
    new VehicleCollisionComponent({ halfExtents: extents, maxSweepStep: 0.1 }),
  );
  physics.createBox(ship, extents, transform);
  const wall = world.createEntity('wall');
  const wallTransform = world.addComponent(
    wall,
    new TransformComponent({ position: new THREE.Vector3(2, 0, 0) }),
  );
  physics.createBox(wall, new THREE.Vector3(0.1, 3, 3), wallTransform);
  world.addSystem(new FlightSystem(physics));
  world.initialize();
  flight.controls.strafeX = 1;
  for (let index = 0; index < 180; index++) world.fixedUpdate(1 / 60);
  assert.ok(transform.position.x < 1.6);
  assert.equal(flight.strafeVelocity.length(), 0);
  assert.ok(
    Math.abs(
      physics.requireCollider(ship).translation().x - transform.position.x,
    ) < 1e-5,
  );
  world.dispose();
});

test('vehicle flight states transition from landed through takeoff and landing', () => {
  const world = new World();
  const entity = world.createEntity('ship');
  const transform = world.addComponent(entity, new TransformComponent());
  const flight = world.addComponent(
    entity,
    new SpaceshipFlightComponent({ maxSpeed: 20, acceleration: 100 }),
  );
  const state = world.addComponent(
    entity,
    new SpaceshipStateComponent({
      landingPosition: new THREE.Vector3(0, 0, 0),
      landingRadius: 1000,
    }),
  );
  world.addSystem(new FlightSystem());
  world.initialize();
  flight.controls.thrust = 1;
  for (let index = 0; index < 120; index++) world.fixedUpdate(1 / 60);
  assert.equal(state.state, SpaceshipStateComponent.IN_FLIGHT);
  flight.controls.thrust = 0;
  flight.landingRequested = true;
  for (let index = 0; index < 300; index++) world.fixedUpdate(1 / 60);
  assert.equal(state.state, SpaceshipStateComponent.LANDED);
  assert.deepEqual(transform.position.toArray(), [0, 0, 0]);
  world.dispose();
});

test('ownership switches input actions without carrying interaction edges', () => {
  const fixture = setupInput();
  fixture.input.registerContext('walk', {
    interact: [{ type: 'key', code: 'KeyE' }],
  });
  fixture.input.registerContext('flight', {
    thrust: [{ type: 'key', code: 'KeyE' }],
  });
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const ownership = world.addSystem(
    new ControllerOwnership(world, fixture.input, frames),
  );
  const character = world.createEntity();
  world.addComponent(character, new TransformComponent());
  world.addComponent(character, new PlayerControllerComponent('walk'));
  world.addComponent(character, new ControlTargetComponent());
  const ship = world.createEntity();
  world.addComponent(ship, new TransformComponent());
  world.addComponent(ship, new ControlTargetComponent());
  world.addComponent(ship, new PilotSeatComponent({ context: 'flight' }));
  world.initialize();
  ownership.claimCharacter(character);
  const keyDown = new Event('keydown');
  Object.defineProperty(keyDown, 'code', { value: 'KeyE' });
  window.dispatchEvent(keyDown);
  fixture.input.beginStep();
  assert.equal(fixture.input.getAction('interact').pressed, true);
  ownership.enterVehicle(character, ship);
  assert.equal(fixture.input.getAction('thrust').held, true);
  assert.equal(fixture.input.getAction('thrust').pressed, false);
  assert.equal(fixture.input.getAction('interact').held, false);
  world.dispose();
  fixture.restore();
});

test('integrated demo boards and exits the same character without reloading the scene', async () => {
  const physics = await PhysicsSystem.create();
  const fixture = setupInput();
  const mockedWindow = globalThis.window;
  const mockedDocument = globalThis.document;
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const engine = {
    world,
    scene,
    input: fixture.input,
    camera: new THREE.PerspectiveCamera(70, 1, 0.1, 1000),
    renderSystem,
  };
  const demo = new IntegratedDemo(
    engine,
    { speed: {}, state: {}, device: {}, prompt: {} },
    physics,
  );
  delete globalThis.window;
  delete globalThis.document;
  world.initialize();
  fixture.input.beginStep();
  world.fixedUpdate(1 / 60, fixture.input);
  world.update(1 / 60, fixture.input, 1);
  assert.ok(
    demo.engine.camera.position.distanceTo(demo.playerTransform.position) > 0,
  );
  assert.equal(demo.flightCamera.initialized, false);
  const player = demo.player;
  demo.ownership.enterVehicle(player, demo.shipEntity);
  fixture.input.beginStep();
  world.fixedUpdate(1 / 60, fixture.input);
  world.update(1 / 60, fixture.input, 1);
  assert.equal(world.entities.has(player), true);
  assert.equal(
    world.getComponent(player, PlayerControllerComponent).target,
    demo.shipEntity,
  );
  assert.equal(fixture.input.activeContext, 'integrated.flight');
  assert.equal(demo.flightCamera.initialized, true);
  assert.ok(
    demo.engine.camera.position.distanceTo(
      demo.shipTransform.position.clone().add(demo.seat.position),
    ) < 1e-8,
  );

  const isSafePosition = (position, rotation, vehicle) =>
    demo.isSafeExitPosition(position, rotation, vehicle);
  assert.equal(demo.ownership.canExitVehicle(player, { isSafePosition }), true);
  demo.ownership.exitVehicle(player, { isSafePosition });
  fixture.input.beginStep();
  world.fixedUpdate(1 / 60, fixture.input);
  world.update(1 / 60, fixture.input, 1);
  assert.equal(world.entities.has(player), true);
  assert.equal(
    world.getComponent(player, PlayerControllerComponent).target,
    player,
  );
  assert.equal(fixture.input.activeContext, 'integrated.character');
  assert.equal(demo.flightCamera.initialized, false);
  assert.equal(demo.shipState.state, SpaceshipStateComponent.LANDED);
  demo.dispose();
  world.dispose();
  globalThis.window = mockedWindow;
  globalThis.document = mockedDocument;
  fixture.restore();
});
