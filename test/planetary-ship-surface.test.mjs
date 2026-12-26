import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import {
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import {
  PersistentEntityComponent,
  TransformComponent,
} from '../src/engine/ecs/components.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import { RadialGravityComponent } from '../src/engine/controllers/radialGravity.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { FlightCamera } from '../src/engine/cameras/flightCamera.js';
import { PlanetaryExplorationDemo } from '../src/demos/planetaryExplorationDemo.js';
import {
  PlanetaryFlightDynamicsSystem,
  surfaceVelocity,
} from '../src/game/planets/planetaryFlightDynamics.js';
import { PlanetaryLandingSystem } from '../src/game/planets/planetaryLandingSystem.js';
import { PlanetaryReferenceFrame } from '../src/game/planets/planetaryReferenceFrame.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';
import {
  createSphericalQuadtree,
  subdivideSphericalNode,
} from '../src/engine/streaming/sphericalQuadtree.js';
import { generateSphericalTerrainChunk } from '../src/engine/procedural/sphericalTerrain.js';
import { createPlanetTerrainDescriptor } from '../src/game/planets/planetaryTerrain.js';
import { PlanetaryTerrainColliderManager } from '../src/game/planets/planetaryTerrainColliderManager.js';
import { PlanetaryShipSurface } from '../src/demos/planetaryShipSurface.js';
import {
  capturePlanetarySurface,
  restorePlanetarySurface,
} from '../src/demos/planetaryExplorationPersistence.js';
import {
  SaveManager,
  createUniverseManifest,
} from '../src/engine/persistence/saveManager.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { planetaryRotation } from '../src/game/planets/planetaryReferenceFrame.js';

async function fixture({ regionRadiusMetres = 100, departure = false } = {}) {
  const previousDocument = globalThis.document;
  const hud = {
    textContent: '',
    hidden: false,
    setAttribute() {},
    remove() {},
  };
  globalThis.document = {
    createElement: () => hud,
    querySelector: () => ({ prepend() {} }),
    pointerLockElement: null,
  };
  const descriptor = createPlanetTerrainDescriptor({
    id: 'exit-test',
    seed: 1,
    classification: 'rocky',
    radiusKm: 10,
    surfaceGravityMS2: 9.81,
    proceduralSeeds: { terrain: 2 },
  });
  Object.assign(descriptor.profile, {
    continentalAmplitudeMetres: 0,
    regionalAmplitudeMetres: 0,
    mountainAmplitudeMetres: 0,
    localAmplitudeMetres: 0,
    surfaceBands: [],
    craters: [],
  });
  const leaves = createSphericalQuadtree(descriptor.planetId).flatMap(
    subdivideSphericalNode,
  );
  const sources = new Map();
  for (const node of leaves) {
    const chunk = await generateSphericalTerrainChunk(
      {
        ...node,
        radiusMetres: descriptor.radiusMetres,
        profile: descriptor.profile,
        resolution: 8,
        skirtDepthMetres: 0,
      },
      { yieldControl: async () => {} },
    );
    sources.set(node.id, {
      originalPositions: chunk.positions,
      originalIndices: chunk.indices,
      localOrigin: chunk.localOrigin,
      resolution: 8,
    });
  }
  const world = new World();
  const renderSystem = departure
    ? world.addSystem(new RenderSystem(new THREE.Scene()))
    : null;
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  let demo;
  let floatingOrigin;
  const orbitalVelocity = new THREE.Vector3(30_000, 0, 0);
  const bodyPosition = new SegmentedPosition([0, -10_000, 0]);
  const record = {
    elapsed: 0,
    presentation: {
      destination: () => ({
        position: bodyPosition.clone(),
        radiusMetres: descriptor.radiusMetres,
      }),
    },
  };
  if (departure) {
    world.addSystem({
      fixedUpdate(delta) {
        if (!demo) return;
        record.elapsed += delta;
        bodyPosition.addMeters(orbitalVelocity.clone().multiplyScalar(delta));
        PlanetaryExplorationDemo.prototype.updateBodyMotion.call(demo, delta);
      },
    });
  }
  const physics = world.addSystem(await PhysicsSystem.create());
  const planet = world.createEntity('planet');
  const planetTransform = world.addComponent(
    planet,
    new TransformComponent({
      position: new THREE.Vector3(0, -10_000, 0),
    }),
  );
  world.addComponent(planet, new RadialGravityComponent(descriptor));
  const player = world.createEntity('pilot');
  world.addComponent(player, new TransformComponent());
  world.addComponent(player, new PersistentEntityComponent('test:player'));
  const controller = world.addComponent(
    player,
    new PlayerControllerComponent('character'),
  );
  world.addComponent(player, new ControlTargetComponent());
  const ship = world.createEntity('ship');
  world.addComponent(ship, new PersistentEntityComponent('test:ship'));
  const shipTransform = world.addComponent(
    ship,
    new TransformComponent({
      position: new THREE.Vector3(0, 3.55, 0),
    }),
  );
  world.addComponent(
    ship,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.LANDED }),
  );
  world.addComponent(ship, new ControlTargetComponent());
  const seat = world.addComponent(
    ship,
    new PilotSeatComponent({ context: 'flight' }),
  );
  physics.createBox(ship, new THREE.Vector3(6, 2.5, 10), shipTransform);
  const input = {
    contexts: new Map([
      ['character', {}],
      ['flight', {}],
    ]),
    registerContext(name, bindings) {
      this.contexts.set(name, bindings);
    },
    unregisterContext(name) {
      this.contexts.delete(name);
    },
    activateContext(name) {
      this.activeContext = name;
    },
    deactivateContext() {
      this.activeContext = null;
    },
    getAction: () => ({ value: 0, held: false, pressed: false }),
  };
  const ownership = world.addSystem(
    new ControllerOwnership(world, input, frames),
  );
  world.initialize();
  ownership.claimCharacter(player);
  ownership.enterVehicle(player, ship);
  const manager = new PlanetaryTerrainColliderManager({
    world,
    physics,
    planetEntity: planet,
    radiusMetres: descriptor.radiusMetres,
    regionRadiusMetres,
  });
  manager.update(leaves, new THREE.Vector3(0, 10_000, 0), (id) =>
    sources.get(id),
  );
  world.fixedUpdate(1 / 60, input);
  floatingOrigin = new FloatingOriginSystem(world, {
    frames,
    physics,
    renderSystem,
  });
  const camera = new THREE.PerspectiveCamera();
  const messages = [];
  demo = {
    engine: { world, input, camera, renderSystem },
    travel: {
      flight: { player, entity: ship, ownership, frames, camera: {} },
      floatingOrigin,
      currentPresentation: record,
      simulationRate: 1,
    },
    physics,
    planetEntity: planet,
    colliders: manager,
    getDynamicsBody: () => ({
      id: descriptor.planetId,
      position: planetTransform.position.clone(),
      rotation: planetTransform.rotation.clone(),
      descriptor,
    }),
    landing: { notify: (message) => messages.push(message) },
  };
  if (departure) {
    demo.terrain = {
      selectedBody: {
        id: descriptor.planetId,
        name: 'Test Planet',
        rotationPeriodHours: 24,
      },
    };
    demo.planetFrameBodyId = descriptor.planetId;
    demo.frameBodyId = descriptor.planetId;
    demo.frameBodyPosition = bodyPosition.clone();
    demo.getBodyPosition = () =>
      bodyPosition.toVector3().sub(floatingOrigin.origin);
    demo.getDynamicsBody = () => {
      const frame = demo.planetEntity ?? planet;
      const transform = world.entities.has(frame)
        ? world.getComponent(frame, TransformComponent)
        : null;
      return {
        id: descriptor.planetId,
        name: demo.terrain.selectedBody.name,
        position: transform?.position ?? demo.getBodyPosition(),
        rotation:
          transform?.rotation ??
          planetaryRotation(demo.terrain.selectedBody, record.elapsed).rotation,
        descriptor: demo.terrain.descriptor ?? descriptor,
        gravity: world.entities.has(frame)
          ? world.getComponent(frame, RadialGravityComponent)
          : new RadialGravityComponent(descriptor),
        heightSampler: () => 0,
      };
    };
    const flight = world.addComponent(
      ship,
      new SpaceshipFlightComponent({
        maxSpeed: 20_000,
        boostSpeed: 50_000,
        acceleration: 15_000,
        deceleration: 10_000,
        braking: 30_000,
      }),
    );
    world.addComponent(
      ship,
      new VehicleCollisionComponent({
        halfExtents: new THREE.Vector3(6, 2.5, 10),
        maxSweepStep: 100,
      }),
    );
    world.addComponent(ship, new PropulsionStateComponent());
    demo.dynamics = new PlanetaryFlightDynamicsSystem({
      entity: ship,
      physics,
      getBody: demo.getDynamicsBody,
      gravityScale: 0,
    });
    demo.shipFrame = new PlanetaryReferenceFrame({
      world,
      frames,
      entity: ship,
      dynamics: demo.dynamics,
    });
    demo.shipFrame.setParent(planet, new THREE.Vector3(), { initial: true });
    world.addSystem({ fixedUpdate: () => demo.dynamics.prepareFlight() });
    demo.landing = world.addSystem(
      new PlanetaryLandingSystem({
        entity: ship,
        physics,
        getBody: demo.getDynamicsBody,
        hasCoverage: (position, margin) => manager.covers(position, margin),
        dynamics: demo.dynamics,
      }),
    );
    world.addSystem(new FlightSystem(physics));
    world.addSystem(demo.dynamics);
    world.addSystem({ fixedUpdate: () => demo.shipFrame.commit() });
    demo.travel.flight.camera = new FlightCamera(camera);
    flight.controls.brake = 1;
  }
  const surface = new PlanetaryShipSurface(demo);
  demo.surface = surface;
  return {
    world,
    frames,
    physics,
    planet,
    planetTransform,
    player,
    ship,
    shipTransform,
    controller,
    seat,
    input,
    manager,
    leaves,
    sources,
    demo,
    surface,
    camera,
    messages,
    renderSystem,
    orbitalVelocity,
    close() {
      surface.dispose();
      floatingOrigin.dispose();
      manager.dispose();
      world.dispose();
      globalThis.document = previousDocument;
    },
  };
}

function configureFlightPersistence(f, time = 42) {
  const { demo, world, ship, frames, planetTransform } = f;
  Object.setPrototypeOf(demo, PlanetaryExplorationDemo.prototype);
  const flightDemo = demo.travel.flight;
  const flight = world.getComponent(ship, SpaceshipFlightComponent);
  const input = demo.engine.input;
  const systemId = 'test-system';
  const bodyId = demo.terrain.selectedBody.id;
  const manifest = createUniverseManifest({
    universeId: 'test',
    masterSeed: 'seed',
    generatorVersions: {},
    configuration: {},
  });
  flightDemo.settings = {
    mouseMode: 'virtual',
    mouseSteeringSensitivity: 0.003,
    mouseLookSensitivity: 0.004,
    invertMouseY: true,
  };
  flightDemo.camera = {
    mode: 'cockpit',
    look: { yaw: 0.3, pitch: -0.2 },
    initialized: true,
  };
  flightDemo.seat = world.getComponent(ship, PilotSeatComponent);
  flightDemo.seat.context = 'demo.flight';
  input.contexts.set('demo.flight', {});
  input.activeContext = 'demo.flight';
  input.activeDevice = 'keyboard/mouse';
  input.gamepads = { pads: new Map() };
  world.getComponent(ship, SpaceshipStateComponent).state =
    SpaceshipStateComponent.IN_FLIGHT;
  flight.speed = 73;
  flight.controls.thrust = 0.7;
  demo.dynamics.gravityVelocity.set(1, 2, -3);
  demo.dynamics.frameDrift.set(-4, 5, 6);
  demo.frameVelocity = new THREE.Vector3(30, -12, 5);
  demo.orbitalVelocity = new THREE.Vector3(28, -10, 3);
  planetTransform.rotation.copy(
    planetaryRotation(demo.terrain.selectedBody, time).rotation,
  );
  frames.sync();
  demo.travel.navigation = { currentSystemId: systemId };
  demo.travel.universe = { manifest };
  demo.travel.jump = { pending: false };
  demo.travel.saveGameState = (existing) => ({
    ...existing,
    navigation: { universeId: 'test', currentSystemId: systemId },
    travel: { solarTimeSeconds: time },
  });
  demo.travel.restoreGameState = async (gameState) => {
    demo.travel.navigation.currentSystemId =
      gameState.navigation.currentSystemId;
    demo.travel.currentPresentation.elapsed = gameState.travel.solarTimeSeconds;
    return true;
  };
  demo.travel.applyArrival = (entity, arrival) => {
    frames.teleport(entity, {
      position: arrival.position.clone().sub(demo.travel.floatingOrigin.origin),
      rotation: arrival.rotation,
    });
    world
      .getComponent(entity, AstronomicalPositionComponent)
      .position.copy(arrival.astronomicalPosition);
  };
  demo.travel.astronomicalSync = {
    synchronize(position) {
      world
        .getComponent(ship, AstronomicalPositionComponent)
        .position.copy(position);
    },
  };
  demo.travel.flight.settings = flightDemo.settings;
  demo.terrain.descriptor = f.demo.getDynamicsBody().descriptor;
  demo.terrain.heightSampler = () => 0;
  demo.terrain.bodyById = new Map([[bodyId, demo.terrain.selectedBody]]);
  demo.terrain.selectSystem = () => {};
  demo.terrain.selectBody = (id) => {
    demo.terrain.selectedBody = demo.terrain.bodyById.get(id);
    demo.terrain.descriptor = f.demo.getDynamicsBody().descriptor;
  };
  demo.engine.coordinates = { segmentSize: 1_000_000 };
  world.addComponent(
    ship,
    new AstronomicalPositionComponent(
      new SegmentedPosition([0, 0, 0], { segmentSize: 1_000_000 }),
      'stellar',
    ),
  );
  demo.frameBodyElapsed = time;
  const position = planetTransform.position
    .clone()
    .add(new THREE.Vector3(0, 90_000, 0));
  frames.teleport(ship, { position });
  demo.shipFrame.commit();
  return { flight, manifest };
}

for (const onFoot of [false, true]) {
  test(`surface save/load restores ${onFoot ? 'on-foot pilot' : 'landed pilot'} and permits takeoff`, async () => {
    const first = await fixture({ departure: true });
    const manifest = createUniverseManifest({
      universeId: 'test',
      masterSeed: 'seed',
      generatorVersions: {},
      configuration: {},
    });
    const documents = new Map();
    const manager = new SaveManager({
      serializationRegistry: createDefaultSerializationRegistry(),
      storage: {
        list: async () => [...documents.keys()],
        read: async (id) => documents.get(id),
        write: async (id, value) => documents.set(id, structuredClone(value)),
      },
    });
    try {
      first.demo.landing.anchor = {
        bodyId: 'exit-test',
        localPosition: new THREE.Vector3(0, 10003.55, 0),
        rotation: new THREE.Quaternion(),
        up: new THREE.Vector3(0, 1, 0),
      };
      if (onFoot) {
        await first.surface.requestExit();
        assert.equal(first.surface.onFoot, true);
        first.surface.character.pitch = 0.3;
        const distance = 60;
        first.frames.teleport(first.player, {
          position: new THREE.Vector3(
            distance,
            Math.sqrt(10000.9 ** 2 - distance ** 2) - 10000,
            0,
          ),
        });
      }
      first.demo.travel.flight.camera.mode = 'cockpit';
      const saved = capturePlanetarySurface(first.demo);
      first.demo.travel.universe = { manifest };
      first.demo.travel.jump = { pending: false };
      first.demo.frameBodyElapsed = 42;
      first.demo.travel.saveGameState = (existing) => ({
        ...existing,
        travel: { solarTimeSeconds: 43 },
      });
      await manager.create(
        'planetary-1',
        PlanetaryExplorationDemo.prototype.captureSaveState.call(first.demo),
      );
      const loaded = (await manager.load('planetary-1', { restore: false }))
        .save;
      assert.equal(loaded.gameState.travel.solarTimeSeconds, 42);
      assert.deepEqual(loaded.world.entities, []);
      first.close();
      const second = await fixture({ departure: true });
      try {
        second.planetTransform.rotation.setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          0.4,
        );
        second.frames.sync();
        restorePlanetarySurface(
          second.demo,
          loaded.gameState.planetaryExploration,
        );
        const body = second.demo.getDynamicsBody();
        for (const [entity, pose] of [
          [second.ship, saved.ship],
          [second.player, saved.player],
        ]) {
          const transform = second.world.getComponent(
            entity,
            TransformComponent,
          );
          const local = transform.position
            .clone()
            .sub(body.position)
            .applyQuaternion(body.rotation.clone().invert());
          assert.ok(
            local.distanceTo(new THREE.Vector3(...pose.position)) < 1e-6,
          );
          const rotation = body.rotation
            .clone()
            .invert()
            .multiply(transform.rotation);
          assert.ok(
            rotation.angleTo(new THREE.Quaternion(...pose.rotation)) < 1e-6,
          );
        }
        assert.equal(second.surface.onFoot, onFoot);
        assert.equal(
          second.input.activeContext,
          onFoot ? 'demo.planetary-walk' : 'flight',
        );
        assert.equal(second.seat.occupant, onFoot ? null : second.player);
        assert.equal(second.demo.travel.flight.camera.mode, 'cockpit');
        if (onFoot) {
          assert.equal(second.surface.character.pitch, 0.3);
          assert.ok(
            second.world
              .getComponent(second.player, TransformComponent)
              .position.distanceTo(second.shipTransform.position) > 50,
          );
          second.frames.teleport(second.player, {
            position: second.shipTransform.position
              .clone()
              .add(new THREE.Vector3(10, 0, 0)),
          });
          second.surface.enter();
          assert.equal(second.controller.seat, second.ship);
        }
        second.world.fixedUpdate(1 / 60, {
          getAction: (name) => ({
            value: 0,
            held: false,
            pressed: name === 'takeoff',
          }),
        });
        assert.equal(
          second.world.getComponent(second.ship, SpaceshipStateComponent).state,
          SpaceshipStateComponent.TAKING_OFF,
        );
      } finally {
        second.close();
      }
    } finally {
      if (!first.world.isDisposed) first.close();
      manager.dispose();
    }
  });
}

for (const referenceFrame of ['planet', 'system']) {
  test(`flight save/load restores ${referenceFrame} pose, velocity, pilot, camera and input`, async () => {
    const first = await fixture({ departure: true });
    const second = await fixture({ departure: true });
    const { flight } = configureFlightPersistence(first);
    configureFlightPersistence(second);
    const manager = new SaveManager({
      serializationRegistry: createDefaultSerializationRegistry(),
      storage: {
        documents: new Map(),
        async list() {
          return [...this.documents.keys()];
        },
        async read(id) {
          if (!this.documents.has(id)) throw new Error(`Missing save: ${id}`);
          return this.documents.get(id);
        },
        async write(id, value) {
          this.documents.set(id, structuredClone(value));
        },
      },
    });
    try {
      if (referenceFrame === 'system') {
        first.demo.shipFrame.setParent(null, first.demo.frameVelocity);
      }
      const transform = first.world.getComponent(
        first.ship,
        TransformComponent,
      );
      const position =
        referenceFrame === 'system'
          ? transform.position
              .clone()
              .add(first.demo.travel.floatingOrigin.origin)
          : transform.position
              .clone()
              .sub(first.planetTransform.position)
              .applyQuaternion(first.planetTransform.rotation.clone().invert());
      if (referenceFrame === 'system') {
        first.world
          .getComponent(first.ship, AstronomicalPositionComponent)
          .position.copy(
            new SegmentedPosition(position, { segmentSize: 1_000_000 }),
          );
      }
      const expectedVelocity = surfaceVelocity(
        transform,
        flight,
        first.demo.dynamics.gravityVelocity,
        first.demo.dynamics.frameDrift,
      ).add(
        referenceFrame === 'planet'
          ? first.demo.frameVelocity
          : new THREE.Vector3(),
      );
      const snapshot = first.demo.captureSaveState();
      const savedFlight = snapshot.gameState.planetaryExploration;
      await manager.create('planetary-flight', snapshot);
      const loaded = (
        await manager.load('planetary-flight', { restore: false })
      ).save;
      first.close();
      await second.demo.restorePlanetaryExplorationGameState(loaded.gameState);

      const restoredTransform = second.world.getComponent(
        second.ship,
        TransformComponent,
      );
      const restoredFlight = second.world.getComponent(
        second.ship,
        SpaceshipFlightComponent,
      );
      if (referenceFrame === 'planet') {
        const restoredPlanetTransform = second.world.getComponent(
          second.demo.planetEntity,
          TransformComponent,
        );
        const local = restoredTransform.position
          .clone()
          .sub(restoredPlanetTransform.position)
          .applyQuaternion(restoredPlanetTransform.rotation.clone().invert());
        assert.ok(local.distanceTo(position) < 1e-6);
        const localRotation = restoredPlanetTransform.rotation
          .clone()
          .invert()
          .multiply(restoredTransform.rotation);
        assert.ok(
          localRotation.angleTo(new THREE.Quaternion(...savedFlight.rotation)) <
            1e-8,
        );
      } else {
        const restoredAstronomical = second.world.getComponent(
          second.ship,
          AstronomicalPositionComponent,
        ).position;
        assert.ok(
          restoredAstronomical.distanceTo(
            new SegmentedPosition(position, { segmentSize: 1_000_000 }),
          ) < 1e-6,
        );
        assert.ok(
          restoredTransform.rotation.angleTo(
            new THREE.Quaternion(...savedFlight.rotation),
          ) < 1e-8,
        );
      }
      assert.equal(
        second.demo.travel.currentPresentation.elapsed,
        loaded.gameState.travel.solarTimeSeconds,
      );
      assert.equal(
        second.demo.travel.navigation.currentSystemId,
        loaded.gameState.navigation.currentSystemId,
      );
      assert.equal(restoredFlight.speed, flight.speed);
      assert.equal(restoredFlight.controls.thrust, 0);
      assert.equal(second.demo.travel.flight.camera.mode, 'cockpit');
      assert.deepEqual(second.demo.travel.flight.camera.look, {
        yaw: 0.3,
        pitch: -0.2,
      });
      assert.equal(second.demo.engine.input.activeContext, 'demo.flight');
      assert.equal(
        second.world.getComponent(second.ship, PilotSeatComponent).occupant,
        second.player,
      );
      assert.deepEqual(second.demo.travel.flight.settings, {
        mouseMode: 'virtual',
        mouseSteeringSensitivity: 0.003,
        mouseLookSensitivity: 0.004,
        invertMouseY: true,
      });
      assert.deepEqual(
        surfaceVelocity(
          restoredTransform,
          restoredFlight,
          second.demo.dynamics.gravityVelocity,
          second.demo.dynamics.frameDrift,
        )
          .add(
            referenceFrame === 'planet'
              ? second.demo.frameVelocity
              : new THREE.Vector3(),
          )
          .toArray(),
        expectedVelocity.toArray(),
      );
      if (referenceFrame === 'planet') {
        second.demo.shipFrame.setParent(null, second.demo.frameVelocity);
        assert.ok(
          surfaceVelocity(
            restoredTransform,
            restoredFlight,
            second.demo.dynamics.gravityVelocity,
            second.demo.dynamics.frameDrift,
          ).distanceTo(expectedVelocity) < 1e-8,
        );
      }
    } finally {
      if (!first.world.isDisposed) first.close();
      second.close();
      manager.dispose();
    }
  });
}

test('surface loading waits for terrain detail and collision coverage before finishing', async () => {
  const previous = globalThis.requestAnimationFrame;
  let frames = 0;
  let collisionUpdates = 0;
  let physicsSteps = 0;
  globalThis.requestAnimationFrame = (callback) =>
    setImmediate(() => {
      frames++;
      callback();
    });
  const character = {
    crouched: false,
    config: { radius: 0.3, stepWidth: 0.2, standingHalfHeight: 0.6 },
  };
  const observer = new TransformComponent({
    position: new THREE.Vector3(0, 10001, 0),
  });
  const demo = {
    engine: { world: { getComponent: () => observer } },
    travel: { flight: { player: 1, entity: 2 } },
    surface: { onFoot: true, character },
    terrain: {
      targetKey: 'ready',
      pendingTargetKey: 'ready',
      config: { targetVertexSpacingMetres: 2 },
      getDiagnostics: () => ({
        maximumVertexSpacingMetres: frames === 0 ? 10 : 2,
      }),
      chunkManager: { getStats: () => ({ chunks: [] }) },
    },
    getDynamicsBody: () => ({
      position: new THREE.Vector3(),
      rotation: new THREE.Quaternion(),
    }),
    updateCollisionCover() {
      collisionUpdates++;
    },
    colliders: { covers: () => collisionUpdates > 1 },
    physics: {
      fixedUpdate() {
        physicsSteps++;
      },
      capsuleClear: () => true,
    },
  };
  try {
    await PlanetaryExplorationDemo.prototype.waitForRestoredSurface.call(demo);
    assert.ok(frames >= 2);
    assert.equal(collisionUpdates, 2);
    assert.equal(physicsSteps, 1);
  } finally {
    globalThis.requestAnimationFrame = previous;
  }
});

test('surface saves reject in-flight and interrupted landing states', async () => {
  const f = await fixture({ departure: true });
  try {
    f.demo.travel.jump = { pending: false };
    f.demo.landing.anchor = {
      bodyId: 'exit-test',
      localPosition: new THREE.Vector3(0, 10003.55, 0),
      rotation: new THREE.Quaternion(),
      up: new THREE.Vector3(0, 1, 0),
    };
    const state = f.world.getComponent(f.ship, SpaceshipStateComponent);
    for (const value of [
      SpaceshipStateComponent.IN_FLIGHT,
      SpaceshipStateComponent.LANDING,
      SpaceshipStateComponent.TAKING_OFF,
    ]) {
      state.state = value;
      assert.throws(() => capturePlanetarySurface(f.demo), /only when landed/i);
      if (value !== SpaceshipStateComponent.IN_FLIGHT) {
        assert.throws(
          () =>
            PlanetaryExplorationDemo.prototype.captureSaveState.call(f.demo),
          /wait for landing or takeoff/i,
        );
      }
    }
  } finally {
    f.close();
  }
});

test('departure after approach, landing, exit/re-entry and takeoff has no frame-boundary jump', async (t) => {
  const f = await fixture({ departure: true });
  try {
    const delta = 1 / 60;
    const { demo, world, ship, shipTransform: shipPose } = f;
    const flight = world.getComponent(ship, SpaceshipFlightComponent);
    const state = world.getComponent(ship, SpaceshipStateComponent);
    const floating = demo.travel.floatingOrigin;
    floating.registerCamera(f.camera);
    const step = (action = '') => {
      if (shipPose.position.length() > 1000)
        floating.rebaseObserver(shipPose.position);
      world.fixedUpdate(delta, {
        getAction: (name) => ({
          value: 0,
          held: false,
          pressed: name === action,
        }),
      });
      f.frames.sync();
      demo.travel.flight.camera.update(
        delta,
        f.renderSystem.getInterpolatedTransform(ship, 0.5),
      );
    };
    state.state = SpaceshipStateComponent.IN_FLIGHT;
    f.frames.teleport(ship, {
      position: new THREE.Vector3(30, 40, 0),
      rotation: new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3(0, -1, 0),
      ),
    });
    flight.controls.brake = 0;
    flight.speed = 10;
    for (let i = 0; i < 60; i++) step();
    assert.ok(
      shipPose.position.clone().sub(f.planetTransform.position).length() <
        10_040,
    );
    flight.controls.brake = 1;
    step('landing');
    for (
      let i = 0;
      i < 1200 && state.state !== SpaceshipStateComponent.LANDED;
      i++
    )
      step();
    assert.equal(
      state.state,
      SpaceshipStateComponent.LANDED,
      demo.landing.message,
    );
    await f.surface.requestExit();
    assert.equal(f.controller.target, f.player, demo.landing.message);
    for (let i = 0; i < 30; i++) step();
    f.surface.enter();
    assert.equal(f.controller.target, ship);
    const telemetry = () =>
      PlanetaryExplorationDemo.prototype.getFlightTelemetry.call(
        demo,
        shipPose,
        flight,
        demo.getDynamicsBody(),
      );
    const boarded = telemetry();
    assert.ok(boarded.displayedSpeed < 1e-6);
    step('takeoff');
    const takeoff = telemetry();
    assert.ok(Math.abs(takeoff.displayedSpeed - 8) < 0.01);
    t.diagnostic(
      JSON.stringify({
        boarded: {
          system: boarded.systemVelocity.length(),
          orbital: boarded.orbitalVelocity.length(),
          center: boarded.planetCenterVelocity.length(),
          surface: boarded.planetSurfaceVelocity.length(),
          hud: boarded.displayedSpeed,
          frame: boarded.activeFrame,
        },
        takeoff: {
          system: takeoff.systemVelocity.length(),
          orbital: takeoff.orbitalVelocity.length(),
          center: takeoff.planetCenterVelocity.length(),
          surface: takeoff.planetSurfaceVelocity.length(),
          hud: takeoff.displayedSpeed,
          frame: takeoff.activeFrame,
        },
      }),
    );
    for (
      let i = 0;
      i < 600 && state.state !== SpaceshipStateComponent.IN_FLIGHT;
      i++
    )
      step();
    assert.equal(
      state.state,
      SpaceshipStateComponent.IN_FLIGHT,
      demo.landing.message,
    );
    flight.controls.brake = 0;
    flight.controls.thrust = 1;
    flight.controls.boost = true;
    const up = shipPose.position
      .clone()
      .sub(f.planetTransform.position)
      .normalize();
    f.frames.teleport(ship, {
      rotation: new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, -1),
        up,
      ),
    });
    const snapshot = () => {
      const speeds = telemetry();
      const velocity = surfaceVelocity(
        shipPose,
        flight,
        demo.dynamics.gravityVelocity,
        demo.dynamics.frameDrift,
      );
      if (demo.shipFrame.parent !== null) velocity.add(demo.frameVelocity);
      return {
        frame: demo.shipFrame.parent === null ? 'solar' : 'planet',
        distance: shipPose.position.distanceTo(f.planetTransform.position),
        position: shipPose.position.clone().add(floating.origin).toArray(),
        velocity: velocity.toArray(),
        relativeVelocity: velocity.clone().sub(f.orbitalVelocity).toArray(),
        orbitalSpeed: speeds.orbitalVelocity.length(),
        centerSpeed: speeds.planetCenterVelocity.length(),
        surfaceSpeed: speeds.planetSurfaceVelocity.length(),
        hudSpeed: speeds.displayedSpeed,
        velocityReference: speeds.velocityReference,
        camera: f.camera.position.clone().add(floating.origin).toArray(),
        rotation: shipPose.rotation.clone(),
      };
    };
    let before;
    let after;
    for (let i = 0; i < 12000; i++) {
      const previous = snapshot();
      step();
      if (demo.shipFrame.parent === null) {
        before = previous;
        after = snapshot();
        break;
      }
    }
    assert.ok(after, 'flight must cross the actual exit boundary');
    assert.ok(
      floating.shiftCount > 0,
      'departure must include floating-origin rebases',
    );
    t.diagnostic(JSON.stringify({ before, after }));
    assert.ok(Math.abs(before.hudSpeed - before.surfaceSpeed) < 1e-6);
    assert.equal(
      before.velocityReference,
      `SURFACE ${demo.terrain.selectedBody.name}`,
    );
    assert.ok(
      Math.abs(after.hudSpeed - new THREE.Vector3(...after.velocity).length()) <
        1e-6,
    );
    assert.equal(after.velocityReference, 'SYSTEM');
    const displacement = new THREE.Vector3(...after.position).sub(
      new THREE.Vector3(...before.position),
    );
    const expected = new THREE.Vector3(...before.velocity).multiplyScalar(
      delta,
    );
    assert.ok(
      displacement.distanceTo(expected) < 1,
      `departure displacement error ${displacement.distanceTo(expected)} m`,
    );
    assert.ok(
      new THREE.Vector3(...after.velocity).distanceTo(
        new THREE.Vector3(...before.velocity),
      ) < 100,
    );
    assert.ok(after.rotation.angleTo(before.rotation) < 0.001);
    const cameraDisplacement = new THREE.Vector3(...after.camera).sub(
      new THREE.Vector3(...before.camera),
    );
    assert.ok(cameraDisplacement.distanceTo(expected) < 1);
    for (let i = 0; i < 30; i++) {
      const previous = snapshot();
      step();
      const next = snapshot();
      assert.equal(next.frame, 'solar');
      assert.ok(
        new THREE.Vector3(...next.position)
          .sub(new THREE.Vector3(...previous.position))
          .distanceTo(
            new THREE.Vector3(...previous.velocity).multiplyScalar(delta),
          ) < 1,
      );
    }
  } finally {
    f.close();
  }
});

test('safe exit transfers the same pilot, walks in the planet frame, and boards the same ship', async () => {
  const f = await fixture();
  try {
    assert.ok(
      f.input.contexts
        .get('demo.planetary-walk')
        .interact.some(
          (binding) => binding.type === 'button' && binding.index === 2,
        ),
    );
    f.surface.fixedUpdate({
      getAction: (name) => ({ pressed: name === 'interact' }),
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.controller.target, f.player, f.messages.at(-1));
    assert.equal(f.seat.occupant, null);
    assert.equal(f.input.activeContext, 'demo.planetary-walk');
    assert.equal(
      f.world.getComponent(f.player, ReferenceFrameComponent).parent,
      f.planet,
    );
    const transform = f.world.getComponent(f.player, TransformComponent);
    assert.ok(transform.position.distanceTo(f.shipTransform.position) > 6);
    assert.ok(
      f.physics.capsuleClear(
        f.player,
        transform.position,
        transform.rotation,
        0.6,
        0.3,
      ),
    );
    const start = transform.position.clone();
    f.input.getAction = (name) => ({
      value: name === 'forward' ? 1 : 0,
      held: name === 'forward',
      pressed: false,
    });
    for (let i = 0; i < 60; i++) f.world.fixedUpdate(1 / 60, f.input);
    assert.ok(transform.position.distanceTo(start) > 1);
    const beforeMove = transform.position.clone();
    f.planetTransform.position.x += 5;
    f.shipTransform.position.x += 5;
    f.frames.sync();
    f.input.getAction = () => ({ value: 0, held: false, pressed: false });
    f.world.fixedUpdate(1 / 60, f.input);
    assert.ok(transform.position.x - beforeMove.x > 4);
    f.camera.position.copy(transform.position);
    f.surface.interactions.update();
    assert.equal(f.surface.interactions.currentTarget, f.ship);
    f.input.getAction = (name) => ({
      value: 0,
      held: false,
      pressed: name === 'interact',
    });
    f.surface.interactions.fixedUpdate(1 / 60, f.input);
    assert.equal(f.controller.target, f.ship);
    assert.equal(f.seat.occupant, f.player);
    assert.equal(f.input.activeContext, 'flight');
  } finally {
    f.close();
  }
});

test('landed ship and stationary pilot remain local to an orbiting, rotating planet', async () => {
  const f = await fixture();
  try {
    f.frames.attach(f.ship, f.planet);
    f.planetTransform.rotation.setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      0.2,
    );
    f.world.fixedUpdate(1 / 60, f.input);
    await f.surface.requestExit();
    assert.equal(f.controller.target, f.player, f.messages.at(-1));
    for (let i = 0; i < 120; i++) f.world.fixedUpdate(1 / 60, f.input);
    const player = f.world.getComponent(f.player, TransformComponent);
    const playerLocal = f.world
      .getComponent(f.player, ReferenceFrameComponent)
      .position.clone();
    const shipLocal = f.world
      .getComponent(f.ship, ReferenceFrameComponent)
      .position.clone();
    for (let i = 0; i < 120; i++) {
      f.planetTransform.position.x += 0.005;
      f.planetTransform.rotation.premultiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 0, 1),
          0.000002,
        ),
      );
      f.world.fixedUpdate(1 / 60, f.input);
    }
    assert.ok(
      f.world
        .getComponent(f.ship, ReferenceFrameComponent)
        .position.distanceTo(shipLocal) < 1e-8,
    );
    assert.ok(
      f.world
        .getComponent(f.player, ReferenceFrameComponent)
        .position.distanceTo(playerLocal) < 0.1,
    );
    f.input.getAction = (name) => ({
      value: name === 'forward' ? 1 : 0,
      held: name === 'forward',
      pressed: false,
    });
    for (let i = 0; i < 60; i++) {
      f.planetTransform.position.x += 0.005;
      f.planetTransform.rotation.premultiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 0, 1),
          0.000002,
        ),
      );
      f.world.fixedUpdate(1 / 60, f.input);
    }
    assert.ok(
      f.world
        .getComponent(f.player, ReferenceFrameComponent)
        .position.distanceTo(playerLocal) > 1,
    );
    f.camera.position.copy(player.position);
    f.surface.interactions.update();
    assert.equal(f.surface.interactions.currentTarget, f.ship);
    f.surface.enter();
    assert.equal(f.controller.target, f.ship);
    assert.equal(f.seat.occupant, f.player);
  } finally {
    f.close();
  }
});

test('walking crosses a terrain chunk boundary as collision coverage follows the player', async () => {
  const f = await fixture({ regionRadiusMetres: 25 });
  try {
    await f.surface.requestExit();
    assert.equal(f.controller.target, f.player, f.messages.at(-1));
    const transform = f.world.getComponent(f.player, TransformComponent);
    assert.ok(transform.position.x > 0);
    let coverageChanges = 0;
    let previousDirection = f.manager.coverageDirection;
    f.input.getAction = (name) => ({
      value: name === 'forward' ? 1 : 0,
      held: name === 'forward',
      pressed: false,
    });
    for (let i = 0; i < 500; i++) {
      f.world.fixedUpdate(1 / 60, f.input);
      f.manager.update(
        f.leaves,
        transform.position.clone().sub(f.planetTransform.position),
        (id) => f.sources.get(id),
        { canReplace: (replacement) => f.surface.canReplace(replacement) },
      );
      if (f.manager.coverageDirection !== previousDirection) {
        coverageChanges++;
        previousDirection = f.manager.coverageDirection;
      }
    }
    assert.ok(transform.position.z < -20, `position ${transform.position.z}`);
    assert.ok(coverageChanges > 0);
    assert.ok(f.surface.character.grounded);
    const relativeBeforeRebase = transform.position
      .clone()
      .sub(f.planetTransform.position);
    f.demo.travel.floatingOrigin.rebase(new THREE.Vector3(1_000, 0, 0));
    assert.ok(
      transform.position
        .clone()
        .sub(f.planetTransform.position)
        .distanceTo(relativeBeforeRebase) < 1e-6,
    );
    f.input.getAction = (name) => ({
      value: name === 'back' ? 1 : 0,
      held: name === 'back',
      pressed: false,
    });
    for (let i = 0; i < 500; i++) {
      f.world.fixedUpdate(1 / 60, f.input);
      f.manager.update(
        f.leaves,
        transform.position.clone().sub(f.planetTransform.position),
        (id) => f.sources.get(id),
        { canReplace: (replacement) => f.surface.canReplace(replacement) },
      );
    }
    f.camera.position.copy(transform.position);
    f.surface.interactions.update();
    assert.equal(f.surface.interactions.currentTarget, f.ship);
    f.input.getAction = (name) => ({
      value: 0,
      held: false,
      pressed: name === 'interact',
    });
    f.surface.interactions.fixedUpdate(1 / 60, f.input);
    assert.equal(f.controller.target, f.ship);
  } finally {
    f.close();
  }
});

test('exit stays in the seat when terrain cover is unavailable or exits are obstructed', async () => {
  const f = await fixture();
  try {
    f.demo.colliders = null;
    await f.surface.requestExit();
    assert.equal(f.controller.target, f.ship);
    assert.match(f.messages.at(-1), /COLLISION COVER/);
    f.demo.colliders = f.manager;
    const obstacle = f.world.createEntity('obstacle');
    const transform = f.world.addComponent(
      obstacle,
      new TransformComponent({
        position: new THREE.Vector3(0, 2, 0),
      }),
    );
    f.physics.createBox(obstacle, new THREE.Vector3(40, 4, 40), transform);
    f.world.fixedUpdate(1 / 60, f.input);
    await f.surface.requestExit();
    assert.equal(f.controller.target, f.ship);
    assert.equal(f.seat.occupant, f.player);
    assert.match(f.messages.at(-1), /EXIT UNAVAILABLE/);
  } finally {
    f.close();
  }
});
