import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';
import {
  evaluateLanding,
  PlanetaryLandingSystem,
} from '../src/game/planets/planetaryLandingSystem.js';
import { FLIGHT_BINDINGS } from '../src/demos/flightDemo.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';

function fixture() {
  const world = new World();
  const entity = world.createEntity('ship');
  const transform = world.addComponent(
    entity,
    new TransformComponent({
      position: new THREE.Vector3(0, 1_000_030, 0),
    }),
  );
  const flight = world.addComponent(entity, new SpaceshipFlightComponent());
  const state = world.addComponent(
    entity,
    new SpaceshipStateComponent({
      state: SpaceshipStateComponent.IN_FLIGHT,
    }),
  );
  const collision = world.addComponent(
    entity,
    new VehicleCollisionComponent({
      halfExtents: new THREE.Vector3(6, 2.5, 10),
    }),
  );
  world.addComponent(entity, new PropulsionStateComponent());
  const body = {
    id: 'planet',
    position: new THREE.Vector3(),
    descriptor: { radiusMetres: 1_000_000 },
    heightSampler: () => 10,
  };
  const physics = {
    boxClear: () => true,
    resolveBoxMovement: (_entity, _start, end) => ({
      position: end,
      collided: false,
    }),
    setPose() {},
  };
  const dynamics = { gravityVelocity: new THREE.Vector3() };
  let coverage = true;
  const landing = world.addSystem(
    new PlanetaryLandingSystem({
      entity,
      physics,
      getBody: () => body,
      hasCoverage: () => coverage,
      dynamics,
    }),
  );
  world.addSystem(new FlightSystem(physics));
  world.initialize();
  const step = (delta, action = '') =>
    world.fixedUpdate(delta, {
      getAction: (name) => ({ pressed: name === action }),
    });
  return {
    world,
    transform,
    flight,
    state,
    collision,
    body,
    physics,
    dynamics,
    landing,
    step,
    setCoverage: (value) => {
      coverage = value;
    },
  };
}

test('landing validates altitude, combined speed and terrain slope', () => {
  const f = fixture();
  const velocity = new THREE.Vector3();
  const evaluate = () =>
    evaluateLanding(f.body, f.transform, f.collision, velocity);
  const result = evaluate();
  assert.equal(result.reason, undefined);
  assert.ok(Math.abs(result.localPosition.length() - 1_000_013.5) < 0.001);
  f.transform.position.y += 150;
  assert.equal(evaluate().reason, 'TOO HIGH TO LAND');
  f.transform.position.y -= 150;
  velocity.x = 16;
  assert.equal(evaluate().reason, 'TOO FAST TO LAND');
  velocity.x = 0;
  f.body.heightSampler = (direction) => 10 + direction[0] * 1_000_000;
  assert.equal(evaluate().reason, 'TERRAIN TOO STEEP');
  f.world.dispose();
});

test('larger ship landing samples interior terrain without stretching the legacy footprint gaps', () => {
  const f = fixture();
  try {
    let samples = 0;
    f.body.heightSampler = () => { samples++; return 0; };
    evaluateLanding(f.body, f.transform, f.collision, new THREE.Vector3());
    assert.equal(samples, 9);
    f.collision.halfExtents.set(10, 6, 12);
    const radius = f.body.descriptor.radiusMetres;
    f.body.heightSampler = (direction) => {
      const x = direction[0] * radius;
      const z = direction[2] * radius;
      return Math.abs(x - 20 / 3) < 0.1 && Math.abs(z) < 0.1 ? 1 : 0;
    };
    const result = evaluateLanding(f.body, f.transform, f.collision, new THREE.Vector3());
    assert.equal(result.reason, undefined);
    assert.ok(result.localPosition.length() >= radius + 6 + 1.3 - 0.001);
    f.physics.boxClear = (_entity, _position, _rotation, halfExtents) => {
      assert.deepEqual(halfExtents.toArray(), [10, 6, 12]);
      return false;
    };
    f.step(0.01, 'landing');
    assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
    assert.equal(f.landing.message, 'LANDING SITE OBSTRUCTED');
  } finally { f.world.dispose(); }
});

test('landing requires collision coverage and rejects obstruction and excessive gravity velocity', () => {
  const f = fixture();
  f.dynamics.gravityVelocity.y = -16;
  f.step(0.01, 'landing');
  assert.equal(f.landing.message, 'TOO FAST TO LAND');
  f.dynamics.gravityVelocity.set(0, 0, 0);
  f.setCoverage(false);
  f.step(0.01, 'landing');
  assert.equal(f.landing.message, 'TERRAIN COLLISION COVER NOT READY');
  f.setCoverage(true);
  f.physics.boxClear = () => false;
  f.step(0.01, 'landing');
  assert.equal(f.landing.message, 'LANDING SITE OBSTRUCTED');
  assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
  f.world.dispose();
});

test('landing rejects excessive lateral velocity', () => {
  const f = fixture();
  f.flight.strafeVelocity.set(16, 0);
  f.step(0.01, 'landing');
  assert.equal(f.landing.message, 'TOO FAST TO LAND');
  assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
  f.world.dispose();
});

test('assisted landing searches nearby flat terrain rather than descending onto a slope', () => {
  const f = fixture();
  f.body.heightSampler = (direction) => {
    const x = direction[0] * 1_000_000;
    return 10 + 3 * Math.max(0, 1 - Math.abs(x) / 8);
  };
  assert.equal(
    evaluateLanding(f.body, f.transform, f.collision, new THREE.Vector3())
      .reason,
    'TERRAIN TOO STEEP',
  );
  f.step(0.1, 'landing');
  assert.equal(f.state.state, SpaceshipStateComponent.LANDING);
  assert.ok(Math.abs(f.landing.anchor.localPosition.x) > 10);
  for (let i = 0; i < 120; i++) f.step(0.1);
  assert.equal(f.state.state, SpaceshipStateComponent.LANDED);
  assert.ok(Math.abs(f.transform.position.x) > 10);
  f.world.dispose();
});

test('assisted landing rejects unsafe terrain throughout the search area', () => {
  const f = fixture();
  f.body.heightSampler = (direction) => 10 + direction[0] * 1_000_000;
  f.step(0.1, 'landing');
  assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(f.landing.message, 'TERRAIN TOO STEEP');
  assert.equal(f.flight.motionLocked, false);
  f.world.dispose();
});

test('landing does not select a nearby site without collision coverage', () => {
  const f = fixture();
  f.body.heightSampler = (direction) => {
    const x = direction[0] * 1_000_000;
    return 10 + 3 * Math.max(0, 1 - Math.abs(x) / 8);
  };
  f.landing.hasCoverage = (position) => Math.abs(position.x) < 10;
  f.step(0.1, 'landing');
  assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(f.landing.message, 'TERRAIN COLLISION COVER NOT READY');
  f.world.dispose();
});

test('assisted landing stays planet-relative and takeoff restores normal flight', () => {
  const f = fixture();
  f.flight.controls.thrust = 1;
  f.step(0.1, 'landing');
  assert.equal(f.state.state, SpaceshipStateComponent.LANDING);
  assert.equal(f.flight.motionLocked, true);
  for (let i = 0; i < 50; i++) f.step(0.1);
  assert.equal(f.state.state, SpaceshipStateComponent.LANDED);
  assert.ok(Math.abs(f.transform.position.y - 1_000_013.5) < 0.001);
  f.body.position.set(123, -456, 789);
  f.body.rotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    0.4,
  );
  f.step(0.1);
  assert.ok(
    f.transform.position
      .clone()
      .sub(f.body.position)
      .applyQuaternion(f.body.rotation.clone().invert())
      .distanceTo(f.landing.anchor.localPosition) < 1e-6,
  );
  assert.ok(
    f.transform.rotation.angleTo(
      f.body.rotation.clone().multiply(f.landing.anchor.rotation),
    ) < 1e-7,
  );
  f.step(0.1, 'takeoff');
  assert.equal(f.state.state, SpaceshipStateComponent.TAKING_OFF);
  for (let i = 0; i < 40; i++) f.step(0.1);
  assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(f.flight.motionLocked, false);
  assert.ok(
    f.transform.position.clone().sub(f.body.position).length() >= 1_000_043,
  );
  assert.ok(f.flight.speed > 0);
  f.world.dispose();
});

test('landing and takeoff have separate keyboard and gamepad bindings', () => {
  assert.deepEqual(FLIGHT_BINDINGS.landing, [
    { type: 'key', code: 'KeyL' },
    { type: 'button', index: 13 },
  ]);
  assert.deepEqual(FLIGHT_BINDINGS.takeoff, [
    { type: 'key', code: 'KeyT' },
    { type: 'button', index: 12 },
  ]);
});

test('lost collision cover interrupts descent without leaving controls locked', () => {
  const f = fixture();
  f.step(0.1, 'landing');
  f.setCoverage(false);
  f.step(0.1);
  assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(f.flight.motionLocked, false);
  assert.equal(f.landing.message, 'TERRAIN COLLISION COVER LOST');
  f.world.dispose();
});

test('blocked takeoff remains anchored on the surface', () => {
  const f = fixture();
  f.step(0.1, 'landing');
  for (let i = 0; i < 50; i++) f.step(0.1);
  const position = f.transform.position.clone();
  f.physics.boxClear = () => false;
  f.step(0.1, 'takeoff');
  assert.equal(f.state.state, SpaceshipStateComponent.LANDED);
  assert.equal(f.flight.motionLocked, true);
  assert.equal(f.landing.message, 'ASSIST BLOCKED - CLEAR THE FLIGHT PATH');
  f.step(0.1);
  assert.ok(f.transform.position.distanceTo(position) < 1e-6);
  f.world.dispose();
});

test('descent aborts if the sampled terrain becomes unsafe', () => {
  const f = fixture();
  f.step(0.1, 'landing');
  f.body.heightSampler = () => 100;
  f.step(0.1);
  assert.equal(f.state.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(f.flight.motionLocked, false);
  assert.equal(
    f.landing.message,
    'APPROACH BLOCKED - CLIMB OR CHOOSE ANOTHER SITE',
  );
  f.world.dispose();
});

test('a restored flight state cannot reuse an old landing anchor', () => {
  const f = fixture();
  f.step(0.1, 'landing');
  for (let i = 0; i < 50; i++) f.step(0.1);
  assert.equal(f.state.state, SpaceshipStateComponent.LANDED);
  const restored = f.world.addComponent(
    f.landing.entity,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.LANDED }),
  );
  f.transform.position.x += 500;
  f.step(0.1);
  assert.equal(restored.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(f.flight.motionLocked, false);
  assert.equal(f.transform.position.x, 500);
  assert.equal(f.landing.message, 'LANDING FRAME NOT RESTORED');
  f.world.dispose();
});

test('assisted descent and takeoff respect real collision queries', async () => {
  const world = new World();
  const physics = world.addSystem(await PhysicsSystem.create());
  const floor = world.createEntity('terrain');
  const floorTransform = world.addComponent(
    floor,
    new TransformComponent({ position: new THREE.Vector3(0, 999, 0) }),
  );
  physics.createBox(floor, new THREE.Vector3(100, 1, 100), floorTransform);
  const entity = world.createEntity('ship');
  const transform = world.addComponent(
    entity,
    new TransformComponent({ position: new THREE.Vector3(0, 1_020, 0) }),
  );
  const flight = world.addComponent(entity, new SpaceshipFlightComponent());
  const state = world.addComponent(
    entity,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.IN_FLIGHT }),
  );
  const collision = world.addComponent(entity, new VehicleCollisionComponent());
  world.addComponent(entity, new PropulsionStateComponent());
  physics.createBox(entity, collision.halfExtents, transform);
  const body = {
    id: 'planet',
    position: new THREE.Vector3(),
    descriptor: { radiusMetres: 1_000 },
    heightSampler: () => 0,
  };
  world.addSystem(
    new PlanetaryLandingSystem({
      entity,
      physics,
      getBody: () => body,
      hasCoverage: () => true,
      dynamics: { gravityVelocity: new THREE.Vector3() },
    }),
  );
  world.addSystem(new FlightSystem(physics));
  world.initialize();
  const step = (action = '') =>
    world.fixedUpdate(1 / 60, {
      getAction: (name) => ({ pressed: name === action }),
    });
  step('landing');
  for (let i = 0; i < 400; i++) step();
  assert.equal(state.state, SpaceshipStateComponent.LANDED);
  assert.ok(transform.position.y >= 1_001.55);
  step('takeoff');
  for (let i = 0; i < 250; i++) step();
  assert.equal(state.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(flight.motionLocked, false);
  world.dispose();
});
