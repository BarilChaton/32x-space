import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import { directionToCubeSphere } from '../src/engine/procedural/cubeSphere.js';
import { generateSphericalTerrainChunk } from '../src/engine/procedural/sphericalTerrain.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import {
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from '../src/game/planets/planetaryClimate.js';
import {
  createPlanetaryFloraGenerator,
  floraCellLevel,
} from '../src/game/planets/planetaryFlora.js';
import {
  createSurfaceRockTest,
  findFloraPatch,
} from '../src/game/planets/planetaryFloraPatch.js';
import { PlanetaryFloraRenderer } from '../src/game/planets/planetaryFloraRenderer.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
  samplePlanetarySurface,
} from '../src/game/planets/planetaryTerrain.js';
import { initializeSettledStations } from '../src/game/stations/stationGenerator.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';

const generator = new UniverseGenerator();

function start(seed, options = { startingSystemVersion: '3' }) {
  const universe = generator.generate(seed);
  const location = initializeSettledStations(universe, generator, options);
  const solar = generator.generateSolarSystem(universe, location.systemId);
  return { universe, location, solar };
}

/** Streams the terrain tile under a patch and returns the rendered plant ids. */
async function streamedPlantIds(
  universe,
  body,
  patch,
  appearanceVersion = '1',
) {
  const descriptor = createPlanetTerrainDescriptor(body, {
    version: universe.generatorVersions.planetaryTerrain,
  });
  const climate = createPlanetaryClimateDescriptor(body);
  const sampleClimate = createPlanetaryClimateSampler(climate);
  const heightSampler = createPlanetaryHeightSampler(descriptor);
  const level = floraCellLevel(descriptor.radiusMetres) - 2;
  const { face, u, v } = directionToCubeSphere(patch.direction);
  const payload = {
    face,
    level,
    x: Math.floor(((u + 1) / 2) * 2 ** level),
    y: Math.floor(((v + 1) / 2) * 2 ** level),
    radiusMetres: descriptor.radiusMetres,
    profile: descriptor.profile,
    resolution: 16,
  };
  const demo = {
    elements: {},
    floraGenerator: createPlanetaryFloraGenerator({
      seed: body.seed,
      radiusMetres: descriptor.radiusMetres,
      climate,
      sampleClimate,
      sampleHeight: heightSampler,
      placementVersion: universe.generatorVersions.surfacePlacement ?? '1',
      appearanceVersion,
    }),
    floraRenderer: new PlanetaryFloraRenderer(),
    climateSampler: sampleClimate,
    descriptor,
    engine: { resourceManager: new ResourceManager() },
    material: new THREE.MeshBasicMaterial(),
    terrainGroup: new THREE.Group(),
    meshes: new Map(),
  };
  const result = await generateSphericalTerrainChunk(payload, {
    yieldControl: async () => {},
  });
  const built = PlanetaryTerrainDemo.prototype.buildChunk.call(demo, result, {
    id: 'patch',
    payload,
  });
  const ids = built.flora.batches.flatMap(({ items }) =>
    items.map(({ id }) => id),
  );
  PlanetaryTerrainDemo.prototype.disposeChunk.call(demo, built);
  demo.floraRenderer.dispose();
  demo.material.dispose();
  return ids;
}

for (const seed of ['flora-demo-46', 'alpha', 'beta', 7, 'frontier-19']) {
  test(`new game starts with real, streamed flora for seed ${seed}`, async () => {
    const first = start(seed);
    const { universe, location, solar } = first;
    const patch = location.floraPatch;
    assert.ok(universe.settledSystemIds.includes(location.systemId));
    const planet = solar.planets.find(({ id }) => id === patch.bodyId);
    assert.ok(planet, 'patch is on a planet in the starting system');
    assert.deepEqual(start(seed).location, location);

    // Saves round-trip through JSON and must find the same patch again.
    const saved = JSON.parse(JSON.stringify(planet));
    assert.deepEqual(
      findFloraPatch(saved, {
        terrainVersion: universe.generatorVersions.planetaryTerrain,
        placementVersion: universe.generatorVersions.surfacePlacement ?? '1',
      }),
      patch,
    );

    const ids = await streamedPlantIds(universe, saved, patch);
    assert.ok(patch.plantIds.length >= 5);
    assert.ok(patch.plantIds.every((id) => ids.includes(id)));
    assert.deepEqual(await streamedPlantIds(universe, saved, patch), ids);
    const expandedIds = await streamedPlantIds(universe, saved, patch, '2');
    assert.deepEqual([...expandedIds].sort(), [...ids].sort());

    const descriptor = createPlanetTerrainDescriptor(planet, {
      version: universe.generatorVersions.planetaryTerrain,
    });
    const landing = samplePlanetarySurface(descriptor, patch.landingDirection);
    assert.ok(landing.slopeRadians <= THREE.MathUtils.degToRad(20));
  });
}

test('version 5 streams the giant-rock-aware reachable starting patch', async () => {
  const { universe, location, solar } = start('flora-demo-46', {
    startingSystemVersion: '5',
  });
  const patch = location.floraPatch;
  const planet = solar.planets.find(({ id }) => id === patch.bodyId);
  assert.deepEqual(findFloraPatch(planet, {
    terrainVersion: universe.generatorVersions.planetaryTerrain,
    placementVersion: universe.generatorVersions.surfacePlacement ?? '1',
    giantRocks: true,
  }), patch);
  const ids = await streamedPlantIds(universe, planet, patch);
  assert.ok(patch.plantIds.every((id) => ids.includes(id)));
  const descriptor = createPlanetTerrainDescriptor(planet, {
    version: universe.generatorVersions.planetaryTerrain,
  });
  const rockTest = createSurfaceRockTest(
    descriptor.seed,
    descriptor.radiusMetres,
    createPlanetaryHeightSampler(descriptor),
    universe.generatorVersions.surfacePlacement,
    true,
  );
  assert.equal(rockTest(patch.landingDirection, new THREE.Vector3(6, 2.5, 10).length()), false);
  const distance = Math.hypot(
    ...patch.direction.map((value, i) => value - patch.landingDirection[i]),
  ) * descriptor.radiusMetres;
  const steps = Math.max(1, Math.ceil(distance));
  for (let step = 0; step <= steps; step += 1) {
    const point = patch.direction.map(
      (value, axis) => patch.landingDirection[axis] +
        (value - patch.landingDirection[axis]) * step / steps,
    );
    const length = Math.hypot(...point);
    assert.equal(rockTest(point.map((value) => value / length), 1), false);
  }
});

for (const terrainVersion of ['4', '5']) test(`unversioned placement on terrain ${terrainVersion} retains its starting patch`, () => {
  const universe = generator.generate('flora-demo-46', undefined, {
    planetaryTerrainVersion: terrainVersion,
    surfacePlacementVersion: '1',
  });
  const options = { startingSystemVersion: '5' };
  const before = initializeSettledStations(universe, generator, options);
  const manifest = JSON.parse(JSON.stringify(universe.manifest));
  const restored = generator.generate(manifest.masterSeed, manifest.configuration, {
    planetaryTerrainVersion: manifest.generatorVersions.planetaryTerrain,
    surfacePlacementVersion: manifest.generatorVersions.surfacePlacement ?? '1',
  });
  const after = initializeSettledStations(restored, generator, options);
  assert.deepEqual(after, before);
});

test('bodies without real plants have no patch', () => {
  const { universe, solar, location } = start('alpha');
  const planet = solar.planets.find(
    ({ id }) => id === location.floraPatch.bodyId,
  );
  const terrainVersion = universe.generatorVersions.planetaryTerrain;
  for (const changes of [
    { atmosphere: { present: false } },
    { surfaceWaterPotential: false },
    { classification: 'gasGiant' },
    // Eligible by flags, yet too cold anywhere to grow a plant.
    { estimatedTemperatureK: 100 },
  ]) {
    assert.equal(
      findFloraPatch({ ...planet, ...changes }, { terrainVersion }),
      null,
    );
  }
});

test('a universe without any patch fails explicitly', () => {
  const universe = generator.generate('alpha');
  const barren = {
    generateSolarSystem: (...args) => {
      const solar = generator.generateSolarSystem(...args);
      return {
        ...solar,
        planets: solar.planets.map((planet) => ({
          ...planet,
          estimatedTemperatureK: 100,
        })),
      };
    },
  };
  assert.throws(
    () =>
      initializeSettledStations(universe, barren, {
        startingSystemVersion: '3',
      }),
    /reachable flora patch/,
  );
});

test('earlier starting rules keep their original selection', () => {
  for (const startingSystemVersion of ['1', '2']) {
    const { location } = start('alpha', { startingSystemVersion });
    assert.equal(location.floraPatch, undefined);
  }
});
