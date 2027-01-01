import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  AstronomicalCoordinateSystem,
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { FlightCamera } from '../src/engine/cameras/flightCamera.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import {
  TransformComponent,
  PersistentEntityComponent,
} from '../src/engine/ecs/components.js';
import { World } from '../src/engine/ecs/world.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import {
  EnvironmentManager,
  ENVIRONMENT_STATES,
} from '../src/engine/environments/environmentManager.js';
import { TransitionManager } from '../src/engine/environments/transitionManager.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
} from '../src/engine/controllers/flightSystem.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { CruiseDriveSystem } from '../src/game/travel/cruiseDriveSystem.js';
import { JumpDriveSystem } from '../src/game/travel/jumpDriveSystem.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
  isJumpControlLocked,
} from '../src/game/travel/propulsionState.js';
import { AstronomicalFlightSyncSystem } from '../src/game/travel/astronomicalFlightSyncSystem.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';
import { RetroTravelEffects } from '../src/demos/retroTravelEffects.js';
import { SectorNavigationDemo } from '../src/demos/sectorNavigationDemo.js';
import { GameEnvironment } from '../src/game/gameEnvironment.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import {
  celestialRadiusMetres,
  METRES_PER_AU,
} from '../src/demos/celestialScale.js';
import { calculateSolarSystemPositions } from '../src/game/universe/solarSystemPositions.js';
import { starterStationId } from '../src/game/stations/stationGenerator.js';

function createCruiseFixture({
  world = new World(),
  destination = new SegmentedPosition([0, 0, -100]),
  destinationBody = {},
  safetyBodies = [],
  config = {},
  getDepartureSurface = () => null,
  stationVelocity = new THREE.Vector3(),
  onStationArrival = () => {},
  onTargetArrival = () => {},
  floatingOrigin = null,
  coordinates = new AstronomicalCoordinateSystem(),
} = {}) {
  const entity = world.createEntity('ship');
  world.addComponent(entity, new TransformComponent());
  world.addComponent(
    entity,
    new AstronomicalPositionComponent(new SegmentedPosition(), 'stellar'),
  );
  world.addComponent(entity, new SpaceshipFlightComponent());
  world.addComponent(entity, new PropulsionStateComponent());
  const body = {
    id: 'planet',
    name: 'Planet',
    frameId: 'stellar',
    position: destination,
    radiusMetres: 5,
    ...destinationBody,
  };
  const sync = world.addSystem(
    new AstronomicalFlightSyncSystem({
      entity,
      coordinates,
      floatingOrigin,
      metresPerLocalUnit: 1,
    }),
  );
  const cruise = world.addSystem(
    new CruiseDriveSystem({
      coordinates,
      getControlledEntity: () => entity,
      getDestination: (id, delta = 0) =>
        id === body.id
          ? {
              ...body,
              position: body.position
                .clone()
                .addMeters(stationVelocity.clone().multiplyScalar(delta)),
            }
          : null,
      getSafetyBodies: () => safetyBodies,
      getDepartureSurface,
      onStationArrival,
      onTargetArrival,
      config: {
        chargingSeconds: 1,
        acceleration: 10,
        deceleration: 10,
        maximumSpeed: 20,
        arrivalSafetyDistance: 5,
        steeringDegreesPerSecond: 180,
        ...config,
      },
    }),
  );
  world.addSystem(new FlightSystem());
  world.initialize();
  return { world, entity, body, coordinates, cruise, sync };
}

function createUniverse() {
  const systems = [
    { id: 'home', name: 'Home', positionLy: [0, 0, 0] },
    { id: 'near', name: 'Near', positionLy: [1, 0, 0] },
    { id: 'far', name: 'Far', positionLy: [3, 0, 0] },
  ];
  return {
    universeId: 'travel-test',
    masterSeed: 'travel-seed',
    generatorVersions: { universe: '1' },
    configuration: { starSystemCount: systems.length },
    systems,
    config: { baselineJumpRangeLy: 2 },
    query: {
      calculateInterstellarDistance: (left, right) =>
        new THREE.Vector3(...left).distanceTo(new THREE.Vector3(...right)),
    },
  };
}

function createJumpFixture({
  prepareDestination = async () => 'destination',
  transitions = { transition: async () => {} },
  departureDistance = 100,
  config = {},
  onCommit = () => {},
  onError = () => {},
  cleanupDestination = () => {},
  getAlignmentAngle = () => 0,
  canStartCharging = () => true,
  canContinueAlignment = () => true,
} = {}) {
  const world = new World();
  const navigation = new NavigationState(createUniverse());
  navigation.setDestination('near');
  const entity = world.createEntity('ship');
  world.addComponent(entity, new TransformComponent());
  world.addComponent(entity, new SpaceshipFlightComponent());
  world.addComponent(entity, new PropulsionStateComponent());
  const jump = world.addSystem(
    new JumpDriveSystem({
      navigation,
      transitions,
      prepareDestination,
      sourceEnvironmentForSystem: () => 'source',
      entitiesForTransfer: () => [entity],
      getDepartureDistanceMetres: () =>
        typeof departureDistance === 'function'
          ? departureDistance()
          : departureDistance,
      getArrival: () => ({ position: new THREE.Vector3(1, 2, 3) }),
      applyArrival: () => {},
      getControlledEntity: () => entity,
      getAlignmentAngle,
      canStartCharging,
      canContinueAlignment,
      onCommit,
      onError,
      cleanupDestination,
      config: {
        jumpRangeLy: 2,
        minimumSafeDepartureDistanceMetres: 10,
        chargingSeconds: 2,
        transitSeconds: 2,
        arrivalSeconds: 1,
        cooldownSeconds: 1,
        ...config,
      },
    }),
  );
  world.initialize();
  return { world, navigation, entity, jump };
}

function delay() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await delay();
  }
  assert.fail('Timed out waiting for travel state.');
}

test('interrupted propulsion saves restore safely and never resume cruise speed', () => {
  const drive = new PropulsionStateComponent();
  drive.state = PROPULSION_STATES.CRUISE_TRAVEL;
  drive.destinationId = 'planet';
  drive.cruiseSpeed = 5000;
  drive.cruiseLockName = 'Planet';
  drive.travelledMetres = 1200;
  assert.equal(drive.restoreGameState({ propulsion: drive.serialize() }), true);
  assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
  assert.equal(drive.destinationId, 'planet');
  assert.equal(drive.cruiseSpeed, 0);
  assert.equal(drive.cruiseLockName, null);
  assert.equal(drive.warning, 'INTERRUPTED DRIVE RECOVERED');

  const world = new World();
  const entity = world.createEntity('ship');
  world.addComponent(entity, new PersistentEntityComponent('ship-stable-id'));
  const flight = world.addComponent(entity, new SpaceshipFlightComponent());
  flight.externalMovement = true;
  flight.speed = 5000;
  const snapshot = createDefaultSerializationRegistry().serializeWorld(world);
  assert.equal(
    snapshot.entities[0].components.find(
      (component) => component.type === 'spaceship-flight',
    ).data.speed,
    0,
  );
  world.dispose();
});

test('restoring navigation restores solar time after changing systems', async () => {
  const universe = createUniverse();
  const navigation = new NavigationState(universe);
  const saved = new NavigationState(universe);
  saved.setCurrentSystem('near');
  const gameState = saved.toGameState({
    travel: { version: 1, solarTimeSeconds: 4321 },
  });
  let updatedTime = null;
  const destination = {
    elapsed: 0,
    presentation: { update: (time) => (updatedTime = time) },
  };
  const demo = {
    universe,
    navigation,
    jump: { pending: false },
    cruise: { recover() {} },
    flight: { player: 1, entity: 2 },
    currentEnvironmentId: 'home',
    currentPresentation: { elapsed: 99 },
    engine: {
      transitions: {
        transition: async ({ frame }) => assert.equal(frame, null),
      },
    },
    transitionToSystem: SectorNavigationDemo.prototype.transitionToSystem,
    prepareSystemEnvironment: async () => 'near',
    applyArrival() {},
    getArrival: () => ({}),
    commitSystemEntry() {
      this.currentPresentation = destination;
    },
    releaseSourceEnvironment() {},
  };
  assert.equal(
    await SectorNavigationDemo.prototype.restoreGameState.call(demo, gameState),
    true,
  );
  assert.equal(navigation.currentSystemId, 'near');
  assert.equal(destination.elapsed, 4321);
  assert.equal(updatedTime, 4321);
});

test('restoring a station destination retains its stable target ID', async () => {
  const universe = createUniverse();
  const navigation = new NavigationState(universe);
  const savedDrive = new PropulsionStateComponent();
  savedDrive.destinationId = 'station';
  savedDrive.destinationName = 'Station';
  const gameState = navigation.toGameState(savedDrive.toGameState());
  const drive = new PropulsionStateComponent();
  const demo = {
    universe,
    navigation,
    jump: { pending: false },
    cruise: { recover() {} },
    flight: { entity: 1 },
    world: { getComponent: () => drive },
    getCruiseDestination: (id) => (id === 'station' ? { id } : null),
  };
  assert.equal(
    await SectorNavigationDemo.prototype.restoreGameState.call(demo, gameState),
    true,
  );
  assert.equal(drive.destinationId, 'station');
  assert.equal(demo.localMapDestinationId, 'station');
});

test('cruise charges, tracks a moving destination, and decelerates on cancellation', () => {
  const fixture = createCruiseFixture();
  const { world, entity, body, cruise } = fixture;
  assert.equal(cruise.setDestination(entity, body.id), true);
  assert.equal(cruise.engage(entity, { destinationId: body.id }), true);
  world.fixedUpdate(1);
  assert.equal(
    world.getComponent(entity, PropulsionStateComponent).state,
    PROPULSION_STATES.CRUISE_ACCELERATION,
  );
  body.position.addMeters(new THREE.Vector3(10, 0, 0));
  world.fixedUpdate(1);
  const drive = world.getComponent(entity, PropulsionStateComponent);
  assert.equal(drive.cruiseSpeed, 10);
  assert.ok(drive.travelledMetres > 0);
  assert.ok(cruise.getEstimatedArrivalSeconds(entity) > 0);

  assert.equal(cruise.disengage(entity), true);
  for (let index = 0; index < 20; index += 1) world.fixedUpdate(0.1);
  assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
  assert.equal(drive.cruiseSpeed, 0);
  assert.equal(drive.destinationId, body.id);
  assert.equal(
    world.getComponent(entity, SpaceshipFlightComponent).externalMovement,
    false,
  );
  world.dispose();
});

test('cruise clears only the selected destination responsible for arrival', () => {
  for (const kind of ['planet', 'station']) {
    for (const proximityEnabled of [false, true]) {
      const position = new SegmentedPosition([0, 0, -1_000]);
      const safetyBody = {
        id: 'planet',
        kind,
        position,
        nextPosition: position,
        radiusMetres: kind === 'station' ? 0 : 5,
      };
      const arrivals = [];
      const fixture = createCruiseFixture({
        destination: position,
        destinationBody: { kind, radiusMetres: safetyBody.radiusMetres },
        safetyBodies: proximityEnabled ? [safetyBody] : [],
        onTargetArrival: (entity, id) => arrivals.push([entity, id]),
        config: {
          chargingSeconds: 0,
          proximityEnabled,
          initialSpeed: 100,
          proximityMinimumSpeed: 100,
          acceleration: 100,
          deceleration: 100,
          maximumSpeed: 100,
          stationArrivalDistance: 10,
        },
      });
      const { world, entity, body, cruise } = fixture;
      const drive = world.getComponent(entity, PropulsionStateComponent);
      assert.equal(cruise.engage(entity, { destinationId: body.id }), true);
      world.fixedUpdate(0);
      position.copy(new SegmentedPosition([0, 0, -20]));
      world.fixedUpdate(1);
      if (drive.state !== PROPULSION_STATES.COOLDOWN) world.fixedUpdate(0.1);
      assert.equal(
        drive.state,
        PROPULSION_STATES.COOLDOWN,
        `${kind} ${proximityEnabled}`,
      );
      assert.equal(drive.destinationId, null);
      assert.equal(drive.destinationName, null);
      assert.deepEqual(arrivals, [[entity, body.id]]);
      const status = SectorNavigationDemo.prototype.getTravelStatus.call({
        world,
        flight: { entity, throttle: 0 },
        cruise,
        getCruiseDestination: (id) => cruise.getDestination(id),
        metresPerLocalUnit: 1,
        navigation: { currentSystem: { name: 'Test' }, destination: null },
        engine: {
          environments: {
            getStats: () => ({
              environments: [],
              resources: { resources: 0, references: 0 },
            }),
          },
          fpsCounter: { fps: 60 },
        },
      });
      assert.equal(status.destinationName, null);
      assert.equal(status.localDestination, null);
      world.dispose();
    }
  }
});

test('cruise preserves the target for another safety body and manual cancellation', () => {
  for (const kind of ['planet', 'station']) {
    for (const manual of [false, true]) {
      const obstaclePosition = new SegmentedPosition([0, 0, -5_000]);
      const obstacle = {
        id: manual ? 'planet' : 'other',
        kind,
        position: obstaclePosition,
        nextPosition: obstaclePosition,
        radiusMetres: kind === 'station' ? 0 : 5,
      };
      const arrivals = [];
      const { world, entity, body, cruise } = createCruiseFixture({
        destination: manual
          ? obstaclePosition
          : new SegmentedPosition([0, 0, -10_000]),
        destinationBody: manual
          ? { kind, radiusMetres: obstacle.radiusMetres }
          : {},
        safetyBodies: [obstacle],
        onTargetArrival: (ship, id) => arrivals.push([ship, id]),
        config: {
          chargingSeconds: 0,
          proximityEnabled: true,
          initialSpeed: 100,
          proximityMinimumSpeed: 100,
          acceleration: 100,
          deceleration: 10,
          maximumSpeed: 100,
          stationArrivalDistance: 10,
        },
      });
      const drive = world.getComponent(entity, PropulsionStateComponent);
      assert.equal(cruise.engage(entity, { destinationId: body.id }), true);
      world.fixedUpdate(0);
      obstaclePosition.copy(new SegmentedPosition([0, 0, -100]));
      world.fixedUpdate(0.1);
      assert.equal(drive.state, PROPULSION_STATES.CRUISE_DECELERATION);
      if (manual) cruise.disengage(entity, 'CRUISE CANCELLED');
      world.fixedUpdate(10);
      assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
      assert.equal(drive.destinationId, body.id);
      assert.equal(drive.destinationName, body.name);
      assert.deepEqual(arrivals, []);
      world.dispose();
    }
  }
});

test('targetless cruise starts at minimum speed and can be cancelled', () => {
  const { world, entity, cruise } = createCruiseFixture({
    config: {
      chargingSeconds: 1,
      proximityEnabled: true,
      proximityMinimumSpeed: 300_000,
      proximityAccelerationFactor: 0.5,
      acceleration: 1_000_000,
      deceleration: 1_000_000,
      maximumSpeed: 10_000_000,
    },
  });
  cruise.fixedUpdate(0, {
    getAction: (action) => ({ pressed: action === 'cruiseDrive' }),
  });
  const drive = world.getComponent(entity, PropulsionStateComponent);
  assert.equal(drive.state, PROPULSION_STATES.CRUISE_CHARGING);
  world.fixedUpdate(1);
  assert.equal(drive.cruiseSpeed, 300_000);
  assert.equal(
    world.getComponent(entity, SpaceshipFlightComponent).speed,
    300_000,
  );
  const hudStatus = SectorNavigationDemo.prototype.getTravelStatus.call({
    world,
    flight: { entity, throttle: 0 },
    cruise,
    getCruiseDestination: () => null,
    metresPerLocalUnit: 1,
    navigation: { currentSystem: { name: 'Test' }, destination: null },
    engine: {
      environments: {
        getStats: () => ({
          environments: [],
          resources: { resources: 0, references: 0 },
        }),
      },
      fpsCounter: { fps: 60 },
    },
  });
  assert.equal(hudStatus.velocity, 300_000);
  assert.equal(hudStatus.cruiseSpeed, 300_000);
  assert.equal(drive.destinationId, null);
  world.fixedUpdate(1);
  assert.equal(drive.cruiseSpeed, 450_000);
  const astronomical = world.getComponent(
    entity,
    AstronomicalPositionComponent,
  ).position;
  assert.ok(Math.abs(astronomical.toVector3().z + 375_000) < 1e-6);
  assert.equal(
    world.getComponent(entity, TransformComponent).position.z,
    astronomical.toVector3().z,
  );
  assert.equal(cruise.disengage(entity, 'CRUISE CANCELLED'), true);
  world.fixedUpdate(1);
  assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
  assert.equal(drive.warning, 'CRUISE CANCELLED');
  assert.equal(world.getComponent(entity, SpaceshipFlightComponent).speed, 0);
  assert.equal(
    world.getComponent(entity, SpaceshipFlightComponent).externalMovement,
    false,
  );
  world.dispose();
});

test('GAME cruise supports a selected moon 10,000 km away', () => {
  const moon = {
    id: 'planet',
    name: 'Moon',
    position: new SegmentedPosition([0, 0, -10_000_000]),
    nextPosition: new SegmentedPosition([0, 0, -10_000_000]),
    radiusMetres: 1_000_000,
  };
  const fixture = createCruiseFixture({
    destination: moon.position,
    destinationBody: { radiusMetres: moon.radiusMetres },
    safetyBodies: [moon],
    config: {
      ...new GameEnvironment(null, null).options.cruiseConfig,
      chargingSeconds: 0,
      arrivalSafetyDistance: 50_000,
      terrainClearanceMetres: 10_000,
    },
  });
  const { world, entity, cruise } = fixture;
  assert.equal(cruise.engage(entity, { destinationId: moon.id }), true);
  world.fixedUpdate(0);
  const drive = world.getComponent(entity, PropulsionStateComponent);
  for (
    let i = 0;
    i < 300 && drive.state !== PROPULSION_STATES.COOLDOWN;
    i += 1
  ) {
    world.fixedUpdate(0.1);
  }
  const ship = world.getComponent(
    entity,
    AstronomicalPositionComponent,
  ).position;
  assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
  assert.ok(ship.distanceTo(moon.position) >= 1_060_000 - 1e-6);
  assert.match(drive.warning, /AUTOMATIC EXIT/);
  world.dispose();
});

test('minimum-speed cruise safety blocks inward activation but permits departure', () => {
  for (const kind of ['moon', 'station']) {
    const obstacle = {
      id: kind,
      kind,
      position: new SegmentedPosition([0, 0, -50]),
      nextPosition: new SegmentedPosition([0, 0, -50]),
      radiusMetres: kind === 'moon' ? 20 : 0,
    };
    const { world, entity, cruise } = createCruiseFixture({
      safetyBodies: [obstacle],
      config: {
        chargingSeconds: 0,
        proximityEnabled: true,
        proximityMinimumSpeed: 100,
        maximumSpeed: 200,
        acceleration: 100,
        deceleration: 100,
        stationArrivalDistance: 25,
      },
    });
    assert.equal(cruise.engage(entity), false, kind);
    assert.match(
      world.getComponent(entity, PropulsionStateComponent).warning,
      /OBSTRUCTION/,
    );
    world.getComponent(entity, TransformComponent).rotation.setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI,
    );
    assert.equal(cruise.engage(entity), true, kind);
    world.fixedUpdate(0);
    assert.equal(world.getComponent(entity, SpaceshipFlightComponent).speed, 100);
    world.fixedUpdate(0.1);
    assert.ok(
      world.getComponent(entity, AstronomicalPositionComponent).position
        .distanceTo(obstacle.position) > 50,
    );
    world.dispose();
  }
});

test('targetless cruise exits for untargeted bodies and stations and permits outward departure', () => {
  for (const kind of ['moon', 'station']) {
    const body = {
      id: kind,
      name: kind,
      kind,
      position: new SegmentedPosition([0, 0, -500]),
      nextPosition: new SegmentedPosition([0, 0, -500]),
      radiusMetres: kind === 'station' ? 0 : 20,
    };
    const { world, entity, cruise } = createCruiseFixture({
      safetyBodies: [body],
      config: {
        chargingSeconds: 0,
        proximityEnabled: true,
        initialSpeed: 100,
        proximityMinimumSpeed: 100,
        maximumSpeed: 200,
        acceleration: 100,
        deceleration: 100,
        stationArrivalDistance: 100,
      },
    });
    assert.equal(cruise.engage(entity), true);
    world.fixedUpdate(0);
    const drive = world.getComponent(entity, PropulsionStateComponent);
    for (
      let i = 0;
      i < 100 && drive.state !== PROPULSION_STATES.COOLDOWN;
      i += 1
    ) {
      world.fixedUpdate(0.1);
    }
    const ship = world.getComponent(
      entity,
      AstronomicalPositionComponent,
    ).position;
    assert.equal(drive.state, PROPULSION_STATES.COOLDOWN, kind);
    assert.ok(
      ship.distanceTo(body.position) >= (kind === 'station' ? 100 : 25),
      kind,
    );
    assert.match(drive.warning, /AUTOMATIC EXIT/);
    world.fixedUpdate(3);
    ship.copy(body.position).addMeters([0, 0, 1]);
    assert.equal(cruise.engage(entity), false, kind);
    assert.match(drive.warning, /OBSTRUCTION/);
    world.getComponent(entity, TransformComponent).rotation.setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI,
    );
    assert.equal(cruise.engage(entity), true, kind);
    world.fixedUpdate(0);
    world.fixedUpdate(0.1);
    assert.notEqual(drive.state, PROPULSION_STATES.COOLDOWN, kind);
    world.dispose();
  }
});

test('system cruise safety includes moving stations', () => {
  const station = {
    id: starterStationId('system', 'planet'),
    systemId: 'system',
    bodyId: 'planet',
    name: 'Station',
  };
  const presentation = {
    system: { id: 'system' },
    solarSystem: {
      stars: [{ id: 'star' }],
      planets: [{ id: 'planet' }],
      moons: [],
    },
    elapsed: 0,
    presentation: {
      safetyBodies: () => [],
      destination: (id, time) => ({
        id,
        frameId: 'stellar',
        radiusMetres: 1_000,
        position: new SegmentedPosition([time * 10, 0, id === 'star' ? -1_000_000 : 0]),
      }),
    },
  };
  const bodies = SectorNavigationDemo.prototype.getCruiseSafetyBodies.call(
    {
      currentPresentation: presentation,
      universe: { stations: [station] },
      simulationRate: 1,
    },
    2,
  );
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].kind, 'station');
  assert.equal(bodies[0].id, station.id);
  assert.ok(
    bodies[0].nextPosition.relativeTo(bodies[0].position)
      .distanceTo(new THREE.Vector3(20, 0, 0)) < 1e-8,
  );
});

test('stars and gas giants remain selectable but cannot engage cruise directly or through the shared action', () => {
  const environment = createArrivalEnvironment({
    stars: [{ id: 'star', name: 'Star', radiusSolar: 1 }],
    planets: [
      {
        id: 'gas-giant',
        name: 'Gas Giant',
        seed: 'travel-gas-giant',
        classification: 'gasGiant',
        radiusKm: 60_000,
        orbit: arrivalOrbit(1),
      },
    ],
    moons: [],
  });
  try {
    for (const [id, reason] of [
      ['star', /STARS/],
      ['gas-giant', /GAS GIANTS/],
    ]) {
      for (const useAction of [false, true]) {
        const { world, entity, cruise } = createCruiseFixture();
        try {
          cruise.getDestination = (bodyId) =>
            environment.destination(bodyId, 0);
          const drive = world.getComponent(entity, PropulsionStateComponent);
          const flight = world.getComponent(entity, SpaceshipFlightComponent);
          flight.strafeVelocity.set(12, -6);
          assert.equal(cruise.setDestination(entity, id), true);
          if (useAction) {
            cruise.fixedUpdate(0, {
              getAction: (action) => ({
                pressed: action === 'cruiseDrive',
              }),
            });
          } else {
            assert.equal(cruise.engage(entity, { destinationId: id }), false);
          }
          assert.match(drive.warning, /CRUISE UNAVAILABLE/);
          assert.match(drive.warning, reason);
          assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
          assert.equal(drive.destinationId, id);
          assert.equal(drive.destinationName, environment.bodies.get(id).name);
          assert.equal(drive.progress, 0);
          assert.equal(flight.externalMovement, false);
          assert.deepEqual(flight.strafeVelocity.toArray(), [12, -6]);
          assert.equal(cruise.targets.has(entity), false);
        } finally {
          world.dispose();
        }
      }
    }
  } finally {
    environment.dispose();
  }
});

test('eligible planets, moons and stations still engage cruise through the shared action', () => {
  for (const destinationBody of [
    { kind: 'planet', classification: 'rocky' },
    { kind: 'planet', classification: 'dwarfPlanet' },
    { kind: 'planet', classification: 'iceGiant' },
    { kind: 'moon' },
    { kind: 'station' },
  ]) {
    const { world, entity, body, cruise } = createCruiseFixture({
      destination: new SegmentedPosition([0, 0, -1_000_000]),
      destinationBody,
    });
    try {
      assert.equal(cruise.setDestination(entity, body.id), true);
      cruise.fixedUpdate(0, {
        getAction: (action) => ({
          pressed: action === 'cruiseDrive',
        }),
      });
      const drive = world.getComponent(entity, PropulsionStateComponent);
      assert.equal(drive.state, PROPULSION_STATES.CRUISE_CHARGING);
      assert.equal(drive.warning, null);
      assert.equal(drive.destinationId, body.id);
      assert.equal(
        world.getComponent(entity, SpaceshipFlightComponent).externalMovement,
        true,
      );
    } finally {
      world.dispose();
    }
  }
});

test('engaging cruise or jump clears existing lateral movement', () => {
  const cruise = createCruiseFixture();
  const cruiseFlight = cruise.world.getComponent(
    cruise.entity,
    SpaceshipFlightComponent,
  );
  cruiseFlight.strafeVelocity.set(12, -6);
  assert.equal(
    cruise.cruise.engage(cruise.entity, { destinationId: cruise.body.id }),
    true,
  );
  assert.equal(cruiseFlight.strafeVelocity.length(), 0);
  cruise.world.dispose();

  const jump = createJumpFixture();
  const jumpFlight = jump.world.getComponent(
    jump.entity,
    SpaceshipFlightComponent,
  );
  jumpFlight.strafeVelocity.set(12, -6);
  assert.equal(jump.jump.engage(jump.entity), true);
  assert.equal(jumpFlight.strafeVelocity.length(), 0);
  jump.jump.cancel(jump.entity);
  jump.world.dispose();
});

test('departure samples rotating terrain and requires 1 km altitude and an outward heading', () => {
  const planet = {
    id: 'local-moon',
    position: new SegmentedPosition([0, 0, 11_400]),
    nextPosition: new SegmentedPosition([0, 0, 11_400]),
    radiusMetres: 10_000,
    safetyRadiusMetres: 10_600,
  };
  const fixture = createCruiseFixture({
    destination: new SegmentedPosition([0, 0, -100_000]),
    safetyBodies: [planet],
    config: {
      chargingSeconds: 0,
      arrivalSafetyDistance: 5_000,
      acceleration: 100,
      autoSteer: false,
    },
  });
  const { world, entity, cruise } = fixture;
  const transform = world.getComponent(entity, TransformComponent);
  const rotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI / 2,
  );
  const environment = {
    engine: { world },
    dynamics: { assistAltitudeMetres: 250_000 },
    getDynamicsBody: () => ({
      id: planet.id,
      position: new THREE.Vector3(0, 0, 11_400),
      rotation,
      descriptor: { radiusMetres: 10_000 },
      heightSampler: (direction) => {
        assert.ok(
          new THREE.Vector3(...direction).distanceTo(
            new THREE.Vector3(1, 0, 0),
          ) < 1e-8,
        );
        return 400;
      },
    }),
  };
  cruise.getDepartureSurface = (id) =>
    PlanetaryExplorationEnvironment.prototype.getCruiseDepartureSurface.call(
      environment,
      id,
    );
  const drive = world.getComponent(entity, PropulsionStateComponent);
  transform.position.z = 1;
  assert.equal(
    cruise.engage(entity, { destinationId: fixture.body.id }),
    false,
  );
  assert.match(drive.warning, /1000 M/);
  transform.position.z = 0;
  transform.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  assert.equal(
    cruise.engage(entity, { destinationId: fixture.body.id }),
    false,
  );
  assert.match(drive.warning, /AWAY FROM THE SURFACE/);
  transform.position.z = -50_000;
  const position = world.getComponent(
    entity,
    AstronomicalPositionComponent,
  ).position;
  position.addMeters([0, 0, -50_000]);
  assert.equal(
    cruise.engage(entity, { destinationId: fixture.body.id }),
    false,
  );
  assert.match(drive.warning, /AWAY FROM THE SURFACE/);
  transform.position.z = 0;
  position.addMeters([0, 0, 50_000]);
  transform.rotation.identity();
  assert.equal(cruise.engage(entity, { destinationId: fixture.body.id }), true);
  world.fixedUpdate(0);
  world.fixedUpdate(1);
  assert.ok(
    world
      .getComponent(entity, AstronomicalPositionComponent)
      .position.distanceTo(planet.position) > 11_400,
  );
  assert.notEqual(drive.state, PROPULSION_STATES.COOLDOWN);
  transform.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  world.fixedUpdate(1);
  assert.match(drive.warning, /AWAY FROM THE SURFACE/);
  world.dispose();
});

test('station cruise brakes and arrives 100 km from stationary and moving stations', () => {
  for (const speed of [0, 300]) {
    const velocity = new THREE.Vector3(0, 0, -speed);
    let arrivalVelocity = null;
    const fixture = createCruiseFixture({
      destination: new SegmentedPosition([0, 0, -500_000]),
      stationVelocity: velocity,
      onStationArrival: (_entity, value) => {
        arrivalVelocity = value.clone();
      },
      config: {
        chargingSeconds: 0,
        proximityEnabled: true,
        autoSteer: false,
        proximityMinimumSpeed: 10_000,
        acceleration: 30_000,
        deceleration: 20_000,
        maximumSpeed: 100_000,
      },
    });
    const { world, entity, body, cruise } = fixture;
    body.kind = 'station';
    const drive = world.getComponent(entity, PropulsionStateComponent);
    assert.equal(cruise.setDestination(entity, body.id), true);
    assert.equal(cruise.engage(entity, { destinationId: body.id }), true);
    world.fixedUpdate(0);
    let decelerated = false;
    for (
      let i = 0;
      i < 2_000 && drive.state !== PROPULSION_STATES.COOLDOWN;
      i += 1
    ) {
      const previousSpeed = drive.cruiseSpeed;
      world.fixedUpdate(0.1);
      body.position.addMeters(velocity.clone().multiplyScalar(0.1));
      if (drive.cruiseSpeed > 0 && drive.cruiseSpeed < previousSpeed)
        decelerated = true;
    }
    const ship = world.getComponent(
      entity,
      AstronomicalPositionComponent,
    ).position;
    assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
    assert.ok(decelerated);
    assert.ok(Math.abs(ship.distanceTo(body.position) - 100_000) < 100);
    assert.ok(arrivalVelocity.distanceTo(velocity) < 1e-6);
    world.dispose();
  }
});

test('station cruise rejects blocked routes and cancels when a route becomes blocked', () => {
  for (const id of ['star', 'planet', 'moon']) {
    const obstacle = {
      id,
      position: new SegmentedPosition([0, 0, -250_000]),
      nextPosition: new SegmentedPosition([0, 0, -250_000]),
      radiusMetres: 10_000,
    };
    const fixture = createCruiseFixture({
      destination: new SegmentedPosition([0, 0, -500_000]),
      safetyBodies: [obstacle],
      config: {
        chargingSeconds: 0,
        acceleration: 10_000,
        deceleration: 10_000,
        maximumSpeed: 20_000,
      },
    });
    fixture.body.kind = 'station';
    const drive = fixture.world.getComponent(
      fixture.entity,
      PropulsionStateComponent,
    );
    assert.equal(
      fixture.cruise.engage(fixture.entity, { destinationId: fixture.body.id }),
      false,
    );
    assert.equal(drive.warning, 'CRUISE PATH OBSTRUCTED');
    obstacle.position.addMeters([100_000, 0, 0]);
    obstacle.nextPosition.copy(obstacle.position);
    assert.equal(
      fixture.cruise.engage(fixture.entity, { destinationId: fixture.body.id }),
      true,
    );
    fixture.world.fixedUpdate(0);
    fixture.world.fixedUpdate(1);
    obstacle.position.addMeters([-100_000, 0, 0]);
    obstacle.nextPosition.copy(obstacle.position);
    fixture.world.fixedUpdate(1);
    assert.equal(drive.warning, 'CRUISE PATH OBSTRUCTED');
    assert.ok(
      [
        PROPULSION_STATES.CRUISE_DECELERATION,
        PROPULSION_STATES.COOLDOWN,
      ].includes(drive.state),
    );
    const ship = fixture.world.getComponent(
      fixture.entity,
      AstronomicalPositionComponent,
    ).position;
    assert.ok(ship.distanceTo(obstacle.position) > obstacle.radiusMetres);
    fixture.world.dispose();
  }
});

test('station cruise sweeps moving obstructions crossing the ship path', () => {
  const obstacle = {
    id: 'moving-moon',
    position: new SegmentedPosition([20_000, 0, -5_000]),
    nextPosition: new SegmentedPosition([-20_000, 0, -5_000]),
    radiusMetres: 10_000,
  };
  const fixture = createCruiseFixture({
    destination: new SegmentedPosition([0, 0, -500_000]),
    safetyBodies: [obstacle],
    config: {
      chargingSeconds: 0,
      acceleration: 10_000,
      deceleration: 10_000,
      maximumSpeed: 20_000,
    },
  });
  fixture.body.kind = 'station';
  assert.equal(
    fixture.cruise.engage(fixture.entity, { destinationId: fixture.body.id }),
    true,
  );
  fixture.world.fixedUpdate(0);
  fixture.world.fixedUpdate(1);
  const drive = fixture.world.getComponent(
    fixture.entity,
    PropulsionStateComponent,
  );
  assert.equal(drive.warning, 'CELESTIAL SAFETY BOUNDARY APPROACH');
  assert.equal(drive.state, PROPULSION_STATES.CRUISE_DECELERATION);
  assert.ok(drive.travelledMetres < 5_000);
  fixture.world.dispose();
});

test('station arrival uses its position and velocity in the ship reference frame', () => {
  const coordinates = new AstronomicalCoordinateSystem();
  coordinates.setFramePose('stellar', { position: [1_000_000, 0, 0] });
  const velocity = new THREE.Vector3(0, 0, -200);
  let arrived = null;
  const fixture = createCruiseFixture({
    coordinates,
    destination: new SegmentedPosition([1_000_000, 0, -300_000]),
    stationVelocity: velocity,
    onStationArrival: (_entity, value) => {
      arrived = value.clone();
    },
    config: {
      chargingSeconds: 0,
      acceleration: 20_000,
      deceleration: 20_000,
      maximumSpeed: 50_000,
    },
  });
  fixture.body.kind = 'station';
  fixture.body.frameId = 'sector';
  assert.equal(
    fixture.cruise.engage(fixture.entity, { destinationId: fixture.body.id }),
    true,
  );
  fixture.world.fixedUpdate(0);
  const drive = fixture.world.getComponent(
    fixture.entity,
    PropulsionStateComponent,
  );
  for (
    let i = 0;
    i < 2_000 && drive.state !== PROPULSION_STATES.COOLDOWN;
    i += 1
  ) {
    fixture.world.fixedUpdate(0.1);
    fixture.body.position.addMeters(velocity.clone().multiplyScalar(0.1));
  }
  const ship = fixture.world.getComponent(
    fixture.entity,
    AstronomicalPositionComponent,
  ).position;
  const target = coordinates.convert(
    fixture.body.position,
    'sector',
    'stellar',
  );
  assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
  assert.ok(Math.abs(ship.distanceTo(target) - 100_000) < 100);
  assert.ok(arrived.distanceTo(velocity) < 1e-6);
  fixture.world.dispose();
});

test('cruise action engages once through the fixed-step action interface', () => {
  const { world, entity, body, cruise } = createCruiseFixture();
  cruise.setDestination(entity, body.id);
  cruise.fixedUpdate(0, {
    getAction: (action) => ({
      pressed: action === 'cruiseDrive',
      held: false,
      released: false,
      value: 0,
    }),
  });
  assert.equal(
    world.getComponent(entity, PropulsionStateComponent).state,
    PROPULSION_STATES.CRUISE_CHARGING,
  );
  assert.equal(
    world.getComponent(entity, SpaceshipFlightComponent).externalMovement,
    true,
  );
  assert.equal(cruise.recover(entity), true);
  assert.equal(
    world.getComponent(entity, SpaceshipFlightComponent).externalMovement,
    false,
  );
  assert.equal(
    world.getComponent(entity, PropulsionStateComponent).state,
    PROPULSION_STATES.CONVENTIONAL,
  );
  world.dispose();
});

test('cruise converts destinations into the ship reference frame', () => {
  const coordinates = new AstronomicalCoordinateSystem();
  coordinates.setFramePose('stellar', {
    position: [1000, 0, 0],
  });
  const fixture = createCruiseFixture({
    coordinates,
    destination: new SegmentedPosition([1000, 0, -100]),
    config: { chargingSeconds: 0 },
  });
  fixture.body.frameId = 'sector';
  assert.equal(
    fixture.cruise.engage(fixture.entity, { destinationId: fixture.body.id }),
    true,
  );
  fixture.world.fixedUpdate(0);
  fixture.world.fixedUpdate(1);
  const position = fixture.world.getComponent(
    fixture.entity,
    AstronomicalPositionComponent,
  ).position;
  assert.ok(position.toVector3().z < 0);
  assert.equal(position.toVector3().x, 0);
  fixture.world.dispose();
});

test('proximity cruise accelerates in open space and smoothly slows for a moving untargeted moon', () => {
  const moon = {
    id: 'moon',
    name: 'Moving Moon',
    frameId: 'stellar',
    position: new SegmentedPosition([10_000, 0, 0]),
    nextPosition: new SegmentedPosition([10_000, 0, 0]),
    radiusMetres: 20,
  };
  const fixture = createCruiseFixture({
    destination: new SegmentedPosition([1_000, 0, -100_000]),
    safetyBodies: [moon],
    config: {
      chargingSeconds: 0,
      proximityEnabled: true,
      autoSteer: false,
      proximityMinimumSpeed: 10,
      proximityDistanceMetres: 100,
      acceleration: 10,
      deceleration: 10,
      maximumSpeed: 100,
    },
  });
  const { cruise, world, entity } = fixture;
  const drive = world.getComponent(entity, PropulsionStateComponent);
  cruise.engage(entity, { destinationId: fixture.body.id });
  world.fixedUpdate(0);
  for (let i = 0; i < 8; i += 1) world.fixedUpdate(1);
  assert.equal(drive.cruiseSpeed, 90);
  const rotation = world.getComponent(entity, TransformComponent).rotation;
  assert.ok(rotation.angleTo(new THREE.Quaternion()) < 1e-8);
  assert.equal(drive.cruiseInfluenceName, 'Moving Moon');

  const ship = world.getComponent(
    entity,
    AstronomicalPositionComponent,
  ).position;
  moon.position.copy(ship).addMeters(new THREE.Vector3(30, 0, 0));
  moon.nextPosition.copy(moon.position);
  world.fixedUpdate(1);
  assert.equal(drive.cruiseSpeed, 80);
  assert.equal(drive.state, PROPULSION_STATES.CRUISE_DECELERATION);
  assert.equal(drive.cruiseInfluenceName, 'Moving Moon');
  moon.position.copy(ship).addMeters(new THREE.Vector3(10_000, 0, 0));
  moon.nextPosition.copy(moon.position);
  world.fixedUpdate(1);
  assert.equal(drive.cruiseSpeed, 90);
  world.getComponent(entity, SpaceshipFlightComponent).controls.yaw = 1;
  world.fixedUpdate(0.1);
  assert.ok(rotation.angleTo(new THREE.Quaternion()) > 0);
  world.dispose();
});

test('proximity cruise sweeps the nearest terrain envelope at high speed regardless of body order', () => {
  const bodies = [200, 100].map((distance) => ({
    id: `body-${distance}`,
    name: `Body ${distance}`,
    frameId: 'stellar',
    position: new SegmentedPosition([0, 0, -distance]),
    nextPosition: new SegmentedPosition([0, 0, -distance]),
    radiusMetres: 10,
    safetyRadiusMetres: 30,
  }));
  const fixture = createCruiseFixture({
    destination: new SegmentedPosition([0, 0, -10_000]),
    safetyBodies: bodies,
    config: {
      chargingSeconds: 0,
      proximityEnabled: true,
      proximityMinimumSpeed: 10,
      proximityDistanceMetres: 100,
      acceleration: 10,
      deceleration: 10,
      maximumSpeed: 1_000,
    },
  });
  const { cruise, world, entity } = fixture;
  cruise.engage(entity, { destinationId: fixture.body.id });
  world.fixedUpdate(0);
  const drive = world.getComponent(entity, PropulsionStateComponent);
  drive.cruiseSpeed = 1_000;
  world.fixedUpdate(1);
  const ship = world.getComponent(
    entity,
    AstronomicalPositionComponent,
  ).position;
  assert.ok(ship.distanceTo(bodies[1].position) >= 35 - 1e-8);
  assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
  assert.equal(drive.cruiseSpeed, 0);
  assert.equal(drive.warning, 'CRUISE AUTOMATIC EXIT: SAFETY APPROACH');
  world.dispose();
});

test('proximity cruise decelerates during approach to an unselected moon', () => {
  const moon = {
    id: 'moon',
    name: 'Moon',
    frameId: 'stellar',
    position: new SegmentedPosition([0, 0, -500]),
    nextPosition: new SegmentedPosition([0, 0, -500]),
    radiusMetres: 20,
  };
  const { cruise, world, entity, body } = createCruiseFixture({
    destination: new SegmentedPosition([0, 0, -10_000]),
    safetyBodies: [moon],
    config: {
      chargingSeconds: 0,
      proximityEnabled: true,
      proximityMinimumSpeed: 10,
      proximityDistanceMetres: 1_000,
      acceleration: 10,
      deceleration: 10,
      maximumSpeed: 100,
    },
  });
  cruise.engage(entity, { destinationId: body.id });
  world.fixedUpdate(0);
  const drive = world.getComponent(entity, PropulsionStateComponent);
  let slowed = false;
  for (let i = 0; i < 12; i += 1) {
    const previous = drive.cruiseSpeed;
    world.fixedUpdate(1);
    assert.ok(Math.abs(drive.cruiseSpeed - previous) <= 10 + 1e-8);
    if (drive.cruiseSpeed < previous) slowed = true;
    assert.notEqual(drive.state, PROPULSION_STATES.COOLDOWN);
  }
  assert.equal(slowed, true);
  assert.equal(drive.cruiseInfluenceName, 'Moon');
  world.dispose();
});

test('cruise lock tracks a moving body and releases when the pilot steers away', () => {
  const { cruise, world, entity, body } = createCruiseFixture({
    destination: new SegmentedPosition([20, 0, -1_000]),
    config: {
      chargingSeconds: 0,
      autoSteer: false,
      aimAssistDegreesPerSecond: 2,
      aimAssistResponse: 3,
      aimAssistReleaseDegrees: 6,
    },
  });
  const drive = world.getComponent(entity, PropulsionStateComponent);
  const transform = world.getComponent(entity, TransformComponent);
  const position = world.getComponent(
    entity,
    AstronomicalPositionComponent,
  ).position;
  const angleToBody = () =>
    new THREE.Vector3(0, 0, -1)
      .applyQuaternion(transform.rotation)
      .angleTo(body.position.relativeTo(position));
  cruise.engage(entity, { destinationId: body.id });
  world.fixedUpdate(0);
  assert.equal(cruise.setAimLock(entity, body.id), true);
  assert.equal(drive.cruiseLockName, 'Planet');
  const initialAngle = angleToBody();
  for (let i = 0; i < 10; i += 1) world.fixedUpdate(0.1);
  assert.ok(angleToBody() < initialAngle / 2);

  body.position.addMeters(new THREE.Vector3(10, 0, 0));
  const movedAngle = angleToBody();
  for (let i = 0; i < 10; i += 1) world.fixedUpdate(0.1);
  assert.ok(angleToBody() < movedAngle / 2);
  world.getComponent(entity, SpaceshipFlightComponent).controls.yaw = 1;
  for (let i = 0; i < 30; i += 1) world.fixedUpdate(0.1);
  assert.equal(drive.cruiseLockName, null);
  assert.ok(angleToBody() > THREE.MathUtils.degToRad(6));
  world.dispose();
});

test('looking at a planet or moon acquires cruise lock without retargeting the destination', () => {
  const planet = { id: 'planet' };
  const moon = { id: 'moon' };
  const star = { id: 'star' };
  const solarSystem = { planets: [planet], moons: [moon], stars: [star] };
  const propulsion = {
    state: PROPULSION_STATES.CRUISE_TRAVEL,
    destinationId: 'original',
  };
  let candidate = planet;
  const locks = [];
  const demo = {
    syncCurrentSystem() {},
    clearNearbyBodyTarget() {},
    mapOpen: false,
    navigation: {},
    world: {
      getComponent: (entity, type) =>
        type === TransformComponent
          ? { rotation: new THREE.Quaternion() }
          : propulsion,
    },
    flight: { entity: 1 },
    targeting: { update() {} },
    updateLocalTargeting: () => candidate,
    currentPresentation: { localTargeting: { solarSystem } },
    cruise: { setAimLock: (entity, id) => locks.push(id) },
  };
  const input = { getAction: () => ({ pressed: false }) };
  SectorNavigationDemo.prototype.fixedUpdate.call(demo, 0.1, input);
  candidate = moon;
  SectorNavigationDemo.prototype.fixedUpdate.call(demo, 0.1, input);
  candidate = star;
  SectorNavigationDemo.prototype.fixedUpdate.call(demo, 0.1, input);
  assert.deepEqual(locks, ['planet', 'moon']);
  assert.equal(propulsion.destinationId, 'original');
});

test('GAME cruise crosses hundreds of AU quickly and safely slows at its destination', () => {
  const game = new GameEnvironment(null, null);
  const targetPosition = new SegmentedPosition([0, 0, -655 * METRES_PER_AU]);
  const star = {
    id: 'star',
    name: 'Star',
    frameId: 'stellar',
    position: new SegmentedPosition([0, 0, METRES_PER_AU]),
    nextPosition: new SegmentedPosition([0, 0, METRES_PER_AU]),
    radiusMetres: 696_000_000,
  };
  const planet = {
    id: 'planet',
    name: 'Planet',
    frameId: 'stellar',
    position: targetPosition,
    nextPosition: targetPosition.clone(),
    radiusMetres: 6_000_000,
    safetyRadiusMetres: 6_100_000,
  };
  const { cruise, world, entity, body } = createCruiseFixture({
    destination: targetPosition,
    safetyBodies: [star, planet],
    config: {
      ...game.options.cruiseConfig,
      chargingSeconds: 0,
      arrivalSafetyDistance: 50_000,
      terrainClearanceMetres: 10_000,
    },
  });
  body.radiusMetres = planet.radiusMetres;
  cruise.engage(entity, { destinationId: body.id });
  world.fixedUpdate(0);
  const drive = world.getComponent(entity, PropulsionStateComponent);
  const step = 1 / 30;
  for (let i = 0; i < 30 * 20; i += 1) world.fixedUpdate(step);
  assert.ok(drive.cruiseSpeed > 1_000_000_000);
  assert.ok(drive.travelledMetres > 0.01 * METRES_PER_AU);
  let elapsed = 20;
  while (drive.state !== PROPULSION_STATES.COOLDOWN && elapsed < 600) {
    world.fixedUpdate(step);
    elapsed += step;
  }
  assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
  assert.ok(elapsed < 600, `Travel took ${elapsed} seconds`);
  const ship = world.getComponent(
    entity,
    AstronomicalPositionComponent,
  ).position;
  const altitude = ship.distanceTo(targetPosition) - planet.radiusMetres;
  assert.ok(altitude >= 160_000 - 1);
  assert.ok(altitude < 2_000_000, `Stopped ${altitude} metres above surface`);
  world.dispose();
});

test('cruise clamps swept travel at celestial safety boundaries and recovers from overlap', () => {
  const fixture = createCruiseFixture({
    destination: new SegmentedPosition([0, 0, -20]),
    config: {
      chargingSeconds: 0,
      acceleration: 100,
      deceleration: 100,
      maximumSpeed: 100,
    },
  });
  const { world, entity, body, cruise } = fixture;
  cruise.engage(entity, { destinationId: body.id });
  world.fixedUpdate(0);
  world.fixedUpdate(1);
  const position = world.getComponent(entity, AstronomicalPositionComponent);
  assert.ok(position.position.distanceTo(body.position) >= 10 - 1e-8);
  assert.ok(position.position.distanceTo(body.position) <= 10 + 1e-8);
  world.fixedUpdate(0.1);
  assert.equal(
    world.getComponent(entity, PropulsionStateComponent).state,
    PROPULSION_STATES.COOLDOWN,
  );
  world.dispose();

  const overlapping = createCruiseFixture({
    destination: new SegmentedPosition([0, 0, -2]),
    config: { chargingSeconds: 0 },
  });
  overlapping.cruise.engage(overlapping.entity, { destinationId: 'planet' });
  overlapping.world.fixedUpdate(0);
  overlapping.world.fixedUpdate(0.1);
  const shipPosition = overlapping.world.getComponent(
    overlapping.entity,
    AstronomicalPositionComponent,
  ).position;
  assert.ok(shipPosition.distanceTo(overlapping.body.position) >= 10 - 1e-8);
  overlapping.world.dispose();
});

test('cruise sweeps against untargeted intermediate celestial bodies', () => {
  for (const id of [
    'intermediate-star',
    'untargeted-planet',
    'untargeted-moon',
  ]) {
    const obstacle = {
      id,
      frameId: 'stellar',
      position: new SegmentedPosition([0, 0, -20]),
      nextPosition: new SegmentedPosition([0, 0, -20]),
      radiusMetres: 5,
    };
    const fixture = createCruiseFixture({
      destination: new SegmentedPosition([0, 0, -1_000]),
      safetyBodies: [obstacle],
      config: {
        chargingSeconds: 0,
        acceleration: 100,
        deceleration: 100,
        maximumSpeed: 100,
        terrainClearanceMetres: 2,
        atmosphereClearanceMetres: 3,
      },
    });
    fixture.cruise.engage(fixture.entity, {
      destinationId: fixture.body.id,
    });
    fixture.world.fixedUpdate(0);
    fixture.world.fixedUpdate(1);
    const position = fixture.world.getComponent(
      fixture.entity,
      AstronomicalPositionComponent,
    ).position;
    assert.ok(position.distanceTo(obstacle.position) >= 15 - 1e-8, id);
    assert.equal(
      fixture.world.getComponent(fixture.entity, PropulsionStateComponent)
        .state,
      PROPULSION_STATES.CRUISE_DECELERATION,
      id,
    );
    fixture.world.dispose();
  }
});

test('cruise sweeps moving moons across the ship path during a fixed step', () => {
  const moon = {
    id: 'moving-moon',
    frameId: 'stellar',
    position: new SegmentedPosition([20, 0, -20]),
    nextPosition: new SegmentedPosition([-20, 0, -20]),
    radiusMetres: 5,
  };
  const fixture = createCruiseFixture({
    destination: new SegmentedPosition([0, 0, -1_000]),
    safetyBodies: [moon],
    config: {
      chargingSeconds: 0,
      acceleration: 100,
      deceleration: 100,
      maximumSpeed: 100,
    },
  });
  fixture.cruise.engage(fixture.entity, {
    destinationId: fixture.body.id,
  });
  fixture.world.fixedUpdate(0);
  fixture.world.fixedUpdate(1);
  const position = fixture.world.getComponent(
    fixture.entity,
    AstronomicalPositionComponent,
  ).position;
  assert.ok(position.toVector3().z > -20);
  assert.equal(
    fixture.world.getComponent(fixture.entity, PropulsionStateComponent).state,
    PROPULSION_STATES.CRUISE_DECELERATION,
  );
  fixture.world.dispose();
});

test('system safety bodies include untargeted stars, planets and moving moons', () => {
  const orbit = (semiMajorAxisAu, periodSeconds) => ({
    semiMajorAxisAu,
    eccentricity: 0,
    inclinationRad: 0,
    ascendingNodeRad: 0,
    argumentOfPeriapsisRad: 0,
    meanAnomalyAtEpochRad: 0,
    periodSeconds,
  });
  const scene = new THREE.Scene();
  const environment = new InterstellarSystemEnvironment({
    scene,
    coordinates: new AstronomicalCoordinateSystem(),
    solarSystem: {
      systemId: 'safety-test',
      stars: [{ id: 'star', radiusSolar: 0.001 }],
      planets: [
        {
          id: 'planet',
          radiusKm: 6_000,
          orbit: orbit(0.1, 100_000),
        },
      ],
      moons: [
        {
          id: 'moon',
          radiusKm: 500,
          parentPlanetId: 'planet',
          orbit: orbit(0.001, 100),
        },
      ],
      rings: [],
      asteroidBelts: [],
    },
  });
  const bodies = environment.safetyBodies(0, 25);
  assert.deepEqual(
    bodies.map((body) => body.id),
    ['star', 'planet', 'moon'],
  );
  assert.equal(
    bodies.find((body) => body.id === 'planet').radiusMetres,
    6_000_000,
  );
  assert.ok(
    bodies
      .find((body) => body.id === 'moon')
      .nextPosition.distanceTo(
        bodies.find((body) => body.id === 'moon').position,
      ) > 0,
  );
  environment.dispose();
});

function arrivalOrbit(semiMajorAxisAu, eccentricity = 0, inclinationRad = 0) {
  return {
    semiMajorAxisAu,
    eccentricity,
    inclinationRad,
    ascendingNodeRad: 0,
    argumentOfPeriapsisRad: 0,
    meanAnomalyAtEpochRad: 0,
    periodSeconds: 100,
  };
}

function createArrivalEnvironment(solarSystem) {
  return new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    coordinates: new AstronomicalCoordinateSystem(),
    solarSystem: {
      systemId: 'arrival',
      rings: [],
      asteroidBelts: [],
      ...solarSystem,
    },
  });
}

test('arrival remains beyond eccentric planetary, stellar and lunar orbits at every phase', () => {
  const environment = createArrivalEnvironment({
    stars: [
      {
        id: 'primary',
        radiusSolar: 1,
        orbit: arrivalOrbit(0.5, 0.3, Math.PI / 2),
      },
      { id: 'secondary', radiusSolar: 2, orbit: arrivalOrbit(4, 0.4) },
    ],
    planets: [
      { id: 'inner', radiusKm: 6000, orbit: arrivalOrbit(1) },
      { id: 'outer', radiusKm: 7000, orbit: arrivalOrbit(3, 0.5) },
    ],
    moons: [
      {
        id: 'moon',
        parentPlanetId: 'outer',
        radiusKm: 500,
        orbit: arrivalOrbit(0.4, 0.2),
      },
    ],
  });
  const safetyDistanceMetres = 0.2 * METRES_PER_AU;
  const options = { minimumDistanceMetres: 0, safetyDistanceMetres };
  const arrival = environment.safeArrivalPosition(0, options);
  assert.ok(arrival.length() > 3 * 1.5 * METRES_PER_AU);
  for (const time of [0, 25, 50, 75, 100, 1000]) {
    assert.deepEqual(environment.safeArrivalPosition(time, options), arrival);
    const positions = calculateSolarSystemPositions(
      environment.solarSystem,
      time,
    );
    for (const body of [
      ...environment.solarSystem.stars,
      ...environment.solarSystem.planets,
      ...environment.solarSystem.moons,
    ]) {
      const bodyPosition = new THREE.Vector3(
        ...positions.get(body.id),
      ).multiplyScalar(METRES_PER_AU);
      assert.ok(
        arrival.distanceTo(bodyPosition) >
          celestialRadiusMetres(body) + safetyDistanceMetres,
        `${body.id} at ${time}`,
      );
    }
  }
  environment.dispose();
});

test('planetless arrivals honor configurable minimum and every stellar safety envelope', () => {
  const environment = createArrivalEnvironment({
    stars: [
      { id: 'primary', radiusSolar: 1 },
      {
        id: 'companion',
        radiusSolar: 2,
        orbit: arrivalOrbit(1, 0.5, Math.PI / 2),
      },
    ],
    planets: [],
    moons: [],
  });
  const distant = environment.safeArrivalPosition(0, {
    minimumDistanceMetres: 5 * METRES_PER_AU,
    safetyDistanceMetres: 100,
  });
  assert.equal(distant.length(), 6.5 * METRES_PER_AU);
  const close = environment.safeArrivalPosition(0, {
    minimumDistanceMetres: 0,
    safetyDistanceMetres: 10_000,
  });
  for (const time of [0, 25, 50, 75]) {
    const positions = calculateSolarSystemPositions(
      environment.solarSystem,
      time,
    );
    for (const star of environment.solarSystem.stars) {
      const position = new THREE.Vector3(
        ...positions.get(star.id),
      ).multiplyScalar(METRES_PER_AU);
      assert.ok(
        close.distanceTo(position) > celestialRadiusMetres(star) + 10_000,
      );
      assert.ok(distant.distanceTo(position) >= 5 * METRES_PER_AU);
    }
  }
  assert.throws(
    () => environment.safeArrivalPosition(0, { minimumDistanceMetres: -1 }),
    RangeError,
  );
  environment.dispose();
});

test('jump arrival uses the current star position and preserves flight speed and synchronized pose', async () => {
  const environment = createArrivalEnvironment({
    stars: [
      {
        id: 'primary',
        radiusSolar: 1,
        orbit: arrivalOrbit(0.5, 0, Math.PI / 2),
      },
    ],
    planets: [{ id: 'planet', radiusKm: 6000, orbit: arrivalOrbit(2, 0.3) }],
    moons: [],
  });
  const world = new World();
  const entity = world.createEntity('ship');
  const transform = world.addComponent(entity, new TransformComponent());
  const flight = world.addComponent(entity, new SpaceshipFlightComponent());
  flight.speed = 1234;
  const astronomical = world.addComponent(
    entity,
    new AstronomicalPositionComponent(new SegmentedPosition(), 'stellar'),
  );
  world.addComponent(entity, new PropulsionStateComponent());
  const navigation = new NavigationState(createUniverse());
  navigation.setDestination('near');
  const record = {
    solarSystem: environment.solarSystem,
    presentation: environment,
    elapsed: 0,
  };
  const origin = new THREE.Vector3(1000, -2000, 3000);
  let synchronized;
  const demo = {
    world,
    engine: {
      coordinates: environment.coordinates,
      renderSystem: { resetInterpolation() {} },
    },
    systemEnvironments: new Map([['near', record]]),
    floatingOrigin: { origin },
    astronomicalSync: {
      synchronize: (position) => (synchronized = position.clone()),
    },
    flight: { camera: { initialized: true } },
    getArrival: SectorNavigationDemo.prototype.getArrival,
    applyArrival: SectorNavigationDemo.prototype.applyArrival,
  };
  const jump = world.addSystem(
    new JumpDriveSystem({
      navigation,
      transitions: {
        transition: async () => {
          record.elapsed = 25;
        },
      },
      prepareDestination: async () => 'destination',
      sourceEnvironmentForSystem: () => 'source',
      entitiesForTransfer: () => [entity],
      getDepartureDistanceMetres: () => 10,
      getAlignmentAngle: () => 0,
      getArrival: ({ destination }) => demo.getArrival(destination),
      applyArrival: ({ entity: ship, destination }) =>
        demo.applyArrival(ship, demo.getArrival(destination), {
          preserveSpeed: true,
        }),
      config: {
        jumpRangeLy: 2,
        minimumSafeDepartureDistanceMetres: 1,
        chargingSeconds: 0,
        transitSeconds: 0,
      },
    }),
  );
  world.initialize();
  assert.equal(jump.engage(entity), true);
  jump.fixedUpdate(0);
  await waitFor(() => jump.pending?.ready);
  jump.fixedUpdate(0);
  await waitFor(() => navigation.currentSystemId === 'near');
  const star = new THREE.Vector3(
    ...calculateSolarSystemPositions(environment.solarSystem, 25).get(
      'primary',
    ),
  ).multiplyScalar(METRES_PER_AU);
  const absolutePosition = transform.position.clone().add(origin);
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
    transform.rotation,
  );
  assert.ok(forward.distanceTo(star.sub(absolutePosition).normalize()) < 1e-12);
  assert.ok(
    astronomical.position.toVector3().distanceTo(absolutePosition) < 0.001,
  );
  assert.equal(synchronized.distanceTo(astronomical.position), 0);
  assert.deepEqual(transform.previousPosition, transform.position);
  assert.equal(flight.speed, 1234);
  assert.equal(demo.flight.camera.initialized, false);
  world.dispose();
  environment.dispose();
});

test('cruise authoritative movement remains stable through floating-origin rebasing', () => {
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  const fixture = createCruiseFixture({
    world,
    config: { chargingSeconds: 0 },
    floatingOrigin: origin,
  });
  fixture.cruise.engage(fixture.entity, { destinationId: fixture.body.id });
  fixture.world.fixedUpdate(0);
  fixture.world.fixedUpdate(1);
  const authoritative = fixture.world
    .getComponent(fixture.entity, AstronomicalPositionComponent)
    .position.clone();
  origin.rebase(new THREE.Vector3(0, 0, -12));
  fixture.sync.fixedUpdate();
  assert.ok(
    fixture.world
      .getComponent(fixture.entity, AstronomicalPositionComponent)
      .position.equals(authoritative),
  );
  assert.equal(fixture.sync.previousOrigin.z, -12);
  fixture.world.dispose();
  origin.dispose();
});

test('chase camera follows cruise render poses across floating-origin rebases', () => {
  const world = new World();
  const renderSystem = world.addSystem(new RenderSystem(new THREE.Scene()));
  const origin = new FloatingOriginSystem(world, {
    automatic: false,
    renderSystem,
  });
  const fixture = createCruiseFixture({
    world,
    destination: new SegmentedPosition([0, 0, -1_000_000]),
    config: { chargingSeconds: 0, acceleration: 20_000, maximumSpeed: 40_000 },
    floatingOrigin: origin,
  });
  const camera = new FlightCamera(new THREE.PerspectiveCamera());
  origin.registerCamera(camera.camera);
  const follow = () => {
    const pose = renderSystem.getInterpolatedTransform(fixture.entity, 0.5);
    camera.update(1 / 60, pose);
    assert.ok(
      camera.camera.position
        .clone()
        .sub(pose.position)
        .distanceTo(camera.chaseOffset) < 1e-8,
    );
  };
  follow();
  fixture.cruise.engage(fixture.entity, { destinationId: fixture.body.id });
  world.fixedUpdate(0);
  world.fixedUpdate(1);
  follow();
  origin.rebase(new THREE.Vector3(0, 0, -10_000));
  fixture.sync.fixedUpdate();
  follow();
  world.fixedUpdate(1);
  follow();
  assert.ok(
    world.getComponent(fixture.entity, PropulsionStateComponent)
      .travelledMetres > 10_000,
  );
  world.dispose();
  origin.dispose();
});

test('jump validation enforces destination range, safe departure, charging and cancellation', () => {
  let departureDistance = 5;
  const fixture = createJumpFixture({
    departureDistance: () => departureDistance,
  });
  const { jump, entity, world } = fixture;
  fixture.navigation.setDestination('far');
  assert.equal(jump.validate(entity).reason, 'DESTINATION OUT OF JUMP RANGE');
  fixture.navigation.setDestination('near');
  assert.equal(jump.validate(entity).reason, 'TOO CLOSE TO THE DEPARTURE STAR');
  departureDistance = 20;
  assert.equal(jump.engage(entity), true);
  world.fixedUpdate(1);
  assert.equal(
    world.getComponent(entity, PropulsionStateComponent).state,
    PROPULSION_STATES.JUMP_CHARGING,
  );
  assert.equal(jump.cancel(entity), true);
  assert.equal(
    world.getComponent(entity, PropulsionStateComponent).state,
    PROPULSION_STATES.CONVENTIONAL,
  );
  assert.equal(fixture.navigation.currentSystemId, 'home');
  world.dispose();
});

test('jump waits for ship alignment, then clears steering and starts charging', () => {
  let world;
  const destinationDirection = new THREE.Vector3(1, 0, 0);
  const fixture = createJumpFixture({
    getAlignmentAngle: (entity) =>
      new THREE.Vector3(0, 0, -1)
        .applyQuaternion(
          world.getComponent(entity, TransformComponent).rotation,
        )
        .angleTo(destinationDirection),
  });
  ({ world } = fixture);
  const { jump, entity } = fixture;
  const drive = world.getComponent(entity, PropulsionStateComponent);
  const flight = world.getComponent(entity, SpaceshipFlightComponent);
  const transform = world.getComponent(entity, TransformComponent);
  flight.speed = 42;
  flight.controls.yaw = 0.8;
  flight.steering.y = 0.6;
  flight.strafeVelocity.set(3, -2);
  assert.equal(jump.engage(entity), true);
  assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
  assert.equal(drive.warning, 'ALIGN SHIP TO TARGET');
  assert.equal(flight.controls.yaw, 0.8);
  assert.deepEqual(flight.strafeVelocity.toArray(), [3, -2]);
  jump.fixedUpdate(1);
  assert.equal(drive.progress, 0);

  transform.rotation.setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    destinationDirection
      .clone()
      .applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        THREE.MathUtils.degToRad(5.1),
      ),
  );
  jump.fixedUpdate(0.1);
  assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
  transform.rotation.setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    destinationDirection
      .clone()
      .applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        THREE.MathUtils.degToRad(4.9),
      ),
  );
  jump.fixedUpdate(0.5);
  assert.equal(drive.state, PROPULSION_STATES.JUMP_CHARGING);
  assert.equal(drive.warning, null);
  assert.equal(drive.progress, 0);
  assert.equal(flight.controls.yaw, 0);
  assert.equal(flight.steering.length(), 0);
  assert.equal(flight.strafeVelocity.length(), 0);
  assert.equal(flight.speed, 42);
  jump.fixedUpdate(1);
  assert.equal(drive.progress, 0.5);
  jump.cancel(entity);
  world.dispose();
});

test('alignment can be cancelled or interrupted by a changed target or unsafe departure', () => {
  let angle = 1;
  let departureDistance = 100;
  const fixture = createJumpFixture({
    getAlignmentAngle: () => angle,
    departureDistance: () => departureDistance,
  });
  const { jump, entity, world, navigation } = fixture;
  const drive = world.getComponent(entity, PropulsionStateComponent);
  assert.equal(jump.engage(entity), true);
  assert.equal(jump.cancel(entity), true);
  assert.equal(drive.warning, 'JUMP CANCELLED');
  assert.equal(isJumpControlLocked(drive.state), false);

  assert.equal(jump.engage(entity), true);
  navigation.clearDestination();
  jump.fixedUpdate(0.1);
  assert.equal(jump.pending, null);
  assert.equal(drive.warning, 'JUMP CANCELLED: TARGET CHANGED');

  navigation.setDestination('near');
  assert.equal(jump.engage(entity), true);
  departureDistance = 1;
  angle = 0;
  jump.fixedUpdate(0.1);
  assert.equal(jump.pending, null);
  assert.equal(drive.warning, 'TOO CLOSE TO THE DEPARTURE STAR');
  assert.equal(isJumpControlLocked(drive.state), false);
  world.dispose();
});

test('jump waits for map closure and cancels alignment if the pilot becomes unavailable', () => {
  let mapOpen = true;
  let pilotAvailable = true;
  const fixture = createJumpFixture({
    canStartCharging: () => !mapOpen,
    canContinueAlignment: () => pilotAvailable,
  });
  const { jump, entity, world } = fixture;
  const drive = world.getComponent(entity, PropulsionStateComponent);
  assert.equal(jump.engage(entity), true);
  assert.equal(drive.warning, 'CLOSE MAP TO CHARGE JUMP');
  pilotAvailable = false;
  jump.fixedUpdate(0.1);
  assert.equal(jump.pending, null);
  assert.equal(drive.warning, 'JUMP CANCELLED: PILOT UNAVAILABLE');
  pilotAvailable = true;
  assert.equal(jump.engage(entity), true);
  mapOpen = false;
  jump.fixedUpdate(0.1);
  assert.equal(drive.state, PROPULSION_STATES.JUMP_CHARGING);
  jump.cancel(entity);
  world.dispose();
});

test('jump controls remain locked through arrival and release on cooldown', async () => {
  const { jump, entity, world } = createJumpFixture({
    config: { chargingSeconds: 0, transitSeconds: 0, arrivalSeconds: 1 },
  });
  const drive = world.getComponent(entity, PropulsionStateComponent);
  assert.equal(jump.engage(entity), true);
  assert.equal(isJumpControlLocked(drive.state), true);
  jump.fixedUpdate(0);
  assert.equal(drive.state, PROPULSION_STATES.JUMP_TRANSIT);
  await waitFor(() => jump.pending?.ready);
  jump.fixedUpdate(0);
  await waitFor(() => drive.state === PROPULSION_STATES.JUMP_ARRIVAL);
  assert.equal(isJumpControlLocked(drive.state), true);
  jump.fixedUpdate(0.5);
  assert.equal(isJumpControlLocked(drive.state), true);
  jump.fixedUpdate(0.5);
  assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
  assert.equal(isJumpControlLocked(drive.state), false);
  world.dispose();
});

test('aborted transition and removed jump system release flight control', async () => {
  let transitionStarted = false;
  const { jump, entity, world } = createJumpFixture({
    transitions: {
      transition: ({ signal }) =>
        new Promise((_resolve, reject) => {
          transitionStarted = true;
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('interrupted', 'AbortError')),
            { once: true },
          );
        }),
    },
    config: { chargingSeconds: 0, transitSeconds: 0 },
  });
  const drive = world.getComponent(entity, PropulsionStateComponent);
  assert.equal(jump.engage(entity), true);
  jump.fixedUpdate(0);
  await waitFor(() => jump.pending?.ready);
  jump.fixedUpdate(0);
  await waitFor(() => transitionStarted);
  jump.pending.controller.abort();
  await waitFor(() => jump.pending === null);
  assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
  assert.match(drive.warning, /JUMP FAILED/);
  assert.equal(isJumpControlLocked(drive.state), false);

  assert.equal(jump.engage(entity), true);
  world.removeSystem(jump);
  assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
  assert.equal(drive.warning, 'JUMP INTERRUPTED');
  world.dispose();
});

test('disposing an in-progress transition aborts it and releases the drive', async () => {
  let signal;
  let cleaned = 0;
  const { jump, entity, world } = createJumpFixture({
    transitions: {
      transition: ({ signal: transitionSignal }) =>
        new Promise((_resolve, reject) => {
          signal = transitionSignal;
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('interrupted', 'AbortError')),
            { once: true },
          );
        }),
    },
    cleanupDestination: () => cleaned++,
    config: { chargingSeconds: 0, transitSeconds: 0 },
  });
  const drive = world.getComponent(entity, PropulsionStateComponent);
  jump.engage(entity);
  jump.fixedUpdate(0);
  await waitFor(() => jump.pending?.ready);
  jump.fixedUpdate(0);
  await waitFor(() => Boolean(signal));
  world.removeSystem(jump);
  assert.equal(signal.aborted, true);
  assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
  assert.equal(drive.warning, 'JUMP INTERRUPTED');
  await waitFor(() => cleaned === 1);
  world.dispose();
});

test('jump drive consumes the device-independent action edge', () => {
  const fixture = createJumpFixture();
  fixture.jump.fixedUpdate(0, {
    getAction: (action) => ({
      pressed: action === 'jumpDrive',
      held: false,
      released: false,
      value: 0,
    }),
  });
  assert.equal(
    fixture.world.getComponent(fixture.entity, PropulsionStateComponent).state,
    PROPULSION_STATES.JUMP_CHARGING,
  );
  fixture.jump.cancel(fixture.entity);
  fixture.world.dispose();
});

test('jump cancellation aborts pending destination preparation without committing', async () => {
  let cleaned = 0;
  let aborted = false;
  const fixture = createJumpFixture({
    prepareDestination: (_destination, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            aborted = true;
            reject(new DOMException('cancelled', 'AbortError'));
          },
          { once: true },
        );
      }),
    cleanupDestination: () => cleaned++,
    config: { chargingSeconds: 0 },
  });
  fixture.jump.engage(fixture.entity);
  fixture.world.fixedUpdate(0);
  await delay();
  assert.equal(fixture.jump.cancel(fixture.entity), true);
  await delay();
  assert.equal(aborted, true);
  assert.equal(fixture.navigation.currentSystemId, 'home');
  assert.equal(cleaned, 1);
  fixture.world.dispose();
});

test('late results from cancelled preparation do not interrupt a new jump', async () => {
  const preparations = [];
  let cleaned = 0;
  const fixture = createJumpFixture({
    prepareDestination: () =>
      new Promise((resolve, reject) => preparations.push({ resolve, reject })),
    cleanupDestination: () => cleaned++,
    config: { chargingSeconds: 0 },
  });
  const { jump, entity, world } = fixture;
  const drive = world.getComponent(entity, PropulsionStateComponent);
  jump.engage(entity);
  jump.fixedUpdate(0);
  jump.cancel(entity);
  assert.equal(cleaned, 1);
  jump.engage(entity);
  jump.fixedUpdate(0);
  const second = jump.pending;
  preparations[0].resolve('destination');
  await delay();
  assert.equal(jump.pending, second);
  assert.equal(drive.state, PROPULSION_STATES.JUMP_TRANSIT);
  assert.equal(cleaned, 1);

  jump.cancel(entity);
  jump.engage(entity);
  jump.fixedUpdate(0);
  const third = jump.pending;
  preparations[1].reject(new Error('late preparation failure'));
  await delay();
  assert.equal(jump.pending, third);
  assert.equal(drive.state, PROPULSION_STATES.JUMP_TRANSIT);
  preparations[2].resolve('destination');
  await waitFor(() => third.ready);
  jump.cancel(entity);
  world.dispose();
});

test('repeated jumps transfer persistent entities, update navigation, and release old environments', async () => {
  const world = new World();
  const renderSystem = world.addSystem(new RenderSystem(new THREE.Scene()));
  const resources = new ResourceManager();
  const environments = new EnvironmentManager({
    world,
    resourceManager: resources,
  });
  world.initialize();
  environments.register('travel-root');
  await environments.prepare('travel-root');
  await environments.activate('travel-root');
  const navigation = new NavigationState(createUniverse());
  const environmentIds = new Map([['home', 'system:home']]);
  let player;
  let ship;
  let releasedResources = 0;

  environments.register('system:home', {
    parent: 'travel-root',
    prepare(scope) {
      player = scope.ownEntity(world.createEntity('player'), {
        persistent: true,
      });
      ship = scope.ownEntity(world.createEntity('ship'), { persistent: true });
      world.addComponent(player, new TransformComponent());
      world.addComponent(
        player,
        new PersistentEntityComponent('player-stable'),
      );
      world.addComponent(ship, new TransformComponent());
      world.addComponent(ship, new PersistentEntityComponent('ship-stable'));
      world.addComponent(ship, new SpaceshipFlightComponent());
      world.addComponent(
        ship,
        new AstronomicalPositionComponent(new SegmentedPosition(), 'stellar'),
      );
      world.addComponent(ship, new PropulsionStateComponent());
      scope.acquire({ dispose: () => releasedResources++ });
    },
  });
  await environments.prepare('system:home');
  await environments.activate('system:home');
  const origin = new FloatingOriginSystem(world, {
    automatic: false,
    renderSystem,
  });
  const sync = world.addSystem(
    new AstronomicalFlightSyncSystem({
      entity: ship,
      coordinates: new AstronomicalCoordinateSystem(),
      floatingOrigin: origin,
    }),
  );
  const camera = new FlightCamera(new THREE.PerspectiveCamera());
  origin.registerCamera(camera.camera);
  camera.update(0, renderSystem.getInterpolatedTransform(ship));
  const demo = {
    world,
    engine: { renderSystem },
    flight: { camera },
    floatingOrigin: origin,
    astronomicalSync: sync,
  };

  const transitions = new TransitionManager(environments);
  let starfieldSystemId = 'home';
  let arrivalCount = 0;
  const jump = world.addSystem(
    new JumpDriveSystem({
      navigation,
      transitions,
      config: {
        jumpRangeLy: 2,
        minimumSafeDepartureDistanceMetres: 1,
        chargingSeconds: 0,
        transitSeconds: 0,
        arrivalSeconds: 0.1,
        cooldownSeconds: 0.1,
      },
      getDepartureDistanceMetres: () => 10,
      getAlignmentAngle: () => 0,
      sourceEnvironmentForSystem: (id) => environmentIds.get(id),
      entitiesForTransfer: () => [player, ship],
      prepareDestination: async (system) => {
        const id = `system:${system.id}`;
        if (!environments.environments.has(id)) {
          environments.register(id, {
            parent: 'travel-root',
            prepare(scope) {
              scope.acquire({ dispose: () => releasedResources++ });
            },
          });
        }
        await environments.prepare(id);
        environmentIds.set(system.id, id);
        return id;
      },
      getArrival: () => ({
        position: new THREE.Vector3(1_000_000, 2, 3),
        rotation: new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          Math.PI / 2,
        ),
        astronomicalPosition: new SegmentedPosition([1_000_000, 2, 3]),
      }),
      applyArrival: ({ entity, arrival }) => {
        SectorNavigationDemo.prototype.applyArrival.call(demo, entity, arrival);
        arrivalCount += 1;
      },
      onCommit: ({ destination }) => {
        starfieldSystemId = destination.id;
      },
      releaseSource: (systemId) => {
        const id = environmentIds.get(systemId);
        if (environments.get(id).state !== ENVIRONMENT_STATES.UNLOADED) {
          environments.unload(id);
        }
      },
      cleanupDestination: (_systemId, id) => {
        if (id && environments.get(id).state !== ENVIRONMENT_STATES.UNLOADED) {
          environments.unload(id);
        }
      },
    }),
  );

  const originalPlayer = player;
  const originalShip = ship;
  const flight = world.getComponent(ship, SpaceshipFlightComponent);
  const travelTo = async (targetId) => {
    navigation.setDestination(targetId);
    const availability = jump.validate(ship);
    assert.equal(availability.valid, true, availability.reason);
    assert.equal(jump.engage(ship), true);
    jump.fixedUpdate(0);
    await waitFor(() => jump.pending?.ready === true);
    jump.fixedUpdate(0);
    await waitFor(() => navigation.currentSystemId === targetId);
    const pose = renderSystem.getInterpolatedTransform(ship, 0.5);
    camera.update(1 / 60, pose);
    assert.ok(
      camera.camera.position
        .clone()
        .sub(pose.position)
        .distanceTo(camera.chaseOffset.clone().applyQuaternion(pose.rotation)) <
        1e-8,
    );
  };

  await travelTo('near');
  assert.equal(world.getComponent(ship, SpaceshipFlightComponent), flight);
  assert.equal(
    world.getComponent(player, PersistentEntityComponent).id,
    'player-stable',
  );
  assert.equal(
    world.getComponent(ship, PersistentEntityComponent).id,
    'ship-stable',
  );
  assert.equal(environments.entityOwners.get(ship).record.id, 'system:near');
  assert.equal(
    environments.get('system:home').state,
    ENVIRONMENT_STATES.UNLOADED,
  );
  assert.equal(starfieldSystemId, 'near');

  jump.fixedUpdate(0.2);
  jump.fixedUpdate(0.2);
  await travelTo('far');
  assert.equal(player, originalPlayer);
  assert.equal(ship, originalShip);
  assert.equal(arrivalCount, 2);
  assert.equal(environments.entityOwners.get(player).record.id, 'system:far');
  assert.equal(
    environments.get('system:near').state,
    ENVIRONMENT_STATES.UNLOADED,
  );
  assert.equal(environments.get('system:far').state, ENVIRONMENT_STATES.ACTIVE);
  assert.equal(releasedResources, 2);

  world.removeSystem(jump);
  environments.dispose();
  world.dispose();
  origin.dispose();
  resources.dispose();
});

test('failed environment transition keeps the committed source and can be retried', async () => {
  let errors = 0;
  let cleaned = 0;
  let shouldFail = true;
  const fixture = createJumpFixture({
    transitions: {
      transition: async () => {
        if (shouldFail) throw new Error('destination activation failed');
      },
    },
    prepareDestination: async () => 'prepared-destination',
    cleanupDestination: () => cleaned++,
    onError: () => errors++,
    config: { chargingSeconds: 0, transitSeconds: 0 },
  });
  fixture.jump.engage(fixture.entity);
  fixture.jump.fixedUpdate(0);
  await waitFor(() => fixture.jump.pending?.ready === true);
  fixture.jump.fixedUpdate(0);
  await waitFor(() => fixture.jump.pending === null);
  assert.equal(fixture.navigation.currentSystemId, 'home');
  assert.equal(
    fixture.world.getComponent(fixture.entity, PropulsionStateComponent).state,
    PROPULSION_STATES.CONVENTIONAL,
  );
  assert.equal(fixture.world.entities.has(fixture.entity), true);
  assert.equal(cleaned, 1);
  assert.equal(errors, 1);
  shouldFail = false;
  assert.equal(fixture.jump.engage(fixture.entity), true);
  fixture.jump.fixedUpdate(0);
  await waitFor(() => fixture.jump.pending?.ready === true);
  fixture.jump.fixedUpdate(0);
  await waitFor(() => fixture.navigation.currentSystemId === 'near');
  fixture.world.dispose();
});

test('cruise particles follow actual speed smoothly without changing their buffer or placement', () => {
  const scene = new THREE.Scene();
  const effect = new RetroTravelEffects(scene);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(20, -10, 40);
  camera.rotation.set(0.4, -0.8, 0.6);
  const config = {
    initialSpeed: 300_000,
    proximityMinimumSpeed: 300_000,
    maximumSpeed: 500_000_000_000,
  };
  const drive = {
    state: PROPULSION_STATES.CRUISE_ACCELERATION,
    cruiseSpeed: 0,
  };
  const uniforms = effect.points.material.uniforms;
  const geometry = effect.points.geometry;
  const positions = geometry.getAttribute('position').array.slice();
  effect.update(1, drive, camera, null, config);
  assert.equal(effect.group.visible, false);
  drive.cruiseSpeed = config.initialSpeed;
  effect.update(0, drive, camera, null, config);
  assert.equal(effect.group.visible, true);
  const lowIntensity = uniforms.uIntensity.value;
  const lowDensity = uniforms.uDensity.value;
  assert.ok(lowIntensity > 0 && lowIntensity < 0.25);
  assert.ok(lowDensity < 0.2);
  const entryDistance = uniforms.uCruiseDistance.value;
  effect.update(0.1, drive, camera, null, config);
  const lowMovement =
    (uniforms.uCruiseDistance.value - entryDistance + 1000) % 1000;
  assert.ok(Math.abs(lowMovement - 7) < 1e-8);
  drive.cruiseSpeed = config.maximumSpeed;
  const beforeSpeedChange = uniforms.uCruiseDistance.value;
  effect.update(0, drive, camera, null, config);
  assert.equal(uniforms.uIntensity.value, lowIntensity);
  assert.equal(uniforms.uCruiseDistance.value, beforeSpeedChange);
  effect.update(0.1, drive, camera, null, config);
  const acceleratingIntensity = uniforms.uIntensity.value;
  assert.ok(acceleratingIntensity > lowIntensity);
  effect.update(2, drive, camera, null, config);
  const highIntensity = uniforms.uIntensity.value;
  const highDensity = uniforms.uDensity.value;
  assert.ok(highIntensity > acceleratingIntensity && highIntensity <= 0.85);
  assert.ok(highDensity > lowDensity && highDensity <= 0.75);
  const highDistance = uniforms.uCruiseDistance.value;
  effect.update(0.1, drive, camera, null, config);
  const highMovement =
    (uniforms.uCruiseDistance.value - highDistance + 1000) % 1000;
  assert.ok(highMovement > lowMovement * 5);
  assert.ok(highMovement <= 42 + 1e-8);
  drive.cruiseSpeed = config.maximumSpeed * 10;
  effect.update(2, drive, camera, null, config);
  assert.ok(uniforms.uIntensity.value <= 0.85);
  drive.cruiseSpeed = config.initialSpeed;
  effect.update(0.1, drive, camera, null, config);
  assert.ok(uniforms.uIntensity.value > lowIntensity);
  assert.ok(uniforms.uIntensity.value < highIntensity);
  assert.ok(uniforms.uDensity.value < highDensity);
  const deceleratingDistance = uniforms.uCruiseDistance.value;
  effect.update(0.1, drive, camera, null, config);
  const slowerMovement =
    (uniforms.uCruiseDistance.value - deceleratingDistance + 1000) % 1000;
  assert.ok(slowerMovement < highMovement);
  assert.ok(slowerMovement > lowMovement);
  assert.equal(effect.points.geometry, geometry);
  assert.deepEqual(geometry.getAttribute('position').array, positions);
  effect.group.updateMatrixWorld(true);
  assert.ok(effect.group.position.distanceTo(camera.position) < 1e-10);
  assert.ok(effect.group.quaternion.angleTo(camera.quaternion) < 1e-7);
  drive.state = PROPULSION_STATES.COOLDOWN;
  drive.cruiseSpeed = 0;
  const beforeExit = uniforms.uIntensity.value;
  effect.update(0.1, drive, camera, null, config);
  assert.equal(effect.group.visible, true);
  assert.ok(uniforms.uIntensity.value > 0);
  assert.ok(uniforms.uIntensity.value < beforeExit);
  effect.update(2, drive, camera, null, config);
  assert.equal(effect.group.visible, false);
  assert.equal(uniforms.uIntensity.value, 0);
  effect.dispose();
});

test('cruise effects reject invalid speed instead of silently presenting it', () => {
  const effect = new RetroTravelEffects(new THREE.Scene());
  const camera = new THREE.PerspectiveCamera();
  for (const cruiseSpeed of [NaN, -1, Infinity, undefined]) {
    assert.throws(
      () => effect.update(0.1, {
        state: PROPULSION_STATES.CRUISE_TRAVEL,
        cruiseSpeed,
      }, camera),
      RangeError,
    );
  }
  effect.dispose();
});

test('procedural travel effect supports reduced flashing and disposes its resources', () => {
  const scene = new THREE.Scene();
  const effect = new RetroTravelEffects(scene, {
    seed: 'effect-test',
    intensity: 0.8,
    reducedFlashing: true,
  });
  const geometry = effect.points.geometry;
  const material = effect.points.material;
  const tunnelGeometry = effect.tunnel.geometry;
  const tunnelMaterial = effect.tunnel.material;
  let geometryDisposed = false;
  let materialDisposed = false;
  let tunnelGeometryDisposed = false;
  let tunnelMaterialDisposed = false;
  geometry.addEventListener('dispose', () => (geometryDisposed = true));
  material.addEventListener('dispose', () => (materialDisposed = true));
  tunnelGeometry.addEventListener(
    'dispose',
    () => (tunnelGeometryDisposed = true),
  );
  tunnelMaterial.addEventListener(
    'dispose',
    () => (tunnelMaterialDisposed = true),
  );
  const camera = new THREE.PerspectiveCamera(100, 2.4, 0.1, 2000);
  const cameraParent = new THREE.Group();
  cameraParent.position.set(100, 20, -40);
  cameraParent.rotation.y = 0.8;
  cameraParent.add(camera);
  const shipRotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    -0.5,
  );
  effect.update(
    1,
    { state: PROPULSION_STATES.JUMP_TRANSIT },
    camera,
    shipRotation,
  );
  assert.equal(effect.group.visible, true);
  assert.equal(effect.tunnel.visible, true);
  assert.equal(material.uniforms.uIntensity.value, 0.8 * 0.9 * 0.62);
  effect.group.updateMatrixWorld(true);
  assert.ok(
    effect.group.position.distanceTo(
      camera.getWorldPosition(new THREE.Vector3()),
    ) < 1e-10,
  );
  assert.ok(
    effect.tunnel
      .getWorldQuaternion(new THREE.Quaternion())
      .angleTo(shipRotation) < 1e-7,
  );
  for (const direction of [
    [0, 0, -1],
    [0, 0, 1],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
  ]) {
    const ray = new THREE.Raycaster(
      effect.group.position,
      new THREE.Vector3(...direction),
    );
    assert.ok(ray.intersectObject(effect.tunnel).length > 0);
  }
  assert.equal(tunnelMaterial.depthTest, true);
  assert.equal(tunnelMaterial.depthWrite, false);
  effect.update(1, { state: PROPULSION_STATES.JUMP_ARRIVAL }, camera);
  assert.equal(effect.tunnel.visible, false);
  effect.update(1, { state: PROPULSION_STATES.CONVENTIONAL }, camera);
  assert.equal(effect.group.visible, false);
  effect.dispose();
  assert.equal(geometryDisposed, true);
  assert.equal(materialDisposed, true);
  assert.equal(tunnelGeometryDisposed, true);
  assert.equal(tunnelMaterialDisposed, true);
  assert.equal(scene.children.length, 0);
});
