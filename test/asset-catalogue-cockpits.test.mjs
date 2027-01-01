import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CURRENT_ASSET_CATALOGUE_VERSION,
  loadAssetCatalogue,
  savedAssetCatalogueVersion,
  selectShipCockpit,
  validateAssetRecord,
} from '../src/game/assets/assetCatalogue.js';
import {
  generateShipDesign,
  SHIP_FAMILIES,
} from '../src/game/ships/shipGenerator.js';
import {
  COCKPIT_LIMITS,
  inspectCockpitDesign,
  validateCockpitDesign,
  visibilityHalfExtents,
} from '../src/game/ships/cockpitDesign.js';
import { createValidationOverlay } from '../src/game/editor/validationOverlay.js';
import { disposePartMeshes } from '../src/game/editor/preview.js';
import {
  partDocument,
  PILOT_VIEWPOINT_ID,
  validateDocument,
} from '../src/game/editor/design.js';
import { AuthoredCockpit } from '../src/game/ships/cockpit.js';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { FlightCamera } from '../src/engine/cameras/flightCamera.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import { SpaceshipFlightComponent } from '../src/engine/controllers/flightSystem.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import { FlightDemo } from '../src/demos/flightDemo.js';
import { GameEnvironment } from '../src/game/gameEnvironment.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';
import { SaveManager } from '../src/engine/persistence/saveManager.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { createSaveStorage } from '../src/main/saveStorage.js';

const catalogue = loadAssetCatalogue('4');
const example = catalogue.find((record) => record.id === 'cockpit-striker');
const shipDesign = generateShipDesign('cockpit-test', {
  family: 'articulated-striker',
});

test('cockpit registration rejects invalid categories, unapproved families, geometry and viewpoints', () => {
  assert.doesNotThrow(() => validateAssetRecord(example));
  for (const change of [
    (r) => {
      r.compatibility.shipFamilies = [];
    },
    (r) => {
      r.compatibility.shipFamilies = ['unknown'];
    },
    (r) => {
      r.compatibility.shipFamilies = ['delta', 'delta'];
    },
    (r) => {
      delete r.compatibility.shipFamilies;
    },
    (r) => {
      r.compatibility.floraAppearanceVersions = ['3'];
    },
    (r) => {
      r.category = r.document.category = 'ships';
    },
    (r) => {
      r.document.version = 1;
      delete r.document.pilotViewpoint;
    },
    (r) => {
      r.document.pilotViewpoint.rotation = [0, 90, 0];
    },
    (r) => {
      r.document.pilotViewpoint.position[0] = Infinity;
    },
    (r) => {
      r.document.parts[0].position = [0, 0.05, 0];
    },
    (r) => {
      r.document.parts[0].position = [0, 0.05, -2];
    },
    (r) => {
      r.document.parts[0].scale = [100, 100, 100];
    },
    (r) => {
      r.document.parts = [];
    },
  ]) {
    const invalid = structuredClone(example);
    change(invalid);
    assert.throws(() => validateAssetRecord(invalid));
  }
  const tooMany = structuredClone(example.document);
  tooMany.parts = Array.from({ length: 33 }, (_, i) => ({
    ...structuredClone(tooMany.parts[0]),
    id: `part-${i}`,
  }));
  assert.throws(() => validateCockpitDesign(tooMany), /1–32/);
  const obstructed = structuredClone(example.document);
  obstructed.parts[0].position = [0, 0.05, -1];
  assert.throws(
    () => validateCockpitDesign(obstructed),
    /forward visibility cone/,
  );
  for (const category of ['ships', 'stations']) {
    const invalid = structuredClone(
      catalogue.find((r) => r.category === category),
    );
    invalid.procedural = true;
    assert.throws(() => validateAssetRecord(invalid), /not approved/);
  }
});

test('clearance validation covers eye-plane crossings and boundary limits, and cleans up on rejection', () => {
  const document = structuredClone(example.document);
  document.pilotViewpoint.position = [0, 0, 0];
  document.parts = [structuredClone(document.parts[0])];
  const part = document.parts[0];
  part.position = [0.6, 0, -1];
  part.rotation = [0, 0, 0];
  part.shape = { width: 0.1, height: 0.1, length: 2.2, taper: 1, angle: 0 };
  assert.throws(
    () => validateCockpitDesign(document),
    /forward visibility cone/,
  );
  part.position = [0, 1, 2];
  part.shape = { width: 0.1, height: 0.1, length: 0.1, taper: 1, angle: 0 };
  document.pilotViewpoint.rotation = [0, 30, 0];
  assert.doesNotThrow(() => validateCockpitDesign(document));
  document.pilotViewpoint.rotation = [0, 30.01, 0];
  assert.throws(() => validateCockpitDesign(document), /30 degrees/);
  document.pilotViewpoint.rotation = [0, 0, 0];
  part.position = [0.41, 0, 0];
  assert.doesNotThrow(() => validateCockpitDesign(document));
  part.position = [0.39, 0, 0];
  assert.throws(() => validateCockpitDesign(document), /0.35-metre/);

  const originalDispose = THREE.BufferGeometry.prototype.dispose;
  const disposed = new Set();
  THREE.BufferGeometry.prototype.dispose = function () {
    assert.equal(
      disposed.has(this),
      false,
      'each temporary geometry is disposed once',
    );
    disposed.add(this);
    originalDispose.call(this);
  };
  try {
    assert.throws(() => validateCockpitDesign(document), /clearance/);
    assert.equal(
      disposed.size,
      2,
      'part and validation clone are both released on failure',
    );
  } finally {
    THREE.BufferGeometry.prototype.dispose = originalDispose;
  }
});

test('selection is stable across reloads, revisits and source order, and only selects explicitly compatible ships', () => {
  const second = structuredClone(example);
  second.id = second.document.id = 'cockpit-second';
  const candidates = [example, second];
  const choices = Array.from({ length: 40 }, (_, i) => {
    const ship = generateShipDesign(`seed-${i}`, {
      family: 'articulated-striker',
    });
    const first = selectShipCockpit(candidates, ship);
    assert.equal(
      selectShipCockpit(
        candidates.toReversed(),
        JSON.parse(JSON.stringify(ship)),
      ).id,
      first.id,
    );
    assert.equal(selectShipCockpit(candidates, ship).id, first.id);
    return first.id;
  });
  assert.equal(new Set(choices).size, 2);
  for (const family of SHIP_FAMILIES) {
    const selected = selectShipCockpit(
      catalogue,
      generateShipDesign('same-seed', { family }),
    );
    assert.equal(
      selected?.id ?? null,
      family === 'articulated-striker' ? example.id : null,
    );
  }
  const invalid = structuredClone(example);
  invalid.document.parts[0].position = [0, 0, 0];
  assert.throws(() => selectShipCockpit([invalid], shipDesign), /clearance/);
});

test('released snapshots and saved worlds retain their cockpit selection', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), '32x-cockpit-'));
  const generator = new UniverseGenerator();
  const manager = new SaveManager({
    storage: createSaveStorage(directory),
    serializationRegistry: createDefaultSerializationRegistry(),
  });
  try {
    for (const version of ['0', '1', '2', '3', '4']) {
      const universe = generator.generate('cockpit-save', undefined, {
        assetCatalogueVersion: version,
      });
      const navigation = new NavigationState(universe);
      await manager.create(`cockpit-${version}`, {
        manifest: universe.manifest,
        world: { entities: [] },
        gameState: {
          navigation: navigation.serialize(),
          ship: { design: shipDesign },
        },
      });
      const { save } = await manager.load(`cockpit-${version}`, {
        restore: false,
      });
      const restoredVersion = savedAssetCatalogueVersion(
        save.manifest.generatorVersions,
        save.gameState.navigation.generatorVersions,
      );
      assert.equal(restoredVersion, version);
      const restored = generator.generate(
        save.manifest.masterSeed,
        save.manifest.configuration,
        {
          assetCatalogueVersion: restoredVersion,
        },
      );
      assert.equal(
        new NavigationState(restored).restore(save.gameState.navigation),
        true,
      );
      const selected = selectShipCockpit(
        restored.assetCatalogue,
        save.gameState.ship.design,
      );
      assert.equal(selected?.id ?? null, version === '4' ? example.id : null);
      assert.deepEqual(restored.systems, universe.systems);
    }
    assert.equal(savedAssetCatalogueVersion({}, {}), '0');
  } finally {
    manager.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

function flightFixture() {
  const world = new World();
  const player = world.createEntity('character');
  const entity = world.createEntity('ship');
  world.addComponent(player, new TransformComponent());
  world.addComponent(player, new PlayerControllerComponent('character'));
  world.addComponent(player, new ControlTargetComponent());
  const transform = world.addComponent(
    entity,
    new TransformComponent({
      position: new THREE.Vector3(1000, 2000, 3000),
      rotation: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0.2, -0.4, 0.1),
      ),
    }),
  );
  world.addComponent(entity, new ControlTargetComponent());
  const seat = world.addComponent(
    entity,
    new PilotSeatComponent({
      position: new THREE.Vector3(0, 1.3, -2.5),
      context: 'flight',
    }),
  );
  world.addComponent(entity, new SpaceshipFlightComponent());
  const input = {
    contexts: new Map([
      ['character', {}],
      ['flight', {}],
    ]),
    activeDevice: 'gamepad',
    activateContext(name) {
      this.activeContext = name;
    },
  };
  const ownership = new ControllerOwnership(
    world,
    input,
    new ReferenceFrameSystem(world),
  );
  ownership.claimCharacter(player);
  ownership.enterVehicle(player, entity);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
  const engine = {
    world,
    camera,
    renderer: {},
    renderSystem: {
      getInterpolatedTransform: (target) =>
        world.getComponent(target, TransformComponent),
    },
  };
  const flight = Object.assign(Object.create(FlightDemo.prototype), {
    world,
    engine,
    player,
    entity,
    ownership,
    shipDesign,
    camera: new FlightCamera(camera),
    characterCamera: { update() {} },
    ship: new THREE.Group(),
    hud: { speed: {}, thrust: {}, boost: {}, device: {} },
  });
  return {
    world,
    player,
    entity,
    seat,
    input,
    camera,
    flight,
    engine,
    transform,
  };
}

test('cockpit color policy preserves old authored colors and supports deterministic family colors', () => {
  const results = [];
  for (const preserve of [undefined, true, false, false]) {
    const { world, flight, engine } = flightFixture();
    flight.setCockpitDesign(example.document);
    const cockpit = new AuthoredCockpit({
      renderer: engine.renderer, world, flight, document: example.document,
      ...(preserve === undefined ? {} : { preserveAuthoredColors: preserve }),
    });
    results.push(cockpit.root.children.map((mesh) => mesh.material.color.getHex()));
    cockpit.dispose();
    world.dispose();
  }
  assert.deepEqual(results[0], example.document.parts.map((part) => new THREE.Color(part.color).getHex()));
  assert.deepEqual(results[0], results[1]);
  assert.notDeepEqual(results[1], results[2]);
  assert.deepEqual(results[2], results[3]);
});

test('authored camera position/orientation compose with ship pose; chase, free look and boarding stay independent', () => {
  const { world, flight, seat, camera, transform, input, player, entity } =
    flightFixture();
  const document = structuredClone(example.document);
  document.pilotViewpoint.rotation = [5, 10, 3];
  const before = seat.position.clone();
  flight.setCockpitDesign(document);
  flight.camera.mode = 'cockpit';
  flight.update(1 / 60, input);
  const expectedPosition = before
    .clone()
    .add(new THREE.Vector3(...document.pilotViewpoint.position))
    .applyQuaternion(transform.rotation)
    .add(transform.position);
  const expectedRotation = transform.rotation
    .clone()
    .multiply(
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          ...document.pilotViewpoint.rotation.map(THREE.MathUtils.degToRad),
        ),
      ),
    );
  assert.ok(camera.position.distanceTo(expectedPosition) < 1e-9);
  assert.ok(camera.quaternion.angleTo(expectedRotation) < 1e-7);
  assert.deepEqual(seat.position.toArray(), before.toArray());
  assert.deepEqual(seat.rotation.toArray(), [0, 0, 0, 1]);
  const shipRotation = transform.rotation.clone();
  flight.camera.look = { yaw: 0.4, pitch: -0.2 };
  flight.camera.initialized = false;
  flight.update(1 / 60, input);
  assert.ok(camera.quaternion.angleTo(expectedRotation) > 0.1);
  assert.deepEqual(transform.rotation.toArray(), shipRotation.toArray());
  flight.camera.toggle();
  flight.update(1 / 60, input);
  assert.ok(
    camera.position.distanceTo(
      flight.camera.chaseOffset
        .clone()
        .applyQuaternion(transform.rotation)
        .add(transform.position),
    ) < 1e-9,
  );
  flight.ownership.exitVehicle(player);
  assert.equal(input.activeContext, 'character');
  assert.equal(
    world.getComponent(player, PlayerControllerComponent).seat,
    null,
  );
  flight.ownership.enterVehicle(player, entity);
  assert.equal(input.activeContext, 'flight');
  assert.deepEqual(seat.position.toArray(), before.toArray());
  world.dispose();
});

test('game authored presentation keeps the live HUD, follows the ship rather than free look, and disposes owned resources', () => {
  const { world, engine, flight, input, camera, transform, player } =
    flightFixture();
  const classes = () => {
    const values = new Set();
    return {
      contains: (name) => values.has(name),
      toggle: (name, enabled) =>
        enabled ? values.add(name) : values.delete(name),
    };
  };
  const hud = {
    root: { classList: classes(), parentElement: { classList: classes() } },
    getTravelStatus: () => ({
      velocity: 123,
      throttle: 0.5,
      distanceMetres: 4800,
    }),
  };
  const game = Object.assign(Object.create(GameEnvironment.prototype), {
    engine,
    travel: { flight, universe: { assetCatalogue: catalogue }, hud },
  });
  game.initializeCockpit();
  assert.ok(game.cockpit instanceof AuthoredCockpit);
  flight.camera.mode = 'cockpit';
  flight.update(1 / 60, input);
  game.cockpit.update();
  assert.equal(game.cockpit.root.visible, true);
  assert.equal(hud.root.classList.contains('navigation-hud--cockpit'), false);
  assert.equal(
    hud.root.parentElement.classList.contains('is-cockpit-view'),
    false,
  );
  assert.equal(hud.getTravelStatus().velocity, 123);
  const root = game.cockpit.root;
  const rootPose = root.quaternion.clone();
  flight.camera.look.yaw = 0.6;
  flight.camera.initialized = false;
  flight.update(1 / 60, input);
  game.cockpit.update();
  assert.ok(camera.quaternion.angleTo(rootPose) > 0.1);
  assert.ok(root.quaternion.angleTo(transform.rotation) < 1e-7);
  assert.ok(
    root.position.distanceTo(
      flight.cockpitAnchor
        .clone()
        .applyQuaternion(transform.rotation)
        .add(transform.position),
    ) < 1e-9,
  );
  const geometries = [];
  const materials = [];
  root.traverse((mesh) => {
    mesh.geometry?.addEventListener('dispose', () =>
      geometries.push(mesh.name),
    );
    mesh.material?.addEventListener('dispose', () => materials.push(mesh.name));
  });
  assert.equal(root.children.length, example.document.parts.length);
  assert.equal(root.getObjectByName('@pilot-viewpoint'), undefined);
  flight.camera.toggle();
  game.cockpit.update();
  assert.equal(root.visible, false);
  flight.camera.toggle();
  flight.ownership.exitVehicle(player);
  game.cockpit.update();
  assert.equal(root.visible, false);
  world.removeSystem(game.cockpit);
  assert.equal(engine.renderer.cockpitScene, null);
  assert.equal(geometries.length, example.document.parts.length);
  assert.equal(materials.length, example.document.parts.length);
  world.dispose();
});

test('cockpit inspection lists every conflict and agrees with registration checks', () => {
  const document = structuredClone(example.document);
  assert.deepEqual(inspectCockpitDesign(document).issues, []);
  const [first, second] = document.parts;
  first.position = [0, 0, -2];
  second.position = [0, 0, -0.1];
  const report = inspectCockpitDesign(document);
  assert.equal(report.parts.length, document.parts.length);
  assert.deepEqual(
    report.parts.filter((part) => part.conflicting).map((part) => part.id),
    [first.id, second.id],
  );
  assert.deepEqual(
    report.issues
      .filter((issue) => issue.partId === second.id)
      .map((issue) => issue.rule),
    ['eye-clearance', 'forward-visibility'],
  );
  assert.throws(() => validateCockpitDesign(document), {
    message: report.issues[0].message,
  });
});

test('inspection bounds follow part transforms and the pilot viewpoint', () => {
  const document = structuredClone(example.document);
  document.parts = [document.parts[0]];
  Object.assign(document.parts[0], {
    position: [0, -2, -3],
    rotation: [0, 0, 90],
    scale: [2, 1, 1],
    shape: { width: 1, height: 0.5, length: 0.2, taper: 1, angle: 0 },
  });
  document.pilotViewpoint = { position: [0, 0, 0], rotation: [0, 0, 0] };
  const near = (vector, expected) =>
    vector
      .toArray()
      .forEach((value, i) =>
        assert.ok(Math.abs(value - expected[i]) < 1e-6, `${value}`),
      );
  let report = inspectCockpitDesign(document);
  near(report.parts[0].bounds.getSize(new THREE.Vector3()), [0.5, 2, 0.2]);
  near(report.parts[0].bounds.getCenter(new THREE.Vector3()), [0, -2, -3]);
  assert.deepEqual(report.issues, []);

  document.pilotViewpoint.position = [0, -2, 0];
  report = inspectCockpitDesign(document);
  near(report.parts[0].bounds.getCenter(new THREE.Vector3()), [0, 0, -3]);
  assert.equal(report.issues[0].rule, 'forward-visibility');

  document.pilotViewpoint = { position: [0, 0, 0], rotation: [0, 90, 0] };
  report = inspectCockpitDesign(document);
  near(report.parts[0].bounds.getCenter(new THREE.Vector3()), [3, -2, 0]);
  assert.equal(report.issues[0].partId, PILOT_VIEWPOINT_ID);
});

test('validation overlay draws the validator volumes in the eye frame and cleans up', () => {
  const document = structuredClone(example.document);
  document.parts[0].position = [0, 0, -2];
  document.pilotViewpoint.rotation = [5, 10, 0];
  const report = inspectCockpitDesign(document);
  const overlay = createValidationOverlay(report);
  assert.ok(overlay.position.distanceTo(report.pose.position) < 1e-9);
  assert.ok(overlay.quaternion.angleTo(report.pose.rotation) < 1e-7);
  const outline = overlay.getObjectByName('visibility').geometry;
  outline.computeBoundingBox();
  const depth = COCKPIT_LIMITS.visibilityDistance;
  const { x, y } = visibilityHalfExtents(depth);
  const actual = [
    ...outline.boundingBox.min.toArray(),
    ...outline.boundingBox.max.toArray(),
  ];
  [-x, -y, -depth, x, y, 0].forEach((value, i) =>
    assert.ok(Math.abs(actual[i] - value) < 1e-5),
  );
  for (const part of report.parts) {
    const box = overlay.getObjectByName(`bounds:${part.id}`);
    assert.ok(
      box.position.distanceTo(part.bounds.getCenter(new THREE.Vector3())) < 1e-6,
    );
    assert.equal(
      box.material.color.getHex(),
      part.conflicting ? 0xff5d5d : 0x5be38a,
    );
  }

  // Pilot view keeps only the view limits and conflicting bounds.
  const pilot = createValidationOverlay(report, { pilotView: true });
  assert.equal(pilot.getObjectByName('eye-clearance'), undefined);
  assert.equal(
    pilot.children.length,
    1 + report.parts.filter((part) => part.conflicting).length,
  );

  const root = new THREE.Group();
  root.add(overlay, pilot);
  let owned = 0;
  let disposed = 0;
  root.traverse((object) => {
    for (const resource of [object.geometry, object.material]) {
      if (!resource) continue;
      owned++;
      resource.addEventListener('dispose', () => disposed++);
    }
  });
  disposePartMeshes(root);
  assert.equal(disposed, owned);
});

function fakeCanvas() {
  const text = [];
  return {
    text,
    getContext: () => ({
      fillRect: () => (text.length = 0),
      fillText: (value) => text.push(value),
    }),
  };
}

const USER_COCKPIT = '0296a58e-c31a-4cfc-b1e3-abec6216bcf5';
const userCockpit = (version) =>
  loadAssetCatalogue(version).find((record) => record.id === USER_COCKPIT);

test('turning, translation and origin rebases do not slide an authored interior across the view', () => {
  const { world, engine, flight, camera, transform, input } = flightFixture();
  const { document } = userCockpit('6');
  flight.setCockpitDesign(document);
  flight.camera.mode = 'cockpit';
  const cockpit = new AuthoredCockpit({
    renderer: engine.renderer,
    world,
    flight,
    document,
    createCanvas: fakeCanvas,
  });
  const part = cockpit.root.getObjectByName(document.parts[1].id);
  const seen = () => {
    cockpit.update();
    cockpit.root.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    return part
      .getWorldPosition(new THREE.Vector3())
      .applyMatrix4(camera.matrixWorldInverse);
  };
  const turn = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0.008, 0.025, 0.02),
  );
  flight.update(1 / 60, input);
  const rest = seen();
  const steering = flight.world.getComponent(
    flight.entity,
    SpaceshipFlightComponent,
  ).steering;
  steering.set(1, 1, 0);
  const { cockpitSwayDistance, cockpitSwayRoll, cockpitSwayAngle } =
    flight.camera;
  const bound =
    cockpitSwayDistance * Math.SQRT2 +
    rest.length() * (cockpitSwayRoll + 2 * cockpitSwayAngle);
  let maximum = 0;
  for (let frame = 0; frame < 240; frame++) {
    transform.rotation.multiply(turn);
    transform.position.z -= 40;
    if (frame === 120) transform.position.set(0, 0, 0);
    flight.update(1 / 60, input);
    maximum = Math.max(maximum, seen().distanceTo(rest));
  }
  assert.ok(maximum > 0.01, 'a subtle sway remains');
  assert.ok(maximum <= bound, `${maximum} exceeds ${bound}`);
  steering.set(0, 0, 0);
  flight.camera.look.yaw = 0.6;
  for (let frame = 0; frame < 240; frame++) flight.update(1 / 60, input);
  assert.ok(seen().distanceTo(rest) > 1, 'free look still looks around');
  flight.camera.look.yaw = 0;
  flight.camera.toggle();
  flight.update(1 / 60, input);
  flight.camera.toggle();
  flight.update(1 / 60, input);
  assert.ok(seen().distanceTo(rest) < 1e-6, 'view switching does not jump');
  cockpit.dispose();
  world.dispose();
});

test('display purposes require version 3 display parts', () => {
  const document = structuredClone(userCockpit('6').document);
  assert.doesNotThrow(() => validateCockpitDesign(document));
  const [panel, display] = document.parts;
  for (const change of [
    (copy) => (copy.version = 2),
    (copy) => (copy.parts[1].instrument = 'radar'),
    (copy) => (copy.parts[0].instrument = 'flight'),
  ]) {
    const invalid = structuredClone(document);
    change(invalid);
    assert.throws(() => validateDocument(invalid));
  }
  assert.equal(panel.type, 'panel');
  const saved = partDocument(document, display);
  assert.equal(saved.parts[0].instrument, undefined);
});

test('authored screens show live telemetry, handle missing data and release textures', () => {
  const { world, engine, flight, input } = flightFixture();
  const { document } = userCockpit('6');
  flight.setCockpitDesign(document);
  flight.camera.mode = 'cockpit';
  flight.update(1 / 60, input);
  let status = null;
  let altitude = null;
  const canvases = [];
  const cockpit = new AuthoredCockpit({
    renderer: engine.renderer,
    world,
    flight,
    document,
    getStatus: () => status,
    getAltitude: () => altitude,
    createCanvas: () => (canvases.push(fakeCanvas()), canvases.at(-1)),
  });
  const screen = (purpose) =>
    cockpit.screens.find((item) => item.purpose === purpose).canvas.text;
  cockpit.update();
  assert.deepEqual(screen('flight'), [
    'SPEED',
    '--',
    'THROTTLE',
    '--',
    'ALT / R',
    '--',
  ]);
  assert.deepEqual(screen('navigation'), ['TARGET', '--', 'DIST', '--']);
  status = {
    velocity: 123,
    throttle: 0.5,
    destinationName: 'Vega',
    destinationDistanceLy: 2,
  };
  altitude = 4800;
  cockpit.update();
  assert.deepEqual(screen('flight'), [
    'SPEED',
    '123 M/S',
    'THROTTLE',
    '50%',
    'ALT / R',
    '4.8 KM',
  ]);
  assert.deepEqual(screen('navigation'), [
    'TARGET',
    'VEGA',
    'DIST',
    '2.00 LY',
  ]);
  let released = 0;
  for (const { mesh } of cockpit.screens) {
    assert.ok(mesh.parent, 'screen follows its authored part');
    for (const resource of [
      mesh.geometry,
      mesh.material,
      mesh.material.map,
    ])
      resource.addEventListener('dispose', () => released++);
  }
  cockpit.dispose();
  assert.equal(released, 6);
  world.dispose();
});

test('catalogue 7 gives every ship family the one authored cockpit', () => {
  const current = loadAssetCatalogue(CURRENT_ASSET_CATALOGUE_VERSION);
  for (const family of SHIP_FAMILIES) {
    const ship = generateShipDesign(`only-${family}`, { family });
    const chosen = selectShipCockpit(current, ship);
    assert.equal(chosen.id, USER_COCKPIT);
    assert.equal(chosen.version, '3');
  }
});

test('older designs stay decorative and catalogue 6 upgrades only new games', () => {
  const { world, engine, flight } = flightFixture();
  for (const version of ['4', '5'])
    assert.deepEqual(
      loadAssetCatalogue(version)
        .filter((record) => record.category === 'cockpits')
        .map((record) => record.document.version)
        .filter((documentVersion) => documentVersion === 3),
      [],
    );
  const old = userCockpit('5');
  assert.equal(old.version, '1');
  assert.equal(userCockpit('6').version, '2');
  flight.setCockpitDesign(old.document);
  const cockpit = new AuthoredCockpit({
    renderer: engine.renderer,
    world,
    flight,
    document: old.document,
    createCanvas: () => assert.fail('decorative displays create no canvas'),
  });
  assert.equal(cockpit.screens.length, 0);
  cockpit.dispose();
  for (let seed = 0; seed < 20; seed++) {
    const ship = generateShipDesign(`upgrade-${seed}`, {
      family: 'articulated-striker',
    });
    assert.equal(
      selectShipCockpit(loadAssetCatalogue('6'), ship).id,
      selectShipCockpit(loadAssetCatalogue('5'), ship).id,
    );
  }
  world.dispose();
});
