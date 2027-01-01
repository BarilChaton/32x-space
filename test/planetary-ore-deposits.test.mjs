import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { cubeSphereDirection } from '../src/engine/procedural/cubeSphere.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { createPlanetaryOreSampler } from '../src/game/planets/planetaryOreDeposits.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import {
  isSurfaceRockRegion,
  surfaceRockLayout,
} from '../src/game/planets/planetarySurfaceRocks.js';
import { savedSurfacePlacementVersion } from '../src/game/planets/planetarySurfacePlacement.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';

const radius = 6_371_000;

function direction(x, y) {
  const length = Math.hypot(x, y, radius);
  return [x / length, y / length, radius / length];
}

test('deposits are deterministic, clustered, and progressively rarer than stone', () => {
  const counts = { stone: 0, iron: 0, copper_ore: 0, silicon: 0, crystal: 0 };
  let neighboringOre = 0;
  let oreCount = 0;
  let seedDifferences = 0;
  for (const seed of [1, 2, 3]) {
    const sample = createPlanetaryOreSampler(seed, radius);
    const regenerated = createPlanetaryOreSampler(seed, radius);
    const otherSeed = createPlanetaryOreSampler(seed + 100, radius);
    for (let x = -2500; x < 2500; x += 50) {
      for (let y = -2500; y < 2500; y += 50) {
        const point = direction(x, y);
        const resource = sample(point);
        counts[resource] += 1;
        assert.equal(regenerated(point), resource);
        if (otherSeed(point) !== resource) seedDifferences += 1;
        if (resource !== 'stone') {
          oreCount += 1;
          if (sample(direction(x + 15, y)) === resource) neighboringOre += 1;
        }
      }
    }
  }
  assert.ok(counts.stone > oreCount * 3);
  assert.ok(counts.iron > counts.copper_ore);
  assert.ok(counts.copper_ore > counts.silicon);
  assert.ok(counts.silicon > counts.crystal);
  assert.ok(counts.crystal > 50);
  assert.ok(neighboringOre / oreCount > 0.8);
  assert.ok(seedDifferences > 1000);
});

test('ore deposits cross cube-face and terrain chunk boundaries without seams', () => {
  const sample = createPlanetaryOreSampler(47, radius);
  let faceCrossings = 0;
  let chunkCrossings = 0;
  const epsilon = 1e-9;
  for (let i = -500; i <= 500; i += 1) {
    const v = i * 0.00001;
    const faceA = sample(cubeSphereDirection('positive-z', 1 - epsilon, v));
    const faceB = sample(cubeSphereDirection('positive-x', -1 + epsilon, v));
    if (faceA !== 'stone' && faceA === faceB) faceCrossings += 1;

    // u=0 is a boundary at every quadtree level above the root.
    const chunkA = sample(cubeSphereDirection('positive-z', -epsilon, v));
    const chunkB = sample(cubeSphereDirection('positive-z', epsilon, v));
    if (chunkA !== 'stone' && chunkA === chunkB) chunkCrossings += 1;
  }
  assert.ok(faceCrossings > 20);
  assert.ok(chunkCrossings > 20);
});

test('terrain-aware rocks cluster on slopes while retaining scatter and stable IDs', () => {
  const level = Math.ceil(Math.log2((2 * radius) / 80));
  const cells = 2 ** level;
  const x = cells / 2;
  const y = cells / 2;
  const args = [1, 'positive-z', level, x, y];
  const flat = surfaceRockLayout(...args, {
    version: '2', radiusMetres: radius, sampleHeight: () => 0,
  });
  const sloping = surfaceRockLayout(...args, {
    version: '2',
    radiusMetres: radius,
    sampleHeight: (point) => point[0] * radius * 0.3,
  });
  assert.deepEqual(flat, surfaceRockLayout(...args));
  assert.deepEqual(sloping, surfaceRockLayout(...args, {
    version: '2',
    radiusMetres: radius,
    sampleHeight: (point) => point[0] * radius * 0.3,
  }));
  const baseU = -1 + (x + 0.25) * 2 / cells;
  const distance = (rocks) => rocks.slice(0, 6)
    .reduce((sum, rock) => sum + Math.abs(rock.u - baseU), 0);
  assert.ok(distance(sloping) < distance(flat) * 0.5);
  assert.deepEqual(sloping.slice(6), flat.slice(6));
  let added = 0;
  for (let dx = 0; dx < 40; dx += 1) {
    for (let dy = 0; dy < 40; dy += 1) {
      const old = isSurfaceRockRegion(1, 'positive-z', level, x + dx, y + dy);
      const current = isSurfaceRockRegion(1, 'positive-z', level, x + dx, y + dy, '2');
      if (old) assert.equal(current, true);
      if (!old && current) added += 1;
    }
  }
  assert.ok(added > 0);
});

test('surface placement versions round-trip and reject inconsistent saves', () => {
  const generator = new UniverseGenerator({ starSystemCount: 20 });
  for (const version of ['1', '2']) {
    const universe = generator.generate('placement-save', undefined, {
      surfacePlacementVersion: version,
    });
    const manifest = JSON.parse(JSON.stringify(universe.manifest));
    const navigation = new NavigationState(universe).serialize();
    const savedVersion = savedSurfacePlacementVersion(
      manifest.generatorVersions, navigation.generatorVersions,
    );
    assert.equal(savedVersion, version);
    const restored = generator.generate(manifest.masterSeed, manifest.configuration, {
      surfacePlacementVersion: savedVersion,
    });
    assert.equal(new NavigationState(restored).restore(navigation), true);
    assert.equal(Object.hasOwn(manifest.generatorVersions, 'surfacePlacement'), version === '2');
    if (version === '1') {
      navigation.generatorVersions.surfacePlacement = '1';
      assert.equal(new NavigationState(restored).restore(navigation), true);
      assert.equal(
        savedSurfacePlacementVersion(manifest.generatorVersions, navigation.generatorVersions),
        '1',
      );
    }
  }
  assert.throws(() => savedSurfacePlacementVersion({ surfacePlacement: '2' }, {}), /inconsistent/);
  assert.throws(() => savedSurfacePlacementVersion({ surfacePlacement: '3' }, { surfacePlacement: '3' }), /Unsupported/);
  assert.throws(() => savedSurfacePlacementVersion({ surfacePlacement: null }, { surfacePlacement: null }), /Unsupported/);
});

for (const version of ['1', '2']) test(`placement ${version} regenerates mined rock IDs and depletion`, () => {
  const inventory = new SuitInventory();
  const demo = {
    descriptor: { seed: 1, radiusMetres: radius },
    selectedBody: { id: 'planet-0' },
    heightSampler: (point) => version === '2' ? point[0] * radius * 0.2 : 0,
    universe: { generatorVersions: { surfacePlacement: version } },
    exploration: { suitInventory: inventory },
  };
  const stream = {
    geometry: new THREE.IcosahedronGeometry(1, 0),
    material: new THREE.MeshBasicMaterial(),
  };
  const level = Math.ceil(Math.log2((2 * radius) / 80));
  const cellsPerFace = 2 ** level;
  let region;
  let first;
  let index;
  for (let x = cellsPerFace / 2; x < cellsPerFace / 2 + 20 && !first; x += 1) {
    for (let y = cellsPerFace / 2; y < cellsPerFace / 2 + 20; y += 1) {
      const candidate = { face: 'positive-z', level, x, y, cellsPerFace };
      const mesh = PlanetaryTerrainDemo.prototype.createRockRegion.call(
        demo,
        candidate,
        stream,
      );
      const found = mesh.userData.rockResources.findIndex(
        ({ resource }) => resource !== 'stone',
      );
      if (found >= 0) {
        region = candidate;
        first = mesh;
        index = found;
        break;
      }
      mesh.dispose();
    }
  }
  assert.ok(first, 'expected a discoverable ore deposit');
  const sample = createPlanetaryOreSampler(demo.descriptor.seed, radius);
  const rockMatrix = new THREE.Matrix4();
  for (let i = 0; i < first.count; i += 1) {
    first.getMatrixAt(i, rockMatrix);
    const position = new THREE.Vector3()
      .setFromMatrixPosition(rockMatrix)
      .add(first.position)
      .normalize();
    assert.equal(
      first.userData.rockResources[i].resource,
      sample(position.toArray()),
    );
  }
  demo.config = { maxSubdivisionDepth: 1 };
  const reloaded = PlanetaryTerrainDemo.prototype.createRockRegion.call(
    demo,
    region,
    stream,
  );
  assert.deepEqual(
    reloaded.userData.rockResources,
    first.userData.rockResources,
  );
  assert.deepEqual(
    Array.from(reloaded.instanceMatrix.array),
    Array.from(first.instanceMatrix.array),
  );
  reloaded.dispose();
  const rock = first.userData.rockResources[index];
  assert.equal(
    rock.id,
    JSON.stringify(['planet-0', region.face, level, region.x, region.y, index]),
  );
  assert.equal(
    inventory.collectRock(rock.id, rock.resource, rock.estimatedUnits).success,
    true,
  );
  const save = JSON.parse(JSON.stringify(inventory.serialize()));
  first.dispose();

  const restored = new SuitInventory();
  restored.restore(save);
  demo.exploration.suitInventory = restored;
  const regenerated = PlanetaryTerrainDemo.prototype.createRockRegion.call(
    demo,
    region,
    stream,
  );
  assert.deepEqual(regenerated.userData.rockResources[index], rock);
  assert.equal(restored.isRockDepleted(rock.id), true);
  assert.equal(
    restored.collectRock(rock.id, rock.resource, rock.estimatedUnits).reason,
    'depleted',
  );
  const matrix = new THREE.Matrix4();
  regenerated.getMatrixAt(index, matrix);
  assert.deepEqual(
    [0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => Math.abs(matrix.elements[i])),
    Array(9).fill(0),
  );
  regenerated.dispose();
  stream.geometry.dispose();
  stream.material.dispose();
});
