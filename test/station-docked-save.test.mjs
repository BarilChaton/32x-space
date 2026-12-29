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
import {
  PlanetaryReferenceFrame,
  planetaryRotation,
} from '../src/game/planets/planetaryReferenceFrame.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';
import { StarterStationVisual } from '../src/game/stations/starterStationVisual.js';
import { StationDockingSystem } from '../src/game/stations/stationDockingSystem.js';
import { StationVisuals } from '../src/game/stations/stationVisuals.js';

async function fixture() {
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
    renderSystem: { resetInterpolation() {} },
  };
  const demo = new PlanetaryExplorationEnvironment(engine, {});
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
  const flight = world.addComponent(ship, new SpaceshipFlightComponent());
  world.addComponent(
    ship,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.IN_FLIGHT }),
  );
  world.addComponent(
    ship,
    new VehicleCollisionComponent({
      halfExtents: new THREE.Vector3(6, 2.5, 10),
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
    new THREE.Vector3(6, 2.5, 10),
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
      shipDesign: {},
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
    astronomicalSync: { synchronize() {} },
  };
  Object.defineProperty(demo.travel.flight, 'controlledFlight', {
    get: () => (controller.target === ship ? flight : null),
  });
  demo.terrain = {
    selectedBody: body,
    bodyById: new Map([[body.id, body]]),
    descriptor,
    heightSampler: () => 0,
    selectSystem() {},
    selectBody() {},
    clearRockStream() {},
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
  demo.landing = { velocity: new THREE.Vector3(), notify() {} };
  demo.traffic = { serialize: () => ({}), restore() {} };
  demo.playerMultiTool = {
    version: 1,
    id: 'starting-tool:seed',
    seed: 'seed',
    stats: { miningRangeMetres: 8, miningSeconds: 2 },
  };
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: () => ({ style: {}, remove() {} }),
    body: { append() {} },
  };
  try {
    demo.starterStation = new StarterStationVisual(demo, {
      systemId: 'system',
      bodyId: body.id,
      seed: 'seed',
    });
  } finally {
    globalThis.document = previousDocument;
  }
  demo.stationLayoutVersion = 4;
  const generated = {
    id: 'system:station-1',
    name: 'Generated station',
    systemId: 'system',
    bodyId: body.id,
  };
  demo.travel.universe.stations = [generated];
  demo.travel.universe.query = { findByIdentifier: () => record.system };
  demo.stationVisuals = new StationVisuals(engine.scene, demo.travel.universe);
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
    pending: false,
    character: world.addComponent(player, new CharacterComponent()),
    characterSystem: world.addSystem(new CharacterSystem(physics)),
  });
  demo.surface = surface;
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

test('starter station still captures and undocks using its existing port', async () => {
  const f = await fixture();
  try {
    const station = f.demo.starterStation;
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
  } finally {
    f.close();
  }
});

test('generated star-hosted dock saves independently of the selected terrain body', async () => {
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
    const station = source.demo.stationVisuals.visuals[0];
    const relative = station.dockingOffset.clone().add(
      new THREE.Vector3(0, 4.5, 0),
    ).applyQuaternion(station.group.quaternion);
    source.frames.teleport(source.ship, {
      position: source.demo.getBodyPosition('star').add(station.offset).add(relative),
      rotation: station.group.quaternion,
    });
    source.demo.stationDocking.restoreDocked(relative, station);
    const state = source.demo.captureSaveState().gameState;
    assert.equal(state.planetaryExploration.selectedBodyId, 'planet');
    assert.equal(state.planetaryExploration.docking.bodyId, 'star');
    await target.demo.restorePlanetaryExplorationGameState(state);
    assert.equal(target.demo.stationDocking.reservedStation.id, station.id);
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
    assert.match(message, /no interior or services/i);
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
