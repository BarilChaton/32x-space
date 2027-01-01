import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { AsteroidFieldRenderer } from '../src/game/universe/asteroidFieldRenderer.js';
import {
  asteroidRotation,
  fieldToWorld,
} from '../src/game/universe/asteroidField.js';
import { asteroidFieldTransition } from '../src/game/universe/asteroidFieldAppearance.js';

const system = {
  asteroidBelts: [
    {
      id: 'belt',
      seed: 42,
      innerRadiusAu: 1,
      outerRadiusAu: 2,
      inclinationRad: 0.1,
      composition: 'rocky',
    },
  ],
  planets: [{ id: 'planet', radiusKm: 6000 }],
  rings: [
    {
      id: 'ring',
      seed: 99,
      parentPlanetId: 'planet',
      innerRadiusPlanetRadii: 1.3,
      outerRadiusPlanetRadii: 2,
      inclinationRad: -0.12,
      composition: 'icy',
    },
  ],
};

function fixture() {
  const scene = new THREE.Scene();
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  const renderer = new AsteroidFieldRenderer(scene, origin);
  renderer.setSystem(system);
  return { scene, world, origin, renderer };
}

function pose(renderer, shape, index = 0) {
  const matrix = new THREE.Matrix4();
  renderer.meshes.get(shape).getMatrixAt(index, matrix);
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, rotation, scale);
  return { position: position.add(renderer.group.position), rotation, scale };
}

test('streams stable instanced rocks, with deterministic rotation and bounded resources', () => {
  const { renderer, origin, world } = fixture();
  const observer = new THREE.Vector3(10_000_000, 0, 0);
  const center = () => new THREE.Vector3();
  renderer.update(observer, 1234, center);
  const entry = renderer.fields[1];
  assert.ok(entry.asteroids.length > 10);
  assert.ok(renderer.meshes.size <= 50);
  const fieldObserver = new THREE.Vector3(10_000_000, 0, 0).applyAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -entry.field.inclination,
  );
  const grouped = new Map();
  for (const item of entry.asteroids) {
    const index = grouped.get(item.shape) ?? 0;
    grouped.set(item.shape, index + 1);
    const distance = new THREE.Vector3(...item.position).distanceTo(
      fieldObserver,
    );
    const fade = renderer.meshes
      .get(item.shape)
      .geometry.getAttribute('instanceFade')
      .getX(index);
    assert.ok(Math.abs(fade - (1 - asteroidFieldTransition(distance))) < 1e-6);
  }
  const asteroid = entry.asteroids[0];
  const sameShape = entry.asteroids.filter(
    (item) => item.shape === asteroid.shape,
  );
  const index = sameShape.indexOf(asteroid);
  const first = pose(renderer, asteroid.shape, index);
  const expected = new THREE.Vector3(
    ...fieldToWorld(entry.field, asteroid.position),
  );
  assert.ok(first.position.distanceTo(expected) < 0.001);
  const expectedRotation = new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(1, 0, 0), entry.field.inclination)
    .multiply(
      new THREE.Quaternion().fromArray(asteroidRotation(asteroid, 1234)),
    );
  assert.ok(first.rotation.angleTo(expectedRotation) < 0.001);
  renderer.update(observer, 100000, center);
  assert.ok(
    pose(renderer, asteroid.shape, index).rotation.angleTo(first.rotation) >
      0.01,
  );
  const ids = entry.asteroids.map((item) => item.id);
  renderer.update(
    observer.clone().add(new THREE.Vector3(1200, 0, 0)),
    1234,
    center,
  );
  renderer.update(observer, 1234, center);
  assert.deepEqual(
    entry.asteroids.map((item) => item.id),
    ids,
  );
  const restored = fixture();
  restored.renderer.update(observer, 1234, center);
  assert.deepEqual(restored.renderer.fields[1].asteroids, entry.asteroids);
  assert.ok(
    pose(restored.renderer, asteroid.shape, index).position.distanceTo(
      first.position,
    ) < 0.001,
  );
  assert.ok(
    pose(restored.renderer, asteroid.shape, index).rotation.angleTo(
      first.rotation,
    ) < 0.001,
  );
  restored.renderer.dispose();
  restored.origin.dispose();
  restored.world.dispose();
  let released = 0;
  for (const mesh of renderer.meshes.values()) {
    mesh.geometry.addEventListener('dispose', () => released++);
  }
  const meshesBeforeExit = renderer.meshes.size;
  renderer.setSystem(null);
  assert.equal(renderer.meshes.size, 0);
  assert.equal(released, meshesBeforeExit);
  renderer.dispose();
  origin.dispose();
  world.dispose();
});

test('ring instances follow parent translation and floating-origin rebases', () => {
  const { renderer, origin, world, scene } = fixture();
  const center = new THREE.Vector3(5_000_000, 0, 0);
  const observer = center.clone().add(new THREE.Vector3(10_000_000, 0, 0));
  const centers = (field) =>
    field.parentId ? center.clone() : new THREE.Vector3();
  renderer.update(observer, 12, centers);
  const asteroid = renderer.fields[1].asteroids[0];
  const before = pose(renderer, asteroid.shape).position.sub(observer);
  const movement = new THREE.Vector3(1234, 500, -700);
  center.add(movement);
  observer.add(movement);
  renderer.update(observer, 12, centers);
  assert.ok(
    pose(renderer, asteroid.shape).position.sub(observer).distanceTo(before) <
      0.001,
  );
  const shift = new THREE.Vector3(2000, -3000, 4000);
  origin.rebase(shift);
  center.sub(shift);
  observer.sub(shift);
  renderer.update(observer, 12, centers);
  assert.ok(
    pose(renderer, asteroid.shape).position.sub(observer).distanceTo(before) <
      0.001,
  );
  let geometryDisposed = 0;
  for (const mesh of renderer.meshes.values())
    mesh.geometry.addEventListener('dispose', () => geometryDisposed++);
  const count = renderer.meshes.size;
  renderer.dispose();
  assert.equal(geometryDisposed, count);
  assert.equal(scene.children.includes(renderer.group), false);
  assert.equal(origin.participants.size, 0);
  renderer.dispose();
  origin.dispose();
  world.dispose();
});

test('growing an instance batch releases the old fade buffer with its geometry', () => {
  const { renderer, origin, world } = fixture();
  const first = renderer.ensureMesh(0, 1);
  let disposed = false;
  first.geometry.addEventListener('dispose', () => {
    disposed = true;
  });
  const larger = renderer.ensureMesh(0, 3);
  assert.equal(disposed, true);
  assert.notEqual(larger.geometry, first.geometry);
  assert.equal(larger.geometry.getAttribute('instanceFade').count, 4);
  renderer.dispose();
  origin.dispose();
  world.dispose();
});
