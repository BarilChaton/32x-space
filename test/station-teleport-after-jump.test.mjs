import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import {
  PersistentEntityComponent,
  TransformComponent,
} from '../src/engine/ecs/components.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import {
  AstronomicalCoordinateSystem,
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import { EnvironmentManager } from '../src/engine/environments/environmentManager.js';
import { TransitionManager } from '../src/engine/environments/transitionManager.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { SectorNavigationDemo } from '../src/demos/sectorNavigationDemo.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { PlanetaryFlightDynamicsSystem } from '../src/game/planets/planetaryFlightDynamics.js';
import { PlanetaryReferenceFrame } from '../src/game/planets/planetaryReferenceFrame.js';
import { supportsSolidTerrain } from '../src/game/planets/planetaryTerrain.js';
import { AstronomicalFlightSyncSystem } from '../src/game/travel/astronomicalFlightSyncSystem.js';
import { JumpDriveSystem } from '../src/game/travel/jumpDriveSystem.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import {
  initializeSettledStations,
  STARTING_SYSTEM_VERSION,
} from '../src/game/stations/stationGenerator.js';
import { StationVisuals } from '../src/game/stations/stationVisuals.js';
import {
  debugDestinations,
  debugTeleport,
  startingFloraDestination,
} from '../src/game/debug/debugControls.js';
import { debugAsteroidFields } from '../src/game/debug/debugAsteroidFields.js';
import {
  createPlanetaryHeightSampler,
  createPlanetTerrainDescriptor,
} from '../src/game/planets/planetaryTerrain.js';
import { planetaryRotation } from '../src/game/planets/planetaryReferenceFrame.js';
import {
  PlayerControllerComponent,
  PilotSeatComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import {
  asteroidFields,
  nearbyAsteroids,
  worldToField,
} from '../src/game/universe/asteroidField.js';
import { METRES_PER_UNIT } from '../src/engine/coordinates/astronomicalCoordinates.js';

const STEP = 1 / 60;

/** Registers the real systems in the same order as the running game. */
async function createGame({
  seed = 'station-after-jump',
  starSystemCount = 100,
  startingSystemVersion,
} = {}) {
  const generator = new UniverseGenerator({
    starSystemCount,
    stationGeneration: { minimumCount: 3, maximumCount: 3 },
  });
  const universe = generator.generate(seed);
  const starter = initializeSettledStations(universe, generator, {
    startingSystemVersion,
  });
  const scene = new THREE.Scene();
  const world = new World();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const coordinates = new AstronomicalCoordinateSystem();
  const environments = new EnvironmentManager({
    world,
    resourceManager: new ResourceManager(),
  });
  environments.frames = frames;
  const player = world.createEntity('player');
  const ship = world.createEntity('ship');
  for (const [entity, id] of [
    [player, 'player'],
    [ship, 'ship'],
  ]) {
    world.addComponent(entity, new TransformComponent());
    world.addComponent(entity, new PersistentEntityComponent(id));
  }
  const transform = world.getComponent(ship, TransformComponent);
  const flight = world.addComponent(ship, new SpaceshipFlightComponent());
  world.addComponent(
    ship,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.IN_FLIGHT }),
  );
  world.addComponent(ship, new VehicleCollisionComponent());
  world.addComponent(ship, new PropulsionStateComponent());
  world.addComponent(
    ship,
    new AstronomicalPositionComponent(new SegmentedPosition(), 'stellar'),
  );
  world.initialize();

  const floatingOrigin = world.addSystem(
    new FloatingOriginSystem(world, {
      threshold: 1_000,
      gridSize: 1_000,
      frames,
      renderSystem,
      getObserverPosition: () => transform.position,
    }),
  );
  const astronomicalSync = world.addSystem(
    new AstronomicalFlightSyncSystem({
      entity: ship,
      coordinates,
      floatingOrigin,
    }),
  );
  const navigation = new NavigationState(universe, {
    currentSystemId: starter.systemId,
  });
  const travel = Object.assign(Object.create(SectorNavigationDemo.prototype), {
    world,
    generator,
    universe,
    navigation,
    floatingOrigin,
    astronomicalSync,
    engine: {
      scene,
      coordinates,
      environments,
      renderSystem,
      transitions: new TransitionManager(environments),
    },
    flight: { player, entity: ship, camera: {}, frames, throttle: 0 },
    travelRootId: 'travel',
    systemEnvironments: new Map(),
    environmentIds: new Map(),
    simulationRate: 86_400,
    arrivalConfig: {},
    observedCurrentSystemId: starter.systemId,
    targeting: { refresh() {} },
    starfield: { setCurrentSystem() {} },
    setSystemRenderRange() {},
  });
  world.addSystem({ fixedUpdate: () => travel.syncCurrentSystem() });
  const jump = world.addSystem(
    new JumpDriveSystem({
      navigation,
      transitions: {
        transition: (options) => travel.transitionToSystem(options),
      },
      config: {
        jumpRangeLy: 1e9,
        minimumSafeDepartureDistanceMetres: 1,
        chargingSeconds: 0,
        transitSeconds: 0,
        arrivalSeconds: STEP,
        cooldownSeconds: STEP,
      },
      getControlledEntity: () => ship,
      getDepartureDistanceMetres: () => 10,
      getAlignmentAngle: () => 0,
      sourceEnvironmentForSystem: (id) => travel.environmentIds.get(id),
      entitiesForTransfer: () => [player, ship],
      prepareDestination: (system, { signal }) =>
        travel.prepareDestination(system, signal),
      getArrival: ({ destination }) => travel.getArrival(destination),
      applyArrival: ({ entity, destination }) =>
        travel.applyArrival(entity, travel.getArrival(destination), {
          preserveSpeed: true,
        }),
      onCommit: ({ destination }) => travel.commitSystemEntry(destination),
      releaseSource: (id) => travel.releaseSourceEnvironment(id),
      onError: (error) => {
        throw error;
      },
      cleanupDestination: (_id, environmentId) =>
        travel.cleanupDestinationEnvironment(environmentId),
    }),
  );
  travel.jump = jump;
  travel.addSystemClock();

  environments.register('travel');
  await environments.prepare('travel');
  await environments.activate('travel');
  const home = await travel.prepareSystemEnvironment(
    navigation.currentSystem,
    true,
  );
  await environments.activate(home);
  travel.currentEnvironmentId = home;
  travel.currentPresentation = travel.systemEnvironments.get(starter.systemId);

  const physics = {
    resolveBoxMovement: (_entity, _start, end) => ({
      position: end.clone(),
      collided: false,
    }),
    setPose() {},
  };
  const terrain = {
    selectSystem(systemId) {
      const { solarSystem } = travel.systemEnvironments.get(systemId);
      this.bodyById = new Map(
        solarSystem.planets
          .concat(solarSystem.moons)
          .filter(supportsSolidTerrain)
          .map((body) => [body.id, body]),
      );
      this.selectBody(this.bodyById.keys().next().value);
    },
    selectBody(id) {
      this.selectedBody = this.bodyById.get(id) ?? null;
      this.descriptor = this.selectedBody && {
        radiusMetres: this.selectedBody.radiusKm * 1_000,
        surfaceGravityMS2: 10,
      };
    },
    heightSampler: () => 0,
    terrainGroup: new THREE.Group(),
    currentVisibleLeaves: [],
  };
  terrain.selectSystem(starter.systemId);
  terrain.selectBody(starter.bodyId);
  const stationVisuals = new StationVisuals(scene, universe);
  const demo = Object.assign(
    Object.create(PlanetaryExplorationEnvironment.prototype),
    {
      engine: { world, renderSystem },
      travel,
      physics,
      terrain,
      stationVisuals,
      activeSystemId: starter.systemId,
      activeBodyId: starter.bodyId,
      planetEntity: null,
      initialFrameCapture: true,
      clearRockColliders() {},
      releaseCollisionCover() {},
    },
  );
  demo.dynamics = new PlanetaryFlightDynamicsSystem({
    entity: ship,
    physics,
    getBody: () => demo.getDynamicsBody(),
  });
  demo.shipFrame = new PlanetaryReferenceFrame({
    world,
    frames,
    entity: ship,
    dynamics: demo.dynamics,
  });
  travel.onSystemTransfer = () => {
    demo.releasePlanetFrame();
    demo.frameBodyId = null;
    demo.frameBodyPosition = null;
    demo.frameBodyElapsed = null;
    demo.dynamics.gravityVelocity.set(0, 0, 0);
    demo.dynamics.frameDrift.set(0, 0, 0);
    demo.resetStationVelocityAssist();
  };
  world.addSystem({
    fixedUpdate: (delta) => {
      demo.updateBodyMotion(delta);
      demo.updateStationVelocityAssist(delta);
    },
  });
  world.addSystem({ fixedUpdate: () => demo.dynamics.prepareFlight() });
  world.addSystem(new FlightSystem(physics));
  world.addSystem(demo.dynamics);
  world.addSystem({ fixedUpdate: () => demo.shipFrame.commit() });
  world.addSystem({
    update: () => {
      demo.updateExploration();
      stationVisuals.update(1, (id) => demo.getBodyPosition(id));
    },
  });
  world.removeSystem(astronomicalSync);
  world.addSystem(astronomicalSync);

  const frame = () => {
    world.fixedUpdate(STEP);
    world.update(STEP);
  };
  const jumpTo = async (systemId) => {
    navigation.setDestination(systemId);
    assert.equal(jump.engage(ship), true, jump.validate(ship).reason);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      frame();
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!jump.pending && navigation.currentSystemId === systemId) return;
    }
    assert.fail(
      `Jump did not finish: ${jump.pending?.phase} ${navigation.currentSystemId}`,
    );
  };
  return {
    universe,
    starter,
    demo,
    travel,
    transform,
    flight,
    ship,
    frame,
    jumpTo,
    dispose: () => {
      stationVisuals.dispose();
      environments.dispose();
      world.dispose();
    },
  };
}

function measure(game, stationId) {
  const { travel, transform, ship } = game;
  const station = travel.getCruiseDestination(stationId);
  const astronomical = travel.world.getComponent(
    ship,
    AstronomicalPositionComponent,
  ).position;
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(transform.position);
  return {
    // Same values as the flight readout and the station marker.
    readout: astronomical.distanceTo(station.position),
    marker: travel
      .getLocalTargets(camera)
      .find((target) => target.id === stationId).distanceMetres,
    offset: astronomical.relativeTo(station.position),
  };
}

test('asteroid debug teleport is guarded and arrives clear, facing a generated rock', async () => {
  const game = await createGame();
  try {
    const { demo, travel, ship } = game;
    demo.engine.coordinates = travel.engine.coordinates;
    game.universe.stations = [];
    const system = travel.currentPresentation.solarSystem;
    system.asteroidBelts = [
      {
        id: 'test-belt',
        seed: 123,
        innerRadiusAu: 2,
        outerRadiusAu: 3,
        inclinationRad: 0.1,
        composition: 'rocky',
      },
    ];
    system.rings = [];
    assert.throws(
      () => debugTeleport(demo, { kind: 'asteroid-field' }),
      /Board the ship/,
    );
    const pilot = travel.world.addComponent(
      travel.flight.player,
      new PlayerControllerComponent('walk'),
    );
    pilot.seat = ship;
    pilot.target = ship;
    const seat = travel.world.addComponent(ship, new PilotSeatComponent());
    seat.occupant = travel.flight.player;
    assert.match(
      debugTeleport(demo, { kind: 'asteroid-field' }),
      /stellar asteroid belt/,
    );
    const position = travel.world
      .getComponent(ship, AstronomicalPositionComponent)
      .position.toVector3();
    const astronomical = travel.world.getComponent(
      ship,
      AstronomicalPositionComponent,
    ).position;
    for (const body of travel.currentPresentation.presentation.safetyBodies(
      travel.currentPresentation.elapsed,
      travel.currentPresentation.elapsed,
    )) {
      assert.ok(
        astronomical.distanceTo(body.position) > body.radiusMetres + 1000,
      );
    }
    const field = asteroidFields(system)[0];
    const local = worldToField(field, position.toArray());
    const rocks = nearbyAsteroids(field, local);
    assert.ok(rocks.length > 0);
    const clearance = travel.world
      .getComponent(ship, VehicleCollisionComponent)
      .halfExtents.length();
    assert.ok(
      rocks.every(
        (rock) =>
          new THREE.Vector3(...rock.position).distanceTo(
            new THREE.Vector3(...local),
          ) >
          rock.size + clearance + 49,
      ),
    );
    assert.ok(position.length() >= 2 * METRES_PER_UNIT.au);
    const shipPosition = game.transform.position.clone();
    assert.ok(shipPosition.length() < 2000, 'arrival rebases near the ship');
    const asteroidWorld = rocks.map((rock) =>
      new THREE.Vector3(...rock.position).sub(new THREE.Vector3(...local)),
    );
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      game.transform.rotation,
    );
    const fieldForward = new THREE.Vector3(
      ...worldToField(field, forward.toArray()),
    );
    assert.ok(
      asteroidWorld.some((offset) => {
        const direction = offset.clone().normalize();
        return direction.dot(fieldForward) > 0.999 && offset.length() < 1000;
      }),
    );
    demo.stationDocking = { busy: true };
    assert.throws(
      () => debugTeleport(demo, { kind: 'asteroid-field' }),
      /finish any drive/,
    );
    demo.stationDocking.busy = false;
    system.asteroidBelts = [];
    assert.throws(
      () => debugTeleport(demo, { kind: 'asteroid-field' }),
      /No asteroid fields/,
    );
    assert.deepEqual(game.transform.position.toArray(), shipPosition.toArray());
    const planet = system.planets[0];
    system.rings = [
      {
        id: 'test-ring',
        seed: 33,
        parentPlanetId: planet.id,
        innerRadiusPlanetRadii: 1.4,
        outerRadiusPlanetRadii: 2,
        inclinationRad: 0.1,
        composition: 'icy',
      },
    ];
    assert.throws(
      () => debugTeleport(demo, { kind: 'asteroid-field' }),
      /planetary ring.*unavailable/,
    );
    assert.deepEqual(game.transform.position.toArray(), shipPosition.toArray());
  } finally {
    game.dispose();
  }
});

test('asteroid field selection permits a belt when a ring is nearer', async () => {
  const game = await createGame();
  try {
    const { demo, travel, ship } = game;
    demo.engine.coordinates = travel.engine.coordinates;
    game.universe.stations = [];
    const system = travel.currentPresentation.solarSystem;
    const planet = system.planets[0];
    system.asteroidBelts = [
      {
        id: 'selection-belt',
        seed: 123,
        innerRadiusAu: 2,
        outerRadiusAu: 3,
        inclinationRad: 0.1,
        composition: 'rocky',
      },
      {
        id: 'narrow-belt',
        seed: 456,
        innerRadiusAu: 8,
        outerRadiusAu: 8 + 500 / METRES_PER_UNIT.au,
        inclinationRad: 0,
        composition: 'rocky',
      },
    ];
    system.rings = [
      {
        id: 'selection-ring',
        seed: 33,
        parentPlanetId: planet.id,
        innerRadiusPlanetRadii: 1.4,
        outerRadiusPlanetRadii: 2,
        inclinationRad: 0,
        composition: 'icy',
      },
    ];
    const pilot = travel.world.addComponent(
      travel.flight.player,
      new PlayerControllerComponent('walk'),
    );
    pilot.seat = ship;
    pilot.target = ship;
    travel.world.addComponent(ship, new PilotSeatComponent()).occupant =
      travel.flight.player;
    const planetPosition = travel.currentPresentation.presentation.destination(
      planet.id,
      travel.currentPresentation.elapsed,
    ).position;
    const arrival = planetPosition
      .clone()
      .addMeters(new THREE.Vector3(planet.radiusKm * 1_600, 0, 0));
    travel.applyArrival(ship, {
      position: arrival.toVector3(),
      astronomicalPosition: arrival,
      rotation: new THREE.Quaternion(),
    });
    travel.floatingOrigin.rebaseObserver(game.transform.position);
    const fields = debugAsteroidFields(demo);
    assert.equal(fields[0].field.id, 'selection-ring');
    assert.deepEqual(
      new Set(fields.map((entry) => entry.field.id)),
      new Set(['selection-ring', 'selection-belt', 'narrow-belt']),
    );
    assert.ok(fields[0].distance < 1);
    assert.match(fields[0].label, /Planetary ring/);
    assert.ok(fields[0].label.includes(planet.name ?? planet.id));
    assert.throws(
      () =>
        debugTeleport(demo, { kind: 'asteroid-field', id: 'selection-ring' }),
      /planetary ring.*unavailable/,
    );
    assert.throws(
      () => debugTeleport(demo, { kind: 'asteroid-field', id: 'narrow-belt' }),
      /too narrow for a safe arrival/,
    );
    assert.throws(
      () => debugTeleport(demo, { kind: 'asteroid-field', id: 'missing' }),
      /not in this system/,
    );
    assert.throws(
      () =>
        debugTeleport(demo, {
          kind: 'asteroid-field',
          id: 'selection-belt',
          systemId: 'stale-system',
        }),
      /different system/,
    );
    assert.match(
      debugTeleport(demo, { kind: 'asteroid-field', id: 'selection-belt' }),
      /stellar asteroid belt/,
    );
  } finally {
    game.dispose();
  }
});

test('generated station teleports hold position after an interstellar jump', async () => {
  const game = await createGame();
  try {
    const destination = game.universe.systems.find(
      (system) =>
        system.id !== game.starter.systemId &&
        game.universe.stations.some((item) => item.systemId === system.id),
    );
    for (let step = 0; step < 5; step += 1) game.frame();
    await game.jumpTo(destination.id);
    for (let step = 0; step < 5; step += 1) game.frame();
    const stations = game.universe.stations.filter(
      (item) => item.systemId === destination.id,
    );
    for (const station of stations) {
      debugTeleport(game.demo, {
        kind: 'station',
        id: station.id,
        label: station.name,
      });

      const start = measure(game, station.id);
      assert.ok(start.readout < 2_000, `${station.id} ${start.readout}`);
      for (let step = 0; step < 600; step += 1) {
        game.frame();
        const now = measure(game, station.id);
        const label = `${station.id} step ${step}`;
        assert.ok(
          Math.abs(now.readout - start.readout) < 25,
          `${label} readout ${start.readout} -> ${now.readout}`,
        );
        assert.ok(
          Math.abs(now.marker - start.readout) < 25,
          `${label} marker ${start.readout} -> ${now.marker}`,
        );
        assert.ok(
          now.offset.distanceTo(start.offset) < 25,
          `${label} offset ${now.offset.distanceTo(start.offset)}`,
        );
      }
      assert.equal(game.flight.speed, 0);
    }

    const body = game.demo.terrain.selectedBody;
    debugTeleport(game.demo, { kind: 'body', id: body.id, label: body.name });
    const altitude = () =>
      game.transform.position.distanceTo(game.demo.getBodyPosition(body.id));
    const startDistance = altitude();
    for (let step = 0; step < 600; step += 1) {
      game.frame();
      assert.ok(
        Math.abs(altitude() - startDistance) < 30,
        `planet step ${step}: ${altitude() - startDistance}`,
      );
    }
  } finally {
    game.dispose();
  }
});

test('the debug flora teleport targets the verified starting patch', async () => {
  const game = await createGame({
    seed: 'flora-demo-46',
    starSystemCount: 2500,
    startingSystemVersion: STARTING_SYSTEM_VERSION,
  });
  try {
    const { demo, travel, starter } = game;
    const patch = starter.floraPatch;
    assert.ok(patch, 'new universes verify a starting patch');

    // Saves made under earlier starting rules have no patch.
    demo.startingFloraPatch = null;
    assert.equal(startingFloraDestination(demo), null);

    demo.startingFloraPatch = { ...patch, systemId: starter.systemId };
    const target = startingFloraDestination(demo);
    assert.equal(target.id, patch.bodyId);
    assert.equal(target.direction, patch.direction);
    assert.equal(target.landingDirection, patch.landingDirection);
    assert.equal(target.inCurrentSystem, true);

    const body = travel.currentPresentation.solarSystem.planets
      .concat(travel.currentPresentation.solarSystem.moons)
      .find((item) => item.id === patch.bodyId);
    const descriptor = createPlanetTerrainDescriptor(body, {
      isMoon: Boolean(body.parentPlanetId),
      version: game.universe.generatorVersions.planetaryTerrain,
    });
    demo.terrain.heightSampler = createPlanetaryHeightSampler(descriptor);
    const ground =
      descriptor.radiusMetres +
      demo.terrain.heightSampler(patch.landingDirection);

    game.frame();
    assert.match(debugTeleport(demo, target), /Press L to land/);

    const shipOverSurface = () => {
      const local = travel.world
        .getComponent(game.ship, AstronomicalPositionComponent)
        .position.relativeTo(
          travel.currentPresentation.presentation.destination(
            body.id,
            travel.currentPresentation.elapsed,
          ).position,
        )
        .applyQuaternion(
          planetaryRotation(
            body,
            travel.currentPresentation.elapsed,
          ).rotation.invert(),
        );
      const altitude = local.length() - ground;
      local.normalize();
      return {
        altitude,
        offsetMetres:
          local.distanceTo(
            new THREE.Vector3().fromArray(patch.landingDirection),
          ) * descriptor.radiusMetres,
      };
    };
    for (let step = 0; step < 120; step += 1) game.frame();
    const { altitude, offsetMetres } = shipOverSurface();
    assert.ok(offsetMetres < 5, `drifted ${offsetMetres} m from the site`);
    assert.ok(altitude > 20 && altitude <= 36, `altitude ${altitude}`);
  } finally {
    game.dispose();
  }
});

test('each star can be safely viewed after a jump and a planetary frame release', async () => {
  const game = await createGame();
  try {
    game.travel.simulationRate = 1;
    const destination = game.universe.systems.find((system) => {
      if (system.id === game.starter.systemId || system.stars.length < 2) {
        return false;
      }
      const solarSystem = game.travel.generator.generateSolarSystem(
        game.universe,
        system.id,
      );
      return solarSystem.planets.some(supportsSolidTerrain);
    });
    assert.ok(destination, 'fixture must contain a multi-star destination');
    await game.jumpTo(destination.id);
    for (let step = 0; step < 5; step += 1) game.frame();
    const record = game.travel.currentPresentation;
    const targets = debugDestinations(game.demo).filter(
      (target) => target.kind === 'star',
    );
    assert.deepEqual(
      targets.map((target) => target.id),
      record.solarSystem.stars.map((star) => star.id),
    );

    const planet = game.demo.terrain.selectedBody;
    debugTeleport(game.demo, {
      kind: 'body',
      id: planet.id,
      label: planet.name,
    });
    game.frame();
    assert.notEqual(game.demo.shipFrame.parent, null);

    for (const [index, target] of targets.entries()) {
      const star = record.presentation.destination(target.id, record.elapsed);
      const previous = record.presentation.destination(
        target.id,
        record.elapsed - STEP,
      );
      const expectedVelocity = star.position
        .relativeTo(previous.position)
        .divideScalar(STEP);
      game.flight.speed = 90;
      game.flight.strafeVelocity.set(30, -40);
      game.flight.controls.strafeX = 1;
      game.flight.controls.strafeY = -1;
      game.flight.landingRequested = true;
      const shifts = game.travel.floatingOrigin.shiftCount;
      const originalSafetyBodies = record.presentation.safetyBodies;
      const blocked = star.position
        .clone()
        .addMeters(new THREE.Vector3(star.radiusMetres * 2.5, 0, 0));
      if (index === 0) {
        record.presentation.safetyBodies = (...args) => [
          ...originalSafetyBodies.apply(record.presentation, args),
          { id: 'test-obstacle', position: blocked, radiusMetres: 100_000 },
        ];
      }
      try {
        debugTeleport(game.demo, target);
      } finally {
        record.presentation.safetyBodies = originalSafetyBodies;
      }
      const astronomical = game.travel.world.getComponent(
        game.ship,
        AstronomicalPositionComponent,
      ).position;
      const offset = astronomical.relativeTo(star.position);
      assert.ok(Math.abs(offset.length() / star.radiusMetres - 2.5) < 1e-8);
      if (index === 0) assert.ok(astronomical.distanceTo(blocked) > 200_000);
      for (const other of record.presentation.safetyBodies(
        record.elapsed,
        record.elapsed,
      )) {
        if (other.id !== star.id) {
          assert.ok(
            astronomical.distanceTo(other.position) >
              other.radiusMetres + 100_000,
          );
        }
      }
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
        game.transform.rotation,
      );
      assert.ok(forward.dot(offset.clone().normalize().negate()) > 0.999999);
      assert.equal(game.demo.shipFrame.parent, null);
      assert.ok(game.travel.floatingOrigin.shiftCount > shifts);
      assert.ok(game.transform.position.length() < 2_000);
      assert.equal(game.flight.speed, 0);
      assert.equal(game.flight.strafeVelocity.length(), 0);
      assert.equal(game.flight.controls.strafeX, 0);
      assert.equal(game.flight.controls.strafeY, 0);
      assert.equal(game.flight.landingRequested, false);
      assert.ok(
        game.demo.dynamics.frameDrift.distanceTo(expectedVelocity) < 0.01,
      );
      assert.equal(game.demo.dynamics.gravityVelocity.length(), 0);

      const start = offset.clone();
      for (let step = 0; step < 120; step += 1) game.frame();
      const now = record.presentation.destination(target.id, record.elapsed);
      const finalOffset = astronomical.relativeTo(now.position);
      assert.ok(
        finalOffset.distanceTo(start) < 10,
        'ship should remain nearly at rest relative to the star',
      );
    }
    const target = targets[0];
    const star = record.presentation.destination(target.id, record.elapsed);
    const originalSafetyBodies = record.presentation.safetyBodies;
    const before = game.transform.position.clone();
    record.presentation.safetyBodies = () => [
      {
        id: 'blocked',
        position: star.position,
        radiusMetres: 1e18,
      },
    ];
    try {
      assert.throws(() => debugTeleport(game.demo, target), /No safe arrival/);
      assert.deepEqual(game.transform.position, before);
    } finally {
      record.presentation.safetyBodies = originalSafetyBodies;
    }
  } finally {
    game.dispose();
  }
});
