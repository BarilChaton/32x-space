import assert from 'node:assert/strict';
import test from 'node:test';
import { cubeSphereDirection } from '../src/engine/procedural/cubeSphere.js';
import { generateSphericalTerrainChunk } from '../src/engine/procedural/sphericalTerrain.js';
import {
  colorPlanetaryTerrainChunk,
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from '../src/game/planets/planetaryClimate.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
} from '../src/game/planets/planetaryTerrain.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import { createPlanetarySurfaceAppearance } from '../src/game/planets/planetarySurfaceAppearance.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { planetaryRotation } from '../src/game/planets/planetaryReferenceFrame.js';
import * as THREE from 'three';

function demoBody() {
  const generator = new UniverseGenerator();
  const universe = generator.generate('biome-demo-245');
  return generator.generateSolarSystem(universe, universe.systems[0].id)
    .planets[0];
}

test('climate is deterministic across regenerated bodies and varies with properties', () => {
  const body = demoBody();
  const profile = createPlanetaryClimateDescriptor(body);
  const restored = createPlanetaryClimateDescriptor(demoBody());
  assert.deepEqual(profile, restored);
  const sample = createPlanetaryClimateSampler(profile);
  const direction = [0.4, 0.3, 0.8];
  assert.deepEqual(
    sample(direction, 500),
    createPlanetaryClimateSampler(restored)(direction, 500),
  );
  assert.notDeepEqual(
    sample(direction, 500),
    createPlanetaryClimateSampler(
      createPlanetaryClimateDescriptor({
        ...body,
        proceduralSeeds: { ...body.proceduralSeeds, climate: 123 },
      }),
    )(direction, 500),
  );
  assert.ok(
    sample(direction, 3000).temperatureK < sample(direction, 0).temperatureK,
  );
  assert.ok(
    sample([0, 1, 0], 0).temperatureK < sample([1, 0, 0], 0).temperatureK,
  );
  const airless = createPlanetaryClimateSampler(
    createPlanetaryClimateDescriptor({
      ...body,
      atmosphere: { present: false },
      atmosphericPresence: false,
    }),
  );
  for (const point of [
    [1, 0, 0],
    [0, 1, 0],
    [-1, 0, 0],
  ]) {
    assert.equal(airless(point, 0).biome, 'barren');
    assert.equal(airless(point, 0).moisture, 0);
  }
});

test('documented planet has coherent and continuous regional biomes', () => {
  const body = demoBody();
  const descriptor = createPlanetTerrainDescriptor(body);
  const height = createPlanetaryHeightSampler(descriptor);
  const climate = createPlanetaryClimateSampler(
    createPlanetaryClimateDescriptor(body),
  );
  const direction = (latitude, longitude) => {
    const lat = (latitude * Math.PI) / 180;
    const lon = (longitude * Math.PI) / 180;
    return [
      Math.cos(lat) * Math.sin(lon),
      Math.sin(lat),
      Math.cos(lat) * Math.cos(lon),
    ];
  };
  for (const [lat, lon, biome] of [
    [-80, 0, 'icy'],
    [-80, 45, 'rocky'],
    [-70, 75, 'rocky'],
    [-70, 270, 'desert'],
  ]) {
    const point = direction(lat, lon);
    assert.equal(climate(point, height(point)).biome, biome);
  }
  const edge = cubeSphereDirection('positive-z', 1, 0.3);
  const otherFace = cubeSphereDirection('positive-x', -1, 0.3);
  assert.deepEqual(
    climate(edge, height(edge)),
    climate(otherFace, height(otherFace)),
  );
  const nearby = cubeSphereDirection('positive-z', 1 - 1e-7, 0.3);
  const a = climate(edge, height(edge));
  const b = climate(nearby, height(nearby));
  assert.ok(Math.abs(a.temperatureK - b.temperatureK) < 0.01);
  assert.ok(Math.abs(a.moisture - b.moisture) < 0.001);
  assert.ok(
    a.color.every((value, index) => Math.abs(value - b.color[index]) < 0.001),
  );
  const wetProfile = {
    ...createPlanetaryClimateDescriptor(body),
    surfaceWaterPotential: true,
  };
  const wet = createPlanetaryClimateSampler(wetProfile);
  const dry = createPlanetaryClimateSampler({
    ...wetProfile,
    surfaceWaterPotential: false,
  });
  const temperateDirection = direction(-70, 75);
  const elevation = height(temperateDirection);
  assert.equal(wet(temperateDirection, elevation).biome, 'temperate');
  assert.equal(dry(temperateDirection, elevation).biome, 'rocky');
});

test('shared vertices keep colors across cube faces and LOD without changing geometry', async () => {
  const body = demoBody();
  const terrain = createPlanetTerrainDescriptor(body);
  const climate = createPlanetaryClimateSampler(
    createPlanetaryClimateDescriptor(body),
  );
  const request = async (face, level, x, y) => {
    const result = await generateSphericalTerrainChunk(
      {
        face,
        level,
        x,
        y,
        radiusMetres: terrain.radiusMetres,
        profile: terrain.profile,
        resolution: 4,
        skirtDepthMetres: 20,
      },
      { yieldControl: async () => {} },
    );
    const positions = result.positions.slice();
    const normals = result.normals.slice();
    colorPlanetaryTerrainChunk(result, terrain.radiusMetres, climate);
    assert.deepEqual(result.positions, positions);
    assert.deepEqual(result.normals, normals);
    return result;
  };
  const root = await request('positive-z', 0, 0, 0);
  const adjacent = await request('positive-x', 0, 0, 0);
  const fine = await request('positive-z', 1, 1, 0);
  const colorAt = (chunk, index) =>
    chunk.colors.slice(index * 3, index * 3 + 3);
  for (let row = 0; row <= 4; row += 1) {
    assert.deepEqual(colorAt(root, row * 5 + 4), colorAt(adjacent, row * 5));
  }
  for (let row = 0; row <= 2; row += 1) {
    for (let col = 0; col <= 2; col += 1) {
      assert.deepEqual(
        colorAt(root, row * 5 + col + 2),
        colorAt(fine, row * 10 + col * 2),
      );
    }
  }
  assert.deepEqual(colorAt(root, 0), colorAt(root, root.surfaceVertexCount));
});

test('distant solid surfaces use saved terrain version, climate samples and body rotation', () => {
  const generator = new UniverseGenerator();
  const universe = generator.generate('biome-demo-245');
  const solar = generator.generateSolarSystem(universe, universe.systems[0].id);
  const body = solar.planets[0];
  const saved = JSON.parse(JSON.stringify({ seed: universe.seed, version: '2' }));
  const create = (system) => new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem: system,
    coordinates: new AstronomicalCoordinateSystem(),
    terrainVersion: saved.version,
  });
  const first = create(solar);
  const regeneratedUniverse = generator.generate(saved.seed);
  const restored = create(generator.generateSolarSystem(
    regeneratedUniverse,
    regeneratedUniverse.systems[0].id,
  ));
  try {
    const mesh = first.meshes.get(body.id);
    const positions = mesh.geometry.getAttribute('position');
    const colors = mesh.geometry.getAttribute('color');
    const sample = createPlanetarySurfaceAppearance(body, { version: saved.version });
    for (const index of [0, 17, Math.floor(positions.count / 2), positions.count - 1]) {
      const direction = new THREE.Vector3().fromBufferAttribute(positions, index).normalize().toArray();
      const expected = sample(direction).color;
      assert.ok(expected.every((value, channel) =>
        Math.abs(colors.array[index * 3 + channel] - value) < 1e-6,
      ));
    }
    assert.deepEqual(
      colors.array,
      restored.meshes.get(body.id).geometry.getAttribute('color').array,
    );
    first.update(12345);
    assert.ok(mesh.quaternion.angleTo(planetaryRotation(body, 12345).rotation) < 1e-7);
  } finally {
    first.dispose();
    restored.dispose();
  }
});
