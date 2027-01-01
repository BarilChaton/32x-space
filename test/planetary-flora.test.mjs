import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { findFloraWorlds } from '../src/game/debug/debugControls.js';
import test from 'node:test';
import * as THREE from 'three';
import {
  createPlanetaryFloraGenerator,
  savedFloraAppearanceVersion,
} from '../src/game/planets/planetaryFlora.js';
import { PlanetaryFloraRenderer } from '../src/game/planets/planetaryFloraRenderer.js';
import { EXPANDED_FLORA_FORMS } from '../src/game/planets/planetaryFloraForms.js';
import { createAlienFloraGeometry } from '../src/game/planets/planetaryAlienFloraGeometry.js';
import {
  PlanetaryFloraStream,
  planFloraRegions,
} from '../src/game/planets/planetaryFloraStream.js';
import {
  cubeSphereDirection,
  directionToCubeSphere,
  getCubeSphereFaces,
} from '../src/engine/procedural/cubeSphere.js';
import { floraCellLevel } from '../src/game/planets/planetaryFlora.js';
import { hashSeed } from '../src/engine/procedural/index.js';
import {
  stitchSphericalTerrainEdges,
  stitchSphericalTerrainIndices,
} from '../src/engine/streaming/sphericalTerrainStitching.js';
import {
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from '../src/game/planets/planetaryClimate.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
} from '../src/game/planets/planetaryTerrain.js';
import { generateSphericalTerrainChunk } from '../src/engine/procedural/sphericalTerrain.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { sampleSurfaceShelter } from '../src/game/planets/planetarySurfacePlacement.js';

const radiusMetres = 4096;
const climate = { atmospheric: true, surfaceWaterPotential: true };
const temperate = () => ({
  biome: 'temperate',
  temperatureK: 290,
  moisture: 0.65,
});
const tile = {
  face: 'positive-z',
  level: 6,
  x: 32,
  y: 32,
  maximumVertexSpacingMetres: 2,
};
const generator = (options = {}) =>
  createPlanetaryFloraGenerator({
    seed: 'flora-test',
    radiusMetres,
    climate,
    sampleClimate: temperate,
    sampleHeight: () => 0,
    ...options,
  });

test('flora is deterministic across visits and LOD ownership, with patchy varied forms', () => {
  const generate = generator();
  const plants = generate(tile);
  assert.ok(plants.length > 5 && plants.length < 150);
  assert.deepEqual(plants, generator()(tile));
  assert.notDeepEqual(plants, generator({ seed: 'other' })(tile));
  assert.ok(new Set(plants.map(({ form }) => form)).size >= 5);
  assert.ok(new Set(plants.map(({ size }) => size)).size > 5);
  const children = [];
  for (let y = 0; y < 2; y += 1) {
    for (let x = 0; x < 2; x += 1) {
      children.push(
        ...generate({
          ...tile,
          level: 7,
          x: tile.x * 2 + x,
          y: tile.y * 2 + y,
        }),
      );
    }
  }
  assert.deepEqual(
    children.map(({ id }) => id).sort(),
    plants.map(({ id }) => id).sort(),
  );
  assert.equal(new Set(children.map(({ id }) => id)).size, children.length);
  for (const child of children) {
    const original = plants.find(({ id }) => id === child.id);
    for (const key of [
      'direction',
      'form',
      'size',
      'width',
      'yaw',
      'tint',
      'color',
    ]) {
      assert.deepEqual(child[key], original[key]);
    }
  }
  const neighbouring = generate({ ...tile, x: tile.x + 1 });
  assert.ok(
    neighbouring.every(({ id }) => !plants.some((plant) => plant.id === id)),
  );
  assert.deepEqual(generate({ ...tile, maximumVertexSpacingMetres: 6 }), []);
});

test('terrain-aware flora favors sheltered ground without excluding exposed areas', () => {
  const sampleHeight = ([x, y, z]) =>
    4 * (Math.cos((radiusMetres * x / z) / 22) +
      Math.cos((radiusMetres * y / z) / 22));
  const legacy = generator({ sampleHeight });
  const improved = generator({ sampleHeight, placementVersion: '2' });
  let sheltered = 0;
  let exposed = 0;
  let shelteredKept = 0;
  let exposedKept = 0;
  for (let x = 32; x < 36; x += 1) {
    for (let y = 32; y < 36; y += 1) {
      const currentTile = { ...tile, x, y };
      const candidates = legacy(currentTile);
      const plants = improved(currentTile);
      assert.deepEqual(plants, improved(currentTile));
      const ids = new Set(plants.map(({ id }) => id));
      for (const plant of candidates) {
        const shelter = sampleSurfaceShelter(
          plant.direction, radiusMetres, sampleHeight, sampleHeight(plant.direction),
        );
        if (shelter > 0.65) {
          sheltered += 1;
          if (ids.has(plant.id)) shelteredKept += 1;
        } else if (shelter < 0.35) {
          exposed += 1;
          if (ids.has(plant.id)) exposedKept += 1;
        }
      }
    }
  }
  assert.ok(sheltered > 30 && exposed > 30);
  assert.ok(shelteredKept / sheltered > exposedKept / exposed + 0.1);
  assert.ok(exposedKept > 0);

  const whole = improved(tile);
  const children = [];
  for (let y = 0; y < 2; y += 1) {
    for (let x = 0; x < 2; x += 1) {
      children.push(...improved({
        ...tile, level: 7, x: tile.x * 2 + x, y: tile.y * 2 + y,
      }));
    }
  }
  assert.deepEqual(children.map(({ id }) => id).sort(), whole.map(({ id }) => id).sort());
  for (const dryClimate of [
    { ...climate, atmospheric: false },
    { ...climate, surfaceWaterPotential: false },
  ]) {
    assert.deepEqual(generator({
      sampleHeight, placementVersion: '2', climate: dryClimate,
    })(tile), []);
  }
});

test('incremental flora rows preserve complete ordered output, including filtered giants', () => {
  const generate = generator({ appearanceVersion: '3' });
  const rows = 2 ** (floraCellLevel(radiusMetres) - tile.level);
  for (const acceptCell of [undefined, (id) => hashSeed(id) % 8 === 0]) {
    const whole = generate(tile, { acceptCell });
    const incremental = Array.from({ length: rows }, (_, cellRow) =>
      generate(tile, { acceptCell, cellRow }),
    ).flat();
    assert.deepEqual(incremental, whole);
  }
  assert.throws(() => generate(tile, { cellRow: rows }), RangeError);
});

test('kilometre flora regions cover cube-face centres, edges and corners', () => {
  for (const radius of [4096, 6371000]) {
    const level = Math.max(0, floraCellLevel(radius) - 5);
    for (const vector of [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
    ]) {
      const up = new THREE.Vector3(...vector).normalize();
      const east = new THREE.Vector3()
        .crossVectors(new THREE.Vector3(0, 1, 0), up)
        .normalize();
      const north = new THREE.Vector3().crossVectors(up, east).normalize();
      const regions = new Set(
        planFloraRegions(up.clone().multiplyScalar(radius), radius, level).map(
          ({ key }) => key,
        ),
      );
      for (let angle = 0; angle < 360; angle += 2) {
        const radians = (angle * Math.PI) / 180;
        const direction = up
          .clone()
          .addScaledVector(east, (Math.cos(radians) * 999) / radius)
          .addScaledVector(north, (Math.sin(radians) * 999) / radius)
          .normalize();
        const { face, u, v } = directionToCubeSphere(direction.toArray());
        const divisions = 2 ** level;
        const x = Math.min(
          divisions - 1,
          Math.floor(((u + 1) * divisions) / 2),
        );
        const y = Math.min(
          divisions - 1,
          Math.floor(((v + 1) * divisions) / 2),
        );
        assert.ok(
          regions.has(`${face}/${level}/${x}/${y}`),
          `${vector} at ${angle} degrees`,
        );
      }
    }
  }
});

test('flora streams to one kilometre, follows terrain changes and releases its instances', () => {
  const generate = generator();
  const expected = generate(tile);
  const acceptCell = (id) => Number(id.split('/').at(-1)) % 2 === 0;
  const subset = generate(tile, { acceptCell });
  assert.ok(subset.length > 0 && subset.length < expected.length);
  assert.deepEqual(
    subset,
    expected.filter(({ id }) => acceptCell(id)),
  );
  const renderer = new PlanetaryFloraRenderer();
  const parent = new THREE.Group();
  const leaves = [];
  const meshes = new Map();
  for (const { id: face } of getCubeSphereFaces()) {
    const geometry = new THREE.BufferGeometry();
    const points = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ].flatMap(([u, v]) =>
      cubeSphereDirection(face, u, v).map((axis) => axis * radiusMetres),
    );
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(points, 3),
    );
    geometry.setIndex([0, 1, 2, 1, 3, 2]);
    const mesh = new THREE.Mesh(geometry);
    leaves.push({ id: face, face, level: 0, x: 0, y: 0 });
    meshes.set(face, { mesh, resolution: 1 });
  }
  const stream = new PlanetaryFloraStream({
    radiusMetres,
    sampleHeight: () => 0,
    generate,
    renderer,
    parent,
  });
  const observer = new THREE.Vector3(0, 0, radiusMetres);
  stream.update(observer, 0.25, leaves, meshes);
  for (
    let i = 0;
    i < 2000 && stream.regions.size < stream.desired.length;
    i += 1
  ) {
    stream.update(observer, 0, leaves, meshes);
  }
  assert.equal(stream.regions.size, stream.desired.length);
  for (const detailed of [true, false]) {
    const planned = stream.desired.find(
      (item) =>
        item.detailed === detailed &&
        stream.regions.get(item.key).plants.length > 0,
    );
    assert.ok(planned);
    const actual = stream.regions.get(planned.key).plants;
    const childLevel = Math.min(
      floraCellLevel(radiusMetres),
      planned.level + 1,
    );
    const factor = 2 ** (childLevel - planned.level);
    const full = [];
    for (let y = 0; y < factor; y += 1) {
      for (let x = 0; x < factor; x += 1) {
        full.push(
          ...generate({
            face: planned.face,
            level: childLevel,
            x: planned.x * factor + x,
            y: planned.y * factor + y,
            maximumVertexSpacingMetres: 0,
          }),
        );
      }
    }
    assert.deepEqual(
      actual,
      detailed ? full : full.filter(({ id }) => hashSeed(id) % 8 === 0),
    );
  }
  const plants = [...stream.regions.values()].flatMap(
    (region) => region.plants,
  );
  assert.ok(
    plants.some(({ direction }) => {
      const distance =
        new THREE.Vector3(...direction).distanceTo(new THREE.Vector3(0, 0, 1)) *
        radiusMetres;
      return distance >= 900 && distance <= 1000;
    }),
  );
  assert.equal(new Set(plants.map(({ id }) => id)).size, plants.length);
  const region = [...stream.regions.values()].find(
    (item) => item.chunk && item.sources.has('positive-z/0/0/0'),
  );
  const instance = region.chunk.batches[0].mesh;
  const before = new THREE.Matrix4();
  instance.getMatrixAt(0, before);
  const position = meshes
    .get('positive-z')
    .mesh.geometry.getAttribute('position');
  for (let i = 0; i < position.count; i += 1)
    position.setZ(i, position.getZ(i) + 10);
  position.needsUpdate = true;
  for (let i = 0; i < stream.regions.size; i += 1)
    stream.update(observer, 0, leaves, meshes);
  const after = new THREE.Matrix4();
  instance.getMatrixAt(0, after);
  assert.ok(Math.abs(after.elements[14] - before.elements[14] - 10) < 1e-3);
  stream.update(new THREE.Vector3(radiusMetres, 0, 0), 0.25, leaves, meshes);
  assert.ok(stream.regions.size <= 1);
  stream.update(
    new THREE.Vector3(0, 0, radiusMetres + 501),
    0.25,
    leaves,
    meshes,
  );
  assert.equal(stream.regions.size, 0);
  assert.equal(parent.children.length, 0);
  renderer.dispose();
  for (const { mesh } of meshes.values()) mesh.geometry.dispose();
});

test('missing terrain for one flora region does not block other regions or streaming', () => {
  const renderer = new PlanetaryFloraRenderer();
  const parent = new THREE.Group();
  const meshes = new Map();
  const leaves = [];
  for (const face of ['positive-x', 'positive-z']) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ].flatMap(([u, v]) =>
          cubeSphereDirection(face, u, v).map((axis) => axis * radiusMetres),
        ),
        3,
      ),
    );
    geometry.setIndex([0, 1, 2, 1, 3, 2]);
    meshes.set(face, { mesh: new THREE.Mesh(geometry), resolution: 1 });
    leaves.push({ id: face, face, level: 0, x: 0, y: 0 });
  }
  const stream = new PlanetaryFloraStream({
    radiusMetres,
    sampleHeight: () => 0,
    generate: () => [],
    renderer,
    parent,
  });
  const cover = new Map(
    leaves.map((leaf) => [`${leaf.face}/0/0/0`, meshes.get(leaf.id)]),
  );
  const makeRegion = (face) => ({
    anchor: new THREE.Vector3(),
    plants: [
      {
        direction: cubeSphereDirection(face, 0, 0),
        form: 'ground',
        size: 1,
        width: 1,
        yaw: 0,
        tint: 1,
      },
    ],
    group: new THREE.Group(),
    chunk: null,
    sources: new Map(),
    detailed: true,
  });
  const missing = makeRegion('positive-x');
  const available = makeRegion('positive-z');
  for (const [key, region] of [
    ['missing', missing],
    ['available', available],
  ]) {
    assert.equal(stream.projectRegion(region, cover, 0), true);
    parent.add(region.group);
    stream.regions.set(key, region);
  }
  const observer = new THREE.Vector3(0, 0, radiusMetres);
  stream.lastPlanPosition = observer.clone();
  stream.desired = [
    {
      key: 'new',
      face: 'positive-z',
      level: stream.level,
      x: 0,
      y: 0,
      centre: new THREE.Vector3(0, 0, 1),
      detailed: true,
    },
  ];
  const position = meshes
    .get('positive-z')
    .mesh.geometry.getAttribute('position');
  position.needsUpdate = true;
  for (let i = 0; i < 10 && !stream.regions.has('new'); i += 1) {
    stream.update(observer, 0, [leaves[1]], meshes);
  }
  assert.equal(missing.group.visible, false);
  assert.equal(available.group.visible, true);
  assert.equal(
    available.sources.get('positive-z/0/0/0').version,
    position.version,
  );
  assert.ok(stream.regions.has('new'));
  stream.generate = ({ face }) => makeRegion(face).plants;
  stream.desired = ['positive-x', 'positive-z'].map((face) => ({
    key: `new-${face}`,
    face,
    level: stream.level,
    x: 0,
    y: 0,
    centre: new THREE.Vector3(...cubeSphereDirection(face, 0, 0)),
    detailed: true,
  }));
  for (let i = 0; i < 20 && !stream.regions.has('new-positive-z'); i += 1) {
    stream.update(observer, 0, [leaves[1]], meshes);
  }
  assert.equal(stream.regions.has('new-positive-x'), false);
  assert.ok(stream.regions.has('new-positive-z'));
  for (let i = 0; i < 20 && !stream.regions.has('new-positive-x'); i += 1) {
    stream.update(observer, 0, leaves, meshes);
  }
  assert.ok(stream.regions.has('new-positive-x'));
  stream.clear();
  renderer.dispose();
  for (const { mesh } of meshes.values()) mesh.geometry.dispose();
});

test('time-limited reprojection retries uncovered regions fairly', (t) => {
  let time = 0;
  t.mock.method(performance, 'now', () => {
    time += 10;
    return time;
  });
  const stream = new PlanetaryFloraStream({
    radiusMetres,
    sampleHeight: () => 0,
    generate: () => [],
    renderer: {},
    parent: new THREE.Group(),
  });
  const observer = new THREE.Vector3(0, 0, radiusMetres);
  stream.lastPlanPosition = observer.clone();
  for (const key of ['a', 'b', 'c']) {
    stream.regions.set(key, {
      key,
      chunk: {},
      group: new THREE.Group(),
      sources: new Map(),
    });
    stream.regions.get(key).group.visible = false;
  }
  const attempts = [];
  stream.projectRegion = (region) => {
    attempts.push(region.key);
    return false;
  };
  const leaves = [{ id: 'tile', face: 'positive-z', level: 0, x: 0, y: 0 }];
  const meshes = new Map([['tile', {}]]);
  for (let i = 0; i < 3; i += 1) stream.update(observer, 0, leaves, meshes);
  assert.deepEqual(attempts, ['a', 'b', 'c']);
});

test('multiple covered flora regions are restored in one update when budget permits', (t) => {
  t.mock.method(performance, 'now', () => 0);
  const stream = new PlanetaryFloraStream({
    radiusMetres,
    sampleHeight: () => 0,
    generate: () => [],
    renderer: {},
    parent: new THREE.Group(),
  });
  const observer = new THREE.Vector3(0, 0, radiusMetres);
  stream.lastPlanPosition = observer.clone();
  for (const key of ['a', 'b']) {
    const group = new THREE.Group();
    group.visible = false;
    stream.regions.set(key, { chunk: {}, group, sources: new Map() });
  }
  stream.projectRegion = () => true;
  const leaves = [{ id: 'tile', face: 'positive-z', level: 0, x: 0, y: 0 }];
  stream.update(observer, 0, leaves, new Map([['tile', {}]]));
  assert.ok(
    [...stream.regions.values()].every((region) => region.group.visible),
  );
});

test('visual profiles vary by planet and biome without changing the placement stream', () => {
  const baseline = generator()(tile);
  const placement = baseline.map(({ id, u, v, direction }) => ({
    id,
    u,
    v,
    direction,
  }));
  assert.equal(placement.length, 60);
  assert.equal(
    createHash('sha256').update(JSON.stringify(placement)).digest('hex'),
    '1917ff07f8679f590d56042da0d3675fdbad86a15cd13ce393cb9e7c570011dd',
  );
  const profiles = Array.from({ length: 32 }, (_, index) =>
    generator({ seed: `flora-visual-${index}` })(tile),
  ).filter((plants) => plants.length > 0);
  const forms = new Set(profiles.flat().map(({ form }) => form));
  for (const form of ['spire', 'bulb', 'fan', 'column', 'umbrella']) {
    assert.ok(forms.has(form), `${form} appears across planets`);
  }
  assert.ok(
    new Set(
      profiles.map((plants) => {
        const [red, green, blue] = plants[0].color;
        return [red / green, blue / green]
          .map((value) => value.toFixed(3))
          .join(',');
      }),
    ).size >= 5,
  );
  assert.ok(profiles.some((plants) => plants[0].color[2] > plants[0].color[1]));
  for (const plants of profiles) {
    const [red, green, blue] = plants[0].color;
    for (const plant of plants) {
      assert.ok(
        Math.abs(plant.color[0] / plant.color[1] - red / green) < 1e-10,
      );
      assert.ok(
        Math.abs(plant.color[2] / plant.color[1] - blue / green) < 1e-10,
      );
    }
  }
  assert.ok(
    new Set(
      profiles.map((plants) =>
        [...new Set(plants.map(({ form }) => form))].sort().join(','),
      ),
    ).size > 1,
  );
  const dry = generator({
    sampleClimate: () => ({
      biome: 'desert',
      temperatureK: 300,
      moisture: 0.35,
    }),
  })(tile);
  assert.deepEqual(
    dry.map(({ id, u, v, direction }) => ({ id, u, v, direction })),
    placement,
  );
  assert.notDeepEqual(dry[0].color, baseline[0].color);
  const climateSeeded = generator({
    climate: { ...climate, seed: 'climate-a' },
  })(tile);
  assert.deepEqual(
    climateSeeded,
    generator({ climate: { ...climate, seed: 'climate-a' } })(tile),
  );
  assert.deepEqual(
    climateSeeded.map(({ id, u, v, direction }) => ({ id, u, v, direction })),
    placement,
  );
  assert.notDeepEqual(
    climateSeeded.map(({ form, color }) => ({ form, color })),
    baseline.map(({ form, color }) => ({ form, color })),
  );
});

test('appearance versions preserve old saves and expose all new forms without moving plants', () => {
  const legacy = generator({ appearanceVersion: '1' })(tile);
  assert.equal(
    createHash('sha256').update(JSON.stringify(legacy)).digest('hex'),
    '2923815f3a7bb5f964b12d1399df0da08f3201e1b2d2adcb143b4c33d0fb39f5',
  );
  const saved = JSON.parse(JSON.stringify({ floraAppearanceVersion: '2' }));
  assert.equal(savedFloraAppearanceVersion({}), '1');
  assert.equal(savedFloraAppearanceVersion(saved), '2');
  assert.throws(
    () => savedFloraAppearanceVersion({ floraAppearanceVersion: null }),
    /Unsupported/,
  );
  assert.throws(() => generator({ appearanceVersion: '4' }), /Unsupported/);
  const expanded = generator({
    appearanceVersion: savedFloraAppearanceVersion(saved),
  })(tile);
  assert.deepEqual(expanded, generator({ appearanceVersion: '2' })(tile));
  const placement = (plants) =>
    plants.map(({ id, u, v, direction }) => ({ id, u, v, direction }));
  assert.deepEqual(placement(expanded), placement(legacy));
  assert.notDeepEqual(
    expanded.map(({ form }) => form),
    legacy.map(({ form }) => form),
  );
  const seen = new Set();
  for (let index = 0; index < 512; index += 1) {
    const plants = generator({
      seed: `flora-coverage-${index}`,
      appearanceVersion: '2',
    })(tile);
    for (const { form } of plants) seen.add(form);
    assert.ok(new Set(plants.map(({ form }) => form)).size <= 6);
  }
  assert.equal(EXPANDED_FLORA_FORMS.length, 50);
  assert.equal(new Set(EXPANDED_FLORA_FORMS).size, 50);
  for (const form of EXPANDED_FLORA_FORMS) {
    assert.ok(seen.has(form), `${form} is selected on at least one planet`);
  }
});

test('expanded forms have finite, rooted, bounded geometry and are allocated on demand', () => {
  const renderer = new PlanetaryFloraRenderer();
  assert.equal(Object.keys(renderer.geometries).length, 8);
  for (const form of EXPANDED_FLORA_FORMS) {
    const geometry = createAlienFloraGeometry(form);
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    assert.ok(position.count > 0, form);
    assert.equal(position.count, normal.count, form);
    assert.ok(position.array.every(Number.isFinite), form);
    assert.ok(normal.array.every(Number.isFinite), form);
    assert.ok(
      geometry.index.array.every((index) => index < position.count),
      form,
    );
    geometry.computeBoundingBox();
    assert.ok(geometry.boundingBox.min.y <= 0.15, form);
    assert.ok(geometry.boundingBox.max.y <= 4, form);
    assert.ok(
      geometry.boundingBox.max.y - geometry.boundingBox.min.y >= 0.25,
      form,
    );
    geometry.dispose();
  }
  assert.throws(() => createAlienFloraGeometry('missing'), /Unknown/);
  const parent = new THREE.Group();
  const plant = {
    form: 'spiral',
    u: 0.5,
    v: 0.5,
    direction: [0, 1, 0],
    size: 1,
    width: 1,
    yaw: 0,
    color: [0.2, 0.4, 0.6],
  };
  const positions = new Float64Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]);
  const indices = new Uint32Array([0, 1, 2, 1, 3, 2]);
  const chunk = renderer.createChunk(
    parent,
    [plant, plant],
    positions,
    indices,
    1,
  );
  assert.equal(chunk.batches.length, 1);
  assert.equal(Object.keys(renderer.geometries).length, 9);
  const geometry = renderer.geometries.spiral;
  let disposed = 0;
  geometry.addEventListener('dispose', () => {
    disposed += 1;
  });
  renderer.disposeChunk(chunk);
  assert.equal(parent.children.length, 0);
  const reloaded = renderer.createChunk(parent, [plant], positions, indices, 1);
  assert.equal(reloaded.batches[0].mesh.geometry, geometry);
  renderer.disposeChunk(reloaded);
  assert.equal(disposed, 0);
  renderer.dispose();
  assert.equal(disposed, 1);
});

test('unsuitable climate and steep surfaces remain barren', () => {
  for (const options of [
    { climate: { ...climate, atmospheric: false } },
    { climate: { ...climate, surfaceWaterPotential: false } },
    {
      sampleClimate: () => ({ biome: 'icy', temperatureK: 250, moisture: 0.8 }),
    },
    {
      sampleClimate: () => ({
        biome: 'desert',
        temperatureK: 330,
        moisture: 0.1,
      }),
    },
    { sampleHeight: (direction) => direction[0] * radiusMetres * 2 },
  ]) {
    assert.deepEqual(generator(options)(tile), []);
  }
  const dryForms = generator({
    sampleClimate: () => ({
      biome: 'desert',
      temperatureK: 290,
      moisture: 0.35,
    }),
  })(tile);
  assert.ok(dryForms.length);
  assert.ok(dryForms.every(({ form }) => form !== 'tree'));
});

test('face-edge tiles independently regenerate unique plant ownership', () => {
  const generate = generator();
  const sides = [
    { face: 'positive-z', x: 63 },
    { face: 'positive-x', x: 0 },
  ].map(({ face, x }) =>
    Array.from({ length: 8 }, (_, offset) => ({
      ...tile,
      face,
      x,
      y: 28 + offset,
    })).flatMap((address) => {
      const plants = generate(address);
      assert.deepEqual(plants, generate(address));
      return plants;
    }),
  );
  assert.ok(sides.every((plants) => plants.length > 0));
  const ids = sides.flat().map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(
    sides
      .flat()
      .every(({ direction }) => Math.abs(Math.hypot(...direction) - 1) < 1e-12),
  );
});

test('generated climate and terrain regenerate flora from saved body data', async () => {
  const body = {
    id: 'flora-world',
    seed: 'flora-world-seed',
    radiusKm: 4.096,
    classification: 'rocky',
    atmosphere: { present: true, physical: { surfacePressureAtm: 1 } },
    surfaceWaterPotential: true,
    estimatedTemperatureK: 275,
  };
  const create = (saved) => {
    const terrain = createPlanetTerrainDescriptor(saved);
    const profile = createPlanetaryClimateDescriptor(saved);
    return {
      terrain,
      generate: generator({
        seed: saved.seed,
        climate: profile,
        sampleClimate: createPlanetaryClimateSampler(profile),
        sampleHeight: createPlanetaryHeightSampler(terrain),
      }),
    };
  };
  const first = create(body);
  const loaded = create(JSON.parse(JSON.stringify(body)));
  const plants = first.generate(tile);
  assert.ok(plants.length > 0);
  assert.deepEqual(plants, loaded.generate(tile));
  const geometry = await generateSphericalTerrainChunk(
    {
      ...tile,
      radiusMetres,
      profile: first.terrain.profile,
      resolution: 16,
    },
    { yieldControl: async () => {} },
  );
  const parent = new THREE.Group();
  const renderer = new PlanetaryFloraRenderer();
  const chunk = renderer.createChunk(
    parent,
    plants,
    geometry.positions,
    geometry.indices,
    16,
  );
  for (const edges of [['bottom'], ['left', 'bottom'], ['right', 'top']]) {
    const positions = geometry.positions.slice();
    const indices = geometry.indices.slice();
    stitchSphericalTerrainEdges(positions, geometry.positions, 16, edges);
    stitchSphericalTerrainIndices(indices, geometry.indices, 16, edges);
    renderer.updateChunk(chunk, positions, indices);
  }
  renderer.disposeChunk(chunk);
  renderer.dispose();

  const subTile = {
    ...tile,
    level: tile.level + 2,
    x: tile.x * 4 + Math.floor(plants[0].u * 4),
    y: tile.y * 4 + Math.floor(plants[0].v * 4),
    resolution: 16,
  };
  const manager = new ResourceManager();
  const floraRenderer = new PlanetaryFloraRenderer();
  const demo = {
    elements: {},
    descriptor: first.terrain,
    climateSampler: createPlanetaryClimateSampler(
      createPlanetaryClimateDescriptor(body),
    ),
    floraGenerator: first.generate,
    floraRenderer,
    engine: { resourceManager: manager },
    material: new THREE.MeshBasicMaterial(),
    terrainGroup: new THREE.Group(),
    meshes: new Map(),
  };
  const build = async () => {
    const result = await generateSphericalTerrainChunk(
      { ...subTile, radiusMetres, profile: first.terrain.profile },
      { yieldControl: async () => {} },
    );
    return PlanetaryTerrainDemo.prototype.buildChunk.call(demo, result, {
      id: 'flora-tile',
      payload: subTile,
    });
  };
  const built = await build();
  const ids = built.flora.batches.flatMap(({ items }) =>
    items.map(({ id }) => id),
  );
  assert.ok(ids.includes(plants[0].id));
  PlanetaryTerrainDemo.prototype.disposeChunk.call(demo, built);
  assert.equal(demo.terrainGroup.children.length, 0);
  assert.equal(manager.getStats().resources, 0);
  const reloaded = await build();
  assert.deepEqual(
    reloaded.flora.batches.flatMap(({ items }) => items.map(({ id }) => id)),
    ids,
  );
  PlanetaryTerrainDemo.prototype.disposeChunk.call(demo, reloaded);
  floraRenderer.dispose();
  demo.material.dispose();
});

test('debug finder lists eligible worlds in all systems without moving the ship', () => {
  const atmosphere = {
    present: true,
    physical: { surfacePressureAtm: 1 },
  };
  const wet = (id, extra) => ({
    id,
    name: id,
    seed: id,
    radiusKm: 4_000,
    classification: 'rocky',
    atmosphere,
    surfaceWaterPotential: true,
    estimatedTemperatureK: 285,
    ...extra,
  });
  const solar = {
    far: { planets: [wet('far-world')], moons: [] },
    home: {
      planets: [
        wet('home-world'),
        wet('dry', { surfaceWaterPotential: false }),
        wet('airless', { atmosphere: { present: false } }),
        wet('giant', { classification: 'gasGiant' }),
      ],
      moons: [wet('home-moon', { parentPlanetId: 'home-world' })],
    },
  };
  const worlds = findFloraWorlds({
    travel: {
      universe: { systems: [{ id: 'far' }, { id: 'home' }] },
      navigation: { currentSystemId: 'home' },
      generator: {
        generateSolarSystem: (universe, system) => solar[system.id],
      },
    },
  });
  assert.deepEqual(
    worlds.map(({ id, bodyType, inCurrentSystem }) => [
      id,
      bodyType,
      inCurrentSystem,
    ]),
    [
      ['home-world', 'planet', true],
      ['home-moon', 'moon', true],
      ['far-world', 'planet', false],
    ],
  );
});

test('chunk instances follow terrain stitching and release resources', () => {
  const resolution = 4;
  const positions = new Float64Array((resolution + 1) ** 2 * 3);
  for (let y = 0; y <= resolution; y += 1) {
    for (let x = 0; x <= resolution; x += 1) {
      const offset = (y * (resolution + 1) + x) * 3;
      positions.set([x, x === 1 && y === 0 ? 2 : 0, y], offset);
    }
  }
  const indices = new Uint32Array(resolution * resolution * 6);
  for (let y = 0; y < resolution; y += 1) {
    for (let x = 0; x < resolution; x += 1) {
      const a = y * (resolution + 1) + x;
      indices.set(
        [
          a,
          a + 1,
          a + resolution + 1,
          a + 1,
          a + resolution + 2,
          a + resolution + 1,
        ],
        (y * resolution + x) * 6,
      );
    }
  }
  const renderer = new PlanetaryFloraRenderer();
  const parent = new THREE.Group();
  const plant = {
    form: 'shrub',
    u: 0.25,
    v: 0.025,
    direction: [0, 1, 0],
    size: 1,
    width: 1,
    yaw: 0,
    tint: 1,
  };
  const chunk = renderer.createChunk(
    parent,
    [plant],
    positions,
    indices,
    resolution,
  );
  const mesh = chunk.batches[0].mesh;
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0, matrix);
  assert.ok(matrix.elements[13] > 1);
  const stitched = positions.slice();
  const stitchedIndices = indices.slice();
  stitchSphericalTerrainEdges(stitched, positions, resolution, ['bottom']);
  stitchSphericalTerrainIndices(stitchedIndices, indices, resolution, [
    'bottom',
  ]);
  renderer.updateChunk(chunk, stitched, stitchedIndices);
  mesh.getMatrixAt(0, matrix);
  assert.ok(Math.abs(matrix.elements[13] + 0.15) < 1e-6);
  let meshDisposed = 0;
  let assetsDisposed = 0;
  mesh.addEventListener('dispose', () => {
    meshDisposed += 1;
  });
  for (const geometry of Object.values(renderer.geometries))
    geometry.addEventListener('dispose', () => {
      assetsDisposed += 1;
    });
  renderer.material.addEventListener('dispose', () => {
    assetsDisposed += 1;
  });
  renderer.disposeChunk(chunk);
  assert.equal(parent.children.length, 0);
  assert.equal(meshDisposed, 1);
  assert.throws(
    () =>
      renderer.createChunk(
        parent,
        [{ ...plant, u: 2 }],
        positions,
        indices,
        resolution,
      ),
    /Unable to project flora/,
  );
  assert.equal(parent.children.length, 0);
  renderer.dispose();
  assert.equal(assetsDisposed, Object.keys(renderer.geometries).length + 1);
});

test('all flora forms render in shared batches and remain rooted', () => {
  const renderer = new PlanetaryFloraRenderer();
  const parent = new THREE.Group();
  const forms = Object.keys(renderer.geometries);
  const plants = forms.flatMap((form) =>
    [0, 1].map((index) => ({
      form,
      u: 0.25 + index * 0.5,
      v: 0.5,
      direction: [0, 1, 0],
      size: 1 + index * 0.3,
      width: 1,
      yaw: index,
      color: [0.2, 0.4, 0.6],
    })),
  );
  const positions = new Float64Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]);
  const indices = new Uint32Array([0, 1, 2, 1, 3, 2]);
  const chunk = renderer.createChunk(parent, plants, positions, indices, 1);
  assert.equal(chunk.batches.length, forms.length);
  for (const { mesh } of chunk.batches) {
    assert.equal(mesh.count, 2);
    assert.equal(mesh.material, renderer.material);
    mesh.geometry.computeBoundingBox();
    assert.ok(mesh.geometry.boundingBox.min.y <= 0.15);
    const color = new THREE.Color();
    mesh.getColorAt(0, color);
    assert.ok(Math.abs(color.b - 0.6) < 1e-6);
  }
  renderer.disposeChunk(chunk);
  assert.equal(parent.children.length, 0);
  renderer.dispose();
});
