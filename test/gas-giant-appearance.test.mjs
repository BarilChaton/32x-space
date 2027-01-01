import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  createGasGiantAppearance,
  createIceGiantAppearance,
  createGasGiantSurfaceSampler,
  createGasGiantTextureData,
} from '../src/game/planets/gasGiantAppearance.js';
import { PixelPlanetMaterial } from '../src/engine/rendering/pixelPlanetMaterial.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import { SolarSystemDemo } from '../src/demos/solarSystemDemo.js';
import { supportsSolidTerrain } from '../src/game/planets/planetaryTerrain.js';

function gasGiant(seed = 5) {
  return {
    id: 'gas-giant',
    seed,
    name: 'Gas Giant',
    classification: 'gasGiant',
    radiusKm: 60_000,
    orbit: {
      semiMajorAxisAu: 1,
      eccentricity: 0,
      inclinationRad: 0,
      ascendingNodeRad: 0,
      argumentOfPeriapsisRad: 0,
      meanAnomalyAtEpochRad: 0,
      periodSeconds: 31_557_600,
    },
  };
}

test('local map texture worker supports both giant appearances off the main thread', async () => {
  const previousSelf = globalThis.self;
  let listener;
  const messages = [];
  globalThis.self = {
    addEventListener: (_type, callback) => {
      listener = callback;
    },
    postMessage: (message) => {
      messages.push(message);
    },
  };
  try {
    await import('../src/game/planets/planetaryTextureWorker.js');
    for (const classification of ['gasGiant', 'iceGiant']) {
      const body = { ...gasGiant(), classification };
      listener({ data: { taskId: classification, payload: { body } } });
      const message = messages.at(-1);
      assert.equal(message.kind, 'result');
      assert.equal(message.taskId, classification);
      const appearance =
        classification === 'iceGiant'
          ? createIceGiantAppearance(body)
          : createGasGiantAppearance(body);
      assert.deepEqual(
        message.result,
        createGasGiantTextureData(appearance, {
          width: 128,
          height: 64,
        }),
      );
    }
  } finally {
    if (previousSelf === undefined) delete globalThis.self;
    else globalThis.self = previousSelf;
  }
});

function createEnvironment(body = gasGiant()) {
  return new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    coordinates: new AstronomicalCoordinateSystem(),
    solarSystem: {
      systemId: 'gas-system',
      stars: [{ id: 'star', radiusSolar: 1 }],
      planets: [body],
      moons: [],
      rings: [],
      asteroidBelts: [],
    },
  });
}

test('gas giant appearance and pixels regenerate identically after serialization and unrelated generation', () => {
  const body = gasGiant();
  const before = structuredClone(body);
  const appearance = createGasGiantAppearance(body);
  const first = createGasGiantTextureData(appearance, {
    width: 128,
    height: 64,
  });
  createGasGiantAppearance(gasGiant('unrelated-system'));
  const restored = JSON.parse(JSON.stringify(body));
  assert.deepEqual(createGasGiantAppearance(restored), appearance);
  assert.deepEqual(
    createGasGiantTextureData(
      JSON.parse(JSON.stringify(createGasGiantAppearance(restored))),
      { width: 128, height: 64 },
    ),
    first,
  );
  assert.deepEqual(body, before);
  assert.equal(supportsSolidTerrain(body), false);
  assert.throws(
    () => createGasGiantAppearance({ ...body, seed: undefined }),
    /seeded gas giant/,
  );
});

test('different gas giant seeds vary palettes, band layouts, storms and rendered pixels', () => {
  const appearances = Array.from({ length: 12 }, (_, index) =>
    createGasGiantAppearance(gasGiant(index + 1)),
  );
  assert.ok(new Set(appearances.map((item) => item.palette.join())).size >= 4);
  assert.ok(
    new Set(appearances.map((item) => JSON.stringify(item.bands))).size > 8,
  );
  assert.ok(appearances.some((item) => item.storms.length === 0));
  assert.ok(appearances.some((item) => item.storms.length > 1));
  const maps = appearances
    .slice(0, 3)
    .map((appearance) =>
      createGasGiantTextureData(appearance, { width: 64, height: 32 }),
    );
  assert.notDeepEqual(maps[0].data, maps[1].data);
  assert.notDeepEqual(maps[1].data, maps[2].data);
});

test('directional bands and storms remain seamless at longitude wrap and both poles', () => {
  const appearance = createGasGiantAppearance(gasGiant());
  const sample = createGasGiantSurfaceSampler(appearance);
  for (let index = -30; index <= 30; index += 1) {
    const latitude = (index / 30) * (Math.PI / 2);
    const radius = Math.cos(latitude);
    const y = Math.sin(latitude);
    for (const sign of [-1, 1]) {
      assert.equal(
        sample([sign * radius, y, -1e-10]),
        sample([sign * radius, y, 1e-10]),
      );
    }
  }
  for (const pole of [-1, 1]) {
    const color = sample([0, pole, 0]);
    for (const radius of [1e-9, 0.01, 0.04, 0.08]) {
      for (let index = 0; index < 32; index += 1) {
        const angle = (index / 32) * Math.PI * 2;
        assert.equal(
          sample([Math.cos(angle) * radius, pole, Math.sin(angle) * radius]),
          color,
        );
      }
    }
  }
  const storm = appearance.storms[0];
  const colors = new Set();
  let changed = 0;
  const withoutStorms = createGasGiantSurfaceSampler({
    ...appearance,
    storms: [],
  });
  for (let y = -16; y <= 16; y += 1) {
    for (let x = -16; x <= 16; x += 1) {
      const direction = storm.center.map(
        (value, axis) =>
          value +
          storm.east[axis] * (x / 16) * storm.width +
          storm.north[axis] * (y / 16) * storm.height,
      );
      const color = sample(direction);
      colors.add(color);
      if (color !== withoutStorms(direction)) changed += 1;
    }
  }
  assert.ok(colors.size >= 3, 'a storm must contain distinct spiral colors');
  assert.ok(
    changed > 300,
    'storms must cover broad patches, not isolated specks',
  );
});

test('gas giant LOD retains its map through approach and retreat and fades only at pixel scale', () => {
  const environment = createEnvironment();
  try {
    const mesh = environment.meshes.get('gas-giant');
    const point = environment.points.get('gas-giant');
    const material = mesh.material;
    const map = material.map;
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1e14);
    const radius = 60_000_000;
    for (const viewportHeight of [270, 1080]) {
      const focalPixels =
        viewportHeight /
        (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      for (const pixels of [300, 200, 30, 8, 3.1, 2, 1.5, 0.9, 2, 8, 200]) {
        const distance = (2 * radius * focalPixels) / pixels;
        camera.position
          .copy(mesh.position)
          .add(new THREE.Vector3(0, 0, distance));
        camera.lookAt(mesh.position);
        environment.updateProjectedSizes(camera, viewportHeight);
        assert.equal(mesh.material, material);
        assert.equal(mesh.material.map, map);
        if (pixels >= 3) {
          assert.equal(mesh.visible, true);
          assert.equal(point.visible, false);
          assert.equal(material.opacity, 1);
          assert.equal(material.depthWrite, true);
        } else if (pixels <= 1) {
          assert.equal(mesh.visible, false);
          assert.equal(point.visible, true);
          assert.equal(point.material.opacity, 1);
        } else {
          assert.equal(mesh.visible, true);
          assert.equal(point.visible, true);
          assert.ok(material.opacity > 0 && material.opacity < 1);
          assert.ok(
            Math.abs(material.opacity + point.material.opacity - 1) < 1e-10,
          );
          assert.equal(material.depthWrite, false);
          assert.equal(point.material.depthWrite, false);
        }
      }
    }
    assert.equal(mesh.geometry.parameters.radius, radius);
    assert.equal(
      environment.destination('gas-giant', 0).classification,
      'gasGiant',
    );
    camera.position.copy(mesh.position).add(new THREE.Vector3(0, 0, 1e9));
    camera.lookAt(camera.position.clone().add(new THREE.Vector3(0, 0, 1)));
    environment.updateProjectedSizes(camera, 270);
    assert.equal(mesh.visible, false);
    assert.equal(point.visible, false);
  } finally {
    environment.dispose();
  }
});

test('game and technical lab share seeded gas textures, regenerate on revisit and release GPU resources', () => {
  const body = gasGiant();
  const environment = createEnvironment(body);
  const lab = {
    solarSystem: { planets: [body] },
    addMesh(mesh) {
      this.mesh = mesh;
    },
  };
  SolarSystemDemo.prototype.buildPlanets.call(lab);
  const firstMap = environment.meshes.get(body.id).material.map;
  try {
    assert.deepEqual(lab.mesh.material.map.image.data, firstMap.image.data);
    assert.equal(firstMap.magFilter, THREE.NearestFilter);
    assert.equal(firstMap.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(firstMap.generateMipmaps, true);
    assert.equal(firstMap.wrapS, THREE.RepeatWrapping);
    const revisited = createEnvironment(JSON.parse(JSON.stringify(body)));
    try {
      assert.deepEqual(
        revisited.meshes.get(body.id).material.map.image.data,
        firstMap.image.data,
      );
    } finally {
      revisited.dispose();
    }
    let textureDisposed = false;
    let materialDisposed = false;
    firstMap.addEventListener('dispose', () => (textureDisposed = true));
    environment.meshes.get(body.id).material.addEventListener('dispose', () => {
      materialDisposed = true;
    });
    environment.dispose();
    assert.equal(textureDisposed, true);
    assert.equal(materialDisposed, true);
    assert.equal(environment.group.parent, null);
    assert.ok(lab.mesh.material instanceof PixelPlanetMaterial);
  } finally {
    environment.dispose();
    lab.mesh.geometry.dispose();
    lab.mesh.material.dispose();
  }
});

test('ice giants have reproducible varied weather and remain textured until dot scale', () => {
  const body = { ...gasGiant(912), classification: 'iceGiant' };
  const copy = JSON.parse(JSON.stringify(body));
  const appearance = createIceGiantAppearance(body);
  assert.deepEqual(createIceGiantAppearance(copy), appearance);
  assert.equal(supportsSolidTerrain(body), false);
  assert.notDeepEqual(
    createIceGiantAppearance({ ...body, seed: 913 }),
    appearance,
  );
  const texture = createGasGiantTextureData(appearance, {
    width: 64,
    height: 32,
  });
  assert.ok(
    new Set(
      Array.from({ length: 64 * 32 }, (_, i) =>
        texture.data.slice(i * 4, i * 4 + 3).join(','),
      ),
    ).size >= 3,
  );
  const environment = createEnvironment(body);
  const lab = {
    solarSystem: { planets: [body] },
    addMesh(mesh) {
      this.mesh = mesh;
    },
  };
  try {
    SolarSystemDemo.prototype.buildPlanets.call(lab);
    const mesh = environment.meshes.get(body.id);
    const point = environment.points.get(body.id);
    assert.ok(mesh.material instanceof PixelPlanetMaterial);
    assert.deepEqual(
      mesh.material.map.image.data,
      lab.mesh.material.map.image.data,
    );
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1e14);
    const focal =
      270 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    for (const pixels of [100, 8, 3, 0.5]) {
      camera.position
        .copy(mesh.position)
        .add(new THREE.Vector3(0, 0, (2 * 60_000_000 * focal) / pixels));
      camera.lookAt(mesh.position);
      environment.updateProjectedSizes(camera, 270);
      assert.equal(mesh.visible, pixels > 1);
      assert.equal(point.visible, pixels < 3);
    }
  } finally {
    environment.dispose();
    lab.mesh?.geometry.dispose();
    lab.mesh?.material.dispose();
  }
});
