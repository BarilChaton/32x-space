import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { cubeSphereDirection } from '../src/engine/procedural/cubeSphere.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { createPlanetaryOreSampler } from '../src/game/planets/planetaryOreDeposits.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';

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

test('rock regeneration and inventory restore keep mined deposit IDs depleted', () => {
  const inventory = new SuitInventory();
  const demo = {
    descriptor: { seed: 1, radiusMetres: radius },
    selectedBody: { id: 'planet-0' },
    heightSampler: () => 0,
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
