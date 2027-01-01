import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { TransformComponent } from '../src/engine/ecs/components.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import { FirstPersonCamera } from '../src/engine/cameras/firstPersonCamera.js';
import { FlightCamera } from '../src/engine/cameras/flightCamera.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import {
  GamepadManager,
  shapeAxis,
} from '../src/engine/input/gamepadManager.js';
import { InputManager } from '../src/engine/input/inputManager.js';
import { World } from '../src/engine/ecs/world.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
import {
  FlightDemo,
  FLIGHT_BINDINGS,
  FLIGHT_DEMO_SHIP_DIMENSIONS_METRES,
  shapeMouseSteering,
} from '../src/demos/flightDemo.js';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';
import { GameEnvironment } from '../src/game/gameEnvironment.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../src/game/travel/propulsionState.js';

function pad(axes = [0, 0, 0, 0], buttons = []) {
  return {
    index: 0,
    connected: true,
    mapping: 'standard',
    axes,
    buttons: Array.from({ length: 16 }, (_, index) => ({
      value: buttons[index] ?? 0,
    })),
  };
}

function setupInput(bindings, getGamepads) {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = createBrowserWindow();
  globalThis.document = { pointerLockElement: null };
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const input = new InputManager(canvas, {
    bindings,
    gamepad: { getGamepads },
  });
  return {
    input,
    key(type, code) {
      const event = new Event(type);
      Object.defineProperty(event, 'code', { value: code });
      window.dispatchEvent(event);
    },
    cleanup() {
      input.dispose();
      globalThis.window = previousWindow;
      globalThis.document = previousDocument;
    },
  };
}

test('pointer-locked mouse bindings ignore the click that captures the mouse', () => {
  const { input, cleanup } = setupInput(
    { selectTarget: FLIGHT_BINDINGS.selectTarget },
    () => [],
  );
  const pointer = (target, type) => {
    const event = new Event(type);
    Object.defineProperty(event, 'button', { value: 0 });
    target.dispatchEvent(event);
  };
  try {
    pointer(input.canvas, 'pointerdown');
    document.pointerLockElement = input.canvas;
    input.beginStep();
    assert.equal(input.getAction('selectTarget').pressed, false);
    input.endStep();
    pointer(window, 'pointerup');
    pointer(input.canvas, 'pointerdown');
    pointer(window, 'pointerup');
    input.beginStep();
    assert.equal(input.getAction('selectTarget').pressed, true);
    input.endStep();
    input.beginStep();
    assert.equal(input.getAction('selectTarget').pressed, false);
  } finally {
    cleanup();
  }
});

test('action bindings combine keyboard, analog triggers and controller button combinations', () => {
  let current = pad();
  const { input, key, cleanup } = setupInput(
    {
      thrust: [
        { type: 'key', code: 'KeyW' },
        { type: 'button', index: 7 },
      ],
      combo: [
        { type: 'button', index: 1, modifiers: [{ type: 'button', index: 4 }] },
      ],
    },
    () => [current],
  );
  key('keydown', 'KeyW');
  input.beginStep();
  assert.deepEqual(input.getAction('thrust'), {
    value: 1,
    held: true,
    pressed: true,
    released: false,
  });

  input.endStep();
  input.beginStep();
  assert.equal(input.getAction('thrust').pressed, false);
  key('keyup', 'KeyW');
  current = pad(undefined, { 7: 0.6, 1: 1, 4: 1 });
  input.endStep();
  input.beginStep();
  assert.equal(input.getAction('thrust').value, 0.6);
  assert.equal(input.getAction('thrust').released, false);
  assert.equal(input.getAction('combo').pressed, true);
  input.endStep();
  current = pad();
  input.beginStep();
  assert.equal(input.getAction('thrust').released, true);
  assert.equal(input.getAction('combo').released, true);
  cleanup();
});

test('right-stick click clears targets without triggering other flight actions', () => {
  const { input, cleanup } = setupInput(FLIGHT_BINDINGS, () => [
    pad(undefined, { 11: 1 }),
  ]);
  try {
    input.beginStep();
    assert.equal(input.getAction('clearTarget').pressed, true);
    assert.equal(input.getAction('cancelDrive').pressed, false);
    assert.equal(input.getAction('interact').pressed, false);
    assert.equal(input.getAction('boost').pressed, false);
  } finally {
    cleanup();
  }
});

test('flight keyboard strafes, rolls and cancels without changing gamepad bindings', () => {
  const { input, key, cleanup } = setupInput(FLIGHT_BINDINGS, () => []);
  try {
    for (const [code, action] of [
      ['KeyA', 'strafeLeft'],
      ['KeyD', 'strafeRight'],
      ['Space', 'strafeUp'],
      ['ControlLeft', 'strafeDown'],
      ['ControlRight', 'strafeDown'],
      ['KeyQ', 'rollLeft'],
      ['KeyE', 'rollRight'],
      ['KeyK', 'cancelDrive'],
    ]) {
      key('keydown', code);
      input.beginStep();
      assert.equal(input.getAction(action).held, true, code);
      if (code === 'KeyQ')
        assert.equal(input.getAction('cancelDrive').held, false);
      key('keyup', code);
      input.endStep();
      input.beginStep();
      input.endStep();
    }
    assert.deepEqual(FLIGHT_BINDINGS.rollLeft[1], { type: 'button', index: 4 });
    assert.deepEqual(FLIGHT_BINDINGS.rollRight[1], {
      type: 'button',
      index: 5,
    });
    assert.deepEqual(FLIGHT_BINDINGS.cancelDrive[1], {
      type: 'button',
      index: 10,
    });
  } finally {
    cleanup();
  }
});

test('virtual mouse steering has a smooth circular deadzone and bounded strength', () => {
  assert.deepEqual(shapeMouseSteering(0.06, 0.06), { x: 0, y: 0 });
  assert.deepEqual(shapeMouseSteering(0.1, 0), { x: 0, y: 0 });
  const near = shapeMouseSteering(0.11, 0);
  const middle = shapeMouseSteering(0.55, 0);
  const far = shapeMouseSteering(1, 0);
  assert.ok(near.x > 0 && near.x < 0.001);
  assert.ok(Math.abs(middle.x - 0.5) < 1e-12);
  assert.equal(far.x, 1);
  assert.ok(
    Math.abs(Math.hypot(...Object.values(shapeMouseSteering(4, 4))) - 1) <
      1e-12,
  );
});

test('quick keyboard taps preserve both edges for one fixed step', () => {
  const { input, key, cleanup } = setupInput(
    { camera: [{ type: 'key', code: 'KeyV' }] },
    () => [],
  );
  key('keydown', 'KeyV');
  key('keyup', 'KeyV');
  input.beginStep();
  assert.deepEqual(input.getAction('camera'), {
    value: 0,
    held: false,
    pressed: true,
    released: true,
  });
  input.endStep();
  input.beginStep();
  assert.equal(input.getAction('camera').pressed, false);
  assert.equal(input.getAction('camera').released, false);
  cleanup();
});

test('focused UI controls clear and suppress keyboard input without blocking gamepads', () => {
  let current = pad();
  const { input, key, cleanup } = setupInput(
    {
      thrust: [
        { type: 'key', code: 'KeyW' },
        { type: 'button', index: 7 },
      ],
    },
    () => [current],
  );
  try {
    key('keydown', 'KeyW');
    input.handleFocusIn({ target: { closest: () => ({}) } });
    input.handleKeyDown({ code: 'KeyW', target: { closest: () => ({}) } });
    input.beginStep();
    assert.equal(input.getAction('thrust').held, false);
    current = pad(undefined, { 7: 0.6 });
    input.endStep();
    input.beginStep();
    assert.equal(input.getAction('thrust').value, 0.6);
  } finally {
    cleanup();
  }
});

test('replacing bindings removes old actions rather than leaving them held', () => {
  const { input, key, cleanup } = setupInput(
    { thrust: [{ type: 'key', code: 'KeyW' }] },
    () => [],
  );
  key('keydown', 'KeyW');
  input.beginStep();
  input.setBindings({});
  input.endStep();
  input.beginStep();
  assert.equal(input.getAction('thrust').held, false);
  cleanup();
});

test('switching input contexts discards stale edges and pointer deltas', () => {
  const { input, key, cleanup } = setupInput({}, () => []);
  input.registerContext('walk', { interact: [{ type: 'key', code: 'KeyE' }] });
  input.registerContext('flight', { boost: [{ type: 'key', code: 'KeyE' }] });
  input.activateContext('walk');
  key('keydown', 'KeyE');
  input.beginStep();
  assert.equal(input.getAction('interact').pressed, true);
  input.mouseDelta.x = 25;
  input.activateContext('flight');
  assert.equal(input.getMouseDelta().x, 0);
  assert.equal(input.getAction('interact').held, false);
  input.beginStep();
  assert.equal(input.getAction('boost').held, true);
  assert.equal(input.getAction('boost').pressed, false);
  key('keyup', 'KeyE');
  input.endStep();
  input.beginStep();
  assert.equal(input.getAction('boost').released, true);
  cleanup();
});

function setupOwnership() {
  const fixture = setupInput({}, () => []);
  fixture.input.registerContext('walk', {});
  fixture.input.registerContext('flight', {});
  const world = new World();
  const frames = new ReferenceFrameSystem(world);
  const ownership = world.addSystem(
    new ControllerOwnership(world, fixture.input, frames),
  );
  world.addSystem(frames);
  const player = world.createEntity('character');
  world.addComponent(player, new TransformComponent());
  const controller = world.addComponent(
    player,
    new PlayerControllerComponent('walk'),
  );
  world.addComponent(player, new ControlTargetComponent());
  const vehicle = world.createEntity('ship');
  world.addComponent(vehicle, new TransformComponent());
  const seat = world.addComponent(
    vehicle,
    new PilotSeatComponent({
      context: 'flight',
      position: new THREE.Vector3(1, 2, 0),
    }),
  );
  const target = world.addComponent(vehicle, new ControlTargetComponent());
  world.initialize();
  ownership.claimCharacter(player);
  return {
    ...fixture,
    world,
    frames,
    ownership,
    player,
    vehicle,
    controller,
    seat,
    target,
  };
}

test('pilot ownership transfers to a vehicle and back without conflating entities', () => {
  const f = setupOwnership();
  f.ownership.enterVehicle(f.player, f.vehicle);
  assert.equal(f.controller.target, f.vehicle);
  assert.equal(f.target.owner, f.player);
  assert.equal(f.seat.occupant, f.player);
  assert.equal(f.input.activeContext, 'flight');
  const ship = f.world.getComponent(f.vehicle, TransformComponent);
  ship.position.set(10, 0, 0);
  ship.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  f.world.fixedUpdate(1 / 60);
  const character = f.world.getComponent(f.player, TransformComponent);
  assert.ok(
    character.position.distanceTo(new THREE.Vector3(10, 2, -1)) < 1e-10,
  );
  const position = character.position.clone();
  f.ownership.exitVehicle(f.player, { frame: f.vehicle });
  assert.equal(f.controller.target, f.player);
  assert.equal(f.target.owner, null);
  assert.equal(f.seat.occupant, null);
  assert.equal(f.input.activeContext, 'walk');
  assert.ok(character.position.distanceTo(position) < 1e-10);
  ship.position.x += 5;
  f.world.fixedUpdate(1 / 60);
  assert.ok(Math.abs(character.position.x - (position.x + 5)) < 1e-10);
  f.frames.detach(f.player);
  ship.position.x += 5;
  f.world.fixedUpdate(1 / 60);
  assert.ok(Math.abs(character.position.x - (position.x + 5)) < 1e-10);
  f.world.dispose();
  f.cleanup();
});

test('occupied seats and frame cycles are rejected without changing ownership', () => {
  const f = setupOwnership();
  f.seat.occupant = 999;
  assert.throws(
    () => f.ownership.enterVehicle(f.player, f.vehicle),
    /Cannot enter/,
  );
  assert.equal(f.controller.target, f.player);
  assert.equal(f.input.activeContext, 'walk');
  f.seat.occupant = null;
  f.frames.attach(f.vehicle, f.player);
  assert.throws(() => f.ownership.enterVehicle(f.player, f.vehicle), /cycle/);
  assert.equal(f.controller.target, f.player);
  assert.equal(f.target.owner, null);
  f.world.dispose();
  f.cleanup();
});

test('destroying a piloted vehicle returns ownership and preserves character pose', () => {
  const f = setupOwnership();
  f.ownership.enterVehicle(f.player, f.vehicle);
  f.world.getComponent(f.vehicle, TransformComponent).position.x = 12;
  f.world.destroyEntity(f.vehicle);
  assert.equal(f.controller.target, f.player);
  assert.equal(f.input.activeContext, 'walk');
  assert.equal(
    f.world.getComponent(f.player, ReferenceFrameComponent),
    undefined,
  );
  assert.equal(
    f.world.getComponent(f.player, TransformComponent).position.x,
    13,
  );
  f.world.dispose();
  f.cleanup();
});

test('nested moving frames follow parent rotations and detach on parent destruction', () => {
  const f = setupOwnership();
  const room = f.world.createEntity('room');
  f.world.addComponent(
    room,
    new TransformComponent({ position: new THREE.Vector3(2, 0, 0) }),
  );
  f.frames.attach(room, f.vehicle);
  f.frames.attach(f.player, room);
  const ship = f.world.getComponent(f.vehicle, TransformComponent);
  ship.position.set(10, 0, 0);
  ship.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  f.world.fixedUpdate(1 / 60);
  const roomTransform = f.world.getComponent(room, TransformComponent);
  assert.ok(
    roomTransform.position.distanceTo(new THREE.Vector3(10, 0, -2)) < 1e-10,
  );
  const before = roomTransform.position.clone();
  f.world.destroyEntity(f.vehicle);
  assert.equal(f.world.getComponent(room, ReferenceFrameComponent), undefined);
  assert.ok(roomTransform.position.distanceTo(before) < 1e-10);
  assert.equal(
    f.world.getComponent(f.player, ReferenceFrameComponent).parent,
    room,
  );
  f.world.dispose();
  f.cleanup();
});

test('removing a character transform releases the seat and removes its frame', () => {
  const f = setupOwnership();
  f.ownership.enterVehicle(f.player, f.vehicle);
  f.world.removeComponent(f.player, TransformComponent);
  assert.equal(f.seat.occupant, null);
  assert.equal(f.target.owner, null);
  assert.equal(f.controller.target, null);
  assert.equal(f.input.activeContext, null);
  assert.equal(
    f.world.getComponent(f.player, ReferenceFrameComponent),
    undefined,
  );
  assert.doesNotThrow(() => f.world.fixedUpdate(1 / 60));
  f.world.dispose();
  f.cleanup();
});

test('deadzones, response curves and disconnection suppress drift and release actions', () => {
  assert.equal(shapeAxis(0.1, 0.2), 0);
  assert.ok(Math.abs(shapeAxis(0.6, 0.2, 1, 2) - 0.25) < 1e-10);
  let current = pad([0.1, 0, 0, 0]);
  const { input, cleanup } = setupInput(
    { yaw: [{ type: 'axis', index: 0 }] },
    () => [current],
  );
  input.beginStep();
  assert.equal(input.activeDevice, 'keyboard/mouse');
  current = pad([0.8, 0, 0, 0]);
  input.endStep();
  input.beginStep();
  assert.equal(input.activeDevice, 'gamepad');
  assert.equal(input.getAction('yaw').pressed, true);
  current = null;
  input.endStep();
  input.beginStep();
  assert.equal(input.getAction('yaw').released, true);
  assert.equal(input.gamepads.pads.size, 0);
  cleanup();
});

test('inverted gamepad axes and d-pad buttons use the standard mapping', () => {
  const manager = new GamepadManager({
    getGamepads: () => [pad([0, 0.8, 0, -0.8], { 12: 1 })],
    invertY: true,
  });
  manager.poll();
  assert.ok(manager.value('axis', 1) < 0);
  assert.ok(manager.value('axis', 3) > 0);
  assert.equal(manager.value('button', 12), 1);
});

function setupFlight() {
  const world = new World();
  const id = world.createEntity();
  const transform = world.addComponent(id, new TransformComponent());
  const flight = world.addComponent(
    id,
    new SpaceshipFlightComponent({ autoBank: 0 }),
  );
  world.addSystem(new FlightSystem());
  world.initialize();
  return { world, transform, flight };
}

test('ship-local strafing accelerates smoothly, rotates with the ship and stops on collision', () => {
  const world = new World();
  const id = world.createEntity();
  const transform = world.addComponent(id, new TransformComponent());
  transform.rotation.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  const flight = world.addComponent(
    id,
    new SpaceshipFlightComponent({ autoBank: 0 }),
  );
  world.addComponent(id, new VehicleCollisionComponent());
  let blocked = false;
  const physics = {
    resolveBoxMovement: (_id, start, end) => ({
      position: blocked ? start.clone() : end,
      collided: blocked,
    }),
    setPose() {},
  };
  world.addSystem(new FlightSystem(physics));
  world.initialize();
  flight.controls.strafeX = 1;
  world.fixedUpdate(0.1);
  assert.ok(
    flight.strafeVelocity.x > 0 &&
      flight.strafeVelocity.x < flight.config.strafeSpeed,
  );
  assert.ok(transform.position.y > 0 && Math.abs(transform.position.x) < 1e-9);
  blocked = true;
  world.fixedUpdate(0.1);
  assert.equal(flight.strafeVelocity.length(), 0);
  flight.externalMovement = true;
  flight.strafeVelocity.set(10, 5);
  world.fixedUpdate(0.1);
  assert.equal(flight.strafeVelocity.length(), 0);
  flight.externalMovement = false;
  flight.strafeLocked = true;
  flight.strafeVelocity.set(10, 5);
  world.fixedUpdate(0.1);
  assert.equal(flight.strafeVelocity.length(), 0);
  world.dispose();
});

test('basic landing waits for lateral speed to settle and ignores strafe commands', () => {
  const { world, flight } = setupFlight();
  const entity = [...world.query(SpaceshipFlightComponent)][0];
  const state = world.addComponent(
    entity,
    new SpaceshipStateComponent({
      state: SpaceshipStateComponent.LANDING,
      landingPosition: new THREE.Vector3(),
      landingRadius: 100,
      landingSpeed: 1,
    }),
  );
  flight.strafeVelocity.set(10, 0);
  flight.controls.strafeX = 1;
  world.fixedUpdate(0.01);
  assert.equal(state.state, SpaceshipStateComponent.LANDING);
  for (let i = 0; i < 300; i++) world.fixedUpdate(0.01);
  assert.equal(state.state, SpaceshipStateComponent.LANDED);
  assert.equal(flight.strafeVelocity.length(), 0);
  world.dispose();
});

test('flight accelerates forward, boosts, brakes and stabilizes steering', () => {
  const { world, transform, flight } = setupFlight();
  flight.controls.thrust = 1;
  for (let i = 0; i < 180; i++) world.fixedUpdate(1 / 60);
  const speed = flight.speed;
  assert.ok(speed > 20 && speed < flight.config.maxSpeed);
  assert.ok(transform.position.z < -10);
  flight.controls.boost = true;
  for (let i = 0; i < 180; i++) world.fixedUpdate(1 / 60);
  assert.ok(flight.speed > speed);
  flight.controls.brake = 1;
  for (let i = 0; i < 180; i++) world.fixedUpdate(1 / 60);
  assert.ok(flight.speed < speed);
  flight.controls.yaw = 1;
  for (let i = 0; i < 60; i++) world.fixedUpdate(1 / 60);
  assert.ok(Math.abs(transform.rotation.y) > 0.1);
  assert.ok(Math.abs(transform.rotation.length() - 1) < 1e-10);
  flight.controls.yaw = 0;
  for (let i = 0; i < 120; i++) world.fixedUpdate(1 / 60);
  assert.ok(Math.abs(flight.steering.y) < 0.001);
  world.dispose();
});

test('equivalent fixed simulation steps yield identical results regardless of render grouping', () => {
  function run(stepsPerFrame) {
    const state = setupFlight();
    state.flight.controls.thrust = 1;
    state.flight.controls.pitch = 0.4;
    for (let frame = 0; frame < 120 / stepsPerFrame; frame++) {
      for (let i = 0; i < stepsPerFrame; i++) state.world.fixedUpdate(1 / 60);
      state.world.update(stepsPerFrame / 60);
    }
    return state;
  }
  const a = run(1);
  const b = run(4);
  assert.deepEqual(
    a.transform.position.toArray(),
    b.transform.position.toArray(),
  );
  assert.deepEqual(
    a.transform.rotation.toArray(),
    b.transform.rotation.toArray(),
  );
  a.world.dispose();
  b.world.dispose();
});

test('automatic banking reaches a bounded angle and returns to neutral', () => {
  const { world, flight } = setupFlight();
  flight.config.autoBank = 0.35;
  flight.controls.yaw = 1;
  for (let i = 0; i < 600; i++) world.fixedUpdate(1 / 60);
  assert.ok(Math.abs(flight.bank + 0.35) < 0.001);
  flight.controls.yaw = 0;
  for (let i = 0; i < 120; i++) world.fixedUpdate(1 / 60);
  assert.ok(Math.abs(flight.bank) < 0.001);
  world.dispose();
});

test('mouse free look does not inject ship steering in either mouse mode', () => {
  const previousDocument = globalThis.document;
  const canvas = {};
  globalThis.document = { pointerLockElement: canvas };
  for (const mouseMode of ['virtual', 'direct']) {
    const demo = {
      enabled: true,
      flight: new SpaceshipFlightComponent(),
      player: 1,
      settings: {
        mouseMode,
        mouseSteeringSensitivity: 0.003,
        mouseLookSensitivity: 0.003,
        invertMouseY: false,
      },
      joystick: { x: 0, y: 0 },
      camera: { look: { yaw: 0, pitch: 0 } },
    };
    demo.world = {
      getComponent: (entity, type) =>
        type === PlayerControllerComponent ? { target: 2 } : demo.flight,
    };
    demo.controlledFlight = demo.flight;
    const input = {
      canvas,
      activeDevice: 'keyboard/mouse',
      getMouseDelta: () => ({ x: 40, y: 20 }),
      getAction: (name) => ({
        value: 0,
        held: name === 'freeLook',
        pressed: false,
      }),
    };
    FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
    assert.equal(demo.flight.controls.yaw, 0);
    assert.equal(demo.flight.controls.pitch, 0);
    assert.notEqual(demo.camera.look.yaw, 0);
  }
  globalThis.document = previousDocument;
});

test('virtual mouse steering respects inversion, free look, gamepad switching and pointer release', (t) => {
  const previousDocument = globalThis.document;
  t.after(() => {
    globalThis.document = previousDocument;
  });
  const canvas = {};
  globalThis.document = { pointerLockElement: canvas };
  const flight = new SpaceshipFlightComponent();
  const demo = {
    player: 1,
    world: {
      getComponent: (_entity, type) =>
        type === PlayerControllerComponent
          ? { target: 2 }
          : type === SpaceshipFlightComponent
            ? flight
            : null,
    },
    controlledFlight: flight,
    enabled: true,
    joystick: { x: 0, y: 0 },
    camera: { look: { yaw: 0, pitch: 0 } },
    settings: {
      mouseMode: 'virtual',
      mouseSteeringSensitivity: 0.01,
      mouseLookSensitivity: 0.003,
      invertMouseY: true,
    },
    throttle: 0,
  };
  let delta = { x: 0, y: 30 };
  let look = false;
  const input = {
    canvas,
    activeContext: 'demo.flight',
    activeDevice: 'keyboard/mouse',
    getMouseDelta: () => delta,
    getAction: (name) => ({
      value: name === 'yaw' ? 0.5 : 0,
      held: name === 'freeLook' && look,
      pressed: false,
    }),
  };
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.ok(flight.controls.pitch > 0);
  look = true;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(flight.controls.pitch, 0);
  assert.equal(demo.joystick.y, 0);
  look = false;
  delta = { x: 30, y: 0 };
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  input.activeDevice = 'gamepad';
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(flight.controls.yaw, 0.5);
  assert.equal(demo.joystick.x, 0);
  input.activeDevice = 'keyboard/mouse';
  globalThis.document.pointerLockElement = null;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(Math.abs(flight.controls.yaw), 0);
});

test('mouse steering HUD follows input and hides for non-steering contexts', (t) => {
  const previousDocument = globalThis.document;
  t.after(() => {
    globalThis.document = previousDocument;
  });
  const canvas = {};
  globalThis.document = { pointerLockElement: canvas };
  const attributes = {};
  const line = {
    style: {},
    setAttribute: (name, value) => {
      attributes[`line:${name}`] = value;
    },
  };
  const cursor = {
    setAttribute: (name, value) => {
      attributes[`cursor:${name}`] = value;
    },
  };
  const indicator = {
    style: {},
    querySelector: (selector) => (selector === 'line' ? line : cursor),
  };
  const shipFlight = new SpaceshipFlightComponent();
  shipFlight.controls.yaw = -0.5;
  const propulsion = new PropulsionStateComponent();
  const controller = { seat: 2 };
  let look = false;
  const input = {
    canvas,
    activeContext: 'demo.flight',
    activeDevice: 'keyboard/mouse',
    getAction: () => ({ held: look }),
  };
  const demo = {
    engine: {
      input,
      world: {
        getComponent: (_id, type) =>
          type === PlayerControllerComponent
            ? controller
            : type === SpaceshipFlightComponent
              ? shipFlight
              : propulsion,
      },
    },
    travel: {
      flight: {
        player: 1,
        entity: 2,
        enabled: true,
        joystick: { x: 0.4, y: -0.2 },
      },
    },
    steeringIndicator: indicator,
  };
  const update = () =>
    GameEnvironment.prototype.updateSteeringIndicator.call(demo);
  update();
  assert.equal(indicator.style.display, '');
  assert.deepEqual(attributes, {
    'line:x2': 40,
    'line:y2': -20,
    'cursor:cx': 40,
    'cursor:cy': -20,
  });
  assert.equal(Number(line.style.opacity), 0.625);
  for (const [disable, enable] of [
    [
      () => {
        look = true;
      },
      () => {
        look = false;
      },
    ],
    [
      () => {
        input.activeDevice = 'gamepad';
      },
      () => {
        input.activeDevice = 'keyboard/mouse';
      },
    ],
    [
      () => {
        input.activeContext = 'demo.sector-map';
      },
      () => {
        input.activeContext = 'demo.flight';
      },
    ],
    [
      () => {
        controller.seat = null;
      },
      () => {
        controller.seat = 2;
      },
    ],
    [
      () => {
        globalThis.document.pointerLockElement = null;
      },
      () => {
        globalThis.document.pointerLockElement = canvas;
      },
    ],
    [
      () => {
        demo.travel.flight.enabled = false;
      },
      () => {
        demo.travel.flight.enabled = true;
      },
    ],
    [
      () => {
        demo.engine.simulationPaused = true;
      },
      () => {
        demo.engine.simulationPaused = false;
      },
    ],
    [
      () => {
        shipFlight.motionLocked = true;
      },
      () => {
        shipFlight.motionLocked = false;
      },
    ],
  ]) {
    disable();
    update();
    assert.equal(indicator.style.display, 'none');
    assert.deepEqual(demo.travel.flight.joystick, { x: 0, y: 0 });
    enable();
  }
});

test('cruise mouse steering scale reduces mouse response without changing gamepad or free look', (t) => {
  const previousDocument = globalThis.document;
  t.after(() => {
    globalThis.document = previousDocument;
  });
  const canvas = {};
  globalThis.document = { pointerLockElement: canvas };
  let scale = 1;
  let freeLook = false;
  const flight = new SpaceshipFlightComponent();
  const demo = {
    player: 1,
    world: {
      getComponent: (entity, type) =>
        type === PlayerControllerComponent ? { target: 2 } : flight,
    },
    controlledFlight: flight,
    enabled: true,
    joystick: { x: 0, y: 0 },
    camera: { look: { yaw: 0, pitch: 0 } },
    settings: {
      mouseMode: 'direct',
      mouseSteeringSensitivity: 0.003,
      mouseLookSensitivity: 0.003,
      invertMouseY: false,
    },
    getMouseSteeringScale: () => scale,
  };
  const input = {
    canvas,
    activeDevice: 'keyboard/mouse',
    getMouseDelta: () => ({ x: 100, y: 0 }),
    getAction: (name) => ({
      value: name === 'yaw' ? 0.7 : 0,
      held: name === 'freeLook' && freeLook,
      pressed: false,
    }),
  };
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  const normalYaw = flight.controls.yaw;
  scale = 0.35;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.ok(Math.abs(flight.controls.yaw) < Math.abs(normalYaw) / 4);
  input.activeDevice = 'gamepad';
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(flight.controls.yaw, 0.7);
  input.activeDevice = 'keyboard/mouse';
  freeLook = true;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(flight.controls.yaw, 0);
  assert.equal(demo.camera.look.yaw, -0.3);
  freeLook = false;
  scale = 1;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(flight.controls.yaw, normalYaw);
  demo.settings.mouseMode = 'virtual';
  demo.joystick.x = 0;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(flight.controls.yaw, normalYaw);
  demo.joystick.x = 0;
  scale = 0.35;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.ok(Math.abs(flight.controls.yaw) < Math.abs(normalYaw) / 4);
});

test('jump locks mouse and gamepad flight commands while retaining camera look and toggle', (t) => {
  const previousDocument = globalThis.document;
  t.after(() => {
    globalThis.document = previousDocument;
  });
  const canvas = {};
  globalThis.document = { pointerLockElement: canvas };
  const flight = new SpaceshipFlightComponent();
  const propulsion = new PropulsionStateComponent();
  const camera = {
    look: { yaw: 0, pitch: 0 },
    toggles: 0,
    toggle() {
      this.toggles++;
    },
  };
  const demo = {
    player: 1,
    world: {
      getComponent: (_entity, type) =>
        type === PlayerControllerComponent
          ? { target: 2 }
          : type === PropulsionStateComponent
            ? propulsion
            : flight,
    },
    controlledFlight: flight,
    enabled: true,
    joystick: { x: 0.4, y: 0.5 },
    throttle: 0.5,
    camera,
    settings: {
      mouseMode: 'direct',
      mouseSteeringSensitivity: 0.003,
      mouseLookSensitivity: 0.003,
      invertMouseY: false,
    },
  };
  let freeLook = true;
  const input = {
    canvas,
    activeContext: 'demo.flight',
    activeDevice: 'keyboard/mouse',
    getMouseDelta: () => ({ x: 100, y: -50 }),
    getAction: (name) => ({
      value: ['yaw', 'pitch', 'thrust', 'rollLeft', 'strafeRight'].includes(
        name,
      )
        ? 1
        : 0,
      held: name === 'boost' || (name === 'freeLook' && freeLook),
      pressed: name === 'camera',
    }),
  };
  for (const state of [
    PROPULSION_STATES.JUMP_CHARGING,
    PROPULSION_STATES.JUMP_TRANSIT,
    PROPULSION_STATES.JUMP_ARRIVAL,
  ]) {
    propulsion.state = state;
    for (const device of ['keyboard/mouse', 'gamepad']) {
      input.activeDevice = device;
      FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
      assert.deepEqual(flight.controls, {
        pitch: 0,
        yaw: 0,
        roll: 0,
        strafeX: 0,
        strafeY: 0,
        thrust: 0,
        brake: 0,
        boost: false,
      });
    }
  }
  assert.notEqual(camera.look.yaw, 0);
  assert.equal(camera.toggles, 6);
  assert.equal(demo.throttle, 0.5);
  propulsion.state = PROPULSION_STATES.COOLDOWN;
  input.activeDevice = 'gamepad';
  freeLook = false;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(flight.controls.yaw, 1);
  assert.equal(flight.controls.boost, true);
});

test('flight input retargets ownership and neutralizes the previously controlled ship', () => {
  const previousDocument = globalThis.document;
  globalThis.document = { pointerLockElement: null };
  const first = new SpaceshipFlightComponent();
  const second = new SpaceshipFlightComponent();
  const controller = { target: 2 };
  const demo = {
    player: 1,
    world: {
      getComponent: (entity, type) =>
        type === PlayerControllerComponent
          ? controller
          : entity === 2
            ? first
            : second,
    },
    enabled: true,
    joystick: { x: 0, y: 0 },
    camera: { initialized: false, look: { yaw: 0, pitch: 0 } },
    settings: {
      mouseMode: 'direct',
      mouseSteeringSensitivity: 0.003,
      mouseLookSensitivity: 0.003,
      invertMouseY: false,
    },
  };
  const input = {
    canvas: {},
    activeDevice: 'gamepad',
    getAction: (name) => ({
      value: name === 'thrust' ? 1 : 0,
      held: false,
      pressed: false,
    }),
  };
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(first.controls.thrust, 1);
  controller.target = 3;
  FlightDemo.prototype.fixedUpdate.call(demo, 1 / 60, input);
  assert.equal(first.controls.thrust, 0);
  assert.equal(second.controls.thrust, 1);
  globalThis.document = previousDocument;
});

test('character camera follows an independent transform', () => {
  const camera = new THREE.PerspectiveCamera();
  const controller = new FirstPersonCamera(camera, { eyeOffset: [0, 1, 0] });
  const character = new TransformComponent({
    position: new THREE.Vector3(2, 3, 4),
  });
  controller.look.yaw = 0.5;
  controller.update(character);
  assert.deepEqual(camera.position.toArray(), [2, 4, 4]);
  assert.deepEqual(character.rotation.toArray(), [0, 0, 0, 1]);
});

test('flight demo routes a separate character between flight and character cameras', () => {
  const fixture = setupInput({}, () => []);
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const engine = {
    world,
    scene,
    renderSystem,
    camera: new THREE.PerspectiveCamera(),
    input: fixture.input,
  };
  const hud = { speed: {}, thrust: {}, boost: {}, device: {} };
  const demo = new FlightDemo(engine, hud);
  assert.deepEqual(FLIGHT_DEMO_SHIP_DIMENSIONS_METRES, {
    length: 20,
    width: 12,
    height: 5,
  });
  assert.deepEqual(
    world
      .getComponent(demo.entity, VehicleCollisionComponent)
      .halfExtents.toArray(),
    [6, 2.5, 10],
  );
  world.initialize();
  fixture.input.beginStep();
  world.fixedUpdate(1 / 60, fixture.input);
  world.update(1 / 60, fixture.input);
  assert.notEqual(demo.player, demo.entity);
  demo.getSpeedStatus = () => ({
    velocity: 8,
    velocityReference: 'SURFACE planet',
  });
  demo.update(1 / 60, fixture.input);
  assert.equal(hud.speed.textContent, '8 M/S / SURFACE planet');
  demo.getSpeedStatus = () => ({
    velocity: 40_436,
    velocityReference: 'SYSTEM',
  });
  demo.update(1 / 60, fixture.input);
  assert.equal(hud.speed.textContent, '40436 M/S / SYSTEM');
  demo.getSpeedStatus = null;
  assert.equal(
    world.getComponent(demo.player, PlayerControllerComponent).target,
    demo.entity,
  );
  const shipTransform = world.getComponent(demo.entity, TransformComponent);
  shipTransform.previousPosition.set(0, 0, 0);
  shipTransform.position.set(0, 0, -1_000);
  world.update(1 / 60, fixture.input, 0.25);
  assert.ok(
    engine.camera.position
      .clone()
      .sub(demo.ship.position)
      .distanceTo(demo.camera.chaseOffset) < 1e-8,
  );
  const origin = new FloatingOriginSystem(world, {
    automatic: false,
    frames: demo.frames,
    renderSystem,
  });
  origin.registerCamera(engine.camera);
  origin.rebase(new THREE.Vector3(0, 0, -1_000));
  world.update(1 / 60, fixture.input, 0.5);
  assert.ok(
    engine.camera.position
      .clone()
      .sub(demo.ship.position)
      .distanceTo(demo.camera.chaseOffset) < 1e-8,
  );
  origin.dispose();
  demo.ownership.exitVehicle(demo.player, { frame: demo.entity });
  fixture.input.beginStep();
  world.fixedUpdate(1 / 60, fixture.input);
  world.update(1 / 60, fixture.input);
  assert.equal(
    world.getComponent(demo.player, PlayerControllerComponent).target,
    demo.player,
  );
  assert.equal(fixture.input.activeContext, 'demo.character');
  assert.equal(demo.ship.visible, true);
  demo.ownership.enterVehicle(demo.player, demo.entity);
  fixture.input.beginStep();
  world.fixedUpdate(1 / 60, fixture.input);
  world.update(1 / 60, fixture.input);
  assert.equal(fixture.input.activeContext, 'demo.flight');
  demo.dispose();
  world.dispose();
  fixture.cleanup();
});

test('flight demo can preserve and reclaim the same player entity', () => {
  const fixture = setupInput({}, () => []);
  const world = new World();
  const engine = {
    world,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    input: fixture.input,
  };
  const hud = { speed: {}, thrust: {}, boost: {}, device: {} };
  const first = new FlightDemo(engine, hud);
  const player = first.player;
  first.dispose({ preservePlayer: true });
  assert.equal(world.entities.has(player), true);
  assert.equal(
    world.getComponent(player, PlayerControllerComponent).target,
    null,
  );
  const second = new FlightDemo(engine, hud, { player });
  assert.equal(second.player, player);
  assert.equal(
    world.getComponent(player, PlayerControllerComponent).seat,
    second.entity,
  );
  second.dispose();
  world.dispose();
  fixture.cleanup();
});

test('flight camera follows high-speed translation in chase and cockpit modes', () => {
  const camera = new THREE.PerspectiveCamera();
  const controller = new FlightCamera(camera);
  const transform = new TransformComponent();
  controller.update(0, transform);
  for (const z of [-1_000, -100_000, -5_000_000_000, 0]) {
    transform.position.z = z;
    controller.update(1 / 60, transform);
    assert.ok(
      camera.position
        .clone()
        .sub(transform.position)
        .distanceTo(controller.chaseOffset) < 1e-6,
    );
  }
  controller.toggle();
  controller.update(1 / 60, transform);
  transform.position.z -= 100_000;
  controller.update(1 / 60, transform);
  assert.ok(
    camera.position
      .clone()
      .sub(transform.position)
      .distanceTo(controller.cockpitOffset) < 1e-6,
  );
});

test('flight demo chase camera tracks the rendered ship during thrust and boost', () => {
  const fixture = setupInput({}, () => []);
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const engine = {
    world,
    scene,
    renderSystem,
    camera: new THREE.PerspectiveCamera(),
    input: fixture.input,
  };
  const demo = new FlightDemo(
    engine,
    { speed: {}, thrust: {}, boost: {}, device: {} },
    {
      flightConfig: {
        maxSpeed: 20_000,
        boostSpeed: 50_000,
        acceleration: 30_000,
      },
    },
  );
  world.initialize();
  fixture.key('keydown', 'KeyW');
  for (const boost of [false, true]) {
    if (boost) fixture.key('keydown', 'ShiftLeft');
    for (let i = 0; i < 120; i++) {
      fixture.input.beginStep();
      world.fixedUpdate(1 / 60, fixture.input);
      fixture.input.endStep();
      world.update(1 / 60, fixture.input, 0.4);
      assert.ok(
        engine.camera.position
          .clone()
          .sub(demo.ship.position)
          .distanceTo(demo.camera.chaseOffset) < 1e-8,
      );
    }
    if (!boost) {
      assert.ok(
        world.getComponent(demo.entity, SpaceshipFlightComponent).speed >
          18_000,
      );
    } else {
      assert.ok(
        world.getComponent(demo.entity, SpaceshipFlightComponent).speed >
          20_000,
      );
    }
  }
  demo.dispose();
  world.dispose();
  fixture.cleanup();
});

test('free look leaves ship rotation unchanged and camera smoothing is frame-rate independent', () => {
  const transform = new TransformComponent();
  const a = new FlightCamera(new THREE.PerspectiveCamera());
  const b = new FlightCamera(new THREE.PerspectiveCamera());
  a.update(0, transform);
  b.update(0, transform);
  transform.position.x = 20;
  a.look.yaw = b.look.yaw = 0.5;
  for (let i = 0; i < 60; i++) a.update(1 / 60, transform);
  for (let i = 0; i < 30; i++) b.update(1 / 30, transform);
  assert.ok(a.camera.position.distanceTo(b.camera.position) < 1e-10);
  assert.ok(a.camera.quaternion.angleTo(b.camera.quaternion) < 1e-6);
  assert.deepEqual(transform.rotation.toArray(), [0, 0, 0, 1]);
});

test('cockpit steering sway is bounded, frame-rate independent, and settles without changing the ship', () => {
  const transform = new TransformComponent();
  const steering = new THREE.Vector3(1, -1, 0);
  const a = new FlightCamera(new THREE.PerspectiveCamera());
  const b = new FlightCamera(new THREE.PerspectiveCamera());
  const neutral = new FlightCamera(new THREE.PerspectiveCamera());
  for (const controller of [a, b, neutral]) {
    controller.toggle();
    controller.look.yaw = 0.7;
    controller.look.pitch = -0.2;
    controller.update(0, transform);
  }
  for (let i = 0; i < 60; i++) {
    a.update(1 / 60, transform, null, steering);
    neutral.update(1 / 60, transform);
  }
  const oversizedSteering = new THREE.Vector3(100, -100, 0);
  for (let i = 0; i < 30; i++)
    b.update(1 / 30, transform, null, oversizedSteering);

  assert.ok(a.camera.position.distanceTo(b.camera.position) < 1e-10);
  assert.ok(a.camera.quaternion.angleTo(b.camera.quaternion) < 1e-7);
  assert.ok(a.camera.position.distanceTo(neutral.camera.position) > 0.05);
  assert.ok(a.camera.position.distanceTo(neutral.camera.position) < 0.09);
  assert.ok(a.camera.quaternion.angleTo(neutral.camera.quaternion) > 0.01);
  const forward = new THREE.Vector3(0, 0, -1);
  const forwardDifference = forward
    .clone()
    .applyQuaternion(a.camera.quaternion)
    .distanceTo(forward.clone().applyQuaternion(neutral.camera.quaternion));
  assert.ok(forwardDifference > 0.005 && forwardDifference < 0.01);
  assert.deepEqual(transform.position.toArray(), [0, 0, 0]);
  assert.deepEqual(transform.rotation.toArray(), [0, 0, 0, 1]);
  assert.deepEqual(steering.toArray(), [1, -1, 0]);

  const pitchOnly = new FlightCamera(new THREE.PerspectiveCamera());
  pitchOnly.toggle();
  pitchOnly.update(0, transform);
  pitchOnly.update(1, transform, null, new THREE.Vector3(1, 0, 0));
  assert.ok(pitchOnly.camera.quaternion.angleTo(transform.rotation) > 0.005);

  for (let i = 0; i < 120; i++) {
    a.update(1 / 60, transform);
    neutral.update(1 / 60, transform);
  }
  assert.ok(a.camera.position.distanceTo(neutral.camera.position) < 1e-6);
  assert.ok(a.camera.quaternion.angleTo(neutral.camera.quaternion) < 1e-6);
});

test('cockpit sway does not leak into chase view or a newly selected cockpit', () => {
  const transform = new TransformComponent();
  const controller = new FlightCamera(new THREE.PerspectiveCamera());
  const steering = new THREE.Vector3(1, 1, 0);
  controller.toggle();
  controller.update(1, transform, null, steering);
  assert.ok(controller.sway.length() > 0);

  controller.toggle();
  controller.update(1, transform, null, steering);
  assert.deepEqual(controller.sway.toArray(), [0, 0]);
  assert.ok(
    controller.camera.position.distanceTo(controller.chaseOffset) < 1e-10,
  );
  assert.ok(controller.camera.quaternion.angleTo(transform.rotation) < 1e-7);

  controller.toggle();
  controller.update(0, transform);
  assert.deepEqual(controller.sway.toArray(), [0, 0]);
  assert.ok(
    controller.camera.position.distanceTo(controller.cockpitOffset) < 1e-10,
  );
});

test('flight demo drives cockpit sway only while the piloted ship can turn', (t) => {
  const fixture = setupInput({}, () => []);
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const engine = {
    world,
    scene,
    renderSystem,
    camera: new THREE.PerspectiveCamera(),
    input: fixture.input,
  };
  const demo = new FlightDemo(engine, {
    speed: {},
    thrust: {},
    boost: {},
    device: {},
  });
  t.after(() => {
    demo.dispose();
    world.dispose();
    fixture.cleanup();
  });
  world.initialize();
  demo.camera.toggle();
  demo.update(0, fixture.input);
  const flight = world.getComponent(demo.entity, SpaceshipFlightComponent);
  globalThis.document.pointerLockElement = fixture.input.canvas;
  let mouseDelta = { x: 300, y: -100 };
  const mouseInput = {
    canvas: fixture.input.canvas,
    activeContext: 'demo.flight',
    activeDevice: 'keyboard/mouse',
    getMouseDelta: () => {
      const current = mouseDelta;
      mouseDelta = { x: 0, y: 0 };
      return current;
    },
    getAction: () => ({ value: 0, held: false, pressed: false }),
  };
  for (let i = 0; i < 15; i++) {
    demo.fixedUpdate(1 / 60, mouseInput);
    demo.flightSystem.fixedUpdate(1 / 60);
  }
  assert.ok(flight.steering.length() > 0.1);
  demo.update(0.5, fixture.input);
  assert.ok(demo.camera.sway.length() > 0.02);

  flight.motionLocked = true;
  demo.update(2, fixture.input);
  assert.ok(demo.camera.sway.length() < 1e-5);
  flight.motionLocked = false;
  engine.simulationPaused = true;
  demo.update(0.5, fixture.input);
  assert.ok(demo.camera.sway.length() < 1e-5);
  engine.simulationPaused = false;
  world.addComponent(demo.entity, new SpaceshipStateComponent());
  demo.update(0.5, fixture.input);
  assert.ok(demo.camera.sway.length() < 1e-5);

  world.getComponent(demo.entity, SpaceshipStateComponent).state =
    SpaceshipStateComponent.IN_FLIGHT;
  demo.update(0.5, fixture.input);
  assert.ok(demo.camera.sway.length() > 0.02);

  demo.ownership.exitVehicle(demo.player);
  demo.fixedUpdate(1 / 60, fixture.input);
  demo.update(1 / 60, fixture.input);
  demo.ownership.enterVehicle(demo.player, demo.entity);
  demo.fixedUpdate(1 / 60, fixture.input);
  demo.update(0, fixture.input);
  assert.equal(demo.camera.sway.length(), 0);
});
