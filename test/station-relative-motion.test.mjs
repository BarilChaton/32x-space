import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import { RadialGravityComponent } from '../src/engine/controllers/radialGravity.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import {
  PlanetaryFlightDynamicsSystem,
  surfaceVelocity,
} from '../src/game/planets/planetaryFlightDynamics.js';
import {
  PlanetaryReferenceFrame,
  planetaryRotation,
} from '../src/game/planets/planetaryReferenceFrame.js';
import { supportsSolidTerrain } from '../src/game/planets/planetaryTerrain.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import {
  initializeSettledStations,
  starterStationId,
} from '../src/game/stations/stationGenerator.js';
import { StationVisuals } from '../src/game/stations/stationVisuals.js';
import { StationDockingSystem } from '../src/game/stations/stationDockingSystem.js';
import { getStationDestination } from '../src/game/stations/stationPositions.js';
import {
  debugDestinations,
  debugTeleport,
} from '../src/game/debug/debugControls.js';

function fixture() {
  const generator = new UniverseGenerator({
    starSystemCount: 20,
    stationGeneration: { minimumCount: 3, maximumCount: 3 },
  });
  const universe = generator.generate('relative-station-motion');
  const starter = initializeSettledStations(universe, generator);
  const system = universe.query.findByIdentifier(starter.systemId);
  const solarSystem = generator.generateSolarSystem(universe, system.id);
  universe.stations.push({
    id: 'star-hosted-station',
    name: 'Star station',
    systemId: system.id,
    bodyId: solarSystem.stars[0].id,
  });
  const scene = new THREE.Scene();
  const presentation = new InterstellarSystemEnvironment({
    scene,
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
  });
  const record = { system, solarSystem, presentation, elapsed: 10_000 };
  const visuals = new StationVisuals(scene, universe);
  visuals.setActiveSystem(system.id, solarSystem);
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const ship = world.createEntity('ship');
  const transform = world.addComponent(ship, new TransformComponent());
  const flight = world.addComponent(ship, new SpaceshipFlightComponent());
  world.addComponent(
    ship,
    new SpaceshipStateComponent({
      state: SpaceshipStateComponent.IN_FLIGHT,
    }),
  );
  world.addComponent(ship, new VehicleCollisionComponent());
  world.addComponent(ship, new PropulsionStateComponent());
  const physics = {
    resolveBoxMovement(_entity, _start, end) {
      return { position: end.clone(), collided: false };
    },
    setPose() {},
    boxClear: () => true,
  };
  const dynamics = world.addSystem(
    new PlanetaryFlightDynamicsSystem({
      entity: ship,
      physics,
      getBody: () => null,
    }),
  );
  const flightSystem = world.addSystem(new FlightSystem(physics));
  const bodies = solarSystem.planets
    .concat(solarSystem.moons)
    .filter(supportsSolidTerrain);
  const terrain = {
    bodyById: new Map(bodies.map((body) => [body.id, body])),
    selectedBody: bodies.find((body) => body.id === starter.bodyId),
    selectBody(id) {
      this.selectedBody = this.bodyById.get(id);
    },
  };
  const starterId = starterStationId(starter.systemId, starter.bodyId);
  const starterVisual = {
    id: starterId,
    systemId: starter.systemId,
    bodyId: starter.bodyId,
    dockingOffset: new THREE.Vector3(),
    dockingGateHeight: 50,
    solidParts: [{
      position: new THREE.Vector3(0, 550, 0),
      halfExtents: new THREE.Vector3(50, 50, 50),
    }],
    updateColliders() {},
    clearColliders() {},
    getOffsetAt: () => new THREE.Vector3(),
  };
  const demo = Object.assign(
    Object.create(PlanetaryExplorationEnvironment.prototype),
    {
      engine: { world },
      physics,
      dynamics,
      terrain,
      activeBodyId: terrain.selectedBody.id,
      planetEntity: null,
      initialFrameCapture: true,
      starterStation: starterVisual,
      stationVisuals: visuals,
      clearRockColliders() {},
      releaseCollisionCover() {},
      getDynamicsBody: () => ({
        gravity: new RadialGravityComponent({
          radiusMetres: 1_000,
          surfaceGravityMS2: 1,
        }),
      }),
      travel: {
        universe,
        currentPresentation: record,
        navigation: { currentSystemId: system.id },
        simulationRate: 1,
        flight: { entity: ship, frames, throttle: 0 },
        jump: { pending: false },
        floatingOrigin: { rebaseObserver() {} },
        applyArrival(_ship, arrival) {
          transform.teleport({
            position: arrival.position,
            rotation: arrival.rotation,
          });
        },
      },
    },
  );
  demo.shipFrame = new PlanetaryReferenceFrame({
    world,
    frames,
    entity: ship,
    dynamics,
  });
  demo.travel.flight.controlledFlight = flight;
  demo.landing = { notify() {} };
  world.initialize();
  const stations = universe.stations.filter(
    (station) => station.systemId === system.id,
  );
  const destination = (station, time = record.elapsed) =>
    getStationDestination(record, station, time).position.toVector3();
  const dispose = () => {
    visuals.dispose();
    presentation.dispose();
    world.dispose();
  };
  return {
    demo,
    record,
    stations,
    starterId,
    transform,
    flight,
    flightSystem,
    dynamics,
    destination,
    dispose,
  };
}

for (const attached of [false, true]) {
for (const host of ['star', 'orbiting']) {
test(`generated port follows its ${host} host in ${attached ? 'planet' : 'system'} frame`, () => {
  const f = fixture();
  try {
    const station = f.demo.stationVisuals.visuals.find(
      (item) => host === 'star'
        ? item.id === 'star-hosted-station'
        : item.id !== 'star-hosted-station',
    );
    const docking = new StationDockingSystem(f.demo);
    f.demo.stationDocking = docking;
    const delta = 1 / 30;
    const entry = station.dockingOffset.clone().add(
      new THREE.Vector3(0, station.dockingGateHeight + 80, 0),
    ).applyQuaternion(station.group.quaternion);
    const velocity = () => getStationDestination(f.record, station, f.record.elapsed)
      .position.relativeTo(
        getStationDestination(f.record, station, f.record.elapsed - delta).position,
      ).divideScalar(delta);
    f.transform.position.copy(f.destination(station)).add(entry);
    let parentTransform = null;
    if (attached) {
      const parent = f.demo.engine.world.createEntity('moving frame');
      parentTransform = f.demo.engine.world.addComponent(parent, new TransformComponent({
        position: f.destination(station),
      }));
      f.demo.shipFrame.setParent(parent, new THREE.Vector3(), { initial: true });
      f.demo.frameVelocity = new THREE.Vector3(100, 25, -50);
    }
    const frameVelocity = attached ? f.demo.frameVelocity : new THREE.Vector3();
    if (host === 'orbiting') assert.ok(velocity().length() * delta > 250);
    const advance = (input) => {
      f.record.elapsed += delta;
      if (parentTransform) {
        parentTransform.position.addScaledVector(frameVelocity, delta);
        f.demo.travel.flight.frames.sync();
      }
      docking.fixedUpdate(delta, input);
      f.demo.shipFrame.commit();
    };
    f.dynamics.frameDrift.copy(velocity()).sub(frameVelocity).add(new THREE.Vector3(50, 0, 0));
    docking.fixedUpdate(delta);
    assert.equal(docking.mode, 'idle', 'too fast relative to the station');
    f.dynamics.frameDrift.copy(velocity()).sub(frameVelocity);
    f.flight.strafeVelocity.set(50, 0);
    docking.fixedUpdate(delta);
    assert.equal(docking.mode, 'idle', 'lateral speed must block capture');
    f.flight.strafeVelocity.set(10, 0);
    docking.fixedUpdate(delta);
    assert.equal(docking.mode, 'braking');
    assert.ok(Math.abs(docking.brakingVelocity.length() - 10) < 0.01);
    assert.equal(f.flight.strafeVelocity.length(), 0);
    assert.equal(docking.reservedStation, station);
    for (let tick = 0; tick < 2000 && docking.mode !== 'docked'; tick++) {
      advance();
    }
    assert.equal(docking.mode, 'docked');
    assert.match(docking.message, /E EXIT/);
    assert.ok(f.transform.rotation.angleTo(station.group.quaternion) < 0.001);
    const local = docking.relative.clone().applyQuaternion(
      station.group.quaternion.clone().invert(),
    );
    const collision = f.demo.engine.world.getComponent(
      f.demo.travel.flight.entity, VehicleCollisionComponent,
    );
    assert.ok(Math.abs(local.y - (202 + collision.halfExtents.y)) < 0.01);
    const shipBounds = new THREE.Box3().setFromCenterAndSize(
      local, collision.halfExtents.clone().multiplyScalar(2),
    );
    for (const part of station.solidParts) {
      const bounds = new THREE.Box3().setFromCenterAndSize(
        part.position, part.halfExtents.clone().multiplyScalar(2),
      );
      assert.equal(shipBounds.intersectsBox(bounds), false);
    }
    const fixedRelative = docking.relative.clone();
    for (let tick = 0; tick < 10; tick++) {
      advance();
      assert.ok(
        f.transform.position.clone().sub(f.destination(station))
          .distanceTo(fixedRelative) < 0.01,
      );
    }
    f.demo.stationVisuals.update(
      0.5,
      (id) => f.demo.getBodyPosition(id),
      docking,
      () => ({ position: f.transform.position.clone().addScalar(0.25) }),
    );
    assert.ok(
      station.group.position.distanceTo(
        f.transform.position.clone().addScalar(0.25).sub(fixedRelative),
      ) < 1e-6,
    );
    advance({
      getAction: (action) => ({ pressed: action === 'takeoff' }),
    });
    for (let tick = 0; tick < 2000 && docking.busy; tick++) {
      advance();
    }
    assert.equal(docking.mode, 'idle');
    assert.equal(f.flight.motionLocked, false);
    assert.ok(f.dynamics.frameDrift.distanceTo(velocity().sub(frameVelocity)) < 0.01);
    assert.equal(station.portReservations.owner(station.primaryPortId), null);
  } finally {
    f.dispose();
  }
});
}
}

test('braking follows a generated station without a planetary frame', () => {
  const f = fixture();
  try {
    const station = f.stations.find((item) => item.id !== f.starterId);
    const start = f.destination(station);
    f.transform.position.copy(start).add(new THREE.Vector3(500, 0, 0));
    const velocity = start
      .clone()
      .sub(f.destination(station, f.record.elapsed - 1 / 60))
      .multiplyScalar(60);
    f.dynamics.frameDrift.copy(velocity).add(new THREE.Vector3(20, 0, 0));
    f.flight.speed = 20;
    f.flight.controls.brake = 1;
    const delta = 1 / 60;
    for (let step = 0; step < 600; step += 1) {
      f.record.elapsed += delta;
      f.demo.updateStationVelocityAssist(delta);
      f.flightSystem.fixedUpdate(delta);
      f.dynamics.fixedUpdate(delta);
    }
    const offset = f.transform.position.clone().sub(f.destination(station));
    assert.ok(
      offset.distanceTo(new THREE.Vector3(500, 0, 0)) < 30,
      offset.toArray(),
    );
    assert.equal(f.demo.stationAssistId, station.id);
  } finally {
    f.dispose();
  }
});

test('station assistance has hysteresis and does not snap velocity on exit', () => {
  const f = fixture();
  try {
    const station = f.stations.find((item) => item.id !== f.starterId);
    const center = f.destination(station);
    f.transform.position.copy(center).add(new THREE.Vector3(1_500, 0, 0));
    f.dynamics.frameDrift.copy(
      center
        .clone()
        .sub(f.destination(station, f.record.elapsed - 1 / 60))
        .multiplyScalar(60),
    );
    f.demo.updateStationVelocityAssist(1 / 60);
    assert.equal(f.demo.stationAssistId, station.id);
    f.transform.position.copy(center).add(new THREE.Vector3(2_500, 0, 0));
    f.demo.updateStationVelocityAssist(1 / 60);
    assert.equal(f.demo.stationAssistId, station.id);
    f.transform.position.copy(center).add(new THREE.Vector3(3_100, 0, 0));
    const before = f.dynamics.frameDrift.clone();
    f.demo.updateStationVelocityAssist(1 / 60);
    assert.equal(f.demo.stationAssistId, null);
    assert.ok(f.dynamics.brakeReference);
    assert.deepEqual(f.dynamics.frameDrift, before);
    f.flight.controls.brake = 1;
    f.dynamics.fixedUpdate(1 / 60);
    assert.ok(f.dynamics.frameDrift.distanceTo(before) < 1);
    const newFrameVelocity = new THREE.Vector3(100, -40, 20);
    f.demo.shipFrame.parent = 123;
    f.demo.frameVelocity = newFrameVelocity;
    f.dynamics.frameDrift.sub(newFrameVelocity);
    const inFrame = f.dynamics.frameDrift.clone();
    f.demo.updateStationVelocityAssist(1 / 60);
    f.dynamics.fixedUpdate(1 / 60);
    assert.ok(f.dynamics.frameDrift.distanceTo(inFrame) < 1);
    f.transform.position.copy(center).add(new THREE.Vector3(2_500, 0, 0));
    f.demo.updateStationVelocityAssist(1 / 60);
    assert.equal(f.demo.stationAssistActive, false);
  } finally {
    f.dispose();
  }
});

test('station entry limits acceleration even while braking', () => {
  const f = fixture();
  try {
    const station = f.stations.find((item) => item.id !== f.starterId);
    f.transform.position
      .copy(f.destination(station))
      .add(new THREE.Vector3(500, 0, 0));
    f.flight.controls.brake = 1;
    f.demo.updateStationVelocityAssist(1 / 60);
    f.dynamics.fixedUpdate(1 / 60);
    assert.ok(f.dynamics.frameDrift.length() <= 80 / 60 + 1e-6);
    f.demo.stationDocking = { busy: true };
    f.demo.updateStationVelocityAssist(1 / 60);
    assert.equal(f.demo.stationAssistActive, false);
    assert.equal(f.dynamics.brakeReference, null);
  } finally {
    f.dispose();
  }
});

test('undocked station velocity is released smoothly on planetary approach', () => {
  const f = fixture();
  try {
    const delta = 1 / 60;
    const { world } = f.demo.engine;
    const ship = f.demo.travel.flight.entity;
    const station = f.demo.stationVisuals.visuals.find(
      (item) => f.demo.terrain.bodyById.has(item.bodyId),
    );
    f.demo.terrain.selectBody(station.bodyId);
    f.demo.activeBodyId = station.bodyId;
    const body = f.demo.terrain.selectedBody;
    // A fast, explicit spin makes the inherited velocity unmistakable.
    body.rotationPeriodHours = 10;
    const descriptor = {
      radiusMetres: body.radiusKm * 1_000,
      surfaceGravityMS2: 10,
    };
    const gravity = new RadialGravityComponent(descriptor);
    f.dynamics.getBody = () => ({
      id: body.id,
      position: f.demo.getBodyPosition(body.id),
      descriptor,
      gravity,
      heightSampler: () => 0,
    });
    const origin = new FloatingOriginSystem(world, {
      frames: f.demo.travel.flight.frames,
    });
    origin.registerObject(f.record.presentation.group);
    const centre = () => f.demo.getBodyPosition(body.id);
    const spin = () => planetaryRotation(body, f.record.elapsed).angularVelocity;
    const surfaceSpeed = () =>
      surfaceVelocity(
        f.transform,
        f.flight,
        f.dynamics.gravityVelocity,
        f.dynamics.frameDrift,
      ).length();
    const step = (input) => {
      f.record.elapsed += delta;
      f.demo.updateBodyMotion(delta);
      f.demo.updateStationVelocityAssist(delta);
      f.dynamics.prepareFlight();
      f.flightSystem.fixedUpdate(delta);
      f.dynamics.fixedUpdate(delta);
      docking.fixedUpdate(delta, input);
      f.demo.shipFrame.commit();
    };

    const docking = new StationDockingSystem(f.demo);
    f.demo.stationDocking = docking;
    const relative = new THREE.Vector3(0, 200, 0).applyQuaternion(
      station.group.quaternion,
    );
    f.transform.position.copy(f.destination(station)).add(relative);
    f.transform.rotation.copy(station.group.quaternion);
    f.demo.frameBodyId = null;
    docking.restoreDocked(relative, station);
    step({ getAction: (action) => ({ pressed: action === 'takeoff' }) });
    while (docking.busy) step();
    assert.notEqual(f.demo.shipFrame.parent, null);

    // The station does not rotate with its planet, so the ship inherits -ω×r.
    const inherited = spin()
      .cross(f.transform.position.clone().sub(centre()))
      .length();
    assert.ok(inherited > 15, `inherited ${inherited}`);
    assert.ok(Math.abs(surfaceSpeed() - inherited) < 1);

    const moveTo = (position) => {
      f.demo.travel.flight.frames.teleport(ship, { position });
    };
    const radial = () =>
      f.transform.position.clone().sub(centre()).normalize();

    // Far above the assist band the inherited momentum is left alone.
    moveTo(centre().addScaledVector(radial(), descriptor.radiusMetres + 400_000));
    const high = f.dynamics.frameDrift.length();
    step();
    assert.ok(Math.abs(f.dynamics.frameDrift.length() - high) < 1e-6);

    moveTo(centre().addScaledVector(radial(), descriptor.radiusMetres + 100));
    let speed = surfaceSpeed();
    for (
      let tick = 0;
      tick < 60 * 60 && f.dynamics.frameDrift.length() > 0;
      tick++
    ) {
      // Rebasing mid-approach must neither move the ship nor change velocity.
      if (tick === 5) {
        const offset = f.transform.position.clone().sub(centre());
        assert.ok(origin.rebase(new THREE.Vector3(5_000, -3_000, 1_000)));
        assert.ok(
          f.transform.position.clone().sub(centre()).distanceTo(offset) < 0.01,
        );
      }
      const local = world
        .getComponent(ship, ReferenceFrameComponent)
        .position.clone();
      const before = f.dynamics.frameDrift.length();
      step();
      const moved = world
        .getComponent(ship, ReferenceFrameComponent)
        .position.distanceTo(local);
      // Motion relative to the rotating ground is applied exactly once.
      assert.ok(moved <= (before + 5) * delta, `moved ${moved}`);
      assert.ok(Math.abs(surfaceSpeed() - speed) <= 100 * delta, 'no snap');
      speed = surfaceSpeed();
    }
    assert.equal(f.dynamics.frameDrift.length(), 0);
    // Only the gravity assist remains, well inside the 15 m/s landing limit.
    assert.ok(speed < 2, `surface speed ${speed}`);
  } finally {
    f.dispose();
  }
});

test('debug teleports initialize planetary motion before frame capture', () => {
  const f = fixture();
  try {
    const body = f.demo.terrain.selectedBody;
    debugTeleport(f.demo, { kind: 'body', id: body.id, label: body.name });
    const center = f.record.presentation.destination(body.id, f.record.elapsed);
    assert.ok(
      f.transform.position.distanceTo(center.position.toVector3()) >=
        center.radiusMetres * 1.5 - 0.01,
    );
    assert.equal(f.demo.initialFrameCapture, false);
    f.record.elapsed += 1 / 60;
    f.demo.updateBodyMotion(1 / 60);
    assert.notEqual(f.demo.shipFrame.parent, null);
    assert.ok(
      f.dynamics.frameDrift.length() < 5,
      f.dynamics.frameDrift.length(),
    );
    const localPosition = () =>
      f.transform.position
        .clone()
        .sub(f.demo.getBodyPosition(body.id))
        .applyQuaternion(
          planetaryRotation(body, f.record.elapsed).rotation.invert(),
        );
    const start = localPosition();
    const descriptor = {
      radiusMetres: body.radiusKm * 1_000,
      surfaceGravityMS2: 10,
    };
    const gravity = new RadialGravityComponent(descriptor);
    f.dynamics.getBody = () => ({
      id: body.id,
      position: f.demo.getBodyPosition(body.id),
      descriptor,
      gravity,
      heightSampler: () => 0,
    });
    for (let step = 0; step < 600; step += 1) {
      f.record.elapsed += 1 / 60;
      f.demo.updateBodyMotion(1 / 60);
      f.dynamics.fixedUpdate(1 / 60);
      f.demo.shipFrame.commit();
    }
    assert.ok(localPosition().distanceTo(start) < 30);
  } finally {
    f.dispose();
  }
});

test('star teleports keep compact stars visible and avoid station geometry', () => {
  const f = fixture();
  try {
    const star = f.record.solarSystem.stars[0];
    star.radiusSolar = 0.00002;
    const target = { kind: 'star', id: star.id, label: star.name };
    const centre = f.record.presentation.destination(star.id, f.record.elapsed);
    debugTeleport(f.demo, target);
    assert.ok(
      Math.abs(
        f.transform.position.distanceTo(centre.position.toVector3()) /
          centre.radiusMetres - 2.5,
      ) < 1e-8,
    );

    const visual = f.demo.stationVisuals.visuals.find(
      (item) => item.id === 'star-hosted-station',
    );
    visual.solidParts.push({
      position: new THREE.Vector3(),
      halfExtents: new THREE.Vector3(1e15, 1e15, 1e15),
    });
    const before = f.transform.position.clone();
    assert.throws(() => debugTeleport(f.demo, target), /No safe arrival/);
    assert.deepEqual(f.transform.position, before);
  } finally {
    f.dispose();
  }
});

test('debug teleports match starter and generated station positions and motion', () => {
  const f = fixture();
  try {
    const targets = [
      f.stations.find((station) => station.id === f.starterId),
      f.stations.find((station) => station.id !== f.starterId),
      f.stations.find((station) => station.id === 'star-hosted-station'),
    ];
    const available = debugDestinations(f.demo);
    for (const station of targets) {
      assert.ok(available.some((item) => item.id === station.id));
      debugTeleport(f.demo, {
        kind: 'station',
        id: station.id,
        label: station.name,
      });
      const position = f.destination(station);
      const distance = f.transform.position.distanceTo(position);
      assert.ok(distance > 500 && distance < 2_000, distance);
      if (station.id === f.starterId) {
        assert.ok(distance > 1_000);
      } else {
        const visual = f.demo.stationVisuals.visuals.find(
          (item) => item.group.userData.stationId === station.id,
        );
        const bounds = new THREE.Box3().setFromObject(visual.group);
        assert.ok(distance > bounds.getSize(new THREE.Vector3()).length() / 2);
      }
      const velocity = position
        .clone()
        .sub(f.destination(station, f.record.elapsed - 1 / 60))
        .multiplyScalar(60);
      assert.ok(f.dynamics.frameDrift.distanceTo(velocity) < 0.05);
      assert.equal(f.demo.initialFrameCapture, false);
    }
  } finally {
    f.dispose();
  }
});

test('starter station teleport remains close while its planet frame moves', () => {
  const f = fixture();
  try {
    const station = f.stations.find((item) => item.id === f.starterId);
    debugTeleport(f.demo, {
      kind: 'station',
      id: station.id,
      label: station.name,
    });
    const offset = f.transform.position.clone().sub(f.destination(station));
    const body = f.demo.terrain.selectedBody;
    const descriptor = {
      radiusMetres: body.radiusKm * 1_000,
      surfaceGravityMS2: 10,
    };
    const gravity = new RadialGravityComponent(descriptor);
    f.dynamics.getBody = () => ({
      id: body.id,
      position: f.demo.getBodyPosition(body.id),
      descriptor,
      gravity,
      heightSampler: () => 0,
    });
    f.flight.controls.brake = 1;
    for (let step = 0; step < 600; step += 1) {
      f.record.elapsed += 1 / 60;
      f.demo.updateBodyMotion(1 / 60);
      f.demo.updateStationVelocityAssist(1 / 60);
      f.dynamics.fixedUpdate(1 / 60);
      f.demo.shipFrame.commit();
    }
    const finalOffset = f.transform.position
      .clone()
      .sub(f.destination(station));
    assert.ok(
      finalOffset.distanceTo(offset) < 10,
      finalOffset.distanceTo(offset),
    );
    assert.equal(f.demo.stationAssistId, station.id);
  } finally {
    f.dispose();
  }
});
