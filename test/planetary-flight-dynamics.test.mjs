import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { TransformComponent } from '../src/engine/ecs/components.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import { World } from '../src/engine/ecs/world.js';
import { RadialGravityComponent } from '../src/engine/controllers/radialGravity.js';
import { SegmentedPosition } from '../src/engine/coordinates/astronomicalCoordinates.js';
import {
  PlanetaryFlightDynamicsSystem,
  surfaceVelocity,
} from '../src/game/planets/planetaryFlightDynamics.js';
import { PlanetaryExplorationDemo } from '../src/demos/planetaryExplorationDemo.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import {
  PlanetaryReferenceFrame,
  planetaryRotation,
} from '../src/game/planets/planetaryReferenceFrame.js';
import { PlanetaryLandingSystem } from '../src/game/planets/planetaryLandingSystem.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';

function fixture(position) {
  const world = new World();
  const entity = world.createEntity('ship');
  const transform = world.addComponent(
    entity,
    new TransformComponent({ position }),
  );
  world.addComponent(entity, new SpaceshipFlightComponent());
  world.addComponent(entity, new VehicleCollisionComponent());
  const physics = {
    resolveBoxMovement(_entity, _start, end) {
      return { position: end.clone(), collided: false };
    },
    setPose() {},
  };
  const descriptor = {
    radiusMetres: 1_000,
    surfaceGravityMS2: 10,
  };
  const gravity = new RadialGravityComponent(descriptor);
  const dynamics = world.addSystem(
    new PlanetaryFlightDynamicsSystem({
      entity,
      physics,
      getBody: () => ({
        id: 'planet',
        position: new THREE.Vector3(),
        descriptor,
        gravity,
        heightSampler: () => 0,
      }),
    }),
  );
  return { world, entity, transform, dynamics, physics };
}

test('planetary gravity curves conventional ship motion toward the body', () => {
  const f = fixture(new THREE.Vector3(0, 0, 1_100));
  f.world.initialize();
  f.dynamics.fixedUpdate(1);
  assert.ok(f.transform.position.z < 1_100);
  f.world.dispose();
});

test('planetary flight clamps a ship to a safe sampled-surface clearance', () => {
  const f = fixture(new THREE.Vector3(0, 0, 900));
  f.world.initialize();
  f.dynamics.fixedUpdate(1 / 60);
  assert.equal(f.transform.position.length(), 1_020);
  f.world.dispose();
});

test('surface clearance correction does not pass through a collision', () => {
  const f = fixture(new THREE.Vector3(0, 0, 1_010));
  f.world.initialize();
  f.physics.resolveBoxMovement = (_entity, start, end) =>
    end.length() > 1_020 - 0.001
      ? { position: start.clone(), collided: true }
      : { position: end.clone(), collided: false };
  f.dynamics.fixedUpdate(1 / 60);
  assert.ok(f.transform.position.z < 1_020);
  f.world.dispose();
});

test('surface clearance removes inward frame drift', () => {
  const f = fixture(new THREE.Vector3(0, 0, 1_021));
  f.world.initialize();
  f.dynamics.frameDrift.set(2, 0, -100);
  f.dynamics.fixedUpdate(1);
  assert.ok(f.transform.position.length() >= 1_020);
  assert.ok(
    f.dynamics.frameDrift.dot(f.transform.position.clone().normalize()) >=
      -1e-8,
  );
  f.world.dispose();
});

test('generated tilt and period determine planetary rotation and angular velocity', () => {
  const body = { axialTiltRad: Math.PI / 2, rotationPeriodHours: 4 };
  const start = planetaryRotation(body, 0);
  const quarter = planetaryRotation(body, 3600);
  const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(start.rotation);
  const initialDirection = new THREE.Vector3(1, 0, 0).applyQuaternion(
    start.rotation,
  );
  const expected = initialDirection.clone().applyAxisAngle(axis, Math.PI / 2);
  assert.ok(
    new THREE.Vector3(1, 0, 0)
      .applyQuaternion(quarter.rotation)
      .distanceTo(expected) < 1e-9,
  );
  assert.ok(
    quarter.angularVelocity.distanceTo(
      axis.multiplyScalar((2 * Math.PI) / 14400),
    ) < 1e-12,
  );
});

test('planet-frame motion uses hysteresis and does not overwrite cruise movement', () => {
  const f = fixture(new THREE.Vector3(0, 0, 1_100));
  const frames = f.world.addSystem(new ReferenceFrameSystem(f.world));
  f.world.initialize();
  const bodyPosition = new SegmentedPosition();
  const demo = {
    engine: { world: f.world },
    travel: {
      flight: { entity: f.entity, frames },
      simulationRate: 1,
      currentPresentation: {
        elapsed: 0,
        presentation: {
          destination: () => ({
            id: 'planet',
            position: bodyPosition.clone(),
            radiusMetres: 1_000,
          }),
        },
      },
    },
    terrain: { selectedBody: { id: 'planet', rotationPeriodHours: 1e30 } },
    frameBodyId: 'planet',
    frameBodyPosition: bodyPosition.clone(),
    planetEntity: null,
    getBodyPosition: () => bodyPosition.toVector3(),
    getDynamicsBody: () => ({
      gravity: new RadialGravityComponent({
        radiusMetres: 1_000,
        surfaceGravityMS2: 10,
      }),
    }),
    dynamics: f.dynamics,
    initialFrameCapture: true,
  };
  demo.shipFrame = new PlanetaryReferenceFrame({
    world: f.world,
    frames,
    entity: f.entity,
    dynamics: f.dynamics,
  });
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  bodyPosition.addMeters([100, 0, 0]);
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  assert.equal(f.transform.position.x, 100);

  f.world.getComponent(f.entity, SpaceshipFlightComponent).externalMovement =
    true;
  f.transform.position.x += 7;
  bodyPosition.addMeters([100, 0, 0]);
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  assert.equal(f.transform.position.x, 107);
  f.dynamics.fixedUpdate(1 / 60);
  f.world.getComponent(f.entity, SpaceshipFlightComponent).externalMovement =
    false;
  bodyPosition.addMeters([100, 0, 0]);
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  f.dynamics.gravityScale = 0;
  f.dynamics.fixedUpdate(1);
  demo.shipFrame.commit();
  assert.equal(f.transform.position.x, 107);
  assert.equal(f.dynamics.frameDrift.x, -100);
  f.transform.position.set(300, 0, 9_000);
  demo.shipFrame.commit();
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  assert.notEqual(demo.shipFrame.parent, null);
  f.transform.position.z = 10_001;
  demo.shipFrame.commit();
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  assert.equal(demo.shipFrame.parent, null);
  f.transform.position.z = 9_000;
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  assert.equal(demo.shipFrame.parent, null);
  f.transform.position.z = 7_000;
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1);
  assert.notEqual(demo.shipFrame.parent, null);
  f.world.dispose();
});

test('surface velocity includes rotated lateral flight and frame motion', () => {
  const flight = new SpaceshipFlightComponent();
  flight.speed = 4;
  flight.strafeVelocity.set(3, 2);
  const transform = new TransformComponent({
    rotation: new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.PI / 2,
    ),
  });
  const velocity = surfaceVelocity(
    transform,
    flight,
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, 5),
  );
  assert.ok(velocity.distanceTo(new THREE.Vector3(-1, 3, 1)) < 1e-10);
});

test('frame changes preserve the complete inertial velocity and ship pose', () => {
  const f = fixture(new THREE.Vector3(200, 300, 400));
  const frames = f.world.addSystem(new ReferenceFrameSystem(f.world));
  const planet = f.world.createEntity('planet');
  f.world.addComponent(
    planet,
    new TransformComponent({
      position: new THREE.Vector3(100, 100, 100),
      rotation: new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        0.4,
      ),
    }),
  );
  f.world.initialize();
  const flight = f.world.getComponent(f.entity, SpaceshipFlightComponent);
  flight.speed = 40;
  flight.strafeVelocity.set(12, -7);
  f.dynamics.gravityVelocity.set(3, -2, 1);
  f.dynamics.frameDrift.set(-4, 5, 6);
  const velocity = surfaceVelocity(
    f.transform,
    flight,
    f.dynamics.gravityVelocity,
    f.dynamics.frameDrift,
  );
  const frameVelocity = new THREE.Vector3(30, 20, -10).add(
    new THREE.Vector3(0, 0.1, 0).cross(
      f.transform.position.clone().sub(new THREE.Vector3(100, 100, 100)),
    ),
  );
  const position = f.transform.position.clone();
  const rotation = f.transform.rotation.clone();
  const frame = new PlanetaryReferenceFrame({
    world: f.world,
    frames,
    entity: f.entity,
    dynamics: f.dynamics,
  });
  frame.setParent(planet, frameVelocity);
  assert.ok(f.transform.position.distanceTo(position) < 1e-9);
  assert.ok(f.transform.rotation.angleTo(rotation) < 1e-7);
  assert.ok(
    surfaceVelocity(
      f.transform,
      flight,
      f.dynamics.gravityVelocity,
      f.dynamics.frameDrift,
    )
      .add(frameVelocity)
      .distanceTo(velocity) < 1e-9,
  );
  frame.setParent(null, frameVelocity);
  assert.ok(f.transform.position.distanceTo(position) < 1e-9);
  assert.ok(
    surfaceVelocity(
      f.transform,
      flight,
      f.dynamics.gravityVelocity,
      f.dynamics.frameDrift,
    ).distanceTo(velocity) < 1e-9,
  );
  f.world.dispose();
});

test('surface assistance makes braking practical and restores space settings', () => {
  const f = fixture(new THREE.Vector3(0, 0, 1_020));
  const flight = f.world.getComponent(f.entity, SpaceshipFlightComponent);
  Object.assign(flight.config, {
    maxSpeed: 20_000,
    boostSpeed: 50_000,
    acceleration: 15_000,
    deceleration: 10_000,
    braking: 30_000,
  });
  f.world.initialize();
  f.dynamics.prepareFlight();
  assert.ok(flight.config.maxSpeed < 200);
  assert.ok(flight.config.maneuverability > 1.9);
  flight.speed = 500;
  flight.controls.brake = 1;
  const system = new FlightSystem();
  system.initialize(f.world);
  for (let i = 0; i < 120; i++) system.fixedUpdate(1 / 60);
  assert.ok(flight.speed < 1, `braking left ${flight.speed} m/s`);
  f.transform.position.set(0, 0, 300_000);
  f.dynamics.prepareFlight();
  assert.equal(flight.config.maxSpeed, 20_000);
  assert.equal(flight.config.braking, 30_000);
  assert.equal(flight.config.maneuverability, 1.5);
  f.world.dispose();
});

test('assistance slows a boosted approach before reaching the surface', () => {
  const f = fixture(new THREE.Vector3(0, 0, 251_000));
  const flight = f.world.getComponent(f.entity, SpaceshipFlightComponent);
  Object.assign(flight.config, {
    maxSpeed: 20_000,
    boostSpeed: 50_000,
    acceleration: 15_000,
    deceleration: 10_000,
    braking: 30_000,
  });
  flight.speed = 50_000;
  flight.controls.thrust = 1;
  flight.controls.boost = true;
  f.world.initialize();
  const system = new FlightSystem();
  system.initialize(f.world);
  for (let i = 0; i < 10_000 && f.transform.position.z > 1_100; i++) {
    f.dynamics.prepareFlight();
    system.fixedUpdate(1 / 60);
  }
  assert.ok(f.transform.position.z > 1_000);
  assert.ok(flight.speed < 300, `approach speed ${flight.speed} m/s`);
  f.world.dispose();
});

test('surface velocity combines forward and assisted gravity without orbital translation', () => {
  const f = fixture(new THREE.Vector3(0, 0, 1_100));
  const flight = f.world.getComponent(f.entity, SpaceshipFlightComponent);
  flight.speed = 10;
  f.dynamics.gravityVelocity.set(0, 0, 4);
  assert.deepEqual(
    surfaceVelocity(f.transform, flight, f.dynamics.gravityVelocity).toArray(),
    [0, 0, -6],
  );
  flight.externalMovement = true;
  f.world.initialize();
  f.dynamics.fixedUpdate(1 / 60);
  assert.equal(f.dynamics.gravityVelocity.length(), 0);
  f.world.dispose();
});

test('gravity assistance limits accumulated downward speed', () => {
  const f = fixture(new THREE.Vector3(0, 0, 1_100));
  f.world.initialize();
  for (let i = 0; i < 600; i++) f.dynamics.fixedUpdate(1 / 60);
  assert.ok(f.dynamics.gravityVelocity.length() < 2);
  f.world.dispose();
});

test('landed takeoff and departure report surface speed and preserve system velocity', () => {
  const radius = 6_000_000;
  const f = fixture(new THREE.Vector3(0, 0, radius + 1.55));
  const flight = f.world.getComponent(f.entity, SpaceshipFlightComponent);
  const state = f.world.addComponent(f.entity, new SpaceshipStateComponent());
  f.world.addComponent(f.entity, new PropulsionStateComponent());
  flight.motionLocked = true;
  f.dynamics.gravityScale = 0;
  const frames = new ReferenceFrameSystem(f.world);
  const bodyPosition = new SegmentedPosition();
  const selectedBody = { id: 'planet', rotationPeriodHours: 24 };
  const descriptor = { radiusMetres: radius, surfaceGravityMS2: 10 };
  const record = {
    elapsed: 0,
    presentation: {
      destination: () => ({
        id: 'planet',
        position: bodyPosition.clone(),
        radiusMetres: radius,
      }),
    },
  };
  const demo = {
    engine: { world: f.world },
    travel: {
      flight: { entity: f.entity, frames },
      simulationRate: 1,
      currentPresentation: record,
    },
    terrain: { selectedBody },
    frameBodyId: 'planet',
    frameBodyPosition: bodyPosition.clone(),
    planetEntity: null,
    getBodyPosition: () => bodyPosition.toVector3(),
    getDynamicsBody: () => ({
      id: 'planet',
      position: bodyPosition.toVector3(),
      rotation: planetaryRotation(selectedBody, record.elapsed).rotation,
      descriptor,
      gravity: new RadialGravityComponent(descriptor),
      heightSampler: () => 0,
    }),
    dynamics: f.dynamics,
    initialFrameCapture: true,
  };
  f.dynamics.getBody = demo.getDynamicsBody;
  demo.shipFrame = new PlanetaryReferenceFrame({
    world: f.world,
    frames,
    entity: f.entity,
    dynamics: f.dynamics,
  });
  f.world.removeSystem(f.dynamics);
  f.world.addSystem({
    fixedUpdate(delta) {
      record.elapsed += delta;
      bodyPosition.addMeters([40_000 * delta, 0, 0]);
      PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, delta);
    },
  });
  demo.landing = f.world.addSystem(
    new PlanetaryLandingSystem({
      entity: f.entity,
      physics: { ...f.physics, boxClear: () => true },
      getBody: demo.getDynamicsBody,
      hasCoverage: () => true,
      dynamics: f.dynamics,
    }),
  );
  demo.landing.anchor = {
    bodyId: 'planet',
    localPosition: new THREE.Vector3(0, 0, radius + 1.55),
    up: new THREE.Vector3(0, 0, 1),
    rotation: new THREE.Quaternion(),
  };
  f.world.addSystem(new FlightSystem(f.physics));
  f.world.addSystem(f.dynamics);
  f.world.addSystem({ fixedUpdate: () => demo.shipFrame.commit() });
  f.world.initialize();
  const step = (action = '') =>
    f.world.fixedUpdate(1 / 60, {
      getAction: (name) => ({ pressed: name === action }),
    });
  const telemetry = () =>
    PlanetaryExplorationDemo.prototype.getFlightTelemetry.call(
      demo,
      f.transform,
      flight,
      demo.getDynamicsBody(),
    );
  const measure = (phase) => {
    const t = telemetry();
    console.log(
      JSON.stringify({
        phase,
        system: t.systemVelocity.length(),
        orbital: t.orbitalVelocity.length(),
        center: t.planetCenterVelocity.length(),
        surface: t.planetSurfaceVelocity.length(),
        hud: t.displayedSpeed,
        frame: t.activeFrame,
        reference: t.velocityReference,
      }),
    );
    return t;
  };
  step();
  assert.equal(measure('boarded/landed').displayedSpeed, 0);
  step('takeoff');
  assert.ok(Math.abs(measure('takeoff').displayedSpeed - 8) < 1e-6);
  for (let i = 0; i < 230; i++) step();
  assert.equal(state.state, SpaceshipStateComponent.IN_FLIGHT);
  assert.equal(flight.motionLocked, false);
  f.transform.rotation.setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    f.transform.position.clone().sub(demo.getBodyPosition()).normalize(),
  );
  flight.speed = 120;
  flight.controls.thrust = 1;
  flight.config.maxSpeed = 120;
  demo.shipFrame.commit();
  step();
  const climbing = measure('climb');
  assert.ok(Math.abs(climbing.displayedSpeed - 120) < 1e-6);
  assert.ok(climbing.systemVelocity.length() > 40_000);
  assert.equal(climbing.activeFrame, 'planet');

  // Position at the hysteresis boundary; leave at constant pilot speed.
  const boundary = new THREE.Vector3(0, 0, radius * 10 + 1);
  f.transform.position.copy(demo.getBodyPosition()).add(boundary);
  f.transform.rotation.setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    boundary.clone().normalize(),
  );
  flight.speed = 40_000;
  flight.config.maxSpeed = 40_000;
  demo.shipFrame.commit();
  const frameVelocity = new THREE.Vector3(40_000, 0, 0).add(
    planetaryRotation(selectedBody, record.elapsed).angularVelocity.cross(
      boundary,
    ),
  );
  demo.frameVelocity.copy(frameVelocity);
  const before = measure('before departure');
  const position = f.transform.position.clone();
  record.elapsed += 1 / 60;
  bodyPosition.addMeters([40_000 / 60, 0, 0]);
  PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, 1 / 60);
  const after = measure('after departure');
  assert.equal(demo.shipFrame.parent, null);
  assert.ok(f.transform.position.distanceTo(position) < 1e-6);
  assert.ok(after.systemVelocity.distanceTo(before.systemVelocity) < 1e-6);
  assert.ok(Math.abs(after.planetSurfaceVelocity.length() - 40_000) < 0.1);
  assert.equal(after.activeFrame, 'SYSTEM');
  assert.equal(after.velocityReference, 'SYSTEM');
  assert.equal(after.displayedSpeed, after.systemVelocity.length());
  step();
  assert.ok(f.transform.position.distanceTo(position) < 1_100);
  assert.ok(f.dynamics.frameDrift.length() < 50_000);
  f.world.dispose();
});

test('distant exploration does not accelerate orbital motion into collision sweep drift', () => {
  const world = new World();
  const entity = world.createEntity();
  world.addComponent(
    entity,
    new TransformComponent({
      position: new THREE.Vector3(0, 0, 0.1 * 149_597_870_700),
    }),
  );
  world.addComponent(entity, new PropulsionStateComponent());
  const demo = {
    refreshSystem() {},
    travel: {
      flight: { entity },
      simulationRate: 1,
      currentPresentation: {
        solarSystem: { planets: [], moons: [] },
        presentation: { meshes: new Map(), points: new Map() },
      },
    },
    terrain: {
      selectedBody: { id: 'planet' },
      terrainGroup: new THREE.Group(),
      currentVisibleLeaves: [],
    },
    activeBodyId: 'planet',
    engine: { world },
    getDynamicsBody: () => ({
      id: 'planet',
      position: new THREE.Vector3(),
      descriptor: { radiusMetres: 6_000_000 },
    }),
  };
  PlanetaryExplorationDemo.prototype.updateExploration.call(demo);
  assert.equal(demo.travel.simulationRate, 1);
  const acceleratedDrift = 40_000 * 86_400;
  const oldSweepSteps = Math.ceil(acceleratedDrift / 60 / 100);
  console.log(
    `Accelerated orbital drift: ${acceleratedDrift} m/s; ${oldSweepSteps} box queries per fixed step`,
  );
  world.dispose();
});
