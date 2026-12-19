import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { deriveSeed } from '../src/engine/procedural/index.js';
import { createPlanetaryAtmosphereDescriptor } from '../src/game/planets/planetaryAtmosphere.js';
import { createPlanetaryCloudDescriptor } from '../src/game/planets/planetaryClouds.js';
import { PlanetaryCloudRenderer } from '../src/engine/rendering/planetaryCloudRenderer.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { World } from '../src/engine/ecs/world.js';

const body = {
  id: 'planet',
  seed: 1,
  radiusKm: 6371,
  surfaceGravityMS2: 9.81,
  estimatedTemperatureK: 288,
  atmosphericPresence: true,
  atmosphericComposition: ['nitrogen'],
  atmosphericPressureAtm: 1,
};

test('cloud layers derive independently from generated atmosphere and validate inputs', () => {
  const atmosphere = createPlanetaryAtmosphereDescriptor(body);
  const snapshot = structuredClone(atmosphere);
  const first = createPlanetaryCloudDescriptor(atmosphere);
  createPlanetaryCloudDescriptor(
    createPlanetaryAtmosphereDescriptor({ ...body, seed: 2 }),
  );
  assert.deepEqual(createPlanetaryCloudDescriptor(atmosphere), first);
  assert.deepEqual(atmosphere, snapshot);
  assert.equal(first.seed, deriveSeed(atmosphere.seed, 'clouds'));
  assert.equal(first.layers[0].seed, deriveSeed(first.seed, 'layer', 0));
  assert.equal(createPlanetaryCloudDescriptor({ present: false }), null);
  assert.equal(
    createPlanetaryCloudDescriptor({ ...atmosphere, clouds: null }),
    null,
  );
  assert.throws(
    () =>
      createPlanetaryCloudDescriptor({
        ...atmosphere,
        clouds: { ...atmosphere.clouds, coverage: 2 },
      }),
    /cloud/,
  );
  const clear = createPlanetaryCloudDescriptor({
    ...atmosphere,
    clouds: { ...atmosphere.clouds, coverage: 0 },
  });
  assert.equal(clear.layers[0].coverage, 0);
});

test('cloud shell uses physical altitude, simulation time, body frame and disposes resources', () => {
  const descriptor = createPlanetaryCloudDescriptor(
    createPlanetaryAtmosphereDescriptor(body),
  );
  const before = structuredClone(descriptor);
  const parent = new THREE.Group();
  parent.position.set(1_000_000, -200_000, 30_000);
  parent.rotation.y = Math.PI / 2;
  const scene = new THREE.Scene();
  scene.add(parent);
  const renderer = new PlanetaryCloudRenderer({ parent, descriptor });
  const camera = new THREE.PerspectiveCamera();
  scene.add(camera);
  camera.position.copy(parent.position).add(new THREE.Vector3(7_000_000, 0, 0));
  const sun = new THREE.Vector3(1, 0, 0);
  renderer.setOptions({
    coverage: 0.6,
    density: 0.8,
    altitudeMetres: 3000,
    speed: 0.01,
    direction: 1,
    quality: 3,
  });
  assert.equal(renderer.mesh.scale.x, descriptor.radiusMetres + 3000);
  assert.equal(
    renderer.uniforms.innerRadius.value,
    1 +
      Math.max(0, 3000 - renderer.layer.thicknessMetres / 2) /
        descriptor.radiusMetres,
  );
  assert.equal(
    renderer.uniforms.shellRadius.value,
    1 + (3000 + renderer.layer.thicknessMetres / 2) / descriptor.radiusMetres,
  );
  renderer.update(camera, sun, 10);
  assert.ok(Math.abs(renderer.uniforms.windAngle.value - 0.1) < 1e-12);
  assert.ok(Math.abs(renderer.uniforms.sunDirection.value.z - 1) < 1e-12);
  const observer = renderer.uniforms.observer.value.clone();
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  origin.registerObject(parent);
  origin.registerCamera(camera);
  origin.rebase(new THREE.Vector3(250_000, 60_000, -100_000));
  renderer.update(camera, sun, 10);
  assert.ok(observer.distanceTo(renderer.uniforms.observer.value) < 1e-12);
  assert.equal(renderer.uniforms.windAngle.value, 0.1);
  renderer.setOptions({ coverage: 0 });
  assert.equal(renderer.mesh.visible, false);
  renderer.setOptions({ coverage: 0.6, density: 0.8 });
  assert.equal(renderer.mesh.visible, true);
  assert.deepEqual(descriptor, before);
  assert.throws(() => renderer.setOptions({ quality: 4 }), /options/);
  let geometryDisposed = false;
  let materialDisposed = false;
  renderer.geometry.addEventListener('dispose', () => {
    geometryDisposed = true;
  });
  renderer.material.addEventListener('dispose', () => {
    materialDisposed = true;
  });
  renderer.dispose();
  assert.equal(parent.children.length, 0);
  assert.ok(geometryDisposed && materialDisposed);
  origin.dispose();
  world.dispose();
});
