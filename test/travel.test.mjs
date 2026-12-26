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
} from '../src/game/travel/propulsionState.js';
import { AstronomicalFlightSyncSystem } from '../src/game/travel/astronomicalFlightSyncSystem.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';
import { RetroTravelEffects } from '../src/demos/retroTravelEffects.js';
import { SectorNavigationDemo } from '../src/demos/sectorNavigationDemo.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';

function createCruiseFixture({
  world = new World(),
  destination = new SegmentedPosition([0, 0, -100]),
  safetyBodies = [],
  config = {},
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
      getDestination: (id) => (id === body.id ? body : null),
      getSafetyBodies: () => safetyBodies,
      config: {
        chargingSeconds: 1,
        acceleration: 10,
        deceleration: 10,
        maximumSpeed: 20,
        minimumEngagementDistance: 1,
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
  drive.travelledMetres = 1200;
  assert.equal(drive.restoreGameState({ propulsion: drive.serialize() }), true);
  assert.equal(drive.state, PROPULSION_STATES.CONVENTIONAL);
  assert.equal(drive.destinationId, 'planet');
  assert.equal(drive.cruiseSpeed, 0);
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
    engine: { transitions: { transition: async () => {} } },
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
  assert.equal(
    world.getComponent(entity, SpaceshipFlightComponent).externalMovement,
    false,
  );
  world.dispose();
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

test('procedural travel effect supports reduced flashing and disposes its resources', () => {
  const scene = new THREE.Scene();
  const effect = new RetroTravelEffects(scene, {
    seed: 'effect-test',
    intensity: 0.8,
    reducedFlashing: true,
  });
  const geometry = effect.points.geometry;
  const material = effect.points.material;
  let geometryDisposed = false;
  let materialDisposed = false;
  geometry.addEventListener('dispose', () => (geometryDisposed = true));
  material.addEventListener('dispose', () => (materialDisposed = true));
  effect.update(
    1,
    { state: PROPULSION_STATES.JUMP_TRANSIT },
    new THREE.PerspectiveCamera(),
  );
  assert.equal(effect.group.visible, true);
  assert.equal(material.uniforms.uIntensity.value, 0.8 * 0.9 * 0.62);
  effect.dispose();
  assert.equal(geometryDisposed, true);
  assert.equal(materialDisposed, true);
  assert.equal(scene.children.length, 0);
});
