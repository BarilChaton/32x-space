import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  cubeSphereDirection,
  directionToCubeSphere,
  generateSphericalTerrainChunk,
} from '../src/engine/procedural/index.js';
import { getCubeSphereFaces } from '../src/engine/procedural/cubeSphere.js';
import {
  createSphericalQuadtree,
  getSphericalCoverBalanceViolations,
  getSphericalCoarserEdges,
  isSphericalCoverBalanced,
  measureSphericalNode,
  selectSphericalQuadtree,
  selectSphericalQuadtreeIncrementally,
  subdivideSphericalNode,
} from '../src/engine/streaming/sphericalQuadtree.js';
import {
  stitchSphericalTerrainEdges,
  stitchSphericalTerrainIndices,
} from '../src/engine/streaming/sphericalTerrainStitching.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
  planetaryTerrainChunkId,
  samplePlanetarySurface,
  supportsSolidTerrain,
} from '../src/game/planets/planetaryTerrain.js';
import {
  CharacterComponent,
  CharacterSystem,
} from '../src/engine/controllers/characterSystem.js';
import { RadialGravityComponent } from '../src/engine/controllers/radialGravity.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { World } from '../src/engine/ecs/world.js';
import { ReferenceFrameComponent } from '../src/engine/coordinates/referenceFrameSystem.js';
import {
  ChunkManager,
  CHUNK_STATES,
} from '../src/engine/streaming/chunkManager.js';
import {
  PlanetaryTerrainDemo,
  DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG,
  PLANETARY_TERRAIN_QUALITY_PRESETS,
  predictTerrainObserverPosition,
} from '../src/demos/planetaryTerrainDemo.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';

const rockyBody = (overrides = {}) => ({
  id: 'system:planet-0',
  name: 'Test',
  seed: 812,
  classification: 'rocky',
  radiusKm: 6371,
  surfaceGravityMS2: 9.81,
  baseColorPalette: ['#526d73', '#9b795e', '#d2ad79'],
  proceduralSeeds: { terrain: 912 },
  ...overrides,
});

test('terrain mesh construction avoids redundant copies while preserving seam source buffers', async () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody({ radiusKm: 10 }));
  const payload = {
    face: 'positive-z', level: 0, x: 0, y: 0,
    radiusMetres: descriptor.radiusMetres,
    profile: descriptor.profile,
    resolution: 8,
    skirtDepthMetres: 0,
  };
  const result = await generateSphericalTerrainChunk(payload, { yieldControl: async () => {} });
  const originalPositions = result.positions.slice();
  const originalIndices = result.indices.slice();
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    elements: {},
    descriptor,
    climateSampler: () => ({ color: [0.25, 0.5, 0.75] }),
    material: new THREE.MeshStandardMaterial(),
    terrainGroup: new THREE.Group(),
    meshes: new Map(),
    engine: { resourceManager: { acquire() {} } },
  });
  const value = demo.buildChunk(result, { id: 'chunk', payload });
  const geometry = value.mesh.geometry;
  assert.equal(geometry.getAttribute('normal').array, result.normals);
  assert.equal(geometry.getAttribute('color').array, result.colors);
  assert.deepEqual(geometry.getAttribute('position').array, Float32Array.from(originalPositions));
  assert.deepEqual(Array.from(geometry.getAttribute('color').array.slice(0, 3)), [0.25, 0.5, 0.75]);
  assert.ok(Number.isFinite(geometry.boundingSphere.radius));
  assert.equal(value.mesh.visible, false);
  geometry.getAttribute('position').array.fill(0);
  geometry.index.array.fill(0);
  assert.deepEqual(value.originalPositions, originalPositions);
  assert.deepEqual(value.originalIndices, originalIndices);
  geometry.dispose();
  demo.material.dispose();
});

test('cube-sphere faces share the exact same projected edge directions', () => {
  for (const v of [-1, -0.5, 0, 0.5, 1]) {
    const positiveZ = cubeSphereDirection('positive-z', 1, v);
    const positiveX = cubeSphereDirection('positive-x', -1, v);
    assert.deepEqual(positiveZ, positiveX);
    const coordinates = directionToCubeSphere(positiveZ);
    assert.equal(coordinates.face, 'positive-x');
    assert.equal(coordinates.u, -1);
    assert.equal(coordinates.v, v);
  }
});

test('planet terrain profile is seeded and retains the physical generated radius', () => {
  const body = rockyBody();
  const first = createPlanetTerrainDescriptor(body);
  const repeated = createPlanetTerrainDescriptor(body);
  assert.deepEqual(first, repeated);
  assert.equal(first.radiusMetres, body.radiusKm * 1000);
  assert.deepEqual(
    createPlanetaryHeightSampler(first)([0.2, 0.7, -0.4]),
    createPlanetaryHeightSampler(repeated)([0.2, 0.7, -0.4]),
  );
  assert.notEqual(
    createPlanetaryHeightSampler(first)([0.2, 0.7, -0.4]),
    createPlanetaryHeightSampler(
      createPlanetTerrainDescriptor(
        rockyBody({ seed: 813, proceduralSeeds: { terrain: 913 } }),
      ),
    )([0.2, 0.7, -0.4]),
  );
});

test('saved terrain versions regenerate unchanged while new worlds use version 5', () => {
  const generator = new UniverseGenerator();
  assert.equal(
    generator.generate('legacy-terrain').generatorVersions.planetaryTerrain,
    '5',
  );
  const directions = [
    [1, 0, 0],
    [0.2, 0.7, -0.4],
    [-1, 0.3, 1],
  ];
  for (const [version, expected] of [
    ['2', [25129.12186463119, 24387.573072255505, 33697.70703404384]],
    ['3', [26222.20949711901, 24264.853763067575, 33738.13572507364]],
    ['4', [25800.373810570105, 24359.97969727542, 33776.033731836316]],
  ]) {
    const oldUniverse = generator.generate('legacy-terrain', undefined, {
      planetaryTerrainVersion: version,
    });
    const saved = JSON.parse(JSON.stringify(oldUniverse.manifest));
    const restored = generator.generate(saved.masterSeed, saved.configuration, {
      planetaryTerrainVersion: saved.generatorVersions.planetaryTerrain,
    });
    assert.equal(
      new NavigationState(restored).restore(
        new NavigationState(oldUniverse).serialize(),
      ),
      true,
    );
    const sample = createPlanetaryHeightSampler(
      createPlanetTerrainDescriptor(rockyBody(), { version }),
    );
    directions.forEach((direction, index) =>
      assert.ok(Math.abs(sample(direction) - expected[index]) < 1e-8),
    );
  }
  const alpine = createPlanetTerrainDescriptor(
    rockyBody({ seed: 1, proceduralSeeds: { terrain: 1 } }),
    { version: '4' },
  );
  assert.equal(alpine.profile.landforms.style, 'alpine');
  const alpineSample = createPlanetaryHeightSampler(alpine);
  [17316.64433018318, 13462.45736027316, 7677.26483704515].forEach(
    (expected, index) =>
      assert.ok(Math.abs(alpineSample(directions[index]) - expected) < 1e-8),
  );
  const newAlpine = createPlanetTerrainDescriptor(
    rockyBody({ seed: 1, proceduralSeeds: { terrain: 1 } }),
  );
  const withoutDetail = createPlanetaryHeightSampler({
    ...newAlpine,
    profile: { ...newAlpine.profile, erosion: undefined },
  });
  directions.forEach((direction) =>
    assert.equal(withoutDetail(direction), alpineSample(direction)),
  );
  assert.throws(
    () =>
      generator.generate('legacy-terrain', undefined, {
        planetaryTerrainVersion: '6',
      }),
    /Unsupported planetary terrain version/,
  );
});

test('documented landforms are deterministic and produce mountain and canyon relief', () => {
  const generator = new UniverseGenerator();
  const universe = generator.generate('landforms-37');
  const body = generator.generateSolarSystem(universe, universe.systems[0].id)
    .planets[0];
  const descriptor = createPlanetTerrainDescriptor(body, { version: '3' });
  const repeated = createPlanetTerrainDescriptor(body, { version: '3' });
  const sample = createPlanetaryHeightSampler(descriptor);
  const legacy = createPlanetaryHeightSampler(
    createPlanetTerrainDescriptor(body, { version: '2' }),
  );
  const direction = (metres) => [
    metres / descriptor.radiusMetres,
    Math.sin(0.2),
    Math.cos(0.2),
  ];
  assert.deepEqual(descriptor, repeated);
  assert.equal(
    sample(direction(0)),
    createPlanetaryHeightSampler(repeated)(direction(0)),
  );
  assert.ok(sample(direction(-8000)) - legacy(direction(-8000)) > 2000);
  assert.ok(sample(direction(16000)) - legacy(direction(16000)) < -1000);
});

test('version 5 adds bounded, seeded and locally smooth terrain detail', () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const repeated = createPlanetTerrainDescriptor(rockyBody());
  const previous = createPlanetTerrainDescriptor(rockyBody(), { version: '4' });
  const sample = createPlanetaryHeightSampler(descriptor);
  const repeatSample = createPlanetaryHeightSampler(repeated);
  const oldSample = createPlanetaryHeightSampler(previous);
  const other = createPlanetTerrainDescriptor(
    rockyBody({ proceduralSeeds: { terrain: 913 } }),
  );
  assert.deepEqual(descriptor.profile.erosion, repeated.profile.erosion);
  assert.notDeepEqual(descriptor.profile.erosion, other.profile.erosion);
  const bound = Object.entries(descriptor.profile.erosion)
    .filter(([key]) => key.endsWith('Metres'))
    .reduce((sum, [, value]) => sum + value, 0);
  const deltas = [];
  for (let metres = 0; metres < 2000; metres += 4) {
    const direction = [metres / descriptor.radiusMetres, 0.2, 1];
    const delta = sample(direction) - oldSample(direction);
    assert.equal(sample(direction), repeatSample(direction));
    assert.ok(Math.abs(delta) <= bound);
    if (deltas.length) assert.ok(Math.abs(delta - deltas.at(-1)) / 4 < 0.2);
    deltas.push(delta);
  }
  assert.ok(Math.max(...deltas) - Math.min(...deltas) > 3);
  assert.ok(Math.min(...deltas) < -0.5 && Math.max(...deltas) > 0.5);
  assert.throws(
    () => createPlanetaryHeightSampler({
      ...descriptor,
      profile: { ...descriptor.profile, landforms: undefined },
    }),
    /Invalid spherical terrain erosion detail/,
  );
});

test('version 3 crater rim fades continuously at its boundary', () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody(), { version: '3' });
  const profile = {
    ...descriptor.profile,
    continentalAmplitudeMetres: 0,
    regionalAmplitudeMetres: 0,
    mountainAmplitudeMetres: 0,
    localAmplitudeMetres: 0,
    surfaceBands: [],
    craters: [{ direction: [0, 0, 1], radius: 0.1, depth: 500_000 }],
    landforms: {
      ...descriptor.profile.landforms,
      hillAmplitudeMetres: 0,
      mountainAmplitudeMetres: 0,
      canyonDepthMetres: 0,
    },
  };
  const sample = createPlanetaryHeightSampler({ ...descriptor, profile });
  const direction = (angle) => [Math.sin(angle), 0, Math.cos(angle)];
  assert.ok(
    Math.abs(
      sample(direction(0.125 - 1e-10)) - sample(direction(0.125 + 1e-10)),
    ) < 1e-6,
  );
});

test('giant planets are excluded while solid moons retain their own radius', () => {
  assert.equal(
    supportsSolidTerrain(rockyBody({ classification: 'gasGiant' })),
    false,
  );
  assert.equal(
    supportsSolidTerrain(rockyBody({ classification: 'iceGiant' })),
    false,
  );
  assert.throws(
    () =>
      createPlanetTerrainDescriptor(rockyBody({ classification: 'gasGiant' })),
    /no solid terrain/,
  );
  const moon = createPlanetTerrainDescriptor(
    rockyBody({
      id: 'planet:moon-0',
      radiusKm: 1737.4,
      classification: undefined,
    }),
    { isMoon: true },
  );
  assert.equal(moon.radiusMetres, 1_737_400);
});

test('surface sampling returns elevation, outward normal, slope and stable coordinates', () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const sample = samplePlanetarySurface(descriptor, [0.2, 0.7, -0.4]);
  assert.ok(Number.isFinite(sample.elevationMetres));
  assert.ok(Math.abs(Math.hypot(...sample.surfaceNormal) - 1) < 1e-12);
  assert.ok(
    sample.surfaceNormal[0] * sample.localUp[0] +
      sample.surfaceNormal[1] * sample.localUp[1] +
      sample.surfaceNormal[2] * sample.localUp[2] >
      0,
  );
  assert.ok(sample.slopeRadians >= 0 && sample.slopeRadians <= Math.PI / 2);
  assert.ok(
    Math.abs(
      Math.hypot(...sample.surfacePositionMetres) -
        (descriptor.radiusMetres + sample.elevationMetres),
    ) < 1e-7,
  );
  assert.equal(
    directionToCubeSphere(sample.localUp).face,
    sample.surfaceCoordinates.face,
  );
});

test('terrain chunk keys are stable across traversal order and validate addresses', () => {
  const first = planetaryTerrainChunkId(
    'system:planet-0',
    'negative-y',
    5,
    17,
    3,
  );
  const second = planetaryTerrainChunkId(
    'system:planet-0',
    'negative-y',
    5,
    17,
    3,
  );
  assert.equal(first, second);
  assert.notEqual(
    first,
    planetaryTerrainChunkId('system:planet-0', 'negative-y', 5, 17, 4),
  );
  assert.throws(
    () => planetaryTerrainChunkId('system:planet-0', 'negative-y', 2, 4, 0),
    /quadtree address/,
  );
});

test('quadtree subdivision and view selection respect depth, budget and hysteresis', () => {
  const roots = createSphericalQuadtree('system:planet-0');
  assert.equal(roots.length, 6);
  const children = subdivideSphericalNode(roots[4]);
  assert.equal(children.length, 4);
  assert.ok(children.every((child) => child.parentId === roots[4].id));
  assert.ok(
    children.every((child) => child.id.startsWith('planet/system%3Aplanet-0/')),
  );
  const selected = selectSphericalQuadtree({
    roots,
    bodyRadiusMetres: 6_371_000,
    observerPosition: [0, 0, 6_371_100],
    fieldOfViewRadians: Math.PI / 3,
    viewportHeight: 1080,
    maxDepth: 5,
    maxChunks: 32,
    hysteresis: 0.1,
  });
  assert.ok(selected.some((node) => node.level > 0));
  assert.ok(selected.length <= 32);
  assert.ok(selected.every((node) => node.level <= 5));
  assert.ok(
    Math.max(
      ...selected
        .filter((node) => node.face === 'positive-z')
        .map((node) => node.level),
    ) >
      Math.max(
        ...selected
          .filter((node) => node.face === 'negative-z')
          .map((node) => node.level),
      ),
  );
  const retained = selectSphericalQuadtree({
    roots,
    bodyRadiusMetres: 6_371_000,
    observerPosition: [0, 0, 6_371_100],
    fieldOfViewRadians: Math.PI / 3,
    viewportHeight: 1080,
    maxDepth: 5,
    maxChunks: 32,
    previousLeaves: new Set(selected.map((node) => node.id)),
  });
  assert.ok(retained.length <= 32);

  const hysteresisConfig = {
    roots,
    bodyRadiusMetres: 1,
    fieldOfViewRadians: Math.PI / 3,
    viewportHeight: 1000,
    pixelError: 60,
    maxDepth: 3,
    maxChunks: 128,
    hysteresis: 0.2,
  };
  const nearby = selectSphericalQuadtree({
    ...hysteresisConfig,
    observerPosition: [0, 0, 1.1],
  });
  const farWithoutHistory = selectSphericalQuadtree({
    ...hysteresisConfig,
    observerPosition: [0, 0, 28],
  });
  const farWithHistory = selectSphericalQuadtree({
    ...hysteresisConfig,
    observerPosition: [0, 0, 28],
    previousLeaves: new Set(nearby.map((node) => node.id)),
  });
  assert.ok(
    Math.max(...farWithHistory.map((node) => node.level)) >
      Math.max(...farWithoutHistory.map((node) => node.level)),
  );
});

test('incremental quadtree traversal resumes and matches synchronous selection', () => {
  const options = {
    roots: createSphericalQuadtree('planet'),
    bodyRadiusMetres: 6_371_000,
    observerPosition: [0, 0, 6_371_100],
    fieldOfViewRadians: Math.PI / 3,
    viewportHeight: 720,
    maxDepth: 12,
    maxChunks: 80,
  };
  const expected = selectSphericalQuadtree(options);
  const traversal = selectSphericalQuadtreeIncrementally(options);
  let step = traversal.next();
  let slices = 0;
  while (!step.done) {
    for (let count = 0; count < 3 && !step.done; count += 1) {
      step = traversal.next();
    }
    slices += 1;
  }
  assert.ok(slices > 1);
  assert.deepEqual(step.value, expected);
});

test('moving an observer does not restart an in-progress quadtree traversal', () => {
  const position = new THREE.Vector3(0, 0, 6_371_100);
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    descriptor: { radiusMetres: 6_371_000 },
    engine: {
      camera: { position, fov: 60 },
      input: { canvas: { height: 720, clientHeight: 720 } },
    },
    elements: {},
    config: {
      ...DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG,
      selectionTimeBudgetMs: Number.MIN_VALUE,
      maxQueuedGenerationTasks: 32,
    },
    roots: createSphericalQuadtree('planet'),
    heightSampler: () => 0,
    currentVisibleIds: new Set(),
    selectionTraversal: null,
    selectionObserverPosition: null,
    applySelection(selected) {
      this.result = selected;
    },
  });
  demo.updateSelection();
  const traversal = demo.selectionTraversal;
  assert.ok(traversal);
  for (let frame = 0; frame < 1000 && !demo.result; frame += 1) {
    position.z += 100;
    demo.updateSelection();
    if (!demo.result) assert.equal(demo.selectionTraversal, traversal);
  }
  assert.ok(demo.result);
  assert.ok(demo.selectionObserverPosition.distanceTo(position) > 0);
});

test('terrain LOD follows drawing-buffer resolution rather than CSS upscaling', () => {
  const radius = 10_000;
  const position = new THREE.Vector3(0, 0, radius * 2);
  const canvas = { height: 270, clientHeight: 720 };
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    descriptor: { radiusMetres: radius },
    engine: { camera: { position, fov: 60 }, input: { canvas } },
    elements: {},
    config: {
      ...DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG,
      maxActiveChunks: 128,
      maxQueuedGenerationTasks: 128,
      screenSpaceErrorPixels: 20,
    },
    roots: createSphericalQuadtree('planet'),
    heightSampler: () => 0,
    currentVisibleIds: new Set(),
    selectionTraversal: null,
    selections: 0,
    applySelection(selected) {
      this.result = selected.map(node => node.id).sort();
      this.selections++;
    },
  });
  const finish = () => {
    do demo.updateSelection();
    while (demo.selectionTraversal);
  };
  const expected = () => selectSphericalQuadtree({
    roots: demo.roots,
    bodyRadiusMetres: radius,
    observerPosition: position.toArray(),
    fieldOfViewRadians: THREE.MathUtils.degToRad(demo.engine.camera.fov),
    viewportHeight: canvas.height,
    pixelError: demo.config.screenSpaceErrorPixels,
    maxDepth: demo.config.maxSubdivisionDepth,
    chunkResolution: demo.config.chunkResolution,
    targetVertexSpacingMetres: demo.config.targetVertexSpacingMetres,
    surfaceDetailDistanceMetres: demo.config.surfaceDetailDistanceMetres,
    maxChunks: 122,
    hysteresis: demo.config.lodHysteresis,
  }).map(node => node.id).sort();

  finish();
  const lowResolution = demo.result;
  assert.deepEqual(lowResolution, expected());
  canvas.clientHeight = 1080;
  finish();
  assert.equal(demo.selections, 1, 'CSS resizing does not restart selection');
  assert.deepEqual(demo.result, lowResolution);

  demo.config.selectionTimeBudgetMs = Number.MIN_VALUE;
  canvas.height = 540;
  demo.updateSelection();
  const pending = demo.selectionTraversal;
  assert.ok(pending);
  canvas.height = 1080;
  demo.updateSelection();
  assert.notEqual(demo.selectionTraversal, pending, 'buffer resize replaces stale traversal');
  finish();
  assert.equal(demo.selections, 2);
  assert.deepEqual(demo.result, expected());
  assert.notDeepEqual(demo.result, lowResolution, 'native rendering requests more detail');

  demo.engine.camera.fov = 90;
  finish();
  assert.equal(demo.selections, 3, 'stationary FOV changes refresh selection');
  assert.deepEqual(demo.result, expected());
});

test('terrain prediction follows motion without crossing the planet or looking unboundedly ahead', () => {
  const radius = 6_371_000;
  const position = [0, 0, radius + 1000];
  assert.deepEqual(
    predictTerrainObserverPosition(position, [0, 0, 0], radius, 1.5, 64),
    position,
  );
  const forward = predictTerrainObserverPosition(
    position,
    [100, 0, -100],
    radius,
    1.5,
    64,
  );
  assert.ok(forward[0] > 0 && forward[2] < position[2]);
  const fast = predictTerrainObserverPosition(
    position,
    [0, 0, -1e9],
    radius,
    1.5,
    64,
  );
  assert.ok(fast[2] >= radius + 250);
  assert.ok(position[2] - fast[2] <= 750);
  const surface = predictTerrainObserverPosition(
    [0, 0, radius + 2],
    [0, 0, -1000],
    radius,
    1.5,
    64,
  );
  assert.ok(Math.hypot(...surface) >= radius);
});

test('terrain below the body radius still refines to walking detail', () => {
  const radius = 6_371_000;
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    descriptor: { radiusMetres: radius },
    engine: {
      camera: { position: new THREE.Vector3(0, 0, radius - 2998), fov: 60 },
      input: { canvas: { height: 720, clientHeight: 720 } },
    },
    elements: {},
    config: DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG,
    roots: createSphericalQuadtree('planet'),
    heightSampler: () => -3000,
    currentVisibleIds: new Set(),
    selectionTraversal: null,
    applySelection(selected) {
      this.result = selected;
    },
  });
  do demo.updateSelection();
  while (demo.selectionTraversal);
  assert.ok(
    Math.min(...demo.result.map((node) => node.vertexSpacingMetres)) <=
      DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG.targetVertexSpacingMetres,
  );
});

test('stopping an observer refreshes an otherwise unchanged predictive selection', () => {
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    descriptor: { radiusMetres: 6_371_000 },
    engine: {
      camera: { position: new THREE.Vector3(0, 0, 6_381_000), fov: 60 },
      input: { canvas: { height: 720, clientHeight: 720 } },
    },
    elements: {},
    config: {
      ...DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG,
      maxQueuedGenerationTasks: 32,
    },
    roots: createSphericalQuadtree('planet'),
    heightSampler: () => 0,
    currentVisibleIds: new Set(),
    observerVelocity: new THREE.Vector3(0, 0, -1000),
    selectionTraversal: null,
    applySelection() {
      this.selections = (this.selections ?? 0) + 1;
    },
  });
  do demo.updateSelection();
  while (demo.selectionTraversal);
  assert.equal(demo.selections, 1);
  demo.observerVelocity.set(0, 0, 0);
  do demo.updateSelection();
  while (demo.selectionTraversal);
  assert.equal(demo.selections, 2);
});

test('intermediate scheduling prepares one deeper branch while its parent is generating', () => {
  const root = createSphericalQuadtree('planet')[4];
  const children = subdivideSphericalNode(root);
  const grandchildren = subdivideSphericalNode(children[0]);
  const target = subdivideSphericalNode(grandchildren[0])[0];
  target.priority = 100;
  const chunks = new Map(
    children.map((node) => [
      node.id,
      { state: CHUNK_STATES.GENERATING, priority: 1 },
    ]),
  );
  const requested = [];
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    currentVisibleLeaves: [root],
    targetNodes: [target],
    balancePrerequisiteIds: new Set(),
    elements: {},
    config: {
      workerCount: 3,
      maxActiveChunks: 100,
      chunkResolution: 16,
    },
    meshes: new Map(),
    descriptor: { radiusMetres: 1000, profile: {} },
    chunkManager: {
      get: (id) => chunks.get(id),
      request: (id) => requested.push(id),
    },
    chunkIdentity: () => 'identity',
  });
  demo.scheduleIntermediateTerrain();
  assert.deepEqual(
    requested.sort(),
    grandchildren.map((node) => node.id).sort(),
  );
  assert.equal(demo.currentVisibleLeaves[0], root);
});

test('quadtree budget retains complete nonoverlapping coverage of all faces', () => {
  const roots = createSphericalQuadtree('planet');
  for (const maxChunks of [6, 12, 32, 80]) {
    const leaves = selectSphericalQuadtree({
      roots,
      bodyRadiusMetres: 6_371_000,
      observerPosition: [2_000_000, 1_000_000, 7_000_000],
      fieldOfViewRadians: Math.PI / 3,
      viewportHeight: 720,
      maxDepth: 8,
      maxChunks,
    });
    for (const root of roots) {
      const face = leaves.filter((leaf) => leaf.face === root.face);
      assert.equal(
        face.reduce((area, leaf) => area + 4 ** -leaf.level, 0),
        1,
      );
      for (const a of face) {
        for (const b of face) {
          if (a === b || a.level > b.level) continue;
          const scale = 2 ** (b.level - a.level);
          assert.ok(
            Math.floor(b.x / scale) !== a.x || Math.floor(b.y / scale) !== a.y,
          );
        }
      }
    }
    assert.equal(isSphericalCoverBalanced(leaves), true);
  }
});

test('regional balance checks inspect replacements while retaining neighbor checks', () => {
  const roots = createSphericalQuadtree('planet');
  const root = roots.find((node) => node.face === 'positive-z');
  const children = subdivideSphericalNode(root);
  const cover = roots.filter((node) => node !== root).concat(children);

  assert.equal(getSphericalCoverBalanceViolations(cover, children).length, 0);

  const edgeChild = children.find((node) => node.x === 0 && node.y === 0);
  const grandchildren = subdivideSphericalNode(edgeChild);
  const unbalancedCover = cover
    .filter((node) => node !== edgeChild)
    .concat(grandchildren);

  assert.ok(getSphericalCoverBalanceViolations(unbalancedCover).length > 0);
  assert.ok(
    getSphericalCoverBalanceViolations(unbalancedCover, grandchildren).length >
      0,
  );
});

test('budgeted quadtree leaves remain balanced across face boundaries', () => {
  const roots = createSphericalQuadtree('planet');
  for (const observerPosition of [
    [6_371_002, 0, 0],
    [4_505_000, 4_505_000, 0],
    [3_680_000, 3_680_000, 3_680_000],
    [-4_505_000, 0, -4_505_000],
  ]) {
    for (const maxChunks of [12, 32, 80, 200]) {
      const leaves = selectSphericalQuadtree({
        roots,
        bodyRadiusMetres: 6_371_000,
        observerPosition,
        fieldOfViewRadians: Math.PI / 3,
        viewportHeight: 720,
        maxDepth: 12,
        maxChunks,
      });
      assert.ok(leaves.length <= maxChunks);
      for (const leaf of leaves) {
        const basis = getCubeSphereFaces().find(({ id }) => id === leaf.face);
        const size = 2 / 2 ** leaf.level;
        for (const edge of ['bottom', 'top', 'left', 'right']) {
          for (const fraction of [0.25, 0.75]) {
            let u = -1 + (leaf.x + fraction) * size;
            let v = -1 + (leaf.y + fraction) * size;
            if (edge === 'left' || edge === 'right') {
              u = -1 + (leaf.x + (edge === 'right' ? 1 : 0)) * size;
              u += (edge === 'right' ? 1 : -1) * size * 0.00001;
            } else {
              v = -1 + (leaf.y + (edge === 'top' ? 1 : 0)) * size;
              v += (edge === 'top' ? 1 : -1) * size * 0.00001;
            }
            const direction = basis.normal.map(
              (value, axis) => value + basis.u[axis] * u + basis.v[axis] * v,
            );
            const coordinates = directionToCubeSphere(direction);
            const neighbor = leaves.find((candidate) => {
              if (candidate.face !== coordinates.face) return false;
              const count = 2 ** candidate.level;
              const x = Math.min(
                count - 1,
                Math.max(0, Math.floor(((coordinates.u + 1) * count) / 2)),
              );
              const y = Math.min(
                count - 1,
                Math.max(0, Math.floor(((coordinates.v + 1) * count) / 2)),
              );
              return candidate.x === x && candidate.y === y;
            });
            assert.ok(neighbor, `${leaf.id} ${edge} has no neighbor`);
            assert.ok(Math.abs(leaf.level - neighbor.level) <= 1);
          }
        }
      }
    }
  }
});

test('regional terrain publication preserves coverage and ignores unrelated pending regions', () => {
  const roots = createSphericalQuadtree('planet');
  const [root, unrelatedRoot] = roots;
  const children = subdivideSphericalNode(root);
  const unrelatedChildren = subdivideSphericalNode(unrelatedRoot);
  const makeChunk = (node, state) => {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(27);
    const indices = new Uint32Array(24);
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(positions.slice(), 3),
    );
    geometry.setIndex(new THREE.BufferAttribute(indices.slice(), 1));
    const value = {
      id: node.id,
      resolution: 2,
      originalPositions: positions,
      originalIndices: indices,
      localOrigin: [0, 0, 0],
      mesh: { geometry },
    };
    return {
      id: node.id,
      payload: {
        ...node,
        radiusMetres: 1,
        resolution: 2,
        skirtDepthMetres: 0,
      },
      identity: 'valid-geometry',
      priority: 1,
      state,
      value: state === CHUNK_STATES.GENERATING ? null : value,
    };
  };
  const chunks = [
    ...roots.map((node) => makeChunk(node, CHUNK_STATES.ACTIVE)),
    ...children.map((node, index) =>
      makeChunk(
        node,
        index === 3 ? CHUNK_STATES.GENERATING : CHUNK_STATES.ACTIVE,
      ),
    ),
    ...unrelatedChildren.map((node) =>
      makeChunk(node, CHUNK_STATES.GENERATING),
    ),
  ];
  const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    roots,
    targetNodes: [
      ...children,
      ...roots.filter((node) => node.id !== root.id),
      ...unrelatedChildren,
    ],
    pendingTargetKey: 'moving-target',
    config: {
      maxStitchesPerFrame: 1,
      buildTimeBudgetMs: 100,
      maxSubdivisionDepth: 8,
      selectionTimeBudgetMs: 100,
    },
    descriptor: { planetId: 'planet' },
    elements: { baseline: { checked: false } },
    currentVisibleIds: new Set(roots.map(({ id }) => id)),
    currentVisibleLeaves: roots.map((node) => ({
      ...node,
      planetId: 'planet',
    })),
    balancePrerequisiteIds: new Set(),
    regionalPlanDirty: true,
    lastRegionalPlanAt: -Infinity,
    meshes: new Map(
      chunks
        .filter((chunk) => chunk.value)
        .map((chunk) => [chunk.id, chunk.value]),
    ),
    chunkManager: {
      get: (id) => byId.get(id),
      getStats: () => ({ chunks }),
      request(id) {
        return byId.get(id);
      },
    },
    chunkIdentity: () => 'valid-geometry',
    setVisible(ids) {
      this.currentVisibleIds = new Set(ids);
      this.currentVisibleLeaves = ids.map((id) => ({
        ...byId.get(id).payload,
        planetId: 'planet',
      }));
    },
  });
  PlanetaryTerrainDemo.prototype.publishReadyTarget.call(demo);
  assert.equal(demo.currentVisibleIds.has(root.id), true);
  assert.equal(demo.currentVisibleIds.has(children[0].id), false);

  byId.get(children[3].id).state = CHUNK_STATES.ACTIVE;
  byId.get(children[3].id).value = chunks.find(
    (chunk) => chunk.id === children[3].id,
  ).value = makeChunk(children[3], CHUNK_STATES.ACTIVE).value;
  demo.meshes.set(children[3].id, byId.get(children[3].id).value);
  demo.regionalPlanDirty = true;
  demo.lastRegionalPlanAt = -Infinity;
  demo.surfaceSession = {
    active: true,
    prepareRenderCover: () => false,
  };
  demo.config.selectionTimeBudgetMs = Number.MIN_VALUE;
  for (let index = 0; index < 5; index += 1)
    PlanetaryTerrainDemo.prototype.publishReadyTarget.call(demo);
  assert.equal(demo.currentVisibleIds.has(root.id), true);
  demo.config.selectionTimeBudgetMs = 100;
  for (let index = 0; index < 20; index += 1)
    PlanetaryTerrainDemo.prototype.publishReadyTarget.call(demo);
  assert.equal(demo.currentVisibleIds.has(root.id), true);
  demo.surfaceSession.prepareRenderCover = () => true;
  for (
    let index = 0;
    index < 20 && demo.currentVisibleIds.has(root.id);
    index += 1
  )
    PlanetaryTerrainDemo.prototype.publishReadyTarget.call(demo);
  assert.equal(demo.currentVisibleIds.has(root.id), false);
  assert.ok(children.every(({ id }) => demo.currentVisibleIds.has(id)));
  assert.ok(
    unrelatedChildren.every(
      ({ id }) => byId.get(id).state === CHUNK_STATES.GENERATING,
    ),
  );
  assert.equal(isSphericalCoverBalanced(demo.currentVisibleLeaves), true);
  assert.equal(
    demo.currentVisibleLeaves.reduce(
      (area, node) => area + 4 ** -node.level,
      0,
    ),
    6,
  );

  demo.targetNodes = roots;
  demo.pendingTargetKey = 'coarse-target';
  demo.regionalPlanDirty = true;
  demo.lastRegionalPlanAt = -Infinity;
  for (
    let index = 0;
    index < 20 && !roots.every(({ id }) => demo.currentVisibleIds.has(id));
    index += 1
  ) {
    PlanetaryTerrainDemo.prototype.publishReadyTarget.call(demo);
  }
  assert.deepEqual(
    [...demo.currentVisibleIds].sort(),
    roots.map(({ id }) => id).sort(),
  );
});

test('regional terrain replacements are batched while splits and merges retain a balanced cover', () => {
  const roots = createSphericalQuadtree('planet');
  const children = roots.map(subdivideSphericalNode);
  const nodes = roots.concat(...children);
  const chunks = nodes.map((node) => ({
    id: node.id,
    payload: node,
    identity: 'valid-geometry',
    state: CHUNK_STATES.ACTIVE,
    value: {},
  }));
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    descriptor: { planetId: 'planet' },
    config: { maxSubdivisionDepth: 8 },
    chunkManager: { getStats: () => ({ chunks }) },
    chunkIdentity: () => 'valid-geometry',
    balancePrerequisiteIds: new Set(),
    currentVisibleLeaves: roots,
    targetNodes: children.flat(),
  });
  const advance = (target) => {
    demo.targetNodes = target;
    let batches = 0;
    while (
      demo.currentVisibleLeaves.length !== target.length &&
      batches < roots.length
    ) {
      const traversal = demo.createRegionalReplacement();
      let step;
      do {
        step = traversal.next();
      } while (!step.done);
      assert.ok(step.value);
      assert.ok(step.value.replacementNodes.length <= 8);
      demo.currentVisibleLeaves = step.value.candidate;
      assert.equal(isSphericalCoverBalanced(demo.currentVisibleLeaves), true);
      assert.equal(
        demo.currentVisibleLeaves.reduce(
          (area, node) => area + 4 ** -node.level,
          0,
        ),
        6,
      );
      batches += 1;
    }
    assert.ok(batches > 1);
    assert.deepEqual(
      demo.currentVisibleLeaves.map(({ id }) => id).sort(),
      target.map(({ id }) => id).sort(),
    );
  };
  advance(children.flat());
  advance(roots);
});

test('fixed sphere inspection omits landforms and erosion detail', () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const root = createSphericalQuadtree(descriptor.planetId)[0];
  let payload;
  const demo = {
    roots: [root],
    pendingTargetKey: '',
    descriptor,
    config: { chunkResolution: 4 },
    currentVisibleLeaves: [],
    currentVisibleIds: new Set(),
    chunkManager: {
      request(_id, value) {
        payload = value;
      },
      getStats: () => ({ chunks: [] }),
    },
    chunkIdentity: () => 'baseline',
    publishReadyTarget() {},
  };
  PlanetaryTerrainDemo.prototype.applySelection.call(
    demo,
    [root],
    descriptor.radiusMetres,
    true,
  );
  const sampler = createPlanetaryHeightSampler({
    ...descriptor,
    profile: payload.profile,
  });
  assert.equal(sampler([0.2, 0.7, -0.4]), 0);
});

test('terrain demo rejects a memory budget too small for a safe handoff', () => {
  assert.throws(
    () =>
      new PlanetaryTerrainDemo(
        {},
        { systemSelect: {}, bodySelect: {} },
        { config: { memoryBudgetBytes: 1 } },
      ),
    /current and replacement covers/,
  );
});

test('quality presets apply bounded settings and keep collision mesh resolution matched', () => {
  const workerCounts = [];
  const selectedBodies = [];
  const updatedPresets = [];
  const demo = Object.assign(Object.create(PlanetaryTerrainDemo.prototype), {
    config: { ...DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG },
    surfaceSession: null,
    descriptor: { planetId: 'test-planet' },
    engine: {
      workerPool: {
        setWorkerCount: (count) => workerCounts.push(count),
      },
    },
    elements: {
      bodySelect: { value: 'test-body' },
      collisionResolution: { value: '16' },
      meshResolution: { value: '16' },
    },
    selectBody: (bodyId) => selectedBodies.push(bodyId),
    updateQualityControls: (preset) => updatedPresets.push(preset),
  });
  PlanetaryTerrainDemo.prototype.selectQualityPreset.call(demo, 'Low');
  assert.equal(
    demo.config.workerCount,
    PLANETARY_TERRAIN_QUALITY_PRESETS.Low.workerCount,
  );
  assert.equal(demo.config.chunkResolution, demo.config.collisionResolution);
  assert.equal(
    demo.config.maxQueuedGenerationTasks,
    PLANETARY_TERRAIN_QUALITY_PRESETS.Low.maxQueuedGenerationTasks,
  );
  assert.ok(
    demo.config.maxActiveChunks >= demo.config.maxQueuedGenerationTasks * 2,
  );
  assert.deepEqual(workerCounts, [1]);
  assert.deepEqual(selectedBodies, ['test-body']);
  assert.equal(updatedPresets.at(-1), 'Low');
});

test('physical surface refinement reaches metre spacing without refining the whole planet', () => {
  const config = DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG;
  const maxTargetChunks =
    Math.min(config.maxActiveChunks, config.maxQueuedGenerationTasks) - 6;
  for (const radius of [3_000_000, 6_371_000, 12_000_000]) {
    for (const direction of [
      [0, 0.2, 1],
      [1, 1, 0],
      [1, 1, 1],
    ]) {
      const length = Math.hypot(...direction);
      const observerPosition = direction.map(
        (value) => (value / length) * (radius + 2),
      );
      const leaves = selectSphericalQuadtree({
        roots: createSphericalQuadtree('planet'),
        bodyRadiusMetres: radius,
        observerPosition,
        fieldOfViewRadians: Math.PI / 3,
        viewportHeight: 720,
        maxDepth: config.maxSubdivisionDepth,
        maxChunks: maxTargetChunks,
        chunkResolution: config.chunkResolution,
        targetVertexSpacingMetres: config.targetVertexSpacingMetres,
        surfaceDetailDistanceMetres: config.surfaceDetailDistanceMetres,
      });
      const nearby = leaves.filter((leaf) => leaf.distance < 4);
      assert.ok(nearby.length > 0);
      assert.ok(nearby.every((leaf) => leaf.vertexSpacingMetres <= 2));
      assert.ok(
        nearby.every(
          (leaf) => leaf.refinementStopped === 'target vertex spacing',
        ),
      );
      assert.ok(leaves.some((leaf) => leaf.level <= 2));
      assert.ok(
        leaves.filter((leaf) => leaf.level >= 18).length < leaves.length / 2,
      );
      assert.ok(leaves.length <= maxTargetChunks);
      for (const { id: face } of getCubeSphereFaces()) {
        assert.equal(
          leaves
            .filter((leaf) => leaf.face === face)
            .reduce((area, leaf) => area + 4 ** -leaf.level, 0),
          1,
        );
      }
    }
  }
});

test('physical spacing configuration supports finer detail and reports restrictive budgets', () => {
  const common = {
    roots: createSphericalQuadtree('planet'),
    bodyRadiusMetres: 6_000_000,
    observerPosition: [0, 0, 6_000_002],
    fieldOfViewRadians: Math.PI / 3,
    viewportHeight: 720,
    chunkResolution: 16,
    targetVertexSpacingMetres: 0.5,
    surfaceDetailDistanceMetres: 32,
    maxDepth: 22,
    maxChunks: 640,
  };
  const fine = selectSphericalQuadtree(common).filter(
    (leaf) => leaf.distance < 3,
  );
  assert.ok(fine.length);
  assert.ok(fine.every((leaf) => leaf.vertexSpacingMetres <= 0.5));
  const shallow = selectSphericalQuadtree({ ...common, maxDepth: 12 });
  assert.ok(shallow.some((leaf) => leaf.refinementStopped === 'maximum depth'));
  const limited = selectSphericalQuadtree({ ...common, maxChunks: 32 });
  assert.ok(
    limited.some((leaf) => leaf.refinementStopped.includes('chunk budget')),
  );
});

test('patch metrics measure physical widths and distance to a patch boundary', () => {
  const root = createSphericalQuadtree('planet')[4];
  const radius = 6_000_000;
  const metrics = measureSphericalNode(root, radius, 16, [0, 0, radius + 2]);
  assert.ok(Math.abs(metrics.widthMetres - (Math.PI * radius) / 2) < 1e-8);
  assert.equal(metrics.vertexSpacingMetres, 750_000);
  for (let level = 1; level <= 22; level += 1) {
    const node = { ...root, level, x: 2 ** (level - 1), y: 2 ** (level - 1) };
    const measured = measureSphericalNode(node, radius, 16, [0, 0, radius + 2]);
    assert.equal(measured.vertexSpacingMetres, 750_000 / 2 ** level);
    assert.equal(measured.surfaceDistanceMetres, 2);
  }
});

test('physical terrain bands produce coherent small-scale geometry, not just denser flat triangles', async () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const sampler = createPlanetaryHeightSampler(descriptor);
  const macroSampler = createPlanetaryHeightSampler({
    ...descriptor,
    profile: { ...descriptor.profile, surfaceBands: [] },
  });
  const residuals = [];
  for (let metre = 0; metre <= 40; metre += 0.5) {
    const direction = [0.2 + metre / descriptor.radiusMetres, 0.7, 1];
    residuals.push(sampler(direction) - macroSampler(direction));
  }
  const changes = residuals
    .slice(1)
    .map((value, index) => Math.abs(value - residuals[index]));
  assert.ok(Math.max(...residuals) - Math.min(...residuals) > 0.5);
  assert.ok(Math.max(...changes) < 1, 'submetre samples should vary smoothly');
  const resolution = 16;
  const level = 19;
  const count = 2 ** level;
  const node = {
    face: 'positive-z',
    level,
    x: Math.floor(0.6 * count),
    y: Math.floor(0.7 * count),
    radiusMetres: descriptor.radiusMetres,
    profile: descriptor.profile,
    resolution,
    skirtDepthMetres: 0,
  };
  const mesh = await generateSphericalTerrainChunk(node, {
    yieldControl: async () => {},
  });
  assert.ok(mesh.minimumVertexSpacingMetres > 0.5);
  assert.ok(mesh.maximumVertexSpacingMetres < 5);
  assert.ok(mesh.maximumElevationMetres - mesh.minimumElevationMetres > 0.5);
  for (const row of [0, 5, 16]) {
    const column = 7;
    const index = (row * 17 + column) * 3;
    const world = [0, 1, 2].map(
      (axis) => mesh.positions[index + axis] + mesh.localOrigin[axis],
    );
    assert.ok(
      Math.abs(
        Math.hypot(...world) - descriptor.radiusMetres - sampler(world),
      ) < 1e-7,
    );
  }
});

test('mixed LOD edges stitch to coarse segments across every cube face', async () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const roots = createSphericalQuadtree('planet');
  const resolution = 4;
  const generate = (node) =>
    generateSphericalTerrainChunk(
      {
        ...node,
        radiusMetres: descriptor.radiusMetres,
        profile: descriptor.profile,
        resolution,
        skirtDepthMetres: 0,
      },
      { yieldControl: async () => {} },
    );
  const coarseMeshes = await Promise.all(roots.map(generate));
  const edgeVertex = {
    bottom: (i) => i,
    top: (i) => resolution * (resolution + 1) + i,
    left: (i) => i * (resolution + 1),
    right: (i) => i * (resolution + 1) + resolution,
  };
  const point = (mesh, positions, index) =>
    new THREE.Vector3()
      .fromArray(positions, index * 3)
      .add(new THREE.Vector3().fromArray(mesh.localOrigin));
  for (const root of roots) {
    const children = subdivideSphericalNode(root);
    const leaves = [...roots.filter((node) => node !== root), ...children];
    const coarser = getSphericalCoarserEdges(leaves);
    assert.equal(
      [...coarser.values()].reduce((n, edges) => n + edges.length, 0),
      8,
    );
    for (const child of children) {
      const mesh = await generate(child);
      const positions = mesh.positions.slice();
      const edges = coarser.get(child.id) ?? [];
      stitchSphericalTerrainEdges(positions, mesh.positions, resolution, edges);
      for (const edge of edges) {
        for (let i = 1; i < resolution; i += 2) {
          const vertex = point(mesh, positions, edgeVertex[edge](i));
          let closest = Infinity;
          for (let j = 0; j < roots.length; j += 1) {
            if (roots[j] === root) continue;
            const coarse = coarseMeshes[j];
            for (const coarseEdge of Object.values(edgeVertex)) {
              for (let k = 0; k < resolution; k += 1) {
                const line = new THREE.Line3(
                  point(coarse, coarse.positions, coarseEdge(k)),
                  point(coarse, coarse.positions, coarseEdge(k + 1)),
                );
                closest = Math.min(
                  closest,
                  line
                    .closestPointToPoint(vertex, true, new THREE.Vector3())
                    .distanceTo(vertex),
                );
              }
            }
          }
          assert.ok(closest < 1e-8, `${root.face} ${edge}: ${closest}`);
        }
      }
      stitchSphericalTerrainEdges(positions, mesh.positions, resolution, []);
      assert.deepEqual(positions, mesh.positions);
    }
  }
});

test('coarser-edge lookup checks only requested leaves against the full cover', () => {
  const roots = createSphericalQuadtree('planet');
  const split = roots[4];
  const children = subdivideSphericalNode(split);
  const leaves = roots.filter((node) => node !== split).concat(children);
  const allEdges = getSphericalCoarserEdges(leaves);
  assert.ok(allEdges.size > 1);
  for (const node of children) {
    const expected = allEdges.has(node.id)
      ? [[node.id, allEdges.get(node.id)]]
      : [];
    assert.deepEqual([...getSphericalCoarserEdges(leaves, [node])], expected);
  }
  assert.equal(getSphericalCoarserEdges(leaves, []).size, 0);
});

test('mixed LOD stitching aligns same-face boundaries and restores on merge', async () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const root = createSphericalQuadtree('planet')[4];
  const children = subdivideSphericalNode(root);
  const grandchildren = subdivideSphericalNode(children[0]);
  const leaves = [...children.slice(1), ...grandchildren];
  const fine = grandchildren[1];
  assert.ok(getSphericalCoarserEdges(leaves).get(fine.id).includes('right'));
  const make = (node) =>
    generateSphericalTerrainChunk(
      {
        ...node,
        radiusMetres: descriptor.radiusMetres,
        profile: descriptor.profile,
        resolution: 4,
        skirtDepthMetres: 0,
      },
      { yieldControl: async () => {} },
    );
  const [fineMesh, coarseMesh] = await Promise.all([
    make(fine),
    make(children[1]),
  ]);
  const stitched = fineMesh.positions.slice();
  stitchSphericalTerrainEdges(stitched, fineMesh.positions, 4, ['right']);
  const point = (mesh, positions, index) =>
    new THREE.Vector3()
      .fromArray(positions, index * 3)
      .add(new THREE.Vector3().fromArray(mesh.localOrigin));
  for (const i of [1, 3]) {
    const vertex = point(fineMesh, stitched, i * 5 + 4);
    const line = new THREE.Line3(
      point(coarseMesh, coarseMesh.positions, Math.floor(i / 2) * 5),
      point(coarseMesh, coarseMesh.positions, (Math.floor(i / 2) + 1) * 5),
    );
    assert.ok(
      line
        .closestPointToPoint(vertex, true, new THREE.Vector3())
        .distanceTo(vertex) < 1e-8,
    );
  }
  stitchSphericalTerrainEdges(stitched, fineMesh.positions, 4, []);
  assert.deepEqual(stitched, fineMesh.positions);
});

test('indexed edge stitching removes T-junctions without holes at stitched corners', async () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const resolution = 8;
  const mesh = await generateSphericalTerrainChunk(
    {
      face: 'positive-z',
      level: 4,
      x: 8,
      y: 8,
      radiusMetres: descriptor.radiusMetres,
      profile: descriptor.profile,
      resolution,
      skirtDepthMetres: 0,
    },
    { yieldControl: async () => {} },
  );
  const edges = ['bottom', 'top', 'left', 'right'];
  for (let mask = 0; mask < 16; mask += 1) {
    const active = edges.filter((_, index) => mask & (1 << index));
    const indices = mesh.indices.slice();
    stitchSphericalTerrainIndices(indices, mesh.indices, resolution, active);
    let area = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const points = [indices[i], indices[i + 1], indices[i + 2]].map(
        (index) => [
          index % (resolution + 1),
          Math.floor(index / (resolution + 1)),
        ],
      );
      const [a, b, c] = points;
      const signedArea =
        ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      assert.ok(signedArea >= 0);
      area += signedArea;
      for (const [x, y] of points) {
        if (active.includes('bottom') && y === 0) assert.equal(x % 2, 0);
        if (active.includes('top') && y === resolution) assert.equal(x % 2, 0);
        if (active.includes('left') && x === 0) assert.equal(y % 2, 0);
        if (active.includes('right') && x === resolution)
          assert.equal(y % 2, 0);
      }
    }
    assert.equal(area, resolution ** 2);
    stitchSphericalTerrainIndices(indices, mesh.indices, resolution, []);
    assert.deepEqual(indices, mesh.indices);
  }
});

test('neighboring chunk edges sample the same continuous spherical surface', async () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  const common = {
    level: 1,
    y: 0,
    radiusMetres: descriptor.radiusMetres,
    profile: descriptor.profile,
    resolution: 4,
    skirtDepthMetres: 10,
  };
  const left = await generateSphericalTerrainChunk(
    { ...common, face: 'positive-z', x: 0 },
    { yieldControl: async () => {} },
  );
  const right = await generateSphericalTerrainChunk(
    { ...common, face: 'positive-z', x: 1 },
    { yieldControl: async () => {} },
  );
  for (let row = 0; row <= common.resolution; row += 1) {
    const leftIndex = (row * (common.resolution + 1) + common.resolution) * 3;
    const rightIndex = row * (common.resolution + 1) * 3;
    for (let axis = 0; axis < 3; axis += 1) {
      const leftPosition =
        left.positions[leftIndex + axis] + left.localOrigin[axis];
      const rightPosition =
        right.positions[rightIndex + axis] + right.localOrigin[axis];
      assert.ok(Math.abs(leftPosition - rightPosition) < 0.05);
      assert.equal(
        left.normals[leftIndex + axis],
        right.normals[rightIndex + axis],
      );
      assert.equal(
        left.colors[leftIndex + axis],
        right.colors[rightIndex + axis],
      );
    }
  }
});

test('all six fixed-resolution faces have outward triangles and matching displaced edges', async () => {
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  for (const displaced of [false, true]) {
    const profile = displaced
      ? descriptor.profile
      : {
          ...descriptor.profile,
          continentalAmplitudeMetres: 0,
          regionalAmplitudeMetres: 0,
          mountainAmplitudeMetres: 0,
          localAmplitudeMetres: 0,
          landforms: undefined,
          erosion: undefined,
          surfaceBands: [],
          craters: [],
        };
    const edges = new Map();
    const meshes = [];
    for (const { id: face } of getCubeSphereFaces()) {
      const resolution = 8;
      const mesh = await generateSphericalTerrainChunk(
        {
          face,
          level: 0,
          x: 0,
          y: 0,
          radiusMetres: descriptor.radiusMetres,
          profile,
          resolution,
          skirtDepthMetres: 0,
        },
        { yieldControl: async () => {} },
      );
      assert.ok(mesh.positions.every(Number.isFinite));
      assert.ok(mesh.normals.every(Number.isFinite));
      assert.ok(
        mesh.indices.every((index) => index < mesh.positions.length / 3),
      );
      assert.equal(mesh.indices.length, resolution * resolution * 6);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(Float32Array.from(mesh.positions), 3),
      );
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      const object = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
      object.position.fromArray(mesh.localOrigin);
      object.updateMatrixWorld();
      meshes.push(object);
      const point = (index) =>
        new THREE.Vector3()
          .fromArray(mesh.positions, index * 3)
          .add(new THREE.Vector3().fromArray(mesh.localOrigin));
      for (let i = 0; i < resolution * resolution * 6; i += 3) {
        const a = point(mesh.indices[i]);
        const b = point(mesh.indices[i + 1]);
        const c = point(mesh.indices[i + 2]);
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        assert.ok(normal.dot(a) > 0, `${face} has inward triangle ${i / 3}`);
      }
      for (let row = 0; row <= resolution; row += 1) {
        for (let column = 0; column <= resolution; column += 1) {
          if (
            row !== 0 &&
            row !== resolution &&
            column !== 0 &&
            column !== resolution
          )
            continue;
          const direction = cubeSphereDirection(
            face,
            -1 + (2 * column) / resolution,
            -1 + (2 * row) / resolution,
          );
          const key = direction.map((value) => value.toFixed(12)).join(',');
          const vertex = point(row * (resolution + 1) + column);
          if (edges.has(key))
            assert.ok(vertex.distanceTo(edges.get(key)) < 1e-8);
          else edges.set(key, vertex);
        }
      }
    }
    for (const x of [-1, 0, 1]) {
      for (const y of [-1, 0, 1]) {
        for (const z of [-1, 0, 1]) {
          if (!x && !y && !z) continue;
          const direction = new THREE.Vector3(
            x + 0.0001,
            y + 0.0002,
            z + 0.0003,
          ).normalize();
          const ray = new THREE.Raycaster(
            direction.clone().multiplyScalar(descriptor.radiusMetres * 2),
            direction.clone().negate(),
          );
          assert.ok(ray.intersectObjects(meshes).length > 0, `${x},${y},${z}`);
        }
      }
    }
    for (const mesh of meshes) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
});

test('pre-cancelled spherical mesh generation rejects without producing partial data', async () => {
  const controller = new AbortController();
  controller.abort();
  const descriptor = createPlanetTerrainDescriptor(rockyBody());
  await assert.rejects(
    generateSphericalTerrainChunk(
      {
        face: 'positive-z',
        level: 0,
        x: 0,
        y: 0,
        radiusMetres: descriptor.radiusMetres,
        profile: descriptor.profile,
        resolution: 2,
      },
      { signal: controller.signal, yieldControl: async () => {} },
    ),
    { name: 'AbortError' },
  );
});

test('radial gravity points toward the body and follows inverse-square falloff', () => {
  const radius = 6_371_000;
  const gravity = new RadialGravityComponent({
    radiusMetres: radius,
    surfaceGravityMS2: 9.81,
  });
  const surface = gravity.getGravityAt(new THREE.Vector3(radius, 0, 0));
  const high = gravity.getGravityAt(new THREE.Vector3(radius * 2, 0, 0));
  assert.ok(surface.x < 0);
  assert.ok(Math.abs(surface.length() - 9.81) < 1e-12);
  assert.ok(Math.abs(high.length() - 9.81 / 4) < 1e-12);
});

test('radial gravity points inward on every face and across a face boundary', () => {
  const center = new THREE.Vector3(100, -200, 300);
  const gravity = new RadialGravityComponent({
    radiusMetres: 1000,
    surfaceGravityMS2: 8,
    center,
  });
  for (const direction of [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
    [1, 1 - 1e-8, 0],
    [1 - 1e-8, 1, 0],
  ]) {
    const up = new THREE.Vector3(...direction).normalize();
    const acceleration = gravity.getGravityAt(
      center.clone().addScaledVector(up, 1000),
    );
    assert.ok(acceleration.distanceTo(up.multiplyScalar(-8)) < 1e-10);
  }
  const weightless = new RadialGravityComponent({
    radiusMetres: 1000,
    surfaceGravityMS2: 0,
    center,
  });
  assert.deepEqual(
    weightless
      .getUpAt(center.clone().add(new THREE.Vector3(1000, 0, 0)))
      .toArray(),
    [1, 0, 0],
  );
  assert.throws(() => gravity.getUpAt(new THREE.Vector3(NaN, 0, 0)), TypeError);
});

test('radial orientation preserves heading when crossing the south pole', () => {
  const world = new World();
  const planet = world.createEntity('planet');
  world.addComponent(planet, new TransformComponent());
  world.addComponent(
    planet,
    new RadialGravityComponent({ radiusMetres: 100, surfaceGravityMS2: 9.81 }),
  );
  const player = world.createEntity('character');
  const position = new THREE.Vector3(
    Math.sin(0.01),
    -Math.cos(0.01),
    0,
  ).multiplyScalar(102);
  const transform = world.addComponent(
    player,
    new TransformComponent({ position }),
  );
  const frame = world.addComponent(
    player,
    new ReferenceFrameComponent(planet, position, new THREE.Quaternion()),
  );
  world.addComponent(player, new CharacterComponent());
  const physics = {
    colliders: new Map(),
    createCharacter() {},
    setPose() {},
    capsuleClear() {
      return true;
    },
    moveCharacter(_entity, movement) {
      return { movement, grounded: false, support: null };
    },
    removeCollider() {},
  };
  world.addSystem(new CharacterSystem(physics));
  world.initialize();
  world.fixedUpdate(1 / 60);
  const before = transform.rotation.clone();
  frame.position.set(-Math.sin(0.01) * 102, -Math.cos(0.01) * 102, 0);
  transform.position.copy(frame.position);
  world.fixedUpdate(1 / 60);
  assert.ok(before.angleTo(transform.rotation) < 0.05);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(transform.rotation);
  assert.ok(
    up.distanceTo(new THREE.Vector3(-Math.sin(0.01), -Math.cos(0.01), 0)) <
      1e-6,
  );
  world.dispose();
});

test('character movement and orientation use the radial local-up direction', () => {
  const radius = 6_371_000;
  const world = new World();
  const planet = world.createEntity('planet');
  world.addComponent(planet, new TransformComponent());
  world.addComponent(
    planet,
    new RadialGravityComponent({
      radiusMetres: radius,
      surfaceGravityMS2: 9.81,
    }),
  );
  const characterEntity = world.createEntity('character');
  const characterTransform = world.addComponent(
    characterEntity,
    new TransformComponent({ position: new THREE.Vector3(radius + 2, 0, 0) }),
  );
  world.addComponent(
    characterEntity,
    new ReferenceFrameComponent(
      planet,
      new THREE.Vector3(radius + 2, 0, 0),
      new THREE.Quaternion(),
    ),
  );
  world.addComponent(characterEntity, new CharacterComponent());
  let movementUp;
  const physics = {
    createCharacter() {},
    setPose() {},
    moveCharacter(_entity, movement, up) {
      movementUp = up.clone();
      return { movement, grounded: false, support: null };
    },
    removeCollider() {},
  };
  const system = world.addSystem(new CharacterSystem(physics));
  world.initialize();
  world.fixedUpdate(1 / 60);
  const characterUp = new THREE.Vector3(0, 1, 0).applyQuaternion(
    characterTransform.rotation,
  );
  assert.ok(movementUp.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-12);
  assert.ok(characterUp.distanceTo(movementUp) < 1e-12);
  world.removeSystem(system);
  world.dispose();
});

test('chunk manager can forget unloaded records after releasing their resources', async () => {
  const manager = new ChunkManager({
    generate: async (payload) => payload,
    buildChunk: (result) => result,
  });

  manager.request('planet/old', { vertices: 1 });
  await Promise.resolve();
  await Promise.resolve();
  manager.processFrame();
  assert.equal(manager.get('planet/old').state, CHUNK_STATES.ACTIVE);
  manager.setWanted('planet/old', false);
  assert.equal(manager.forget('planet/old'), true);
  assert.equal(manager.get('planet/old'), undefined);
  manager.dispose();
});

test('repeated terrain chunk replacement releases every resident resource', async () => {
  let created = 0;
  let disposed = 0;
  const manager = new ChunkManager({
    generate: async () => new Uint8Array(64),
    buildChunk: () => ({ id: ++created }),
    disposeChunk: () => {
      disposed += 1;
    },
  });
  for (let cycle = 0; cycle < 12; cycle += 1) {
    for (const id of ['parent', 'child-0', 'child-1', 'child-2', 'child-3']) {
      manager.request(id, {});
    }
    await Promise.resolve();
    await Promise.resolve();
    while (manager.pendingBuilds.length) manager.processFrame();
    for (const id of ['parent', 'child-0', 'child-1', 'child-2', 'child-3']) {
      manager.setWanted(id, false);
      manager.forget(id);
    }
    assert.equal(manager.getStats().residentMemoryBytes, 0);
    assert.equal(manager.getStats().totalChunks, 0);
  }
  manager.dispose();
  assert.equal(created, 60);
  assert.equal(disposed, created);
});
