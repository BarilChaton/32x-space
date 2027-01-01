import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  assetFingerprint,
  loadAssetCatalogue,
  RELEASED_ASSET_SNAPSHOTS,
  selectShipExterior,
  validateAssetRecord,
  selectShipCockpit,
} from '../src/game/assets/assetCatalogue.js';
import {
  inspectAssetPublication,
  planAssetPublication,
} from '../src/game/assets/assetPublishing.js';
import {
  inspectShipExterior,
  rotateShipExterior,
  validateShipExterior,
} from '../src/game/ships/shipExterior.js';
import {
  createGameShipMesh,
  generateGameShipDesign,
  resolveShipExterior,
} from '../src/game/ships/gameShip.js';
import {
  createShipMesh,
  generateShipDesign,
  SHIP_FAMILIES,
} from '../src/game/ships/shipGenerator.js';
import { FlightDemo } from '../src/demos/flightDemo.js';
import { World } from '../src/engine/ecs/world.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import {
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import {
  VehicleCollisionComponent,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
} from '../src/engine/controllers/flightSystem.js';
import { PlanetaryLandingSystem } from '../src/game/planets/planetaryLandingSystem.js';
import { PropulsionStateComponent } from '../src/game/travel/propulsionState.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import {
  SaveManager,
  createUniverseManifest,
} from '../src/engine/persistence/saveManager.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { authoredShip } from '../test-support/shipExterior.mjs';
import official from '../src/game/assets/officialAssets.json' with { type: 'json' };
import initial from '../src/game/assets/officialCatalogue.json' with { type: 'json' };
import { TrafficVisuals } from '../src/game/simulation/trafficVisuals.js';
import { PlanetaryShipSurface } from '../src/demos/planetaryShipSurface.js';
import {
  CharacterComponent,
  CharacterSystem,
} from '../src/engine/controllers/characterSystem.js';
import { createPlanetTerrainDescriptor } from '../src/game/planets/planetaryTerrain.js';
import enlargedPhantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };
import { newDesign, newPart } from '../src/game/editor/design.js';

function dispose(root) {
  root.traverse((mesh) => {
    mesh.geometry?.dispose();
    mesh.material?.dispose();
  });
}

function forcedDesign(asset, seed = 'authored-player') {
  return {
    ...generateShipDesign(seed, {
      family: asset.compatibility.shipFamilies[0],
    }),
    exterior: { id: asset.id, version: asset.version },
  };
}

test('ship publication requires a family, explicit color policy, complete geometry and forward cockpit', () => {
  const asset = authoredShip();
  const settings = {
    usage: 'ship-exterior-v1',
    shipFamily: 'articulated-striker',
    preserveAuthoredColors: true,
    updateExisting: false,
  };
  assert.deepEqual(
    inspectAssetPublication(asset.document, settings).issues,
    [],
  );
  for (const change of [
    { shipFamily: 'fighter' },
    { preserveAuthoredColors: 'yes' },
  ])
    assert.equal(
      inspectAssetPublication(asset.document, { ...settings, ...change })
        .record,
      null,
    );
  const missing = { ...settings };
  delete missing.preserveAuthoredColors;
  assert.equal(inspectAssetPublication(asset.document, missing).record, null);
  const incomplete = structuredClone(asset.document);
  incomplete.parts.forEach((part) => {
    part.type = 'wing';
  });
  assert.match(
    inspectShipExterior(incomplete)
      .issues.map((issue) => issue.message)
      .join(' '),
    /hull.*engine.*exactly one cockpit/,
  );
  const reversed = structuredClone(asset.document);
  rotateShipExterior(reversed);
  const errors = inspectAssetPublication(reversed, settings).issues;
  assert.ok(
    errors.some(
      (issue) =>
        issue.partId === reversed.parts[1].id && /180 Y/.test(issue.message),
    ),
  );
  assert.deepEqual(
    asset.document,
    authoredShip().document,
    'validation never changes the authoring file',
  );
  rotateShipExterior(reversed);
  assert.deepEqual(inspectShipExterior(reversed).issues, []);
});

test('all transformed parts determine the bounded collision box and cockpit anchor', () => {
  const asset = authoredShip();
  const report = validateShipExterior(asset.document);
  assert.ok(
    report.halfExtents.distanceTo(
      new THREE.Vector3(3.524355, 2.25222, 3.815676),
    ) < 1e-5,
  );
  const mesh = createGameShipMesh(forcedDesign(asset), [asset]);
  mesh.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(mesh, true);
  assert.ok(bounds.min.distanceTo(report.bounds.min) < 1e-6);
  assert.ok(bounds.max.distanceTo(report.bounds.max) < 1e-6);
  const canopy = mesh.getObjectByName('ship-cockpit-canopy');
  const eye = new THREE.Box3()
    .setFromObject(canopy, true)
    .getCenter(new THREE.Vector3());
  eye.y += 0.2;
  assert.ok(eye.distanceTo(report.seatPosition) < 1e-6);
  dispose(mesh);
  const boundary = structuredClone(asset.document);
  Object.assign(boundary.parts[0], {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    shape: { width: 19.7, height: 1, length: 6, taper: 1, angle: 0 },
  });
  assert.ok(validateShipExterior(boundary).halfExtents.x <= 10 + 1e-6);
  boundary.parts[0].shape.width += 0.0001;
  assert.throws(() => validateShipExterior(boundary), /X half-extent/);
  for (const mutate of [
    (part) => {
      part.position[0] = 12;
    },
    (part) => {
      part.shape.width = 20;
      part.shape.taper = 4;
    },
    (part) => {
      part.shape.angle = 80;
      part.shape.height = 12;
      part.rotation[2] = 90;
    },
  ]) {
    const invalid = structuredClone(asset.document);
    mutate(invalid.parts[0]);
    assert.ok(
      inspectShipExterior(invalid).issues.some(
        (issue) => issue.partId === invalid.parts[0].id,
      ),
    );
    assert.throws(
      () => validateAssetRecord({ ...asset, document: invalid }),
      /half-extent/,
    );
  }
  const many = structuredClone(asset.document);
  for (let i = many.parts.length; i < 65; i++)
    many.parts.push({
      ...structuredClone(many.parts[0]),
      id: `extra-${i}`,
      attachment: null,
    });
  assert.match(inspectShipExterior(many).issues[0].message, /1-64/);
});

test('family-filtered deterministic selection retains built-ins and all released snapshots', () => {
  const asset = authoredShip();
  const another = structuredClone(asset);
  another.id = another.document.id = 'another-exterior';
  const catalogue = [asset, another];
  for (const family of SHIP_FAMILIES) {
    const choices = Array.from({ length: 60 }, (_, seed) =>
      selectShipExterior(catalogue, generateShipDesign(seed, { family })),
    );
    assert.deepEqual(
      choices,
      Array.from({ length: 60 }, (_, seed) =>
        selectShipExterior(
          catalogue.toReversed(),
          generateShipDesign(seed, { family }),
        ),
      ),
    );
    assert.ok(choices.includes(null), 'built-ins remain in the pool');
    assert.equal(choices.some(Boolean), family === 'articulated-striker');
  }
  for (const version of [
    '0',
    ...Object.keys(RELEASED_ASSET_SNAPSHOTS),
    initial.currentVersion,
  ]) {
    const catalogue = loadAssetCatalogue(version);
    assert.deepEqual(
      generateGameShipDesign('old-seed', { assetCatalogue: catalogue }),
      generateShipDesign('old-seed'),
    );
  }
  const old = generateShipDesign('saved-built-in', {
    family: 'articulated-striker',
  });
  assert.equal(resolveShipExterior(old, catalogue), null);
  const before = createShipMesh(old);
  const after = createGameShipMesh(old, catalogue);
  assert.deepEqual(
    new THREE.Box3().setFromObject(after),
    new THREE.Box3().setFromObject(before),
  );
  dispose(before);
  dispose(after);
});

test('authored ship colors are exact; procedural colors are deterministic and never mutate the record', () => {
  for (const preserve of [true, false]) {
    const asset = authoredShip('articulated-striker', preserve);
    const design = forcedDesign(asset);
    const mesh = createGameShipMesh(design, [asset]);
    const repeat = createGameShipMesh(structuredClone(design), [
      structuredClone(asset),
    ]);
    for (const [index, part] of asset.document.parts.entries()) {
      const expected = preserve
        ? new THREE.Color(part.color)
        : new THREE.Color(
            part.type === 'cockpit'
              ? 0x24788a
              : part.type === 'hull'
                ? design.hullColor
                : design.accentColor,
          );
      assert.equal(
        mesh.children[index].material.color.getHex(),
        expected.getHex(),
      );
      assert.equal(
        mesh.children[index].material.color.getHex(),
        repeat.children[index].material.color.getHex(),
      );
    }
    assert.deepEqual(asset, authoredShip('articulated-striker', preserve));
    dispose(mesh);
    dispose(repeat);
  }
});

test('vertical authoring offsets are centred identically for player and AI without rescaling geometry', () => {
  const asset = authoredShip();
  const shifted = structuredClone(asset);
  for (const part of shifted.document.parts) part.position[1] += 100;
  const original = createGameShipMesh(forcedDesign(asset), [asset]);
  const centred = createGameShipMesh(forcedDesign(shifted), [shifted]);
  const a = new THREE.Box3().setFromObject(original, true);
  const b = new THREE.Box3().setFromObject(centred, true);
  assert.ok(a.min.distanceTo(b.min) < 1e-5 && a.max.distanceTo(b.max) < 1e-5);
  dispose(original);
  dispose(centred);
});

test('an unavailable saved exterior is rejected before creating player entities or input contexts', () => {
  const world = new World();
  try {
    assert.throws(
      () =>
        new FlightDemo(
          { world },
          {},
          {
            shipDesign: forcedDesign(authoredShip()),
            assetCatalogue: [],
          },
        ),
      /unavailable/,
    );
    assert.equal(world.entities.size, 0);
    assert.equal(world.systems.length, 0);
  } finally {
    world.dispose();
  }
});

test('authored AI traffic is deterministic on revisit and releases owned resources', () => {
  const catalogue = SHIP_FAMILIES.map((family, i) => {
    const asset = authoredShip(family);
    asset.id = asset.document.id = `traffic-${i}`;
    return asset;
  });
  const ships = Array.from({ length: 20 }, (_, i) => ({
    id: `traffic-${i}`,
    systemId: 'system',
    phase: 'surveying',
  }));
  const demo = {
    engine: { scene: new THREE.Scene() },
    travel: {
      universe: { assetCatalogue: catalogue },
      navigation: { currentSystem: { id: 'system' } },
      currentPresentation: {},
      floatingOrigin: { origin: new THREE.Vector3() },
    },
    traffic: { universe: { seed: 'seed' }, ships, drainEvents: () => [] },
  };
  const visuals = new TrafficVisuals(demo);
  visuals.systemId = 'system';
  visuals.getLocalPosition = () => new THREE.Vector3();
  visuals.getHeading = () => new THREE.Vector3(0, 0, -1);
  visuals.updateDebugLabel = () => {};
  const choices = () =>
    [...visuals.models.values()].map((model) =>
      model.children.map((mesh) => [mesh.name, mesh.material?.color.getHex()]),
    );
  visuals.update();
  const before = choices();
  assert.ok(
    before.some((parts) =>
      parts.some(([name]) => name === authoredShip().document.parts[0].id),
    ),
  );
  let disposed = 0;
  const resources = [];
  for (const model of visuals.models.values())
    model.traverse((mesh) => {
      if (mesh.geometry) {
        resources.push(mesh.geometry);
        mesh.geometry.addEventListener('dispose', () => disposed++);
      }
    });
  visuals.clear();
  assert.equal(disposed, new Set(resources).size);
  visuals.update();
  assert.deepEqual(choices(), before);
  visuals.dispose();
  assert.equal(demo.engine.scene.children.length, 0);
});

function playerFixture(asset, design = forcedDesign(asset)) {
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const input = {
    contexts: new Map(),
    activeDevice: 'gamepad',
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
  };
  const engine = {
    world,
    scene,
    renderSystem,
    input,
    camera: new THREE.PerspectiveCamera(),
  };
  const flight = new FlightDemo(
    engine,
    { speed: {}, thrust: {}, boost: {}, device: {} },
    {
      shipDesign: design,
      assetCatalogue: [asset],
      includeTemporaryStarfield: false,
    },
  );
  world.initialize();
  renderSystem.update(0, input);
  return {
    world,
    engine,
    flight,
    input,
    close() {
      flight.dispose();
      world.dispose();
    },
  };
}

test('player seat, compatible cockpit, chase and free look follow authored geometry and dispose all resources', () => {
  const asset = authoredShip();
  const f = playerFixture(asset);
  try {
    const { world, flight, engine, input } = f;
    const seat = world.getComponent(flight.entity, PilotSeatComponent);
    const report = validateShipExterior(asset.document);
    assert.ok(seat.position.distanceTo(report.seatPosition) < 1e-6);
    assert.ok(
      world
        .getComponent(flight.entity, VehicleCollisionComponent)
        .halfExtents.distanceTo(report.halfExtents) < 1e-6,
    );
    assert.notEqual(flight.player, flight.entity);
    const cockpit = selectShipCockpit(
      loadAssetCatalogue('7'),
      flight.shipDesign,
    );
    flight.setCockpitDesign(cockpit.document);
    flight.camera.mode = 'cockpit';
    flight.update(0, input);
    assert.ok(
      engine.camera.position.distanceTo(flight.cockpitPose.position) < 1e-6,
    );
    flight.camera.look.yaw = 0.5;
    flight.camera.initialized = false;
    flight.update(0, input);
    assert.ok(engine.camera.quaternion.angleTo(seat.rotation) > 0.4);
    assert.deepEqual(
      world.getComponent(flight.entity, TransformComponent).rotation.toArray(),
      [0, 0, 0, 1],
    );
    flight.camera.toggle();
    flight.update(0, input);
    assert.ok(
      engine.camera.position.distanceTo(flight.camera.chaseOffset) < 1e-6,
    );
    flight.ownership.exitVehicle(flight.player);
    assert.equal(input.activeContext, 'demo.character');
    flight.ownership.enterVehicle(flight.player, flight.entity);
    assert.equal(
      world.getComponent(flight.player, PlayerControllerComponent).seat,
      flight.entity,
    );
    assert.equal(input.activeContext, 'demo.flight');
    let geometries = 0;
    let materials = 0;
    flight.ship.traverse((mesh) => {
      mesh.geometry?.addEventListener('dispose', () => geometries++);
      mesh.material?.addEventListener('dispose', () => materials++);
    });
    flight.dispose();
    engine.renderSystem.update(0, input);
    assert.equal(geometries, asset.document.parts.length);
    assert.equal(materials, asset.document.parts.length);
    f.close = () => world.dispose();
  } finally {
    f.close();
  }
});

for (const asset of [
  authoredShip(),
  { ...authoredShip(), version: '2', document: structuredClone(enlargedPhantom) },
])
test(`${asset.version === '2' ? 'Enlarged ' : ''}Phantom Shard can land and take off with its complete geometry collider in real physics`, async () => {
  const f = playerFixture(asset);
  const physics = await PhysicsSystem.create();
  try {
    const { world, flight } = f;
    world.addSystem(physics);
    const transform = world.getComponent(flight.entity, TransformComponent);
    transform.position.set(0, 10020, 0);
    const collision = world.getComponent(
      flight.entity,
      VehicleCollisionComponent,
    );
    physics.createBox(flight.entity, collision.halfExtents, transform);
    const floor = world.createEntity('terrain');
    const floorPose = world.addComponent(
      floor,
      new TransformComponent({ position: new THREE.Vector3(0, 9999, 0) }),
    );
    physics.createBox(floor, new THREE.Vector3(100, 1, 100), floorPose);
    const descriptor = createPlanetTerrainDescriptor({
      id: 'planet',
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
    const body = {
      id: 'planet',
      position: new THREE.Vector3(),
      rotation: new THREE.Quaternion(),
      descriptor,
      heightSampler: () => 0,
    };
    world.addComponent(flight.entity, new PropulsionStateComponent());
    const state = world.addComponent(
      flight.entity,
      new SpaceshipStateComponent({ state: SpaceshipStateComponent.IN_FLIGHT }),
    );
    const landing = world.addSystem(
      new PlanetaryLandingSystem({
        entity: flight.entity,
        physics,
        getBody: () => body,
        hasCoverage: () => true,
        dynamics: {
          gravityVelocity: new THREE.Vector3(),
          frameDrift: new THREE.Vector3(),
        },
      }),
    );
    const step = (action) => {
      physics.fixedUpdate(0.1);
      landing.fixedUpdate(0.1, {
        getAction: (name) => ({ pressed: name === action }),
      });
    };
    step('landing');
    for (let i = 0; i < 100; i++) step();
    assert.equal(state.state, SpaceshipStateComponent.LANDED);
    assert.ok(
      Math.abs(transform.position.y - (10000 + collision.halfExtents.y + 0.3)) <
        0.001,
    );
    const bounds = new THREE.Box3().setFromObject(flight.ship, true);
    assert.ok(bounds.min.y + transform.position.y > 10000);
    const planet = world.createEntity('planet');
    world.addComponent(planet, new TransformComponent());
    const character = world.addComponent(
      flight.player,
      new CharacterComponent(),
    );
    const characterSystem = world.addSystem(new CharacterSystem(physics));
    const surface = Object.assign(
      Object.create(PlanetaryShipSurface.prototype),
      {
        world,
        flight,
        physics,
        player: flight.player,
        ship: flight.entity,
        controller: world.getComponent(
          flight.player,
          PlayerControllerComponent,
        ),
        character,
        characterSystem,
        stationOnFoot: false,
        boardingRaycaster: new THREE.Raycaster(),
        screenCentre: new THREE.Vector2(),
        demo: {
          engine: f.engine,
          planetEntity: planet,
          getDynamicsBody: () => body,
          landing,
          colliders: {
            physics,
            active: new Map([['floor', { entity: floor }]]),
            covers: () => true,
          },
        },
      },
    );
    await surface.requestExit();
    assert.equal(surface.controller.seat, null, landing.message);
    assert.equal(f.input.activeContext, 'demo.character');
    const walker = world.getComponent(flight.player, TransformComponent);
    assert.ok(
      Math.abs(walker.position.x) >
        collision.halfExtents.x + character.config.radius,
    );
    assert.equal(
      physics.capsuleClear(
        flight.player,
        walker.position,
        walker.rotation,
        character.config.standingHalfHeight,
        character.config.radius,
      ),
      true,
    );
    f.engine.renderSystem.update(0, f.input);
    f.engine.camera.position
      .copy(walker.position)
      .add(new THREE.Vector3(0, 0.6, 0));
    f.engine.camera.lookAt(transform.position);
    f.engine.camera.updateMatrixWorld(true);
    assert.equal(surface.isLookingAtShip(), true);
    surface.enter();
    assert.equal(surface.controller.seat, flight.entity);
    assert.equal(f.input.activeContext, 'demo.flight');
    step('takeoff');
    for (let i = 0; i < 100; i++) step();
    assert.equal(state.state, SpaceshipStateComponent.IN_FLIGHT);
    assert.equal(
      world.getComponent(flight.entity, SpaceshipFlightComponent).motionLocked,
      false,
    );
  } finally {
    f.close();
  }
});

test('larger ship envelope accepts the enlarged draft without changing released geometry or cockpit anchors', () => {
  const before = structuredClone(enlargedPhantom);
  const asset = { ...authoredShip(), version: '2', document: structuredClone(enlargedPhantom) };
  const report = validateShipExterior(asset.document);
  const f = playerFixture(asset);
  try {
    assert.deepEqual(enlargedPhantom, before);
    assert.ok(report.halfExtents.x > 6 && report.halfExtents.y > 2.5);
    assert.ok(f.world.getComponent(f.flight.entity, VehicleCollisionComponent)
      .halfExtents.distanceTo(report.halfExtents) < 1e-6);
    assert.ok(f.world.getComponent(f.flight.entity, PilotSeatComponent)
      .position.distanceTo(report.seatPosition) < 1e-6);
    const bounds = new THREE.Box3().setFromObject(f.flight.ship, true);
    assert.ok(bounds.min.distanceTo(report.bounds.min) < 1e-6);
    assert.ok(bounds.max.distanceTo(report.bounds.max) < 1e-6);
    const old = authoredShip();
    assert.ok(validateShipExterior(old.document).halfExtents.y < 2.5);
    assert.notDeepEqual(asset.document, old.document);
  } finally { f.close(); }
});

test('larger ship envelope checks each axis and frames the maximum supported collision box', () => {
  const document = newDesign('ships');
  const hull = newPart('hull');
  hull.shape = { width: 19.7, height: 11.7, length: 23.7, taper: 1, angle: 0 };
  const cockpit = newPart('cockpit');
  cockpit.position = [0, 0, -6];
  const engine = newPart('engine');
  engine.position = [0, 0, 10];
  document.parts.push(hull, cockpit, engine);
  const report = validateShipExterior(document);
  for (const [index, key] of ['width', 'height', 'length'].entries()) {
    const invalid = structuredClone(document);
    invalid.parts[0].shape[key] += 0.001;
    assert.ok(inspectShipExterior(invalid).issues.some((issue) =>
      issue.partId === hull.id && issue.message.includes(`${'XYZ'[index]} half-extent`) &&
      issue.message.includes('supported small-ship gameplay envelope')));
  }
  const asset = { ...authoredShip(), id: document.id, document };
  const f = playerFixture(asset);
  try {
    for (const aspect of [1, 0.5]) {
      f.engine.camera.aspect = aspect;
      f.engine.camera.updateProjectionMatrix();
      f.flight.camera.initialized = false;
      f.flight.update(0, f.input);
      f.engine.camera.updateMatrixWorld(true);
      assert.ok(f.engine.camera.position.length() >= f.flight.camera.chaseOffset.length());
      const transform = f.world.getComponent(f.flight.entity, TransformComponent);
      for (const x of [-report.halfExtents.x, report.halfExtents.x])
        for (const y of [-report.halfExtents.y, report.halfExtents.y])
          for (const z of [-report.halfExtents.z, report.halfExtents.z]) {
            const projected = new THREE.Vector3(x, y, z).add(transform.position)
              .project(f.engine.camera);
            assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1);
          }
    }
  } finally { f.close(); }
});

test('ship revisions and save storage preserve selected exterior, color policy and old catalogue membership', async () => {
  const asset = authoredShip();
  asset.id = asset.document.id = 'ship-revision-compatibility-test';
  const settings = {
    usage: 'ship-exterior-v1',
    updateExisting: false,
    shipFamily: 'articulated-striker',
    preserveAuthoredColors: true,
  };
  const base = {
    ...initial,
    snapshots: { ...RELEASED_ASSET_SNAPSHOTS, ...initial.snapshots },
  };
  const published = planAssetPublication(
    base,
    [...official, ...base.records],
    asset.document,
    settings,
  );
  assert.equal(published.ok, true);
  const before = loadAssetCatalogue(
    published.catalogueVersion,
    [...official, ...published.state.records],
    published.state,
  );
  const design = forcedDesign(asset);
  let stored;
  const manager = new SaveManager({
    storage: {
      async write(_id, data) {
        stored = structuredClone(data);
      },
      async read() {
        return stored;
      },
      async list() {
        return [];
      },
    },
    serializationRegistry: createDefaultSerializationRegistry(),
  });
  try {
    await manager.create('ship', {
      manifest: createUniverseManifest({
        universeId: 'ships',
        masterSeed: 'seed',
        generatorVersions: { assetCatalogue: published.catalogueVersion },
        configuration: {},
      }),
      world: { entities: [] },
      gameState: { playerShip: { version: 1, design } },
    });
    const loaded = (await manager.load('ship', { restore: false })).save;
    assert.deepEqual(loaded.gameState.playerShip.design, design);
    const enlargedRevision = structuredClone(enlargedPhantom);
    enlargedRevision.id = asset.id;
    const revised = planAssetPublication(
      published.state,
      [...official, ...published.state.records],
      enlargedRevision,
      { ...settings, updateExisting: true, preserveAuthoredColors: false },
    );
    assert.equal(revised.recordVersion, '2');
    const after = loadAssetCatalogue(
      loaded.manifest.generatorVersions.assetCatalogue,
      [...official, ...revised.state.records],
      revised.state,
    );
    assert.deepEqual(after, before);
    assert.equal(
      resolveShipExterior(loaded.gameState.playerShip.design, after)
        .compatibility.preserveAuthoredColors,
      true,
    );
    assert.equal(
      assetFingerprint(resolveShipExterior(design, before)),
      assetFingerprint(resolveShipExterior(design, after)),
    );
    const firstMesh = createGameShipMesh(design, before);
    const loadedMesh = createGameShipMesh(
      loaded.gameState.playerShip.design,
      after,
    );
    const appearance = (root) =>
      root.children.map((mesh) => ({
        position: mesh.position.toArray(),
        rotation: mesh.quaternion.toArray(),
        scale: mesh.scale.toArray(),
        color: mesh.material.color.getHex(),
      }));
    assert.deepEqual(appearance(firstMesh), appearance(loadedMesh));
    assert.deepEqual(
      new THREE.Box3().setFromObject(firstMesh, true),
      new THREE.Box3().setFromObject(loadedMesh, true),
    );
    dispose(firstMesh);
    dispose(loadedMesh);
    assert.throws(() => resolveShipExterior(design, []), /unavailable/);
    assert.throws(
      () => resolveShipExterior({ ...design, exterior: null }, after),
      /reference/,
    );
    assert.throws(
      () => resolveShipExterior({ ...design, family: 'hauler' }, after),
      /incompatible/,
    );
    assert.throws(
      () => resolveShipExterior({ ...design, hullColor: NaN }, after),
      /colors/,
    );
  } finally {
    manager.dispose();
  }
});
