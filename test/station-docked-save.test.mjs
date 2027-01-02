import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import {
  PersistentEntityComponent,
  TransformComponent,
} from '../src/engine/ecs/components.js';
import {
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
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
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import { RadialGravityComponent } from '../src/engine/controllers/radialGravity.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import {
  SaveManager,
  createUniverseManifest,
} from '../src/engine/persistence/saveManager.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { PlanetaryShipSurface } from '../src/demos/planetaryShipSurface.js';
import {
  capturePlanetarySurface,
  validatePlanetaryExplorationSave,
} from '../src/demos/planetaryExplorationPersistence.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { savedFloraAppearanceVersion } from '../src/game/planets/planetaryFlora.js';
import {
  PlanetaryReferenceFrame,
  planetaryRotation,
} from '../src/game/planets/planetaryReferenceFrame.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';
import { StarterStationVisual } from '../src/game/stations/starterStationVisual.js';
import { StationDockingSystem } from '../src/game/stations/stationDockingSystem.js';
import { StationVisuals } from '../src/game/stations/stationVisuals.js';
import { stationConsolePosition } from '../src/game/stations/stationInteriorDetails.js';
import { buildExpandedPopulationFleet, } from '../src/game/economy/expandedTraderPopulation.js';
import { authoredShip } from '../test-support/shipExterior.mjs';
import { validateShipExterior } from '../src/game/ships/shipExterior.js';
import { generateShipDesign } from '../src/game/ships/shipGenerator.js';
import enlargedPhantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };
import { stationDockingClearanceIssue, stationShipMovementIsClear } from '../src/game/stations/stationShipClearance.js';

const enlargedExterior = { ...authoredShip(), version: '2', document: structuredClone(enlargedPhantom) };

async function fixture(layoutVersion = 4, floraAppearanceVersion = '2', exterior = null) {
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const physics = world.addSystem(await PhysicsSystem.create());
  const input = {
    contexts: new Map([
      ['demo.flight', {}],
      ['demo.planetary-walk', {}],
    ]),
    activeDevice: 'keyboard/mouse',
    gamepads: { pads: new Map() },
    activateContext(context) {
      this.activeContext = context;
    },
    deactivateContext() {
      this.activeContext = null;
    },
    getAction: () => ({ value: 0, held: false, pressed: false }),
  };
  const engine = {
    world,
    input,
    scene: new THREE.Scene(),
    coordinates: { segmentSize: 1_000_000 },
    renderSystem: { resetInterpolation() { } },
  };
  const demo = new PlanetaryExplorationEnvironment(engine, {}, { floraAppearanceVersion });
  demo.physics = physics;
  const player = world.createEntity('player');
  const ship = world.createEntity('ship');
  for (const [entity, id] of [
    [player, 'player'],
    [ship, 'ship'],
  ]) {
    world.addComponent(entity, new TransformComponent());
    world.addComponent(entity, new PersistentEntityComponent(id));
    world.addComponent(entity, new ControlTargetComponent());
  }
  const controller = world.addComponent(
    player,
    new PlayerControllerComponent('demo.planetary-walk'),
  );
  const seat = world.addComponent(
    ship,
    new PilotSeatComponent({ context: 'demo.flight' }),
  );
  const exteriorReport = exterior ? validateShipExterior(exterior.document) : null;
  const halfExtents = exteriorReport?.halfExtents ?? new THREE.Vector3(6, 2.5, 10);
  if (exteriorReport) seat.position.copy(exteriorReport.seatPosition);
  const flight = world.addComponent(ship, new SpaceshipFlightComponent());
  world.addComponent(
    ship,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.IN_FLIGHT }),
  );
  world.addComponent(
    ship,
    new VehicleCollisionComponent({
      halfExtents,
    }),
  );
  world.addComponent(ship, new PropulsionStateComponent());
  world.addComponent(
    ship,
    new AstronomicalPositionComponent(new SegmentedPosition()),
  );
  const ownership = world.addSystem(
    new ControllerOwnership(world, input, frames),
  );
  world.initialize();
  ownership.claimCharacter(player);
  ownership.enterVehicle(player, ship);
  physics.createBox(
    ship,
    halfExtents,
    world.getComponent(ship, TransformComponent),
  );
  const floatingOrigin = new FloatingOriginSystem(world, { frames, physics });
  const bodyPosition = new SegmentedPosition([
    1_000_000_000, 2_000_000_000, -3_000_000_000,
  ]);
  const body = { id: 'planet', seed: 'planet-seed', radiusKm: 10, rotationPeriodHours: 24 };
  const descriptor = { radiusMetres: 10_000, surfaceGravityMS2: 9.81 };
  const record = {
    elapsed: 42,
    system: { id: 'system', seed: 'system-seed' },
    solarSystem: { stars: [{ id: 'star', radiusSolar: 1 }], planets: [body], moons: [] },
    presentation: {
      destination: (id) => ({
        position:
          id === 'star'
            ? bodyPosition.clone().addMeters(new THREE.Vector3(1e10, 0, 0))
            : bodyPosition.clone(),
        radiusMetres: descriptor.radiusMetres,
      }),
    },
  };
  const manifest = createUniverseManifest({
    universeId: 'test',
    masterSeed: 'seed',
    generatorVersions: {},
    configuration: {},
  });
  demo.travel = {
    flight: {
      entity: ship,
      player,
      frames,
      ownership,
      throttle: 0,
      camera: {
        mode: 'cockpit',
        look: { yaw: 0.3, pitch: -0.2 },
        initialized: true,
      },
      settings: {
        mouseMode: 'direct',
        mouseSteeringSensitivity: 0.003,
        mouseLookSensitivity: 0.004,
        invertMouseY: true,
      },
      shipDesign: exterior ? {
        ...generateShipDesign('dock-authored', { family: exterior.compatibility.shipFamilies[0] }),
        exterior: { id: exterior.id, version: exterior.version },
      } : {},
    },
    navigation: { currentSystemId: 'system' },
    currentPresentation: record,
    simulationRate: 1,
    universe: { manifest },
    floatingOrigin,
    jump: { pending: false },
    saveGameState: (state) => ({
      ...state,
      navigation: { currentSystemId: 'system' },
      travel: { solarTimeSeconds: record.elapsed },
    }),
    async restoreGameState(state) {
      record.elapsed = state.travel.solarTimeSeconds;
      return state.navigation.currentSystemId === 'system';
    },
    applyArrival(entity, arrival) {
      frames.teleport(entity, {
        position: arrival.astronomicalPosition
          .toVector3()
          .sub(floatingOrigin.origin),
        rotation: arrival.rotation,
      });
      world
        .getComponent(entity, AstronomicalPositionComponent)
        .position.copy(arrival.astronomicalPosition);
    },
    astronomicalSync: { synchronize() { } },
  };
  Object.defineProperty(demo.travel.flight, 'controlledFlight', {
    get: () => (controller.target === ship ? flight : null),
  });
  demo.terrain = {
    selectedBody: body,
    bodyById: new Map([[body.id, body]]),
    descriptor,
    heightSampler: () => 0,
    selectSystem() { },
    selectBody() { },
    clearRockStream() { },
  };
  demo.activeBodyId = body.id;
  demo.getBodyPosition = (id) => {
    const position = bodyPosition.toVector3().sub(floatingOrigin.origin);
    if (id === 'star') position.add(new THREE.Vector3(1e10, 0, 0));
    return position;
  };
  demo.getDynamicsBody = () => ({
    id: body.id,
    descriptor,
    position: demo.getBodyPosition(),
    rotation: planetaryRotation(body, record.elapsed).rotation,
    gravity: new RadialGravityComponent(descriptor),
  });
  demo.dynamics = {
    gravityVelocity: new THREE.Vector3(),
    frameDrift: new THREE.Vector3(),
  };
  demo.shipFrame = new PlanetaryReferenceFrame({
    world,
    frames,
    entity: ship,
    dynamics: demo.dynamics,
  });
  demo.frameVelocity = new THREE.Vector3(30, 0, 0);
  demo.orbitalVelocity = new THREE.Vector3(30, 0, 0);
  demo.landing = { velocity: new THREE.Vector3(), notify() { } };
  demo.traffic = { serialize: () => ({}), restore() { } };
  demo.playerMultiTool = {
    version: 1,
    id: 'starting-tool:seed',
    seed: 'seed',
    stats: { miningRangeMetres: 8, miningSeconds: 2 },
  };
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: () => ({ style: {}, remove() { } }),
    body: { append() { } },
  };
  try {
    demo.starterStation = new StarterStationVisual(demo, {
      systemId: 'system',
      bodyId: body.id,
      seed: 'seed',
      layoutVersion: Math.min(layoutVersion, 4),
    });
  } finally {
    globalThis.document = previousDocument;
  }
  demo.stationLayoutVersion = layoutVersion;
  const generated = {
    id: 'system:station-1',
    name: 'Generated station',
    systemId: 'system',
    bodyId: body.id,
  };
  demo.travel.universe.settledSystemIds = [];
  demo.travel.universe.stations = [generated];
  demo.travel.universe.query = { findByIdentifier: () => record.system };
  demo.stationVisuals = new StationVisuals(engine.scene, demo.travel.universe, demo);
  demo.stationVisuals.setActiveSystem('system', record.solarSystem);
  demo.initializeStarterStationProduction();
  demo.stationDocking = new StationDockingSystem(demo);
  const surface = Object.assign(Object.create(PlanetaryShipSurface.prototype), {
    demo,
    world,
    input,
    physics,
    flight: demo.travel.flight,
    player,
    ship,
    controller,
    stationOnFoot: false,
    marketGoodIndex: 0,
    marketQuantityIndex: 0,
    pending: false,
    character: world.addComponent(player, new CharacterComponent()),
    characterSystem: world.addSystem(new CharacterSystem(physics)),
  });
  demo.surface = surface;
  floatingOrigin.registerParticipant(surface.characterSystem);
  return {
    demo,
    world,
    frames,
    physics,
    player,
    ship,
    flight,
    controller,
    seat,
    bodyPosition,
    dock() {
      const relative = demo.starterStation.dockingOffset
        .clone()
        .add(new THREE.Vector3(0, 4.5, 0));
      frames.teleport(ship, {
        position: demo
          .getBodyPosition()
          .add(demo.starterStation.getOffsetAt(record.elapsed))
          .add(relative),
        rotation: new THREE.Quaternion(),
      });
      demo.stationDocking.restoreDocked(relative);
      demo.starterStation.updateColliders();
      physics.fixedUpdate(1 / 60);
    },
    close() {
      demo.stationDocking.dispose();
      demo.stationVisuals.dispose();
      demo.starterStation.dispose();
      floatingOrigin.dispose();
      world.dispose();
    },
  };
}

function dockGenerated(f, bayIndex = 0) {
  const station = f.demo.stationVisuals.visuals[0];
  const bay = station.bays[bayIndex];
  const relative = new THREE.Vector3(...bay.position)
    .add(new THREE.Vector3(0, 4.5, 0))
    .applyQuaternion(station.group.quaternion);
  f.frames.teleport(f.ship, {
    position: f.demo
      .getBodyPosition(station.bodyId)
      .add(station.offset)
      .add(relative),
    rotation: station.group.quaternion,
  });
  f.demo.travel.floatingOrigin.rebaseObserver(
    f.world.getComponent(f.ship, TransformComponent).position,
  );
  f.physics.setPose(
    f.ship,
    f.world.getComponent(f.ship, TransformComponent).position,
    station.group.quaternion,
  );
  f.demo.stationDocking.restoreDocked(relative, station, bay.id);
  f.demo.shipFrame.commit();
  f.demo.stationVisuals.updateColliders();
  f.physics.fixedUpdate(1 / 60);
  return { station, bay };
}

function stationLocal(f, entity, station) {
  return f.world
    .getComponent(entity, TransformComponent)
    .position.clone()
    .sub(f.demo.getBodyPosition(station.bodyId).add(station.offset))
    .applyQuaternion(station.group.quaternion.clone().invert());
}

function guideColor(station, bayId) {
  const guide = station.hangarGuides;
  const index = guide.bays.findIndex((bay) => bay.id === bayId);
  assert.notEqual(index, -1);
  const color = new THREE.Color();
  guide.meshes[0].getColorAt(index * guide.segmentsPerBay, color);
  return color.getHex();
}

function updateGuides(f) {
  f.demo.stationVisuals.update(1, () => new THREE.Vector3());
}

for (const kind of ['starter', 'generated']) {
  test(`${kind} station suit transfers follow the docked ship frame and survive save/load`, async () => {
    const source = await fixture();
    const target = await fixture();
    try {
      if (kind === 'starter') source.dock();
      else dockGenerated(source, 2);
      const surface = source.demo.surface;
      const collision = source.world.getComponent(source.ship, VehicleCollisionComponent);
      surface.cargoTransferDistance = Math.max(18, collision.halfExtents.length() + 8);
      if (kind === 'starter') {
        const ship = source.world.getComponent(source.ship, TransformComponent);
        source.demo.travel.floatingOrigin.rebaseObserver(ship.position);
        surface.exitToStation(
          ship.position.clone().add(new THREE.Vector3(18, -3.57, 0)),
          new THREE.Quaternion(),
        );
      } else {
        surface.requestStationExit();
      }
      assert.equal(surface.stationOnFoot, true);
      assert.equal(source.controller.target, source.player);
      assert.equal(surface.canTransferCargo(), true);

      const input = source.demo.engine.input;
      const action = (pressed) => ({
        getAction: (name) => ({ pressed: name === pressed, held: false, value: 0 }),
      });
      surface.updateMining(action('inventory'), 0);
      assert.equal(surface.inventoryVisible, true);
      source.demo.suitInventory.add('iron', 4);
      source.demo.shipCargo.add('copper_ore', 3);
      const storage = source.demo.stationStorage.serialize();
      surface.updateCargoTransfer(action('transferToShip'));
      assert.equal(source.demo.suitInventory.slots.filter(Boolean).length, 0);
      assert.equal(source.demo.shipCargo.slots.find((slot) => slot?.resource === 'iron').quantity, 4);
      surface.updateCargoTransfer(action('transferToSuit'));
      assert.equal(source.demo.shipCargo.slots.filter(Boolean).length, 0);
      assert.equal(source.demo.suitInventory.slots.find((slot) => slot?.resource === 'copper_ore').quantity, 3);
      assert.deepEqual(source.demo.stationStorage.serialize(), storage);

      const saved = structuredClone(source.demo.captureSaveState().gameState);
      await target.demo.restorePlanetaryExplorationGameState(saved);
      target.demo.surface.cargoTransferDistance = surface.cargoTransferDistance;
      assert.equal(target.demo.surface.canTransferCargo(), true);
      assert.deepEqual(target.demo.suitInventory.serialize(), source.demo.suitInventory.serialize());
      assert.deepEqual(target.demo.shipCargo.serialize(), source.demo.shipCargo.serialize());

      const ship = source.world.getComponent(source.ship, TransformComponent);
      source.bodyPosition.addMeters(new THREE.Vector3(0.1, 0, 0));
      if (kind === 'starter') source.demo.starterStation.updateColliders();
      else source.demo.stationVisuals.updateColliders();
      source.physics.fixedUpdate(1 / 60);
      source.demo.stationDocking.fixedUpdate(1 / 60, input);
      assert.equal(surface.canTransferCargo(), true);
      ship.position.add(new THREE.Vector3(50000, -7000, 12000));
      assert.equal(surface.canTransferCargo(), true);
      source.frames.sync();
      source.demo.travel.floatingOrigin.rebaseObserver(ship.position);
      assert.equal(surface.canTransferCargo(), true);
      const frame = source.world.getComponent(source.player, ReferenceFrameComponent);
      assert.equal(frame.parent, source.ship);
      frame.position.set(surface.cargoTransferDistance + 1, 0, 0);
      assert.equal(surface.canTransferCargo(), false);
      source.demo.suitInventory.add('iron', 1);
      const cargo = source.demo.shipCargo.serialize();
      surface.updateCargoTransfer(action('transferToShip'));
      assert.deepEqual(source.demo.shipCargo.serialize(), cargo);
      frame.position.set(1, 0, 0);
      input.activeContext = 'demo.station-menu';
      assert.equal(surface.canTransferCargo(), false);
      surface.updateCargoTransfer(action('transferToShip'));
      assert.deepEqual(source.demo.shipCargo.serialize(), cargo);
      input.activeContext = 'demo.planetary-walk';
      source.demo.travel.mapOpen = true;
      assert.equal(surface.canTransferCargo(), false);
      source.demo.travel.mapOpen = false;
      source.demo.stationDocking.mode = 'departure';
      assert.equal(surface.canTransferCargo(), false);
    } finally {
      source.close();
      target.close();
    }
  });
}

test('planetary suit transfers retain landed, proximity and input-context rules', async () => {
  const f = await fixture();
  try {
    const surface = f.demo.surface;
    const ship = f.world.getComponent(f.ship, TransformComponent);
    const player = f.world.getComponent(f.player, TransformComponent);
    const state = f.world.getComponent(f.ship, SpaceshipStateComponent);
    f.controller.target = f.player;
    f.controller.seat = null;
    f.demo.engine.input.activeContext = 'demo.planetary-walk';
    surface.cargoTransferDistance = 18;
    surface.isLookingAtShip = () => false;
    player.position.copy(ship.position).add(new THREE.Vector3(10, 0, 0));
    state.state = SpaceshipStateComponent.LANDED;
    assert.equal(surface.canTransferCargo(), true);
    player.position.add(new THREE.Vector3(9, 0, 0));
    assert.equal(surface.canTransferCargo(), false);
    player.position.copy(ship.position);
    state.state = SpaceshipStateComponent.IN_FLIGHT;
    assert.equal(surface.canTransferCargo(), false);
  } finally {
    f.close();
  }
});

test('legacy flora appearance remains versioned after loading and saving', async () => {
  const source = await fixture();
  let restored;
  try {
    source.dock();
    const state = JSON.parse(JSON.stringify(source.demo.captureSaveState().gameState));
    assert.equal(state.floraAppearanceVersion, '2');
    delete state.floraAppearanceVersion;
    await assert.rejects(
      source.demo.restorePlanetaryExplorationGameState(state),
      /flora appearance version/,
    );
    restored = await fixture(4, savedFloraAppearanceVersion(state));
    await restored.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(restored.demo.captureSaveState().gameState.floraAppearanceVersion, '1');
  } finally {
    source.close();
    restored?.close();
  }
});

test('interact while rolling in flight does not exit the ship', async () => {
  const f = await fixture();
  try {
    let exited = false;
    f.demo.surface.stationBoardingDelay = 0;
    f.demo.surface.updateStationStorage = () => false;
    f.demo.surface.updateMining = () => {};
    f.demo.surface.updateCargoTransfer = () => {};
    f.demo.surface.requestExit = async () => { exited = true; };
    const input = { getAction: (action) => ({ pressed: action === 'interact' }) };
    f.demo.surface.fixedUpdate(input, 1 / 60);
    assert.equal(exited, false);
    f.world.getComponent(f.ship, SpaceshipStateComponent).state = SpaceshipStateComponent.LANDED;
    f.demo.surface.fixedUpdate(input, 1 / 60);
    assert.equal(exited, false);
    f.demo.surface.fixedUpdate(input, 1 / 60);
    assert.equal(exited, true);
  } finally {
    f.close();
  }
});

for (const referenceFrame of ['system', 'planet']) {
  test(`conventional ${referenceFrame} flight saves restore lateral velocity and accept old saves`, async () => {
    const source = await fixture();
    const target = await fixture();
    try {
      const position = source.demo.getBodyPosition().add(new THREE.Vector3(0, 40_000, 0));
      source.frames.teleport(source.ship, {
        position,
        rotation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.7),
      });
      source.world.getComponent(source.ship, AstronomicalPositionComponent).position
        .copy(source.bodyPosition.clone().addMeters(new THREE.Vector3(0, 40_000, 0)));
      if (referenceFrame === 'planet') {
        source.demo.planetEntity = source.world.createEntity('planet');
        source.world.addComponent(source.demo.planetEntity, new TransformComponent({
          position: source.demo.getBodyPosition(),
          rotation: planetaryRotation(source.demo.terrain.selectedBody, 42).rotation,
        }));
        source.demo.planetFrameBodyId = 'planet';
        source.demo.shipFrame.setParent(source.demo.planetEntity, new THREE.Vector3(), { initial: true });
      }
      source.flight.strafeVelocity.set(17, -9);
      const state = structuredClone(source.demo.captureSaveState().gameState);
      assert.deepEqual(state.planetaryExploration.velocity.strafe, [17, -9]);
      await target.demo.restorePlanetaryExplorationGameState(state);
      assert.deepEqual(target.flight.strafeVelocity.toArray(), [17, -9]);
      const legacy = structuredClone(state);
      delete legacy.planetaryExploration.velocity.strafe;
      const oldTarget = await fixture();
      try {
        await oldTarget.demo.restorePlanetaryExplorationGameState(legacy);
        assert.deepEqual(oldTarget.flight.strafeVelocity.toArray(), [0, 0]);
      } finally {
        oldTarget.close();
      }
      const invalid = structuredClone(state.planetaryExploration);
      invalid.velocity.strafe = [1, null];
      assert.throws(() => validatePlanetaryExplorationSave(invalid), /Invalid/);
    } finally {
      source.close();
      target.close();
    }
  });
}

for (const exterior of [null, authoredShip()])
test(`${exterior ? 'Phantom Shard' : 'Built-in ship'}: every generated bay supports safe exit, connected walking routes, walls and boarding`, async () => {
  const f = await fixture(4, '2', exterior);
  try {
    for (let index = 0; index < 5; index++) {
      const { station, bay } = dockGenerated(f, index);
      f.demo.surface.requestStationExit();
      assert.equal(f.controller.target, f.player, bay.id);
      assert.equal(f.seat.occupant, null);
      assert.equal(f.demo.surface.stationOnFoot, true);
      assert.equal(f.demo.engine.input.activeContext, 'demo.planetary-walk');
      const start = stationLocal(f, f.player, station);
      assert.ok(
        start.distanceTo(
          new THREE.Vector3(...bay.position).add(new THREE.Vector3(18, 1, 0)),
        ) < 1e-4,
      );
      for (const entity of station.colliderEntities.values()) {
        assert.equal(
          f.world.getComponent(entity, ReferenceFrameComponent).parent,
          f.ship,
        );
      }
      f.demo.stationDocking.fixedUpdate(1 / 60, {
        getAction: (action) => ({ pressed: action === 'takeoff' }),
      });
      assert.equal(
        f.demo.stationDocking.mode,
        'docked',
        'cannot leave the walker behind',
      );

      const walkTo = (x, z) => {
        let reached = false;
        for (let tick = 0; tick < 2200; tick++) {
          const local = stationLocal(f, f.player, station);
          const dx = x - local.x;
          const dz = z - local.z;
          if (Math.hypot(dx, dz) < 0.3) {
            reached = true;
            break;
          }
          f.demo.surface.character.yaw = Math.atan2(-dx, -dz);
          f.physics.fixedUpdate(1 / 15);
          f.demo.surface.characterSystem.fixedUpdate(1 / 15, {
            getAction: (action) => ({
              value: action === 'forward' ? 1 : 0,
              held: action === 'sprint',
              pressed: false,
            }),
          });
        }
        assert.equal(
          reached,
          true,
          `${bay.id} route to ${x},${z}; at ${stationLocal(f, f.player, station).toArray()}`,
        );
        assert.ok(
          Math.abs(stationLocal(f, f.player, station).y - 200.92) < 0.15,
          `${bay.id} at ${stationLocal(f, f.player, station).toArray()}`,
        );
      };
      // Route around the ship before entering the inward-facing bay doorway.
      const [x, , z] = bay.position;
      const insideX = x === 0 ? 0 : x - Math.sign(x) * 35;
      const route = [
        [x + 18, z + 22],
        [insideX, z + 22],
      ];
      if (x !== 0) route.push([insideX, z], [0, z]);
      route.push([0, station.interior.room.position[2]]);
      for (const point of route) walkTo(...point);
      const config = f.demo.surface.character.config;
      const room = station.interior.room;
      const outsideWall = new THREE.Vector3(
        room.size[0] / 2 + 1,
        201,
        room.position[2],
      )
        .applyQuaternion(station.group.quaternion)
        .add(f.demo.getBodyPosition(station.bodyId).add(station.offset));
      assert.equal(
        f.physics.capsuleClear(
          f.player,
          outsideWall,
          station.group.quaternion,
          config.standingHalfHeight,
          config.radius,
        ),
        false,
        'shared room wall is solid',
      );
      for (const point of route.slice(0, -1).reverse()) walkTo(...point);
      walkTo(start.x, start.z);
      assert.ok(
        f.world
          .getComponent(f.player, TransformComponent)
          .position.distanceTo(
            f.world.getComponent(f.ship, TransformComponent).position,
          ) < 20,
      );
      f.demo.surface.enter();
      assert.equal(f.controller.seat, f.ship);
      assert.equal(f.seat.occupant, f.player);
      assert.equal(f.demo.engine.input.activeContext, 'demo.flight');
      for (const entity of station.colliderEntities.values()) {
        assert.equal(
          f.world.getComponent(entity, ReferenceFrameComponent),
          undefined,
        );
      }
      assert.equal(station.portReservations.owner(bay.id), String(f.ship));
      f.demo.stationDocking.release(f.flight, null);
    }
  } finally {
    f.close();
  }
});

test('a blocked generated bay exit retains pilot ownership', async () => {
  const f = await fixture();
  try {
    const { station, bay } = dockGenerated(f, 3);
    const blocker = f.world.createEntity('exit obstruction');
    const transform = f.world.addComponent(
      blocker,
      new TransformComponent({
        position: new THREE.Vector3(...bay.position)
          .add(new THREE.Vector3(18, 1, 0))
          .applyQuaternion(station.group.quaternion)
          .add(f.demo.getBodyPosition(station.bodyId).add(station.offset)),
        rotation: station.group.quaternion,
      }),
    );
    f.physics.createBox(blocker, new THREE.Vector3(2, 2, 2), transform);
    f.physics.fixedUpdate(1 / 60);
    let message;
    f.demo.landing.notify = (value) => {
      message = value;
    };
    f.demo.surface.requestStationExit();
    assert.equal(message, 'STATION EXIT BLOCKED');
    assert.equal(f.controller.seat, f.ship);
    assert.equal(f.demo.surface.stationOnFoot, false);
  } finally {
    f.close();
  }
});

test('generated station walkers follow fast host translation and rebases without double carry', async () => {
  const f = await fixture();
  try {
    const record = f.demo.travel.currentPresentation;
    const velocity = new THREE.Vector3(90_000, -3000, 40_000);
    const destination = record.presentation.destination;
    record.presentation.destination = (id, time = record.elapsed) => {
      const value = destination(id);
      value.position.addMeters(velocity.clone().multiplyScalar(time - 42));
      return value;
    };
    const getBodyPosition = f.demo.getBodyPosition;
    f.demo.getBodyPosition = (id) =>
      getBodyPosition(id).addScaledVector(velocity, record.elapsed - 42);
    const { station } = dockGenerated(f, 4);
    f.demo.surface.requestStationExit();
    for (let tick = 0; tick < 8; tick++) {
      f.physics.fixedUpdate(1 / 30);
      f.demo.surface.characterSystem.fixedUpdate(1 / 30, f.demo.engine.input);
    }
    const playerLocal = stationLocal(f, f.player, station);
    const shipLocal = stationLocal(f, f.ship, station);
    for (let tick = 0; tick < 90; tick++) {
      record.elapsed += 1 / 30;
      f.demo.stationVisuals.updateColliders();
      f.physics.fixedUpdate(1 / 30);
      f.demo.stationDocking.fixedUpdate(1 / 30, f.demo.engine.input);
      f.demo.surface.characterSystem.fixedUpdate(1 / 30, {
        getAction: (action) => ({
          value: action === 'forward' && tick >= 30 && tick < 60 ? 1 : 0,
          held: false,
          pressed: false,
        }),
      });
      if (tick % 3 === 0)
        f.demo.travel.floatingOrigin.rebaseObserver(
          f.world.getComponent(f.ship, TransformComponent).position,
        );
      assert.equal(f.demo.stationDocking.mode, 'docked');
      assert.ok(stationLocal(f, f.ship, station).distanceTo(shipLocal) < 0.01);
      const local = stationLocal(f, f.player, station);
      assert.ok(
        Math.abs(local.x - playerLocal.x) < 0.06,
        `tick ${tick} lateral drift ${local.x - playerLocal.x}`,
      );
      assert.ok(
        Math.abs(local.y - playerLocal.y) < 0.06,
        local.toArray().join(','),
      );
      if (tick < 30) assert.ok(local.distanceTo(playerLocal) < 0.06);
    }
    const walked = playerLocal.z - stationLocal(f, f.player, station).z;
    assert.ok(
      walked > 3.5 && walked < 4.5,
      `station-relative walking distance ${walked}`,
    );
    f.demo.surface.enter();
    assert.equal(f.controller.seat, f.ship);
  } finally {
    f.close();
  }
});

for (const attached of [false, true]) {
  for (const crouched of [false, true]) {
    test(`generated ${attached ? 'planet' : 'system'}-frame on-foot save/load restores ${crouched ? 'crouched' : 'standing'} room pose and assigned bay`, async () => {
      const source = await fixture();
      const target = await fixture();
      try {
        if (attached) {
          source.demo.planetEntity = source.world.createEntity('planet');
          source.world.addComponent(
            source.demo.planetEntity,
            new TransformComponent({
              position: source.demo.getBodyPosition(),
              rotation: planetaryRotation(source.demo.terrain.selectedBody, 42)
                .rotation,
            }),
          );
          source.demo.planetFrameBodyId = 'planet';
          source.demo.shipFrame.setParent(
            source.demo.planetEntity,
            new THREE.Vector3(),
            { initial: true },
          );
        }
        const { station, bay } = dockGenerated(source, 2);
        source.demo.surface.requestStationExit();
        const height = crouched ? 0.63 : 0.93;
        const local = new THREE.Vector3(
          8,
          station.interior.floorY + height,
          station.interior.room.position[2],
        );
        const rotation = station.group.quaternion
          .clone()
          .multiply(
            new THREE.Quaternion().setFromAxisAngle(
              new THREE.Vector3(0, 1, 0),
              0.7,
            ),
          );
        source.frames.teleport(source.player, {
          position: local
            .clone()
            .applyQuaternion(station.group.quaternion)
            .add(
              source.demo.getBodyPosition(station.bodyId).add(station.offset),
            ),
          rotation,
        });
        source.demo.surface.character.crouched = crouched;
        source.demo.surface.character.pitch = 0.35;
        const state = structuredClone(source.demo.captureSaveState().gameState);
        const dock = state.planetaryExploration.docking;
        assert.equal(dock.version, 2);
        assert.equal(dock.interiorVersion, 1);
        assert.equal(dock.stationId, station.id);
        assert.equal(dock.portId, bay.id);
        assert.ok(
          new THREE.Vector3(...dock.player.position).distanceTo(local) < 1e-5,
        );
        target.bodyPosition.addMeters(new THREE.Vector3(8000, -5000, 2000));
        await target.demo.restorePlanetaryExplorationGameState(state);
        const restored = target.demo.stationDocking.reservedStation;
        assert.equal(target.controller.target, target.player);
        assert.equal(target.seat.occupant, null);
        assert.equal(target.demo.surface.stationOnFoot, true);
        assert.equal(target.demo.stationDocking.reservedPortId, bay.id);
        assert.equal(
          restored.portReservations.owner(bay.id),
          String(target.ship),
        );
        assert.equal(target.demo.surface.character.crouched, crouched);
        assert.equal(target.demo.surface.character.pitch, 0.35);
        assert.ok(
          stationLocal(target, target.player, restored).distanceTo(local) <
          1e-5,
        );
        assert.ok(
          target.world
            .getComponent(target.player, TransformComponent)
            .rotation.angleTo(rotation) < 1e-6,
        );
        for (let tick = 0; tick < 30; tick++) {
          target.physics.fixedUpdate(1 / 60);
          target.demo.surface.characterSystem.fixedUpdate(1 / 60, {
            getAction: () => ({ value: 0, held: crouched, pressed: false }),
          });
        }
        assert.equal(target.demo.surface.character.grounded, true);
        assert.ok(
          stationLocal(target, target.player, restored).distanceTo(local) <
          0.06,
        );
      } finally {
        source.close();
        target.close();
      }
    });
  }
}

test('generated console proximity and active job survive an on-foot docked save and load', async () => {
  const source = await fixture();
  const target = await fixture();
  try {
    const { station } = dockGenerated(source, 2);
    source.demo.surface.requestStationExit();
    const [x, , z] = stationConsolePosition(station.interior);
    const local = new THREE.Vector3(x - 1.5, station.interior.floorY + 0.93, z);
    source.frames.teleport(source.player, {
      position: local.clone().applyQuaternion(station.group.quaternion)
        .add(source.demo.getBodyPosition(station.bodyId).add(station.offset)),
      rotation: station.group.quaternion,
    });
    const starter = source.demo.stationStorage.forStation(source.demo.starterStation.id);
    starter.add('iron', 7);
    source.demo.stationStorage.forStation(station.id).add('iron', 100);
    assert.equal(source.demo.surface.canUseStationStorage(), true);
    assert.equal(
      source.demo.facilitiesForStation(station.id)[0].start('industrial_refined_metal').success,
      true,
    );
    assert.equal(
      source.demo.stationMarket.trade(station.id, source.demo.shipCargo, 'iron', 1, 'buy').success,
      true,
    );
    source.demo.generatedStationFacilities.fixedUpdate(20);
    const state = structuredClone(source.demo.captureSaveState().gameState);
    await target.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(target.demo.surface.canUseStationStorage(), true);
    assert.equal(target.demo.facilitiesForStation(station.id)[0].remainingSeconds, 40);
    assert.equal(target.demo.stationMarket.quote(station.id, 'iron').stock, 99);
    assert.equal(target.demo.stationStorage.forStation(target.demo.starterStation.id).slots[0].quantity, 7);
    target.demo.generatedStationFacilities.fixedUpdate(40);
    assert.equal(target.demo.stationStorage.forStation(station.id).slots.filter((slot) => slot?.resource === 'refined_metal').reduce((total, slot) => total + slot.quantity, 0), 50);
  } finally {
    source.close();
    target.close();
  }
});

for (const layoutVersion of [4, 5]) {
  test(`generated corridor on-foot save/load preserves the local walking pose in layout ${layoutVersion}`, async () => {
    const source = await fixture(layoutVersion);
    const target = await fixture(layoutVersion);
    const mismatched = await fixture(layoutVersion === 4 ? 5 : 4);
    try {
      const { station, bay } = dockGenerated(source, 2);
      source.demo.surface.requestStationExit();
      const local = new THREE.Vector3(0, station.interior.floorY + 0.93, -160);
      source.frames.teleport(source.player, {
        position: local
          .clone()
          .applyQuaternion(station.group.quaternion)
          .add(source.demo.getBodyPosition(station.bodyId).add(station.offset)),
        rotation: station.group.quaternion,
      });
      const state = structuredClone(source.demo.captureSaveState().gameState);
      assert.equal(state.stationLayoutVersion, layoutVersion);
      assert.equal(
        state.planetaryExploration.docking.interiorVersion,
        layoutVersion === 4 ? 1 : 2,
      );
      await assert.rejects(
        mismatched.demo.restorePlanetaryExplorationGameState(
          structuredClone(state),
        ),
      );
      target.bodyPosition.addMeters(new THREE.Vector3(8000, -5000, 2000));
      await target.demo.restorePlanetaryExplorationGameState(state);
      const restored = target.demo.stationDocking.reservedStation;
      assert.equal(target.demo.stationDocking.reservedPortId, bay.id);
      assert.equal(target.demo.surface.stationOnFoot, true);
      assert.ok(
        stationLocal(target, target.player, restored).distanceTo(local) < 1e-5,
      );
      for (let tick = 0; tick < 30; tick++) {
        target.physics.fixedUpdate(1 / 60);
        target.demo.surface.characterSystem.fixedUpdate(1 / 60, {
          getAction: () => ({ value: 0, held: false, pressed: false }),
        });
      }
      assert.equal(target.demo.surface.character.grounded, true);
      assert.ok(
        stationLocal(target, target.player, restored).distanceTo(local) < 0.06,
      );
    } finally {
      source.close();
      target.close();
      mismatched.close();
    }
  });
}

test('generated on-foot loads reject unsupported interiors and unsupported or obstructed poses', async () => {
  const source = await fixture();
  try {
    const { bay } = dockGenerated(source, 1);
    source.demo.surface.requestStationExit();
    const state = source.demo.captureSaveState().gameState;
    for (const position of [
      [10000, 201, 0],
      [18, 230, 0],
      [bay.position[0], 204.5, bay.position[2]],
    ]) {
      const target = await fixture();
      try {
        const invalid = structuredClone(state);
        invalid.planetaryExploration.docking.player.position = position;
        await assert.rejects(
          target.demo.restorePlanetaryExplorationGameState(invalid),
          /outside the station interior|obstructed inside the station/i,
        );
        assert.equal(target.controller.seat, target.ship);
      } finally {
        target.close();
      }
    }
    const invalid = structuredClone(state);
    invalid.planetaryExploration.docking.interiorVersion = 999;
    assert.throws(
      () => validatePlanetaryExplorationSave(invalid.planetaryExploration),
      /Invalid station docking save/,
    );
  } finally {
    source.close();
  }
});

for (const exterior of [null, authoredShip(), enlargedExterior])
test(`${exterior === enlargedExterior ? 'Enlarged Phantom Shard' : exterior ? 'Phantom Shard' : 'Built-in ship'}: starter station still captures and undocks using its existing port`, async () => {
  const f = await fixture(4, '2', exterior);
  try {
    const station = f.demo.starterStation;
    assert.equal(stationDockingClearanceIssue(station, f.demo.stationDocking.getPorts(station)[0],
      new THREE.Vector3(12, 6, 12), {
        dockHeight: 6.1, approachStart: new THREE.Vector3(0, 500, 0),
      }), null, 'the entire AI reservation envelope must clear the real holding-to-pad path');
    let warning = '';
    f.demo.landing.notify = (value) => { warning = value; };
    const entry = station.dockingOffset.clone().add(
      new THREE.Vector3(0, station.dockingGateHeight + 80, 0),
    );
    f.frames.teleport(f.ship, {
      position: f.demo.getBodyPosition()
        .add(station.getOffsetAt(42)).add(entry),
      rotation: new THREE.Quaternion(),
    });
    f.demo.travel.floatingOrigin.rebaseObserver(
      f.world.getComponent(f.ship, TransformComponent).position,
    );
    f.demo.dynamics.frameDrift.copy(f.demo.orbitalVelocity);
    station.updateColliders();
    f.physics.fixedUpdate(1 / 60);
    f.demo.stationDocking.fixedUpdate(1 / 60);
    assert.equal(f.demo.stationDocking.mode, 'braking');
    const record = f.demo.travel.currentPresentation;
    f.demo.travel.currentPresentation = null;
    station.update();
    f.demo.travel.currentPresentation = record;
    assert.equal(guideColor(station, station.primaryPortId), 0xff3d3d);
    for (let tick = 0; tick < 2000 && f.demo.stationDocking.mode !== 'docked'; tick++) {
      station.updateColliders();
      f.physics.fixedUpdate(1 / 60);
      f.demo.stationDocking.fixedUpdate(1 / 60);
      if (!f.demo.stationDocking.busy) break;
    }
    assert.equal(f.demo.stationDocking.mode, 'docked', warning);
    assert.equal(f.demo.stationDocking.reservedStation, station);
    f.demo.stationDocking.fixedUpdate(1 / 60, {
      getAction: (action) => ({ pressed: action === 'takeoff' }),
    });
    for (let tick = 0; tick < 2000 && f.demo.stationDocking.busy; tick++) {
      station.updateColliders();
      f.physics.fixedUpdate(1 / 60);
      f.demo.stationDocking.fixedUpdate(1 / 60);
    }
    assert.equal(f.demo.stationDocking.mode, 'idle');
    assert.equal(f.flight.motionLocked, false);
    f.demo.travel.currentPresentation = null;
    station.update();
    f.demo.travel.currentPresentation = record;
    assert.equal(guideColor(station, station.primaryPortId), 0x55aaff);
  } finally {
    f.close();
  }
});

test('legacy starter hangar guides follow reservations in every layout version', async () => {
  for (const version of [1, 2, 3, 4]) {
    const f = await fixture(version);
    try {
      const station = f.demo.starterStation;
      const bayId = station.primaryPortId;
      assert.equal(station.hangarGuides.bays.length, 1);
      assert.equal(guideColor(station, bayId), 0x55aaff);
      assert.equal(station.portReservations.reserve(bayId, 'trader', [12, 5, 20]), true);
      const record = f.demo.travel.currentPresentation;
      f.demo.travel.currentPresentation = null;
      station.update();
      assert.equal(guideColor(station, bayId), 0xff3d3d);
      assert.equal(station.portReservations.release(bayId, 'trader'), true);
      station.update();
      assert.equal(guideColor(station, bayId), 0x55aaff);
      f.demo.travel.currentPresentation = record;
    } finally {
      f.close();
    }
  }
});

test('route service shares generated bays with player docking and survives visual reload and save/load', async () => {
  const source = await fixture();
  const target = await fixture();
  const enableRoute = (f) => {
    f.demo.travel.universe.stations.push({
      id: f.demo.starterStation.id, systemId: 'system', bodyId: 'planet',
    });
    f.demo.travel.universe.settledSystemIds = ['system'];
    f.demo.travel.universe.query.calculateInterstellarDistance =
      (from, to) => from === to ? 0 : 5;
    f.demo.stationTradeRoute = f.demo.createStationTradeRoute(f.demo.stationMarket);
    f.demo.populationTradeFleet = buildExpandedPopulationFleet({
      universe: f.demo.travel.universe,
      market: f.demo.stationMarket,
      getReservations: (id) => f.demo.getStationPortReservations(id),
      reservedLegacyCounts: f.demo.populationReservedLegacyCounts(),
    });
  };
  try {
    enableRoute(source);
    enableRoute(target);
    const trader = source.demo.stationTradeRoute;
    trader.fixedUpdate(30);
    trader.fixedUpdate(25);
    const station = source.demo.stationVisuals.visuals[0];
    const bayId = trader.bayId;
    assert.strictEqual(station.portReservations, trader.getReservations(station.id));
    updateGuides(source);
    assert.equal(guideColor(station, bayId), 0xff3d3d);
    assert.throws(
      () => source.demo.stationDocking.restoreDocked(new THREE.Vector3(), station, bayId),
      /unavailable/,
    );
    source.demo.stationVisuals.clear();
    source.demo.stationVisuals.setActiveSystem('system', source.demo.travel.currentPresentation.solarSystem);
    assert.equal(source.demo.stationVisuals.visuals[0].portReservations.owner(bayId), trader.id);
    assert.equal(guideColor(source.demo.stationVisuals.visuals[0], bayId), 0xff3d3d);
    const playerBay = dockGenerated(source, 1).bay.id;
    const saved = structuredClone(source.demo.captureSaveState().gameState);
    await target.demo.restorePlanetaryExplorationGameState(saved);
    const restored = target.demo.stationTradeRoute;
    assert.deepEqual(restored.serialize(), trader.serialize());
    assert.equal(target.demo.stationVisuals.visuals[0].portReservations.owner(bayId), restored.id);
    assert.equal(target.demo.stationDocking.mode, 'docked');
    assert.equal(target.demo.stationDocking.reservedPortId, playerBay);
    assert.equal(target.demo.stationVisuals.visuals[0].portReservations.owner(playerBay), String(target.ship));
    updateGuides(target);
    assert.equal(guideColor(target.demo.stationVisuals.visuals[0], bayId), 0xff3d3d);
    assert.equal(guideColor(target.demo.stationVisuals.visuals[0], playerBay), 0xff3d3d);
    trader.fixedUpdate(trader.serviceRemaining);
    restored.fixedUpdate(restored.serviceRemaining);
    assert.deepEqual(restored.serialize(), trader.serialize());
    assert.deepEqual(target.demo.stationMarket.serialize(), source.demo.stationMarket.serialize());
  } finally {
    source.close();
    target.close();
  }
});

for (const exterior of [null, authoredShip(), enlargedExterior])
test(`${exterior === enlargedExterior ? 'Enlarged Phantom Shard' : exterior ? 'Phantom Shard' : 'Built-in ship'}: each generated bay has collision clearance and supports docking and release`, async () => {
  const f = await fixture(exterior === enlargedExterior ? 5 : 4, '2', exterior);
  try {
    const station = f.demo.stationVisuals.visuals[0];
    const docking = f.demo.stationDocking;
    const collision = f.world.getComponent(f.ship, VehicleCollisionComponent);
    let warning = '';
    f.demo.landing.notify = (value) => { warning = value; };
    for (const bay of station.bays) {
      assert.equal(stationDockingClearanceIssue(station, bay, new THREE.Vector3(10, 6, 12)), null);
      assert.equal(stationDockingClearanceIssue(station, bay, new THREE.Vector3(12, 6, 12), {
        dockHeight: 6.1, approachStart: new THREE.Vector3(0, 500, 0),
      }), null, 'the entire AI reservation envelope must clear the real holding-to-pad path');
      const rotation = station.group.quaternion;
      const centre = () => f.demo.getBodyPosition(station.bodyId).add(station.offset);
      const at = (local) => local.clone().applyQuaternion(rotation).add(centre());
      const pad = new THREE.Vector3(...bay.position);
      const entry = pad.clone().add(new THREE.Vector3(0, bay.gateHeight + 80, 0));
      f.frames.teleport(f.ship, { position: at(entry), rotation });
      f.demo.travel.floatingOrigin.rebaseObserver(
        f.world.getComponent(f.ship, TransformComponent).position,
      );
      f.demo.stationVisuals.updateColliders();
      f.physics.fixedUpdate(1 / 60);
      assert.equal(station.colliderEntities.size, station.solidParts.length);
      assert.equal(f.physics.boxClear(
        f.ship, at(new THREE.Vector3(0, 0, 0)), rotation, collision.halfExtents,
      ), false, 'station core must obstruct flight');
      const dock = pad.clone().add(new THREE.Vector3(0, collision.halfExtents.y + 2, 0));
      const sweep = f.physics.resolveBoxMovement(
        f.ship, at(entry), at(dock), rotation, collision.halfExtents, 2,
      );
      assert.equal(sweep.collided, false, `approach to ${bay.id}`);
      docking.mustClear = false;
      docking.fixedUpdate(1 / 60);
      assert.equal(docking.mode, 'braking', bay.id);
      assert.equal(docking.reservedPortId, bay.id);
      assert.equal(station.portReservations.owner(bay.id), String(f.ship));
      updateGuides(f);
      assert.equal(guideColor(station, bay.id), 0xff3d3d);
      for (let tick = 0; tick < 2000 && docking.mode !== 'docked'; tick++) {
        docking.fixedUpdate(1 / 60);
        if (!docking.busy) break;
      }
      assert.equal(docking.mode, 'docked', warning);
      docking.fixedUpdate(1 / 60, {
        getAction: (action) => ({ pressed: action === 'takeoff' }),
      });

      assert.equal(station.portReservations.owner(bay.id), String(f.ship));
      for (let tick = 0; tick < 2000 && docking.busy; tick++) {
        docking.fixedUpdate(1 / 60);
      }
      assert.equal(docking.mode, 'idle', warning);
      assert.equal(station.portReservations.owner(bay.id), null);
      updateGuides(f);
      assert.equal(guideColor(station, bay.id), 0x55aaff);
    }
  } finally {
    f.close();
  }
});

test('Enlarged Phantom Shard: compact station exit and boarding remain clear of the full ship bounds', async () => {
  const f = await fixture(5, '2', enlargedExterior);
  try {
    const { station, bay } = dockGenerated(f, 2);
    const collision = f.world.getComponent(f.ship, VehicleCollisionComponent);
    assert.equal(stationDockingClearanceIssue(station, bay, new THREE.Vector3(10, 6, 12)), null);
    f.demo.surface.requestStationExit();
    assert.equal(f.controller.seat, null);
    assert.equal(f.demo.surface.stationOnFoot, true);
    const playerLocal = stationLocal(f, f.player, station);
    assert.ok(Math.abs(playerLocal.x - bay.position[0]) > collision.halfExtents.x + 0.3);
    f.demo.surface.enter();
    assert.equal(f.controller.seat, f.ship);
  } finally { f.close(); }
});

test('larger ship docking rejects undersized ports and solid shafts even without streamed colliders', async () => {
  const f = await fixture(5, '2', enlargedExterior);
  try {
    const station = f.demo.stationVisuals.visuals[0];
    const bay = station.bays[0];
    const halfExtents = f.world.getComponent(f.ship, VehicleCollisionComponent).halfExtents;
    const capacity = station.portReservations.ports.get(bay.id).maxSize;
    station.portReservations.ports.get(bay.id).maxSize = [10, 5, 10];
    assert.match(stationDockingClearanceIssue(station, bay, halfExtents), /SIZE LIMIT/);
    assert.equal(station.portReservations.reserve(bay.id, 'ai', [24, 12, 24]), false);
    station.portReservations.ports.get(bay.id).maxSize = capacity;
    const obstacle = {
      position: new THREE.Vector3(...bay.position).add(new THREE.Vector3(0, 35, 0)),
      halfExtents: new THREE.Vector3(40, 1, 40),
    };
    station.solidParts.push(obstacle);
    assert.match(stationDockingClearanceIssue(station, bay, halfExtents), /SHAFT BLOCKED/);
    assert.equal(stationShipMovementIsClear(station,
      obstacle.position.clone().add(new THREE.Vector3(0, 10, 0)),
      obstacle.position.clone().sub(new THREE.Vector3(0, 10, 0)), halfExtents), false);
    const relative = new THREE.Vector3(...bay.position)
      .add(new THREE.Vector3(0, halfExtents.y + 2, 0))
      .applyQuaternion(station.group.quaternion);
    assert.throws(() => f.demo.stationDocking.restoreDocked(relative, station, bay.id), /unsafe.*SHAFT BLOCKED/);
    assert.equal(station.portReservations.owner(bay.id), null);
  } finally { f.close(); }
});

for (const exterior of [null, authoredShip(), enlargedExterior])
test(`${exterior === enlargedExterior ? 'Enlarged Phantom Shard' : exterior ? 'Phantom Shard' : 'Built-in ship'}: secondary bay save reloads the same reservation`, async () => {
  const source = await fixture(4, '2', exterior);
  const target = await fixture(4, '2', exterior);
  try {
    const station = source.demo.stationVisuals.visuals[0];
    const bay = station.bays[2];
    const relative = new THREE.Vector3(...bay.position)
      .add(new THREE.Vector3(0, source.world.getComponent(source.ship, VehicleCollisionComponent).halfExtents.y + 2, 0))
      .applyQuaternion(station.group.quaternion);
    source.frames.teleport(source.ship, {
      position: source.demo.getBodyPosition(station.bodyId).add(station.offset).add(relative),
      rotation: station.group.quaternion,
    });
    source.demo.stationDocking.restoreDocked(relative, station, bay.id);
    const state = source.demo.captureSaveState().gameState;
    assert.deepEqual(state.playerShip.design, source.demo.travel.flight.shipDesign);
    assert.equal(state.planetaryExploration.docking.portId, bay.id);
    await target.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(target.demo.stationDocking.reservedPortId, bay.id);
    assert.equal(target.demo.stationDocking.reservedStation.portReservations.owner(bay.id), String(target.ship));
  } finally {
    source.close();
    target.close();
  }
});

test('a legacy single-bay generated station save restores the primary port', async () => {
  const source = await fixture();
  const target = await fixture();
  try {
    const station = source.demo.stationVisuals.visuals[0];
    const relative = station.dockingOffset.clone()
      .add(new THREE.Vector3(0, 4.5, 0))
      .applyQuaternion(station.group.quaternion);
    source.frames.teleport(source.ship, {
      position: source.demo.getBodyPosition(station.bodyId).add(station.offset).add(relative),
      rotation: station.group.quaternion,
    });
    source.demo.stationDocking.restoreDocked(relative, station);
    const state = source.demo.captureSaveState().gameState;
    const dock = state.planetaryExploration.docking;
    // The original dock format stored station offsets in system axes.
    dock.version = 1;
    delete dock.interiorVersion;
    dock.ship.position = relative.toArray();
    dock.ship.rotation = station.group.quaternion.toArray();
    dock.player.position = new THREE.Vector3(...dock.player.position)
      .applyQuaternion(station.group.quaternion).toArray();
    dock.player.rotation = station.group.quaternion.clone()
      .multiply(new THREE.Quaternion(...dock.player.rotation)).toArray();
    assert.equal(dock.version, 1);
    assert.equal(dock.portId, `${station.id}/port/primary`);
    await target.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(target.demo.stationDocking.reservedPortId, dock.portId);
    assert.equal(target.demo.stationDocking.reservedStation.portReservations.owner(dock.portId), String(target.ship));
  } finally {
    source.close();
    target.close();
  }
});

test('generated colliders follow station motion and are removed out of range', async () => {
  const f = await fixture();
  try {
    const station = f.demo.stationVisuals.visuals[0];
    const centre = () => f.demo.getBodyPosition(station.bodyId).add(station.offset);
    f.frames.teleport(f.ship, {
      position: centre().add(new THREE.Vector3(0, 1000, 0)),
      rotation: new THREE.Quaternion(),
    });
    f.demo.travel.floatingOrigin.rebaseObserver(
      f.world.getComponent(f.ship, TransformComponent).position,
    );
    f.demo.stationVisuals.updateColliders();
    f.physics.fixedUpdate(1 / 60);
    const entity = station.colliderEntities.get(0);
    assert.notEqual(entity, undefined);
    const before = f.world.getComponent(entity, TransformComponent).position.clone();
    f.bodyPosition.addMeters(new THREE.Vector3(100, 50, -20));
    f.demo.stationVisuals.updateColliders();
    f.physics.fixedUpdate(1 / 60);
    assert.ok(f.world.getComponent(entity, TransformComponent).position
      .clone().sub(before).distanceTo(new THREE.Vector3(100, 50, -20)) < 1e-5);
    f.frames.teleport(f.ship, {
      position: centre().add(new THREE.Vector3(0, 5000, 0)),
      rotation: new THREE.Quaternion(),
    });
    f.demo.stationVisuals.updateColliders();
    assert.equal(station.colliderEntities.size, 0);
    assert.equal(f.physics.colliders.has(entity), false);
  } finally {
    f.close();
  }
});

test('generated star-hosted on-foot dock saves independently of the selected terrain body', async () => {
  const source = await fixture();
  const target = await fixture();
  try {
    for (const f of [source, target]) {
      f.demo.stationVisuals.clear();
      f.demo.travel.universe.stations[0].bodyId = 'star';
      f.demo.stationVisuals.setActiveSystem(
        'system', f.demo.travel.currentPresentation.solarSystem,
      );
    }
    const { station } = dockGenerated(source);
    const relative = source.demo.stationDocking.relative.clone();
    source.demo.surface.requestStationExit();
    assert.equal(source.controller.target, source.player);
    const state = source.demo.captureSaveState().gameState;
    assert.equal(state.planetaryExploration.selectedBodyId, 'planet');
    assert.equal(state.planetaryExploration.docking.bodyId, 'star');
    await target.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(target.demo.stationDocking.reservedStation.id, station.id);
    assert.equal(target.controller.target, target.player);
    const restored = target.demo.stationDocking.reservedStation;
    assert.ok(
      target.world.getComponent(target.ship, TransformComponent).position
        .clone().sub(target.demo.getBodyPosition('star').add(restored.offset))
        .distanceTo(relative) < 1e-4,
    );
  } finally {
    source.close();
    target.close();
  }
});

for (const referenceFrame of ['system', 'planet']) {
  test(`generated dock ${referenceFrame} save restores its stable port and leaves starter services isolated`, async () => {
    const source = await fixture();
    const target = await fixture();
    try {
      const station = source.demo.stationVisuals.visuals[0];
      const relative = station.dockingOffset.clone().add(
        new THREE.Vector3(0, 4.5, 0),
      ).applyQuaternion(station.group.quaternion);
      if (referenceFrame === 'planet') {
        source.demo.planetEntity = source.world.createEntity('planet');
        source.world.addComponent(source.demo.planetEntity, new TransformComponent({
          position: source.demo.getBodyPosition(),
          rotation: planetaryRotation(source.demo.terrain.selectedBody, 42).rotation,
        }));
        source.demo.planetFrameBodyId = 'planet';
        source.demo.shipFrame.setParent(source.demo.planetEntity, new THREE.Vector3(), { initial: true });
      }
      source.frames.teleport(source.ship, {
        position: source.demo.getBodyPosition().add(station.offset).add(relative),
        rotation: station.group.quaternion,
      });
      source.demo.stationDocking.restoreDocked(relative, station);
      source.demo.shipFrame.commit();
      source.demo.stationStorage.forStation(source.demo.starterStation.id).add('iron', 10);
      const state = source.demo.captureSaveState().gameState;
      assert.equal(state.planetaryExploration.docking.stationId, station.id);
      assert.equal(state.planetaryExploration.docking.portId, station.primaryPortId);
      target.bodyPosition.addMeters(new THREE.Vector3(4000, 2000, -8000));
      await target.demo.restorePlanetaryExplorationGameState(state);
      const restored = target.demo.stationDocking.reservedStation;
      assert.equal(restored.id, station.id);
      assert.equal(restored.portReservations.owner(restored.primaryPortId), String(target.ship));
      assert.ok(
        target.world.getComponent(target.ship, TransformComponent).position
          .clone().sub(target.demo.getBodyPosition().add(restored.offset))
          .distanceTo(relative) < 1e-5,
      );
      assert.deepEqual(target.demo.stationStorage.serialize(), state.stationStorage);
      assert.deepEqual(target.demo.stationMarket.serialize(), state.stationMarket);
      let message;
      target.demo.landing.notify = (value) => { message = value; };
      target.demo.surface.requestStationExit();
      assert.equal(message, 'STATION HANGAR');
      assert.equal(target.controller.seat, null);
      assert.equal(target.demo.surface.canUseStationStorage(), false);
      target.demo.surface.enter();
      assert.equal(target.controller.seat, target.ship);
    } finally {
      source.close();
      target.close();
    }
  });
}

test('generated dock loads reject unsafe or unavailable ports', async () => {
  const source = await fixture();
  const target = await fixture();
  try {
    const station = source.demo.stationVisuals.visuals[0];
    const relative = station.dockingOffset.clone().add(
      new THREE.Vector3(0, 4.5, 0),
    ).applyQuaternion(station.group.quaternion);
    source.frames.teleport(source.ship, {
      position: source.demo.getBodyPosition().add(station.offset).add(relative),
      rotation: station.group.quaternion,
    });
    source.demo.stationDocking.restoreDocked(relative, station);
    const state = source.demo.captureSaveState().gameState;
    state.planetaryExploration.docking.ship.position = [0, 0, 0];
    await assert.rejects(target.demo.restorePlanetaryExplorationGameState(state), /unsafe/i);
    state.planetaryExploration.docking.portId = 'missing';
    await assert.rejects(target.demo.restorePlanetaryExplorationGameState(state), /unavailable/i);
  } finally {
    source.close();
    target.close();
  }
});

for (const referenceFrame of ['system', 'planet']) {
  for (const onFoot of [false, true]) {
    test(`docked ${referenceFrame}-frame save/load restores ${onFoot ? 'station walker' : 'pilot'} and station economy`, async () => {
      const first = await fixture();
      const second = await fixture();
      const documents = new Map();
      const saves = new SaveManager({
        serializationRegistry: createDefaultSerializationRegistry(),
        storage: {
          list: async () => [...documents.keys()],
          read: async (id) => documents.get(id),
          write: async (id, value) => documents.set(id, structuredClone(value)),
        },
      });
      try {
        if (referenceFrame === 'planet') {
          first.demo.planetEntity = first.world.createEntity('planet');
          first.world.addComponent(
            first.demo.planetEntity,
            new TransformComponent({
              position: first.demo.getBodyPosition(),
              rotation: planetaryRotation(first.demo.terrain.selectedBody, 42)
                .rotation,
            }),
          );
          first.demo.planetFrameBodyId = 'planet';
          first.demo.frameBodyElapsed = 42;
          first.demo.shipFrame.setParent(
            first.demo.planetEntity,
            new THREE.Vector3(),
            { initial: true },
          );
        }
        first.dock();
        first.demo.shipFrame.commit();
        if (onFoot) {
          const centre = first.demo
            .getBodyPosition()
            .add(first.demo.starterStation.getOffsetAt(42));
          first.demo.surface.exitToStation(
            centre.add(
              new THREE.Vector3(
                0,
                first.demo.starterStation.dockingOffset.y + 0.63,
                190,
              ),
            ),
            new THREE.Quaternion().setFromAxisAngle(
              new THREE.Vector3(0, 1, 0),
              0.7,
            ),
          );
          first.demo.surface.character.pitch = 0.35;
          first.demo.surface.character.crouched = true;
        }
        first.demo.productionFacility.storage.add('iron', 200);
        assert.equal(
          first.demo.productionFacility.start('industrial_refined_metal')
            .success,
          true,
        );
        first.demo.productionFacility.update(17);
        first.demo.marketConsumption.fixedUpdate(13);
        first.demo.marketProduction.fixedUpdate(11);
        first.demo.marketTrader.fixedUpdate(9);
        const snapshot = first.demo.captureSaveState();
        assert.equal(snapshot.gameState.floraAppearanceVersion, '2');
        const dock = snapshot.gameState.planetaryExploration.docking;
        assert.equal(dock.onFoot, onFoot);
        assert.equal(
          validatePlanetaryExplorationSave(
            snapshot.gameState.planetaryExploration,
          ).docking,
          dock,
        );
        await saves.create('docked', snapshot);
        const loaded = (await saves.load('docked', { restore: false })).save;
        // Station-relative poses, not stale absolute coordinates, are authoritative.
        second.bodyPosition.addMeters(new THREE.Vector3(4000, 2000, -8000));
        await second.demo.restorePlanetaryExplorationGameState(
          loaded.gameState,
        );
        const { demo, world, ship, player, frames } = second;
        assert.equal(demo.stationDocking.mode, 'docked');
        assert.equal(second.flight.motionLocked, true);
        assert.equal(second.flight.speed, 0);
        assert.equal(
          demo.starterStation.portReservations.owner(dock.portId),
          String(ship),
        );
        assert.equal(demo.surface.stationOnFoot, onFoot);
        assert.equal(demo.surface.onFoot, onFoot);
        assert.equal(second.seat.occupant, onFoot ? null : player);
        assert.equal(second.controller.target, onFoot ? player : ship);
        assert.equal(
          world.getComponent(ship, ControlTargetComponent).owner,
          onFoot ? null : player,
        );
        assert.equal(
          world.getComponent(player, ControlTargetComponent).owner,
          onFoot ? player : null,
        );
        assert.equal(
          demo.engine.input.activeContext,
          onFoot ? 'demo.planetary-walk' : 'demo.flight',
        );
        assert.equal(demo.travel.flight.camera.mode, 'cockpit');
        assert.deepEqual(demo.travel.flight.camera.look, {
          yaw: 0.3,
          pitch: -0.2,
        });
        assert.deepEqual(
          demo.travel.flight.settings,
          first.demo.travel.flight.settings,
        );
        assert.equal(demo.surface.character.crouched, dock.crouched);
        assert.equal(demo.surface.character.pitch, dock.pitch);
        const checkPoses = () => {
          const centre = demo
            .getBodyPosition()
            .add(demo.starterStation.getOffsetAt(42));
          for (const [entity, pose] of [
            [ship, dock.ship],
            [player, dock.player],
          ]) {
            const transform = world.getComponent(entity, TransformComponent);
            assert.ok(
              transform.position
                .clone()
                .sub(centre)
                .distanceTo(new THREE.Vector3(...pose.position)) < 1e-5,
            );
            assert.ok(
              transform.rotation.angleTo(
                new THREE.Quaternion(...pose.rotation),
              ) < 1e-6,
            );
          }
        };
        checkPoses();
        for (const field of [
          'stationStorage',
          'stationMarket',
          'marketProduction',
          'marketConsumption',
          'marketTrader',
          'stationTradeRoute',
          'starterStationFacilities',
        ]) {
          assert.deepEqual(
            demo.captureSaveState().gameState[field],
            loaded.gameState[field],
            field,
          );
        }
        assert.strictEqual(
          demo.productionFacility.storage,
          demo.stationStorage.forStation(dock.stationId),
        );
        if (onFoot) {
          assert.equal(
            world.getComponent(player, ReferenceFrameComponent).parent,
            ship,
          );
          for (const entity of demo.starterStation.colliderEntities.values()) {
            assert.equal(
              world.getComponent(entity, ReferenceFrameComponent).parent,
              ship,
            );
          }
        }
        // Follow a moving station and an origin rebase without losing either pose.
        second.bodyPosition.addMeters(new THREE.Vector3(0.1, 0, 0));
        demo.stationDocking.fixedUpdate(1 / 60, demo.engine.input);
        frames.sync();
        checkPoses();
        demo.travel.floatingOrigin.rebaseObserver(
          world.getComponent(ship, TransformComponent).position,
        );
        checkPoses();
        if (onFoot) {
          const transform = world.getComponent(player, TransformComponent);
          const before = transform.position.clone();
          const walkingInput = {
            getAction: (action) => ({
              value: 0,
              pressed: false,
              held: action === 'crouch',
            }),
          };
          for (let tick = 0; tick < 10; tick++) {
            second.physics.fixedUpdate(1 / 60);
            demo.surface.characterSystem.fixedUpdate(1 / 60, walkingInput);
          }
          assert.ok(
            transform.position.distanceTo(before) < 0.05,
            'walker stays on the station floor',
          );
          assert.equal(demo.surface.character.grounded, true);
          assert.ok(
            transform.rotation.angleTo(
              new THREE.Quaternion(...dock.player.rotation),
            ) < 1e-6,
          );
          demo.surface.enter();
          assert.equal(second.controller.seat, ship);
        }
        demo.stationDocking.fixedUpdate(1 / 60, {
          getAction: (action) => ({ pressed: action === 'takeoff' }),
        });
        assert.equal(demo.stationDocking.mode, 'departure');
        for (let tick = 0; tick < 1200 && demo.stationDocking.busy; tick++) {
          demo.stationDocking.fixedUpdate(1 / 60, demo.engine.input);
        }
        assert.equal(demo.stationDocking.mode, 'idle');
        assert.equal(second.flight.motionLocked, false);
        assert.equal(
          demo.starterStation.portReservations.owner(dock.portId),
          null,
        );
      } finally {
        first.close();
        second.close();
        saves.dispose();
      }
    });
  }
}

test('saving stays blocked throughout docking and undocking transitions', async () => {
  const f = await fixture();
  try {
    for (const mode of ['braking', 'align', 'approach', 'departure']) {
      f.demo.stationDocking.mode = mode;
      assert.throws(
        () => f.demo.captureSaveState(),
        /wait for docking or undocking/i,
      );
    }
  } finally {
    f.close();
  }
});

test('older flight and surface snapshots without docking state still load', async () => {
  const source = await fixture();
  const target = await fixture();
  try {
    source.dock();
    const state = source.demo.captureSaveState().gameState;
    delete state.planetaryExploration.docking;
    assert.equal(
      validatePlanetaryExplorationSave(state.planetaryExploration).version,
      2,
    );
    await target.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(target.demo.stationDocking.mode, 'idle');
    assert.equal(target.flight.motionLocked, false);
    assert.equal(target.controller.seat, target.ship);
    source.demo.stationDocking.release(source.flight, null);
    source.world.getComponent(source.ship, SpaceshipStateComponent).state =
      SpaceshipStateComponent.LANDED;
    source.demo.planetEntity = source.world.createEntity('planet');
    source.world.addComponent(
      source.demo.planetEntity,
      new TransformComponent({
        position: source.demo.getBodyPosition(),
      }),
    );
    source.demo.landing.anchor = { bodyId: 'planet' };
    state.planetaryExploration = capturePlanetarySurface(source.demo);
    // Older saves also lack the newer station economy fields.
    for (const field of [
      'stationStorage',
      'stationMarket',
      'starterStationFacilities',
      'marketProduction',
      'marketConsumption',
      'marketTrader',
      'stationTradeRoute',
    ])
      delete state[field];
    let waited = false;
    target.demo.waitForRestoredSurface = async () => {
      waited = true;
    };
    await target.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(waited, true);
    assert.equal(
      target.world.getComponent(target.ship, SpaceshipStateComponent).state,
      SpaceshipStateComponent.LANDED,
    );
    assert.equal(target.controller.seat, target.ship);
    assert.equal(target.demo.stationDocking.mode, 'idle');
    assert.equal(target.demo.productionFacility.isRunning, false);
  } finally {
    source.close();
    target.close();
  }
});

test('docked loads reject mismatched ports and obstructed station player poses', async () => {
  const source = await fixture();
  const target = await fixture();
  try {
    source.dock();
    const state = source.demo.captureSaveState().gameState;
    state.planetaryExploration.docking.portId = 'missing-port';
    await assert.rejects(
      target.demo.restorePlanetaryExplorationGameState(state),
      /station or docking port is unavailable/i,
    );
    state.planetaryExploration.docking.portId =
      source.demo.starterStation.primaryPortId;
    state.planetaryExploration.docking.onFoot = true;
    state.planetaryExploration.pilot.context = 'demo.planetary-walk';
    state.planetaryExploration.docking.player.position = [0, 0, 0];
    await assert.rejects(
      target.demo.restorePlanetaryExplorationGameState(state),
      /player position is obstructed/i,
    );
    assert.equal(target.controller.seat, target.ship);
  } finally {
    source.close();
    target.close();
  }
});
