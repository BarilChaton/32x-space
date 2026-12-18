import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import {
  CharacterComponent,
  CharacterSystem,
} from '../src/engine/controllers/characterSystem.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
import { CHARACTER_BINDINGS } from '../src/engine/controllers/characterSystem.js';
import { InputManager } from '../src/engine/input/inputManager.js';
import { CharacterDemo } from '../src/demos/characterDemo.js';
import { FirstPersonCamera } from '../src/engine/cameras/firstPersonCamera.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { FLIGHT_BINDINGS } from '../src/demos/flightDemo.js';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';

async function setup() {
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const physics = world.addSystem(await PhysicsSystem.create());
  world.addSystem(new CharacterSystem(physics));
  const floor = world.createEntity('floor');
  const floorTransform = world.addComponent(
    floor,
    new TransformComponent({
      position: new THREE.Vector3(0, -0.5, 0),
    }),
  );
  physics.createBox(floor, new THREE.Vector3(10, 0.5, 10), floorTransform);
  const player = world.createEntity('player');
  const transform = world.addComponent(
    player,
    new TransformComponent({
      position: new THREE.Vector3(0, 2, 0),
    }),
  );
  const character = world.addComponent(player, new CharacterComponent());
  world.addComponent(player, new ControlTargetComponent()).owner = player;
  const actions = {};
  const input = {
    getAction(name) {
      return actions[name] ?? { value: 0, held: false, pressed: false };
    },
  };
  world.initialize();
  return {
    world,
    frames,
    physics,
    floor,
    player,
    transform,
    character,
    actions,
    input,
  };
}

function step(fixture, count = 1) {
  for (let i = 0; i < count; i++)
    fixture.world.fixedUpdate(1 / 60, fixture.input);
}

test('character falls, lands, walks and jumps with collision resolution', async () => {
  const f = await setup();
  step(f, 120);
  assert.equal(f.character.grounded, true);
  assert.ok(Math.abs(f.transform.position.y - 0.92) < 0.05);
  f.actions.forward = { value: 1, held: true };
  step(f, 60);
  assert.ok(f.transform.position.z < -2);
  f.actions.jump = { value: 1, held: true, pressed: true };
  const y = f.transform.position.y;
  step(f);
  f.actions.jump.pressed = false;
  step(f, 10);
  assert.ok(f.transform.position.y > y + 0.3);
  f.world.dispose();
});

test('physics removes colliders on entity destruction and disposal', async () => {
  const f = await setup();
  step(f);
  assert.equal(f.physics.colliders.size, 2);
  f.world.destroyEntity(f.player);
  assert.equal(f.physics.colliders.size, 1);
  assert.equal(f.physics.controllers.size, 0);
  f.world.dispose();
  assert.equal(f.physics.physics, null);
});

test('a wall blocks movement and standing is prevented beneath a low ceiling', async () => {
  const f = await setup();
  const wall = f.world.createEntity('wall');
  const wallTransform = f.world.addComponent(
    wall,
    new TransformComponent({
      position: new THREE.Vector3(0, 1, -2),
    }),
  );
  f.physics.createBox(wall, new THREE.Vector3(4, 1, 0.1), wallTransform);
  step(f, 120);
  f.actions.forward = { value: 1, held: true };
  step(f, 120);
  assert.ok(f.transform.position.z > -1.65);
  f.actions.forward = { value: 0 };
  f.actions.crouch = { value: 1, held: true };
  step(f, 60);
  assert.equal(f.character.crouched, true);
  const roof = f.world.createEntity('roof');
  const roofTransform = f.world.addComponent(
    roof,
    new TransformComponent({
      position: f.transform.position.clone().setY(1.35),
    }),
  );
  f.physics.createBox(roof, new THREE.Vector3(2, 0.1, 2), roofTransform);
  step(f, 2);
  f.actions.crouch = { value: 0, held: false };
  step(f, 5);
  assert.equal(f.character.crouched, true);
  f.world.destroyEntity(roof);
  step(f, 5);
  assert.equal(f.character.crouched, false);
  f.world.dispose();
});

test('crouch camera stays inside the capsule during its smooth transition', async () => {
  const f = await setup();
  step(f, 120);
  const camera = new THREE.PerspectiveCamera();
  const view = new FirstPersonCamera(camera, { headBob: true });
  view.update(f.transform, 1 / 60, f.character);
  f.actions.crouch = { value: 1, held: true };
  step(f);
  f.character.speed = f.character.config.walkSpeed;
  view.update(f.transform, 1 / 10000, f.character);
  const top =
    f.transform.position.y +
    f.character.config.crouchingHalfHeight +
    f.character.config.radius;
  assert.ok(camera.position.y <= top - f.character.config.offset + 1e-6);
  f.world.dispose();
});

test('gravity direction can point sideways', async () => {
  const f = await setup();
  const wall = f.world.createEntity('gravity surface');
  const transform = f.world.addComponent(
    wall,
    new TransformComponent({
      position: new THREE.Vector3(5, 2, 0),
    }),
  );
  f.physics.createBox(wall, new THREE.Vector3(0.5, 5, 5), transform);
  f.character.config.gravity.set(18, 0, 0);
  step(f, 150);
  assert.ok(Math.abs(f.transform.position.x - 3.58) < 0.08);
  assert.equal(f.character.grounded, true);
  f.world.dispose();
});

test('floating-origin rebasing preserves character frame and ground support', async () => {
  const f = await setup();
  const parent = f.world.createEntity('frame');
  f.world.addComponent(parent, new TransformComponent());
  f.frames.attach(f.floor, parent);
  f.frames.attach(f.player, parent);
  const characterSystem = f.world.systems.find(
    (system) => system instanceof CharacterSystem,
  );
  const floating = new FloatingOriginSystem(f.world, {
    automatic: false,
    frames: f.frames,
    physics: f.physics,
  });
  floating.registerParticipant(characterSystem);
  step(f, 120);
  assert.equal(f.character.grounded, true);
  const relative = f.transform.position.clone();
  const velocity = f.character.velocity.clone();
  floating.rebase(new THREE.Vector3(100, 50, -30));
  assert.ok(f.character.velocity.distanceTo(velocity) < 1e-12);
  step(f);
  assert.equal(f.character.grounded, true);
  assert.ok(
    f.transform.position
      .clone()
      .add(new THREE.Vector3(100, 50, -30))
      .distanceTo(relative) < 0.02,
  );
  floating.dispose();
  f.world.dispose();
});

test('character climbs a low step', async () => {
  const f = await setup();
  const stair = f.world.createEntity('step');
  const transform = f.world.addComponent(
    stair,
    new TransformComponent({
      position: new THREE.Vector3(0, 0.1, -2),
    }),
  );
  f.physics.createBox(stair, new THREE.Vector3(2, 0.1, 0.8), transform);
  step(f, 120);
  f.actions.forward = { value: 1, held: true };
  step(f, 45);
  assert.ok(f.transform.position.z < -1.6);
  assert.ok(f.transform.position.y > 1.05);
  f.world.dispose();
});

test('character can climb a shallow ramp', async () => {
  const f = await setup();
  f.transform.position.z = 3;
  const ramp = f.world.createEntity('ramp');
  const transform = f.world.addComponent(
    ramp,
    new TransformComponent({
      position: new THREE.Vector3(0, 0.6, -1.5),
      rotation: new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        0.3,
      ),
    }),
  );
  f.physics.createBox(ramp, new THREE.Vector3(2, 0.1, 2), transform);
  step(f, 120);
  f.actions.forward = { value: 1, held: true };
  step(f, 70);
  assert.ok(f.transform.position.z < -0.5);
  assert.ok(f.transform.position.y > 1.15);
  f.world.dispose();
});

test('unowned characters ignore movement and jumping input', async () => {
  const f = await setup();
  step(f, 120);
  f.world.getComponent(f.player, ControlTargetComponent).owner = null;
  f.actions.forward = { value: 1, held: true };
  f.actions.jump = { value: 1, held: true, pressed: true };
  const position = f.transform.position.clone();
  step(f, 60);
  assert.ok(f.transform.position.distanceTo(position) < 0.03);
  f.world.dispose();
});

test('deceleration is independent of acceleration', async () => {
  const f = await setup();
  f.character.config.acceleration = 2;
  f.character.config.deceleration = 60;
  step(f, 120);
  f.actions.forward = { value: 1, held: true };
  step(f, 60);
  assert.ok(f.character.speed > 1);
  f.actions.forward = { value: 0 };
  step(f, 3);
  assert.ok(f.character.speed < 0.1);
  f.world.dispose();
});

test('mouse look observes sensitivity, inversion and pitch limits', async () => {
  const f = await setup();
  const oldDocument = globalThis.document;
  const canvas = {};
  globalThis.document = { pointerLockElement: canvas };
  f.input.canvas = canvas;
  f.input.getMouseDelta = () => ({ x: 100, y: 1000 });
  f.character.config.mouseSensitivity = 0.01;
  f.character.config.invertY = true;
  f.character.config.pitchLimit = 0.5;
  step(f);
  assert.ok(Math.abs(f.character.yaw + 1) < 0.001);
  assert.equal(f.character.pitch, 0.5);
  globalThis.document = oldDocument;
  f.world.dispose();
});

test('an attached character follows its moving reference frame', async () => {
  const f = await setup();
  const parent = f.world.createEntity('room');
  const room = f.world.addComponent(parent, new TransformComponent());
  f.frames.attach(f.player, parent);
  step(f, 120);
  const x = f.transform.position.x;
  room.position.x = 2;
  step(f);
  assert.ok(Math.abs(f.transform.position.x - x - 2) < 0.01);
  f.world.dispose();
});

test('translation of a reference frame sweeps the character against walls', async () => {
  const f = await setup();
  f.character.config.gravity.set(0, 0, 0);
  const parent = f.world.createEntity('moving room');
  const room = f.world.addComponent(parent, new TransformComponent());
  const wall = f.world.createEntity('wall');
  const wallTransform = f.world.addComponent(
    wall,
    new TransformComponent({ position: new THREE.Vector3(1, 2, 0) }),
  );
  f.physics.createBox(wall, new THREE.Vector3(0.1, 2, 3), wallTransform);
  f.frames.attach(f.player, parent);
  step(f, 2);
  room.position.x = 3;
  step(f);
  assert.ok(f.transform.position.x < 0.6, `x=${f.transform.position.x}`);
  step(f, 60);
  assert.ok(
    f.transform.position.x < 0.6,
    `drifted to x=${f.transform.position.x}`,
  );
  f.world.dispose();
});

test('rotation of a reference frame sweeps the character along its arc', async () => {
  const f = await setup();
  f.character.config.gravity.set(0, 0, 0);
  f.transform.position.set(2, 2, 0);
  const parent = f.world.createEntity('rotating room');
  const room = f.world.addComponent(parent, new TransformComponent());
  const wall = f.world.createEntity('wall on arc');
  const wallTransform = f.world.addComponent(
    wall,
    new TransformComponent({
      position: new THREE.Vector3(Math.SQRT2, 2, -Math.SQRT2),
    }),
  );
  f.physics.createBox(wall, new THREE.Vector3(0.2, 2, 0.2), wallTransform);
  f.frames.attach(f.player, parent);
  step(f, 2);
  room.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  step(f);
  assert.ok(
    f.transform.position.distanceTo(new THREE.Vector3(0, 2, -2)) > 0.15,
    `unimpeded rotation: ${f.transform.position.toArray()}`,
  );
  f.world.dispose();
});

test('a rotating frame cannot rotate the capsule through a nearby wall', async () => {
  const f = await setup();
  f.character.config.gravity.set(0, 0, 0);
  const room = f.world.createEntity('room');
  const roomTransform = f.world.addComponent(
    room,
    new TransformComponent({
      position: new THREE.Vector3(0, 2, 0),
    }),
  );
  const wall = f.world.createEntity('wall');
  const wallTransform = f.world.addComponent(
    wall,
    new TransformComponent({ position: new THREE.Vector3(0.75, 2, 0) }),
  );
  f.physics.createBox(wall, new THREE.Vector3(0.1, 2, 2), wallTransform);
  f.frames.attach(f.player, room);
  step(f, 2);
  roomTransform.rotation.setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    Math.PI / 2,
  );
  step(f);
  assert.ok(Math.abs(f.transform.position.x) < 0.1);
  assert.ok(
    f.physics.capsuleClear(
      f.player,
      f.transform.position,
      f.transform.rotation,
      f.character.config.standingHalfHeight,
      f.character.config.radius,
    ),
  );
  f.world.dispose();
});

test('local frame position changes are swept against obstacles in the same frame', async () => {
  const f = await setup();
  f.character.config.gravity.set(0, 0, 0);
  const room = f.world.createEntity('room');
  f.world.addComponent(room, new TransformComponent());
  const wall = f.world.createEntity('room wall');
  const wallTransform = f.world.addComponent(
    wall,
    new TransformComponent({ position: new THREE.Vector3(1, 2, 0) }),
  );
  f.physics.createBox(wall, new THREE.Vector3(0.1, 2, 2), wallTransform);
  f.frames.attach(wall, room);
  f.frames.attach(f.player, room);
  step(f, 2);
  f.world.getComponent(f.player, ReferenceFrameComponent).position.x += 3;
  step(f);
  assert.ok(f.transform.position.x < 0.6);
  f.world.dispose();
});

test('support within the character frame does not carry the character twice', async () => {
  const f = await setup();
  const room = f.world.createEntity('room');
  const roomTransform = f.world.addComponent(room, new TransformComponent());
  const platform = f.world.createEntity('platform in room');
  const platformTransform = f.world.addComponent(
    platform,
    new TransformComponent({ position: new THREE.Vector3(0, 0.4, 0) }),
  );
  f.physics.createBox(
    platform,
    new THREE.Vector3(3, 0.2, 3),
    platformTransform,
  );
  f.frames.attach(platform, room);
  f.frames.attach(f.player, room);
  step(f, 120);
  assert.equal(f.character.grounded, true);
  const start = f.transform.position.x;
  roomTransform.position.x += 0.2;
  step(f);
  assert.ok(Math.abs(f.transform.position.x - start - 0.2) < 0.01);
  f.world.getComponent(platform, ReferenceFrameComponent).position.x += 0.1;
  roomTransform.position.x += 0.2;
  step(f);
  assert.ok(Math.abs(f.transform.position.x - start - 0.5) < 0.02);
  f.world.dispose();
});

test('a moving room with its own floor still sweeps against an external wall', async () => {
  const f = await setup();
  f.world.destroyEntity(f.floor);
  const room = f.world.createEntity('room');
  const roomTransform = f.world.addComponent(room, new TransformComponent());
  const floor = f.world.createEntity('room floor');
  const floorTransform = f.world.addComponent(
    floor,
    new TransformComponent({ position: new THREE.Vector3(0, -0.5, 0) }),
  );
  f.physics.createBox(floor, new THREE.Vector3(10, 0.5, 10), floorTransform);
  f.frames.attach(floor, room);
  f.frames.attach(f.player, room);
  const wall = f.world.createEntity('external wall');
  const wallTransform = f.world.addComponent(
    wall,
    new TransformComponent({ position: new THREE.Vector3(1, 1, 0) }),
  );
  f.physics.createBox(wall, new THREE.Vector3(0.1, 2, 4), wallTransform);
  step(f, 120);
  assert.equal(f.character.grounded, true);
  roomTransform.position.x += 3;
  step(f);
  assert.ok(f.transform.position.x < 0.6);
  assert.equal(f.character.grounded, true);
  f.world.dispose();
});

test('a rotating frame returns the character without accumulated drift', async () => {
  const f = await setup();
  f.character.config.gravity.set(0, 0, 0);
  f.transform.position.set(2, 2, 0);
  const room = f.world.createEntity('room');
  const roomTransform = f.world.addComponent(room, new TransformComponent());
  f.frames.attach(f.player, room);
  step(f, 2);
  for (let i = 1; i <= 360; i++) {
    roomTransform.rotation.setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      (i * Math.PI) / 180,
    );
    step(f);
  }
  assert.ok(
    f.transform.position.distanceTo(new THREE.Vector3(2, 2, 0)) < 0.005,
  );
  f.world.dispose();
});

test('a grounded character is carried by a moving collider', async () => {
  const f = await setup();
  const platform = f.world.createEntity('moving platform');
  const transform = f.world.addComponent(
    platform,
    new TransformComponent({
      position: new THREE.Vector3(0, 0.4, 0),
    }),
  );
  f.physics.createBox(platform, new THREE.Vector3(1, 0.2, 1), transform);
  step(f, 120);
  assert.equal(f.character.grounded, true);
  const start = f.transform.position.x;
  for (let i = 0; i < 30; i++) {
    transform.position.x += 0.02;
    step(f);
  }
  assert.ok(f.transform.position.x > start + 0.45);
  f.world.dispose();
});

test('releasing an old controller preserves the newer active input context', () => {
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const input = {
    contexts: new Map([
      ['old.character', {}],
      ['old.flight', {}],
      ['streaming.walk', {}],
    ]),
    activeContext: null,
    activateContext(name) {
      this.activeContext = name;
    },
    deactivateContext() {
      this.activeContext = null;
    },
  };
  const oldOwnership = world.addSystem(
    new ControllerOwnership(world, input, frames),
  );
  const oldCharacter = world.createEntity('old character');
  world.addComponent(oldCharacter, new TransformComponent());
  world.addComponent(
    oldCharacter,
    new PlayerControllerComponent('old.character'),
  );
  world.addComponent(oldCharacter, new ControlTargetComponent());
  oldOwnership.claimCharacter(oldCharacter);
  const ship = world.createEntity('old ship');
  world.addComponent(ship, new TransformComponent());
  world.addComponent(ship, new ControlTargetComponent());
  world.addComponent(ship, new PilotSeatComponent({ context: 'old.flight' }));
  oldOwnership.enterVehicle(oldCharacter, ship);

  const newOwnership = world.addSystem(
    new ControllerOwnership(world, input, frames),
  );
  const newCharacter = world.createEntity('streaming character');
  world.addComponent(newCharacter, new TransformComponent());
  world.addComponent(
    newCharacter,
    new PlayerControllerComponent('streaming.walk'),
  );
  world.addComponent(newCharacter, new ControlTargetComponent());
  newOwnership.claimCharacter(newCharacter);
  world.destroyEntity(oldCharacter);

  assert.equal(input.activeContext, 'streaming.walk');
  world.dispose();
});

test('standard gamepad buttons map to the character action context', () => {
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.window = createBrowserWindow();
  globalThis.document = { pointerLockElement: null };
  const canvas = new EventTarget();
  const buttons = Array.from({ length: 16 }, (_, index) => ({
    value: [0, 1, 2, 10].includes(index) ? 1 : 0,
  }));
  const input = new InputManager(canvas, {
    gamepad: {
      getGamepads: () => [
        {
          index: 0,
          connected: true,
          mapping: 'standard',
          axes: [0, -1, 0.5, 0],
          buttons,
        },
      ],
    },
  });
  input.registerContext('walk', CHARACTER_BINDINGS);
  input.activateContext('walk');
  input.beginStep();
  for (const name of ['forward', 'jump', 'crouch', 'interact', 'sprint'])
    assert.equal(input.getAction(name).held, true);
  assert.ok(input.getAction('lookX').value > 0);
  input.dispose();
  globalThis.window = oldWindow;
  globalThis.document = oldDocument;
});

test('ownership switches flight and character input without stale movement', async () => {
  const f = await setup();
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.window = createBrowserWindow();
  globalThis.document = { pointerLockElement: null };
  const canvas = new EventTarget();
  const input = new InputManager(canvas, {
    gamepad: { getGamepads: () => [] },
  });
  input.registerContext('walk', CHARACTER_BINDINGS);
  input.registerContext('flight', FLIGHT_BINDINGS);
  f.world.getComponent(f.player, ControlTargetComponent).owner = null;
  f.world.addComponent(f.player, new PlayerControllerComponent('walk'));
  const ownership = f.world.addSystem(
    new ControllerOwnership(f.world, input, f.frames),
  );
  const ship = f.world.createEntity('ship');
  const shipTransform = f.world.addComponent(
    ship,
    new TransformComponent({
      position: new THREE.Vector3(0, 3, 0),
    }),
  );
  f.world.addComponent(ship, new ControlTargetComponent());
  f.world.addComponent(ship, new PilotSeatComponent({ context: 'flight' }));
  ownership.claimCharacter(f.player);
  const key = new Event('keydown');
  Object.defineProperty(key, 'code', { value: 'KeyW' });
  window.dispatchEvent(key);
  input.beginStep();
  f.world.fixedUpdate(1 / 60, input);
  input.endStep();
  ownership.enterVehicle(f.player, ship);
  input.beginStep();
  assert.equal(input.getAction('thrust').held, true);
  assert.equal(input.getAction('forward').held, false);
  f.world.fixedUpdate(1 / 60, input);
  input.endStep();
  assert.equal(f.physics.controllers.has(f.player), false);
  const seated = f.transform.position.clone();
  for (let i = 0; i < 10; i++) {
    input.beginStep();
    f.world.fixedUpdate(1 / 60, input);
    input.endStep();
  }
  assert.ok(f.transform.position.distanceTo(seated) < 1e-6);
  ownership.exitVehicle(f.player);
  input.beginStep();
  assert.equal(input.getAction('forward').held, true);
  assert.equal(input.getAction('forward').pressed, false);
  assert.equal(input.getAction('thrust').held, false);
  f.world.fixedUpdate(1 / 60, input);
  input.endStep();
  for (let i = 0; i < 30; i++) {
    input.beginStep();
    f.world.fixedUpdate(1 / 60, input);
    input.endStep();
  }
  assert.ok(f.transform.position.z < seated.z - 0.5);
  assert.deepEqual(shipTransform.position.toArray(), [0, 3, 0]);
  f.world.removeSystem(ownership);
  f.world.dispose();
  input.dispose();
  globalThis.window = oldWindow;
  globalThis.document = oldDocument;
});

test('character demo initializes and releases its physics and scene', async () => {
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.window = createBrowserWindow();
  globalThis.document = { pointerLockElement: null };
  const canvas = new EventTarget();
  const input = new InputManager(canvas, {
    gamepad: { getGamepads: () => [] },
  });
  const world = new World();
  const engine = {
    world,
    input,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
  };
  const physics = await PhysicsSystem.create();
  world.initialize();
  const demo = new CharacterDemo(
    engine,
    { speed: {}, grounded: {}, frame: {} },
    physics,
  );
  for (let i = 0; i < 120; i++) {
    input.beginStep();
    world.fixedUpdate(1 / 60, input);
    input.endStep();
  }
  world.update(1 / 60, input);
  assert.equal(demo.character.grounded, true);
  assert.equal(
    demo.movingMesh.position.x,
    world.getComponent(demo.platform, TransformComponent).position.x,
  );
  demo.dispose();
  assert.equal(world.entities.size, 0);
  assert.equal(physics.physics, null);
  assert.equal(engine.scene.children.length, 0);
  world.dispose();
  input.dispose();
  globalThis.window = oldWindow;
  globalThis.document = oldDocument;
});
