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
import { createPlanetarySurfaceTextureData } from '../src/game/planets/planetarySurfaceAppearance.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { planetaryRotation } from '../src/game/planets/planetaryReferenceFrame.js';
import * as THREE from 'three';

/** Stands in for the module worker, including structured-clone boundaries. */
function fakeTextureWorker() {
  const worker = new EventTarget();
  worker.terminated = false;
  worker.terminate = () => {
    worker.terminated = true;
  };
  worker.postMessage = (message) => {
    const { taskId, payload } = structuredClone(message);
    setImmediate(() => {
      if (worker.terminated) return;
      const result = createPlanetarySurfaceTextureData(payload.body, {
        version: payload.version,
      });
      worker.dispatchEvent(
        new MessageEvent('message', {
          data: { kind: 'result', taskId, result },
        }),
      );
    });
  };
  return worker;
}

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

test('distant solid surfaces use saved terrain version, climate samples and body rotation', async () => {
  const generator = new UniverseGenerator();
  const universe = generator.generate('biome-demo-245');
  const solar = generator.generateSolarSystem(universe, universe.systems[0].id);
  const body = solar.planets[0];
  const saved = JSON.parse(
    JSON.stringify({ seed: universe.seed, version: '2' }),
  );
  const create = (system) =>
    new InterstellarSystemEnvironment({
      scene: new THREE.Scene(),
      solarSystem: {
        ...system,
        planets: [system.planets[0]],
        moons: [],
        rings: [],
        asteroidBelts: [],
      },
      coordinates: new AstronomicalCoordinateSystem(),
      terrainVersion: saved.version,
      textureWorkerFactory: fakeTextureWorker,
    });
  const first = create(solar);
  const regeneratedUniverse = generator.generate(saved.seed);
  const restored = create(
    generator.generateSolarSystem(
      regeneratedUniverse,
      regeneratedUniverse.systems[0].id,
    ),
  );
  try {
    const mesh = first.meshes.get(body.id);
    assert.equal(mesh.material.map, null);
    await Promise.all([
      first.surfaceTexturesReady,
      restored.surfaceTexturesReady,
    ]);
    const map = mesh.material.map;
    const expected = createPlanetarySurfaceTextureData(body, {
      version: saved.version,
    });
    assert.deepEqual(map.image.data, expected.data);
    assert.equal(map.colorSpace, THREE.LinearSRGBColorSpace);
    assert.deepEqual(
      map.image.data,
      restored.meshes.get(body.id).material.map.image.data,
    );
    const pixels = map.image.data.slice();
    first.update(12345);
    assert.ok(
      mesh.quaternion.angleTo(planetaryRotation(body, 12345).rotation) < 1e-7,
    );
    assert.equal(mesh.material.map, map);
    assert.deepEqual(map.image.data, pixels);
    const positions = first.solarSystem;
    const star = first.renderPosition(positions.stars[0].id, 12345);
    const planet = first.renderPosition(body.id, 12345);
    const expectedSun = star
      .sub(planet)
      .normalize()
      .applyQuaternion(mesh.quaternion.clone().invert());
    assert.ok(mesh.material.sunDirection.distanceTo(expectedSun) < 1e-7);
    let disposals = 0;
    map.addEventListener('dispose', () => {
      disposals += 1;
    });
    first.dispose();
    first.dispose();
    assert.equal(disposals, 1);

    const abandoned = create(solar);
    const ball = abandoned.meshes.get(body.id);
    const placeholder = ball.material;
    abandoned.dispose();
    await abandoned.surfaceTexturesReady;
    assert.equal(ball.material, placeholder);
    assert.equal(abandoned.textureWorkers.isDisposed, true);
  } finally {
    first.dispose();
    restored.dispose();
  }
});

test('distant maps preserve sampled terrain colors, distinct seeds and seamless polar caps', () => {
  const body = {
    id: 'surface-moon',
    parentPlanetId: 'planet',
    seed: 1234,
    radiusKm: 1200,
    composition: 'silicate',
    atmosphere: { present: false },
  };
  const before = structuredClone(body);
  const map = createPlanetarySurfaceTextureData(body, { version: '2' });
  assert.deepEqual(
    map,
    createPlanetarySurfaceTextureData(JSON.parse(JSON.stringify(body)), {
      version: '2',
    }),
  );
  assert.deepEqual(body, before);
  assert.notDeepEqual(
    map.data,
    createPlanetarySurfaceTextureData({ ...body, seed: 4321 }, { version: '2' })
      .data,
  );
  assert.notDeepEqual(
    map.data,
    createPlanetarySurfaceTextureData(body, { version: '5' }).data,
  );
  const terrain = createPlanetTerrainDescriptor(body, {
    isMoon: true,
    version: '2',
  });
  const height = createPlanetaryHeightSampler(terrain);
  const climate = createPlanetaryClimateSampler(
    createPlanetaryClimateDescriptor(body),
  );
  const colors = new Set();
  for (let row = 0; row < map.height; row += 1) {
    const latitude = ((row + 0.5) / map.height - 0.5) * Math.PI;
    for (let column = 0; column < map.width; column += 1) {
      const longitude = ((column + 0.5) / map.width) * Math.PI * 2;
      const direction =
        row === 0 || row === map.height - 1
          ? [0, row === 0 ? -1 : 1, 0]
          : [
              -Math.cos(longitude) * Math.cos(latitude),
              Math.sin(latitude),
              Math.sin(longitude) * Math.cos(latitude),
            ];
      const elevation = height(direction);
      const contrast =
        0.82 +
        0.18 *
          Math.tanh(elevation / terrain.profile.continentalAmplitudeMetres);
      const expected = climate(direction, elevation).color.map((value) =>
        Math.round(value * contrast * 255),
      );
      const offset = (row * map.width + column) * 4;
      assert.deepEqual([...map.data.subarray(offset, offset + 3)], expected);
      assert.equal(map.data[offset + 3], 255);
      colors.add(expected.join(','));
    }
    const first = row * map.width * 4;
    const last = (row * map.width + map.width - 1) * 4;
    if (row === 0 || row === map.height - 1) {
      assert.deepEqual(
        map.data.subarray(first, first + 4),
        map.data.subarray(last, last + 4),
      );
    } else {
      assert.ok(
        [0, 1, 2].every(
          (channel) =>
            Math.abs(map.data[first + channel] - map.data[last + channel]) < 30,
        ),
      );
    }
  }
  assert.ok(colors.size > 32, 'a moon must not remain a single-color ball');
  assert.throws(
    () => createPlanetarySurfaceTextureData(body, { version: 'invalid' }),
    /Unsupported planetary terrain version/,
  );
});
