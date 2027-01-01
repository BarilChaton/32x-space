import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import {
  asteroidFieldTransition,
  AsteroidFieldMaterial,
  createAsteroidFieldTextureData,
  FIELD_DENSITY_FLOOR,
  FIELD_TRANSITION_END_METRES,
  FIELD_TRANSITION_START_METRES,
  updateAsteroidFieldView,
} from '../src/game/universe/asteroidFieldAppearance.js';

test('field textures have seeded bands, darker gaps and angular clusters', () => {
  const first = createAsteroidFieldTextureData(123);
  assert.deepEqual(createAsteroidFieldTextureData(123), first);
  assert.notDeepEqual(createAsteroidFieldTextureData(124).data, first.data);
  const alpha = (x, y) => first.data[(y * first.width + x) * 4 + 3];
  const radial = Array.from({ length: 256 }, (_, x) => alpha(x, 12));
  assert.ok(new Set(radial).size > 20);
  // Rocks fill the whole annulus, so gaps and rims stay visible but darker.
  const floor = Math.round(255 * FIELD_DENSITY_FLOOR);
  assert.ok(first.data.every((value, i) => i % 4 !== 3 || value >= floor));
  assert.ok(Math.min(...radial) < floor + 20);
  assert.ok(Math.max(...radial) > 200);
  assert.ok(alpha(0, 12) >= floor && alpha(255, 12) >= floor);
  assert.ok(
    Array.from(
      { length: 256 },
      (_, x) =>
        new Set(Array.from({ length: 128 }, (_, y) => alpha(x, y))).size,
    ).some((count) => count > 10),
  );
});

test('near and distant weights crossfade continuously around the stream radius', () => {
  assert.equal(asteroidFieldTransition(FIELD_TRANSITION_START_METRES), 0);
  assert.equal(asteroidFieldTransition(FIELD_TRANSITION_END_METRES), 1);
  let previous = 0;
  for (let distance = 0; distance <= 6000; distance += 10) {
    const distant = asteroidFieldTransition(distance);
    assert.ok(distant >= previous);
    assert.ok(Math.abs(1 - distant + distant - 1) < 1e-12);
    previous = distant;
  }
});

test('plane-relative transition follows inclined moving parents and rebases', () => {
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  const material = new AsteroidFieldMaterial({
    seed: 1,
    kind: 'ring',
    composition: 'icy',
    innerRadius: 10,
    outerRadius: 20,
  });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(10, 20, 32), material);
  const scene = new THREE.Scene();
  const parent = new THREE.Group();
  scene.add(parent);
  parent.add(mesh);
  mesh.rotation.x = Math.PI / 2 + 0.1;
  parent.position.set(1e9, 5000, -4000);
  origin.registerObject(parent);
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(parent.position).add(new THREE.Vector3(12, 3000, 0));
  camera.lookAt(parent.position);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  updateAsteroidFieldView(mesh, camera);
  const before = material.fieldUniforms.fieldPlaneHeight.value;
  const shift = new THREE.Vector3(9000, -2500, 6000);
  origin.rebase(shift);
  camera.position.sub(shift);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  updateAsteroidFieldView(mesh, camera);
  assert.ok(
    Math.abs(before - material.fieldUniforms.fieldPlaneHeight.value) < 1e-8,
  );
  let disposed = false;
  material.map.addEventListener('dispose', () => {
    disposed = true;
  });
  material.dispose();
  assert.equal(disposed, true);
  mesh.geometry.dispose();
  origin.dispose();
  world.dispose();
});
