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
import { initializeSettledStations } from '../src/game/stations/stationGenerator.js';
import { StationVisuals } from '../src/game/stations/stationVisuals.js';
import { debugTeleport } from '../src/game/debug/debugControls.js';

const STEP = 1 / 60;

/** Registers the real systems in the same order as the running game. */
async function createGame() {
  const generator = new UniverseGenerator({
    starSystemCount: 100,
    stationGeneration: { minimumCount: 3, maximumCount: 3 },
  });
  const universe = generator.generate('station-after-jump');
  const starter = initializeSettledStations(universe, generator);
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
