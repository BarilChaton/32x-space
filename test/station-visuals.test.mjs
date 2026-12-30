import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import {
  initializeSettledStations,
  starterStationId,
} from '../src/game/stations/stationGenerator.js';
import {
  getStationVisualOffset,
  StationVisuals,
} from '../src/game/stations/stationVisuals.js';
import {
  getStationDestination,
  getStarterStationOffset,
} from '../src/game/stations/stationPositions.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import {
  generateExteriorBays,
  StationPortReservations,
} from '../src/game/stations/stationLayout.js';
import { generateStationInterior } from '../src/game/stations/stationInterior.js';
import { StationTradeFleet } from '../src/game/economy/stationTradeFleet.js';
import {
  generateStationInteriorDetails,
  stationConsolePosition,
} from '../src/game/stations/stationInteriorDetails.js';

test('each generated bay has tall enclosed walls and a clear full-height docking shaft', () => {
  const options = { seed: 'shell', stationId: 'station' };
  const bays = generateExteriorBays(options);
  const interior = generateStationInterior({ ...options, bays });
  const boxes = interior.solidParts.map((part) =>
    new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(...part.position),
      new THREE.Vector3(...part.size),
    ),
  );
  for (const bay of bays) {
    const [x, y, z] = bay.position;
    for (const [dx, dz] of [
      [-51, 0],
      [51, 0],
      [0, -51],
      [0, 51],
    ]) {
      assert.ok(
        boxes.some((box) =>
          box.containsPoint(new THREE.Vector3(x + dx, y + 30, z + dz)),
        ),
        `${bay.id} upper wall`,
      );
    }
    for (const [dx, dz] of [
      [-41, 0],
      [41, 0],
      [0, -41],
      [0, 41],
    ]) {
      assert.ok(
        boxes.some((box) =>
          box.containsPoint(new THREE.Vector3(x + dx, y + 75, z + dz)),
        ),
        `${bay.id} roof`,
      );
    }
    const shaft = new THREE.Box3(
      new THREE.Vector3(x - 28, y + 0.1, z - 28),
      new THREE.Vector3(x + 28, y + bay.gateHeight + 100, z + 28),
    );
    assert.ok(
      boxes.every((box) => !box.intersectsBox(shaft)),
      bay.id,
    );
  }
});

test('compact corridors shorten every route while legacy layouts stay unchanged', () => {
  const options = { seed: 'compact', stationId: 'station' };
  const layouts = [4, 5].map((layoutVersion) => {
    const bays = generateExteriorBays({ ...options, layoutVersion });
    const interior = generateStationInterior({
      ...options,
      bays,
      layoutVersion,
    });
    return { bays, interior };
  });
  const [legacy, compact] = layouts;
  assert.equal(legacy.interior.version, 1);
  assert.equal(compact.interior.version, 2);
  assert.deepEqual(
    legacy.bays.slice(1).map((bay) => bay.position.map(Math.abs)),
    Array(4).fill([360, 200, 320]),
  );
  assert.deepEqual(
    compact.bays.map((bay) => bay.id),
    legacy.bays.map((bay) => bay.id),
  );

  const walkLength = (bay) =>
    Math.abs(bay.position[0]) + Math.abs(bay.position[2]);
  for (const [index, bay] of compact.bays.slice(1).entries()) {
    assert.ok(walkLength(bay) <= walkLength(legacy.bays[index + 1]) * 0.6);
  }

  for (const { bays, interior } of layouts) {
    const boxes = interior.solidParts.map((part) =>
      new THREE.Box3().setFromCenterAndSize(
        new THREE.Vector3(...part.position),
        new THREE.Vector3(...part.size),
      ),
    );
    const blocked = ([x, z]) => {
      const body = new THREE.Box3(
        new THREE.Vector3(x - 0.5, interior.floorY + 0.1, z - 0.5),
        new THREE.Vector3(x + 0.5, interior.floorY + 2, z + 0.5),
      );
      return boxes.some((box) => box.intersectsBox(body));
    };
    const walk = (points) => {
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
        for (let step = 0; step <= steps; step++) {
          const t = step / steps;
          const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          assert.ok(!blocked(point), `route blocked at ${point}`);
        }
      }
    };
    for (const bay of bays.slice(1)) {
      const [x, , z] = bay.position;
      walk([
        [0, 0],
        [0, z],
        [x, z],
      ]);
    }
    const [consoleX, , consoleZ] = stationConsolePosition(interior);
    walk([
      [0, 0],
      [0, consoleZ],
      [consoleX - 1.5, consoleZ],
    ]);

    // Hangars and the shared room stay separate, with space for their walls.
    const rooms = interior.regions.filter(
      (region) => region.bayId || region === interior.regions.at(-1),
    );
    for (const [i, a] of rooms.entries()) {
      for (const b of rooms.slice(i + 1)) {
        assert.ok(
          a.maxX + 4 < b.minX ||
            b.maxX + 4 < a.minX ||
            a.maxZ + 4 < b.minZ ||
            b.maxZ + 4 < a.minZ,
          'rooms overlap',
        );
      }
    }
  }
});

test('station details vary deterministically by seed and role and keep room walkways clear', () => {
  const options = { seed: 'details', stationId: 'station', role: 'industrial' };
  const bays = generateExteriorBays(options);
  const interior = generateStationInterior({ ...options, bays });
  const generate = (overrides = {}) =>
    generateStationInteriorDetails({
      ...options,
      interior,
      bays,
      ...overrides,
    });
  const details = generate();
  assert.deepEqual(details, generate());
  assert.notDeepEqual(details, generate({ seed: 'other' }));
  assert.notDeepEqual(details, generate({ role: 'mining' }));
  for (const kind of [
    'rib',
    'panel',
    'light',
    'safety',
    'walkway',
    'bench',
    'planter',
    'crate',
    'console',
  ]) {
    assert.ok(
      details.some((detail) => detail.kind === kind),
      kind,
    );
  }
  const furniture = details.filter((detail) =>
    ['bench', 'planter', 'crate', 'console'].includes(detail.kind),
  );
  for (const detail of furniture) {
    assert.ok(Math.abs(detail.position[0]) - detail.size[0] / 2 > 6);
    assert.ok(detail.position[1] - detail.size[1] / 2 >= interior.floorY);
    assert.ok(detail.position[1] + detail.size[1] / 2 < interior.floorY + 3);
  }
});

test('every role has a marked, approachable shared-room service console', () => {
  for (const role of ['mining', 'refinery', 'industrial']) {
    for (const seed of ['room-a', 'room-b', 'room-c']) {
      const options = { seed, stationId: 'station', role };
      const bays = generateExteriorBays(options);
      const interior = generateStationInterior({ ...options, bays });
      const details = generateStationInteriorDetails({ ...options, interior, bays });
      const [x, , z] = stationConsolePosition(interior);
      assert.ok(details.some((detail) => detail.kind === 'console' && detail.position[0] === x && detail.position[2] === z));
      assert.ok(details.some((detail) => detail.kind === 'service-marker'));
      for (const kind of ['room-panel', 'room-support', 'room-light', 'room-safety']) {
        assert.ok(details.some((detail) => detail.kind === kind), kind);
      }
      const approach = new THREE.Box3(
        new THREE.Vector3(0, interior.floorY + 0.1, z - 1.5),
        new THREE.Vector3(x - 0.7, interior.floorY + 2, z + 1.5),
      );
      for (const detail of details) {
        const bounds = new THREE.Box3().setFromCenterAndSize(
          new THREE.Vector3(...detail.position),
          new THREE.Vector3(...detail.size),
        );
        assert.equal(bounds.intersectsBox(approach), false, detail.kind);
      }
    }
  }
});

test('seeded corridor details leave bay exits, shared room and central routes clear', () => {
  for (const seed of ['corridor-a', 'corridor-b', 'corridor-c']) {
    const options = { seed, stationId: 'station', role: 'industrial' };
    const bays = generateExteriorBays(options);
    const interior = generateStationInterior({ ...options, bays });
    const generate = (override = {}) =>
      generateStationInteriorDetails({
        ...options,
        bays,
        interior,
        ...override,
      }).filter((detail) => detail.kind.startsWith('corridor-'));
    const details = generate();
    assert.deepEqual(details, generate());
    assert.notDeepEqual(details, generate({ seed: `${seed}-other` }));
    for (const kind of [
      'corridor-support',
      'corridor-panel',
      'corridor-ceiling-light',
      'corridor-door-accent',
    ]) {
      assert.ok(
        details.some((detail) => detail.kind === kind),
        kind,
      );
    }
    assert.ok(
      details.some((detail) =>
        ['corridor-bench', 'corridor-crate', 'corridor-maintenance'].includes(
          detail.kind,
        ),
      ),
    );
    const corridors = interior.regions.filter(
      (region) =>
        !region.bayId &&
        (region.maxX - region.minX === 12) !==
          (region.maxZ - region.minZ === 12),
    );
    for (const detail of details) {
      const box = new THREE.Box3()
        .setFromCenterAndSize(
          new THREE.Vector3(),
          new THREE.Vector3(...detail.size),
        )
        .applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(...detail.position),
            new THREE.Quaternion().setFromEuler(
              new THREE.Euler(...(detail.rotation ?? [0, 0, 0])),
            ),
            new THREE.Vector3(1, 1, 1),
          ),
        );
      for (const region of interior.regions.filter(
        (item) => item.bayId || item === interior.regions.at(-1),
      )) {
        assert.ok(
          box.max.x <= region.minX ||
            box.min.x >= region.maxX ||
            box.max.z <= region.minZ ||
            box.min.z >= region.maxZ,
          `${detail.kind} must not intrude into bays or the shared room`,
        );
      }
      for (const corridor of corridors) {
        const alongX = corridor.maxZ - corridor.minZ === 12;
        const route = new THREE.Box3(
          new THREE.Vector3(
            alongX ? corridor.minX : (corridor.minX + corridor.maxX) / 2 - 3.5,
            interior.floorY + 0.1,
            alongX ? (corridor.minZ + corridor.maxZ) / 2 - 3.5 : corridor.minZ,
          ),
          new THREE.Vector3(
            alongX ? corridor.maxX : (corridor.minX + corridor.maxX) / 2 + 3.5,
            interior.floorY + 2.2,
            alongX ? (corridor.minZ + corridor.maxZ) / 2 + 3.5 : corridor.maxZ,
          ),
        );
        assert.equal(box.intersectsBox(route), false, detail.kind);
      }
      if (['corridor-bench', 'corridor-crate'].includes(detail.kind)) {
        assert.ok(detail.size[1] <= 1);
        assert.ok(Math.max(detail.size[0], detail.size[2]) <= 2);
      }
    }
    assert.ok(
      generateStationInteriorDetails({ ...options, bays, interior }).some(
        (detail) => detail.kind === 'walkway' && detail.material === 'cyan',
      ),
      'corridors retain cyan floor lights',
    );
  }
});

test('generated interior geometry is deterministic without changing bay identities or approaches', () => {
  const options = { seed: 'interior-seed', stationId: 'station' };
  const bays = generateExteriorBays(options);
  const original = structuredClone(bays);
  const first = generateStationInterior({ ...options, bays });
  assert.deepEqual(first, generateStationInterior({ ...options, bays }));
  assert.notDeepEqual(
    first,
    generateStationInterior({ ...options, seed: 'other', bays }),
  );
  assert.deepEqual(bays, original);
  for (const bay of bays) {
    const dock = new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(...bay.position).add(new THREE.Vector3(0, 20, 0)),
      new THREE.Vector3(...bay.maxSize),
    );
    for (const part of first.solidParts) {
      assert.equal(
        dock.intersectsBox(
          new THREE.Box3().setFromCenterAndSize(
            new THREE.Vector3(...part.position),
            new THREE.Vector3(...part.size),
          ),
        ),
        false,
        `${bay.id} docking shaft must remain open`,
      );
    }
  }
});

test('exterior bay layouts are deterministic, distinct and independently reservable', () => {
  const options = { seed: 'seed', stationId: 'station' };
  const bays = generateExteriorBays(options);
  assert.deepEqual(bays, generateExteriorBays(options));
  assert.notDeepEqual(
    bays,
    generateExteriorBays({ ...options, seed: 'other' }),
  );
  assert.equal(new Set(bays.map((bay) => bay.id)).size, bays.length);
  assert.equal(
    new Set(bays.map((bay) => bay.position.join(','))).size,
    bays.length,
  );
  assert.ok(bays.every((bay) => bay.parentId === 'station/core'));
  const reservations = new StationPortReservations(bays);
  assert.equal(reservations.reserve(bays[1].id, 'ship-a', [12, 5, 20]), true);
  assert.equal(reservations.reserve(bays[1].id, 'ship-b', [12, 5, 20]), false);
  assert.equal(reservations.reserve(bays[2].id, 'ship-a', [12, 5, 20]), false);
  assert.equal(reservations.reserve(bays[2].id, 'ship-b', [100, 5, 20]), false);
  assert.equal(reservations.release(bays[1].id, 'ship-b'), false);
  assert.equal(reservations.release(bays[1].id, 'ship-a'), true);
  assert.equal(reservations.reserve(bays[1].id, 'ship-b', [12, 5, 20]), true);
});

function createStationFixture() {
  const generator = new UniverseGenerator({
    starSystemCount: 80,
    stationGeneration: { minimumCount: 3, maximumCount: 3 },
  });
  const universe = generator.generate('station-visuals');
  const starter = initializeSettledStations(universe, generator);
  return { generator, universe, starter };
}

function stationBoxes(visual) {
  return visual.group.children.flatMap((mesh) =>
    (mesh.userData.stationBoxes ?? []).map((box) => ({ ...box, mesh })),
  );
}

function createScene() {
  const children = [];
  return {
    children,
    add(object) {
      children.push(object);
    },
    remove(object) {
      const index = children.indexOf(object);
      if (index >= 0) children.splice(index, 1);
    },
  };
}

test('hangar guides track shared reservations, station transforms and cleanup across layouts', () => {
  const { generator, universe, starter } = createStationFixture();
  const solarSystem = generator.generateSolarSystem(universe, starter.systemId);
  for (const layoutVersion of [1, 4, 5]) {
    const reservations = new Map();
    const demo = {
      stationLayoutVersion: layoutVersion,
      engine: { world: {} },
      getStationPortReservations(id) {
        if (!reservations.has(id)) {
          reservations.set(id, new StationPortReservations(generateExteriorBays({
            seed: universe.query.findByIdentifier(starter.systemId).seed,
            stationId: id,
            layoutVersion,
          })));
        }
        return reservations.get(id);
      },
    };
    const scene = createScene();
    const visuals = new StationVisuals(scene, universe, demo);
    visuals.setActiveSystem(starter.systemId, solarSystem);
    const visual = visuals.visuals[0];
    const guide = visual.hangarGuides;
    const [core, glow] = guide.meshes;
    assert.equal(core.geometry, glow.geometry);
    assert.equal(core.count, visual.bays.length * guide.segmentsPerBay);
    assert.equal(guide.meshes.length, 2);
    assert.equal(visual.group.children.includes(core), true);
    assert.deepEqual(new THREE.Raycaster().intersectObject(core), []);
    const matrix = new THREE.Matrix4();
    glow.geometry.computeBoundingBox();
    for (const [bayIndex, bay] of visual.bays.entries()) {
      const shaft = new THREE.Box3(
        new THREE.Vector3(bay.position[0] - 32, bay.position[1] + bay.gateHeight, bay.position[2] - 32),
        new THREE.Vector3(bay.position[0] + 32, bay.position[1] + bay.gateHeight + 80, bay.position[2] + 32),
      );
      for (let index = 0; index < guide.segmentsPerBay; index++) {
        glow.getMatrixAt(bayIndex * guide.segmentsPerBay + index, matrix);
        const bounds = glow.geometry.boundingBox.clone().applyMatrix4(matrix);
        assert.equal(bounds.intersectsBox(shaft), false, 'guide stays outside the shaft');
      }
    }
    const color = (bayIndex, mesh = core) => {
      const result = new THREE.Color();
      mesh.getColorAt(bayIndex * guide.segmentsPerBay, result);
      return result.getHex();
    };
    assert.equal(color(0), 0x55aaff);
    assert.equal(color(1), 0x55aaff);
    const [first, second] = visual.bays;
    assert.equal(visual.portReservations.reserve(first.id, 'player', [12, 5, 20]), true);
    assert.equal(visual.portReservations.reserve(second.id, 'ai', [12, 5, 20]), true);
    visuals.update(1, () => new THREE.Vector3(10, 20, 30));
    assert.equal(color(0), 0xff3d3d);
    assert.equal(color(1), 0xff3d3d);
    assert.equal(color(1, glow), 0xff3d3d);
    assert.equal(color(2), 0x55aaff);
    assert.equal(visual.portReservations.release(first.id, 'player'), true);
    visuals.update(1, () => new THREE.Vector3(-500, 60, 700));
    assert.equal(color(0), 0x55aaff);
    assert.equal(color(1), 0xff3d3d);
    const trader = (id, bayId) => ({
      id,
      bayId,
      stationId: visual.id,
      getReservations: () => visual.portReservations,
    });
    StationTradeFleet.replaceReservations(
      { traders: [trader('ai', second.id)] },
      { traders: [trader('restored-ai', first.id)] },
    );
    visuals.update(1, () => new THREE.Vector3(-500, 60, 700));
    assert.equal(color(0), 0xff3d3d);
    assert.equal(color(1), 0x55aaff);
    assert.equal(visual.portReservations.release(first.id, 'restored-ai'), true);
    visuals.update(1, () => new THREE.Vector3(-500, 60, 700));
    assert.equal(color(0), 0x55aaff);
    assert.deepEqual(visual.group.position, visual.offset.clone().add(new THREE.Vector3(-500, 60, 700)));
    assert.equal(core.parent, visual.group);

    const disposed = [];
    for (const [name, resource] of [
      ['geometry', guide.geometry],
      ['core', core],
      ['glow', glow],
      ['core material', guide.materials[0]],
      ['glow material', guide.materials[1]],
    ]) {
      resource.addEventListener('dispose', () => disposed.push(name));
    }
    // The test demo has no physics; no colliders were created.
    visuals.clear();
    assert.deepEqual(disposed.sort(), ['core', 'core material', 'geometry', 'glow', 'glow material'].sort());
    assert.equal(core.parent, null);
    assert.equal(scene.children.length, 0);
  }
});

test('corridor roofs and hangar walls have no coplanar rendered junction faces', () => {
  const { generator, universe, starter } = createStationFixture();
  const visuals = new StationVisuals(createScene(), universe);
  try {
    visuals.setActiveSystem(
      starter.systemId,
      generator.generateSolarSystem(universe, starter.systemId),
    );
    for (const visual of visuals.visuals) {
      const boxes = stationBoxes(visual);
      const walls = boxes.filter(
        (box) => box.stationInteriorPart?.omitBottom,
      );
      const roofs = boxes.filter((box) => {
        const part = box.stationInteriorPart;
        return (
          part?.surface === 'ceiling' &&
          part.position[1] === visual.interior.floorY + 9
        );
      });
      assert.equal(walls.length, visual.bays.length * 4);
      const hasNormal = ({ mesh, start, count }, axis, sign) => {
        const normals = mesh.geometry.getAttribute('normal');
        return Array.from(
          mesh.geometry.index.array.slice(start, start + count),
        ).some((index) => normals.getComponent(index, axis) === sign);
      };
      let junctions = 0;
      for (const wall of walls) {
        const part = wall.stationInteriorPart;
        assert.equal(wall.count, 30);
        assert.equal(
          hasNormal(wall, 1, -1),
          false,
          'wall underside was removed',
        );
        assert.ok(
          visual.solidParts.some(
            (collider) =>
              collider.position.equals(new THREE.Vector3(...part.position)) &&
              collider.halfExtents.equals(
                new THREE.Vector3(...part.size).multiplyScalar(0.5),
              ),
          ),
          'wall collider remains a complete box',
        );
        for (const roof of roofs) {
          const other = roof.stationInteriorPart;
          assert.equal(hasNormal(roof, 1, -1), true, 'roof underside remains');
          for (const axis of [0, 2]) {
            const otherAxes = [0, 1, 2].filter((value) => value !== axis);
            const overlaps = otherAxes.every(
              (value) =>
                Math.min(
                  part.position[value] + part.size[value] / 2,
                  other.position[value] + other.size[value] / 2,
                ) >
                Math.max(
                  part.position[value] - part.size[value] / 2,
                  other.position[value] - other.size[value] / 2,
                ),
            );
            for (const sign of [-1, 1]) {
              const wallPlane =
                part.position[axis] + (sign * part.size[axis]) / 2;
              const roofPlane =
                other.position[axis] + (sign * other.size[axis]) / 2;
              if (
                overlaps &&
                wallPlane === roofPlane &&
                hasNormal(wall, axis, sign)
              ) {
                junctions++;
                assert.equal(
                  hasNormal(roof, axis, sign),
                  false,
                  'roof end cap must not coincide with wall face',
                );
              }
            }
          }
        }
      }
      assert.ok(junctions > 0, 'fixture includes corridor-to-hangar junctions');
    }
  } finally {
    visuals.dispose();
  }
});

test('station placement is deterministic and depends on its body and system seed', () => {
  const { generator, universe } = createStationFixture();
  const station = universe.stations.find(
    (record) => !record.id.startsWith('starter-station:'),
  );
  const system = universe.query.findByIdentifier(station.systemId);
  const solarSystem = generator.generateSolarSystem(universe, system.id);
  const body = [
    ...solarSystem.planets,
    ...solarSystem.moons,
    ...solarSystem.stars,
  ].find((candidate) => candidate.id === station.bodyId);
  const first = getStationVisualOffset(station, system, body);
  const repeated = getStationVisualOffset(station, system, body);
  const changedSystem = getStationVisualOffset(
    station,
    { ...system, seed: `${system.seed}-different` },
    body,
  );
  const changedBody = getStationVisualOffset(station, system, {
    ...body,
    seed: `${body.seed}-different`,
  });

  assert.deepEqual(first, repeated);
  assert.notDeepEqual(first, changedSystem);
  assert.notDeepEqual(first, changedBody);
  const radiusMetres = body.radiusKm
    ? body.radiusKm * 1_000
    : body.radiusSolar * 695_700_000;
  const isStar = Number.isFinite(body.radiusSolar);
  assert.ok(
    Math.abs(
      first.length() -
        (radiusMetres +
          Math.max(
            isStar ? radiusMetres * 2 : radiusMetres * 0.12,
            isStar ? 5_000_000 : 100_000,
          )),
    ) < 1e-6,
  );
});

test('only active-system station visuals are loaded and prior visuals are cleaned up', () => {
  const { generator, universe, starter } = createStationFixture();
  const scene = createScene();
  const visuals = new StationVisuals(scene, universe);
  const starterSystem = generator.generateSolarSystem(
    universe,
    starter.systemId,
  );
  const starterRecords = universe.stations.filter(
    (station) => station.systemId === starter.systemId,
  );
  const starterVisualCount = starterRecords.filter(
    (station) =>
      station.id !== starterStationId(station.systemId, station.bodyId),
  ).length;

  visuals.setActiveSystem(starter.systemId, starterSystem);
  assert.equal(visuals.visuals.length, starterVisualCount);
  assert.equal(scene.children.length, starterVisualCount);
  assert.ok(
    visuals.visuals.every(
      (visual) =>
        !visual.group.userData.stationId.startsWith('starter-station:'),
    ),
  );

  const bodyPosition = new THREE.Vector3(10, 20, 30);
  visuals.update(0.5, (bodyId, alpha) => {
    assert.equal(alpha, 0.5);
    return starterSystem.planets
      .concat(starterSystem.moons, starterSystem.stars)
      .some((body) => body.id === bodyId)
      ? bodyPosition
      : null;
  });
  for (const visual of visuals.visuals) {
    const system = universe.query.findByIdentifier(starter.systemId);
    const corridorDetails = generateStationInteriorDetails({
      seed: system.seed,
      stationId: visual.id,
      role: visual.role,
      interior: visual.interior,
      bays: visual.bays,
    }).filter((detail) => detail.kind.startsWith('corridor-'));
    assert.ok(visual.instancedDetails.length > 0);
    assert.equal(
      visual.instancedDetails.reduce((total, mesh) => total + mesh.count, 0),
      corridorDetails.length,
    );
    const key = (position) =>
      position.map((value) => value.toFixed(3)).join(',');
    const actualPositions = [];
    const matrix = new THREE.Matrix4();
    for (const mesh of visual.instancedDetails) {
      for (let index = 0; index < mesh.count; index++) {
        mesh.getMatrixAt(index, matrix);
        actualPositions.push(
          key(new THREE.Vector3().setFromMatrixPosition(matrix).toArray()),
        );
      }
    }
    assert.deepEqual(
      actualPositions.sort(),
      corridorDetails.map((detail) => key(detail.position)).sort(),
    );
    assert.ok(
      stationBoxes(visual).some(
        (box) => box.stationInteriorDetail === 'bench',
      ),
    );
    // One merged mesh per material plus instanced corridor details.
    assert.ok(visual.group.children.length <= 16);
    assert.deepEqual(
      visual.group.position,
      bodyPosition.clone().add(visual.offset),
    );
  }

  const otherSystemId = universe.settledSystemIds.find(
    (systemId) => systemId !== starter.systemId,
  );
  const otherSystem = generator.generateSolarSystem(universe, otherSystemId);
  const expectedRecords = universe.stations.filter(
    (station) => station.systemId === otherSystemId,
  );
  visuals.setActiveSystem(otherSystemId, otherSystem);
  assert.equal(visuals.activeSystemId, otherSystemId);
  assert.equal(visuals.visuals.length, expectedRecords.length);
  assert.equal(scene.children.length, expectedRecords.length);
  assert.ok(
    scene.children.every((group) =>
      expectedRecords.some(
        (station) => station.id === group.userData.stationId,
      ),
    ),
  );

  visuals.clear();
  assert.equal(scene.children.length, 0);
  assert.equal(visuals.visuals.length, 0);
});

test('the existing starter station is preserved and not rendered a second time', () => {
  const { generator, universe, starter } = createStationFixture();
  const scene = createScene();
  const starterId = starterStationId(starter.systemId, starter.bodyId);
  const existingStarterGroup = { userData: { stationId: starterId } };
  scene.add(existingStarterGroup);
  const visuals = new StationVisuals(scene, universe);
  visuals.setActiveSystem(
    starter.systemId,
    generator.generateSolarSystem(universe, starter.systemId),
  );

  assert.equal(
    scene.children.filter((group) => group.userData.stationId === starterId)
      .length,
    1,
  );
  assert.ok(scene.children.includes(existingStarterGroup));
  visuals.dispose();
  assert.ok(scene.children.includes(existingStarterGroup));
  assert.equal(scene.children.length, 1);
});

test('station targets follow their actual visual positions, including the starter', () => {
  const { generator, universe, starter } = createStationFixture();
  const system = universe.query.findByIdentifier(starter.systemId);
  const solarSystem = generator.generateSolarSystem(universe, system.id);
  const presentation = new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
  });
  const record = { system, solarSystem, presentation };
  const stations = universe.stations.filter(
    (station) => station.systemId === system.id,
  );
  for (const time of [0, 100_000]) {
    for (const station of stations) {
      const target = getStationDestination(record, station, time);
      const parent = presentation.destination(station.bodyId, time);
      const body = solarSystem.stars
        .concat(solarSystem.planets, solarSystem.moons)
        .find((item) => item.id === station.bodyId);
      const expected =
        station.id === starterStationId(starter.systemId, starter.bodyId)
          ? getStarterStationOffset(
              parent,
              presentation.destination(solarSystem.stars[0].id, time),
            )
          : getStationVisualOffset(station, system, body);
      assert.ok(
        target.position.relativeTo(parent.position).distanceTo(expected) < 1e-6,
      );
      assert.equal(target.cruiseSupported, false);
    }
  }
  assert.equal(
    getStationDestination(record, { ...stations[0], systemId: 'other' }, 0),
    null,
  );
  presentation.dispose();
});
