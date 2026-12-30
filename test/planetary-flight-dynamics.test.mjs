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
import {
  AstronomicalCoordinateSystem,
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import { CruiseDriveSystem } from '../src/game/travel/cruiseDriveSystem.js';
import { AstronomicalFlightSyncSystem } from '../src/game/travel/astronomicalFlightSyncSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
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
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../src/game/travel/propulsionState.js';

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

function movingMoonCruiseFixture({
  altitude = 3_000_000,
  rotationPeriodHours = 24,
  initialFrameCapture = false,
  gasGiant = false,
  cruiseConfig = {},
} = {}) {
  const radius = 1_000_000;
  const orbitalSpeed = 38_700;
  const f = fixture(new THREE.Vector3(0, 0, radius + altitude));
  f.world.removeSystem(f.dynamics);
  // Outward from the moon's surface.
  f.transform.rotation.setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0, 0, altitude < 3_000_000 ? 1 : -1),
  );
  const flight = f.world.getComponent(f.entity, SpaceshipFlightComponent);
  f.world.addComponent(
    f.entity,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.IN_FLIGHT }),
  );
  f.world.addComponent(f.entity, new PropulsionStateComponent());
  const astronomical = f.world.addComponent(
    f.entity,
    new AstronomicalPositionComponent(
      new SegmentedPosition(f.transform.position.toArray()),
      'stellar',
    ),
  );
  const moon = {
    id: 'moon',
    radiusKm: radius / 1_000,
    rotationPeriodHours,
    classification: gasGiant ? 'gasGiant' : 'rocky',
  };
  const descriptor = { radiusMetres: radius, surfaceGravityMS2: 0 };
  const bodyPosition = new SegmentedPosition();
  const destination = (_id, time) => ({
    id: moon.id,
    position: bodyPosition
      .clone()
      .addMeters([orbitalSpeed * (time - record.elapsed), 0, 0]),
    radiusMetres: radius,
  });
  const record = {
    elapsed: 0,
    solarSystem: { planets: [], moons: [moon] },
    presentation: { destination },
  };
  const frames = new ReferenceFrameSystem(f.world);
  const floatingOrigin = f.world.addSystem(
    new FloatingOriginSystem(f.world, {
      threshold: 1_000,
      gridSize: 1_000,
      frames,
      getObserverPosition: () => f.transform.position,
    }),
  );
  const bodyLocalPosition = () =>
    bodyPosition.toVector3().sub(floatingOrigin.origin);
  const environment = Object.assign(
    Object.create(PlanetaryExplorationDemo.prototype),
    {
      engine: { world: f.world },
      travel: {
        flight: { entity: f.entity, frames },
        simulationRate: 1,
        currentPresentation: record,
      },
      terrain: {
        selectedBody: gasGiant ? null : moon,
        descriptor,
        heightSampler: () => 0,
      },
      planetEntity: null,
      dynamics: f.dynamics,
      initialFrameCapture,
      getBodyPosition: bodyLocalPosition,
    },
  );
  environment.shipFrame = new PlanetaryReferenceFrame({
    world: f.world,
    frames,
    entity: f.entity,
    dynamics: f.dynamics,
  });
  f.dynamics.getBody = () => environment.getDynamicsBody();
  const cruise = f.world.addSystem(
    new CruiseDriveSystem({
      coordinates: new AstronomicalCoordinateSystem(),
      getControlledEntity: () => f.entity,
      getDestination: (id, delta = 0) =>
        id === moon.id
          ? { ...destination(id, record.elapsed + delta), frameId: 'stellar' }
          : null,
      getSafetyBodies: (delta) => [
        {
          id: moon.id,
          radiusMetres: radius,
          position: destination(moon.id, record.elapsed).position,
          nextPosition: destination(moon.id, record.elapsed + delta).position,
        },
      ],
      getDepartureSurface: (entity) =>
        environment.getCruiseDepartureSurface(entity),
      getDepartureVelocity: () =>
        environment.cruiseHold
          ? environment.cruiseHoldVelocity?.clone()
          : null,
      onExit: (entity, destinationId) =>
        environment.queueCruiseExit(entity, destinationId),
      config: {
        chargingSeconds: 1,
        acceleration: 100_000,
        deceleration: 100_000,
        maximumSpeed: 1_000_000,
        minimumEngagementDistance: 1,
        arrivalSafetyDistance: 50_000,
        proximityEnabled: true,
        proximityDistanceMetres: 1_000_000,
        proximityMinimumSpeed: 150_000,
        steeringDegreesPerSecond: 180,
        ...cruiseConfig,
      },
    }),
  );
  environment.travel.cruise = cruise;
  // As in the game, orbital time advances after cruise and before body motion.
  f.world.addSystem({
    fixedUpdate(delta) {
      record.elapsed += delta;
      bodyPosition.addMeters([orbitalSpeed * delta, 0, 0]);
    },
  });
  f.world.addSystem({
    fixedUpdate(delta) {
      environment.applyCruiseExit(delta);
      environment.updateCruiseHold();
      environment.updateBodyMotion(delta);
      environment.carryCruiseHold(delta);
    },
  });
  f.world.addSystem(new FlightSystem(f.physics));
  f.world.addSystem(f.dynamics);
  f.world.addSystem({ fixedUpdate: () => environment.shipFrame.commit() });
  f.world.addSystem(
    new AstronomicalFlightSyncSystem({
      entity: f.entity,
      coordinates: new AstronomicalCoordinateSystem(),
      floatingOrigin,
      isCarried: () => environment.cruiseHold === true,
    }),
  );
  f.world.initialize();
  const step = () =>
    f.world.fixedUpdate(1 / 60, { getAction: () => ({ pressed: false }) });
  const offset = () => f.transform.position.clone().sub(bodyLocalPosition());
  const localPosition = () =>
    offset().applyQuaternion(
      planetaryRotation(moon, record.elapsed).rotation.invert(),
    );
  const worldPosition = () =>
    f.transform.position.clone().add(floatingOrigin.origin);
  const telemetry = () =>
    environment.getFlightTelemetry(
      f.transform,
      flight,
      environment.getDynamicsBody(),
    );
  const drive = f.world.getComponent(f.entity, PropulsionStateComponent);
  step();
  return {
    ...f,
    cruise,
    drive,
    moon,
    step,
    offset,
    localPosition,
    worldPosition,
    astronomical,
    floatingOrigin,
    telemetry,
    environment,
  };
}

/** Steps once, returning the ship's world velocity over that step. */
function steppedVelocity(f) {
  const start = f.worldPosition();
  f.step();
  assert.ok(
    f.astronomical.position.toVector3().distanceTo(f.worldPosition()) < 0.01,
    'astronomical position follows the ship across rebases',
  );
  return f.worldPosition().sub(start).multiplyScalar(60);
}

for (const outcome of ['completion', 'cancellation']) {
  test(`cruise charge ${outcome} stays continuous by a moving, rotating moon`, () => {
    const f = movingMoonCruiseFixture({
      altitude: 1_500,
      rotationPeriodHours: 1,
      initialFrameCapture: true,
      cruiseConfig: { proximityEnabled: false, acceleration: 1_000 },
    });
    const local = f.localPosition();
    const rebases = f.floatingOrigin.shiftCount;
    let velocity = steppedVelocity(f);
    assert.ok(velocity.length() > 38_000);
    const next = () => {
      const current = steppedVelocity(f);
      // The carried velocity fades by about 320 m/s per step in travel.
      assert.ok(
        current.distanceTo(velocity) < 400,
        `velocity jumped ${current.distanceTo(velocity)} m/s`,
      );
      velocity = current;
    };
    assert.equal(
      f.cruise.engage(f.entity, {
        direction: new THREE.Vector3(0, 0, -1).applyQuaternion(
          f.transform.rotation,
        ),
      }),
      true,
    );
    const steps = outcome === 'cancellation' ? 30 : 100;
    for (
      let i = 0;
      i < steps && f.drive.state === PROPULSION_STATES.CRUISE_CHARGING;
      i += 1
    ) {
      next();
      assert.ok(f.localPosition().distanceTo(local) < 0.01);
    }
    if (outcome === 'cancellation') {
      f.cruise.disengage(f.entity);
      for (let i = 0; i < 60; i += 1) next();
      assert.ok(f.localPosition().distanceTo(local) < 0.01);
      assert.ok(f.telemetry().planetSurfaceVelocity.length() < 1);
    } else {
      assert.equal(f.drive.state, PROPULSION_STATES.CRUISE_ACCELERATION);
      for (let i = 0; i < 150; i += 1) next();
      assert.ok(f.localPosition().distanceTo(local) > 1_000);
    }
    assert.ok(f.floatingOrigin.shiftCount > rebases);
    f.world.dispose();
  });
}

test('cruise charge near a gas giant follows its orbital motion', () => {
  const f = movingMoonCruiseFixture({ altitude: 100_000, gasGiant: true });
  f.cruise.engage(f.entity, {
    direction: new THREE.Vector3(0, 0, -1).applyQuaternion(
      f.transform.rotation,
    ),
  });
  const offset = f.offset();
  for (let i = 0; i < 30; i += 1) steppedVelocity(f);
  assert.ok(f.offset().distanceTo(offset) < 0.01);
  f.world.dispose();
});

test('station-relative cruise charge is not carried by the planet frame', () => {
  const f = movingMoonCruiseFixture({
    altitude: 1_500,
    initialFrameCapture: true,
  });
  f.environment.stationAssistActive = true;
  f.cruise.engage(f.entity, {
    direction: new THREE.Vector3(0, 0, -1).applyQuaternion(
      f.transform.rotation,
    ),
  });
  steppedVelocity(f);
  assert.equal(f.environment.shipFrame.parent, null);
  assert.ok(steppedVelocity(f).length() < 1);
  f.world.dispose();
});

for (const exit of ['arrival', 'cancel', 'charge cancel']) {
  test(`cruise ${exit} hands off without drift from a moving moon`, () => {
    const f = movingMoonCruiseFixture();
    assert.ok(f.telemetry().planetSurfaceVelocity.length() > 38_000);
    assert.equal(
      f.cruise.engage(f.entity, { destinationId: f.moon.id }),
      true,
    );
    if (exit === 'charge cancel') f.step();
    if (exit === 'cancel') for (let i = 0; i < 90; i += 1) f.step();
    if (exit !== 'arrival') f.cruise.disengage(f.entity);
    for (let i = 0; i < 1_200; i += 1) {
      if (
        [PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
          f.drive.state,
        )
      )
        break;
      f.step();
    }
    f.step();
    const telemetry = f.telemetry();
    assert.equal(telemetry.activeFrame, f.moon.id);
    assert.ok(
      telemetry.planetSurfaceVelocity.length() < 1,
      `surface velocity ${telemetry.planetSurfaceVelocity.length()} m/s`,
    );
    const altitude = f.offset().length();
    for (let i = 0; i < 120; i += 1) f.step();
    assert.ok(Math.abs(f.offset().length() - altitude) < 1);
    assert.ok(f.telemetry().planetSurfaceVelocity.length() < 1);
    f.world.dispose();
  });
}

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
