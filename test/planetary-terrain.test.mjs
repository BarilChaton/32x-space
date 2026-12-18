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
  selectSphericalQuadtree,
  subdivideSphericalNode,
} from '../src/engine/streaming/sphericalQuadtree.js';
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
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';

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
  }
});

test('terrain publication keeps its parent until every replacement is ready', () => {
  const root = { id: 'root' };
  const children = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const states = new Map([
    ['root', CHUNK_STATES.ACTIVE],
    ...children.map(({ id }) => [id, CHUNK_STATES.ACTIVE]),
  ]);
  states.set('d', CHUNK_STATES.GENERATING);
  const demo = {
    roots: [root],
    targetNodes: children,
    pendingTargetKey: 'children',
    currentVisibleIds: new Set(['root']),
    chunkManager: {
      get: (id) => ({ state: states.get(id) }),
      getStats: () => ({ chunks: [] }),
    },
    setVisible(ids) {
      this.currentVisibleIds = new Set(ids);
    },
  };
  PlanetaryTerrainDemo.prototype.publishReadyTarget.call(demo);
  assert.deepEqual([...demo.currentVisibleIds], ['root']);
  states.set('d', CHUNK_STATES.ACTIVE);
  PlanetaryTerrainDemo.prototype.publishReadyTarget.call(demo);
  assert.deepEqual([...demo.currentVisibleIds], ['a', 'b', 'c', 'd']);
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
