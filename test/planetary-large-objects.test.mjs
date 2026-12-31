import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRockGeometry } from '../src/game/planets/planetaryRockGeometry.js';
import {
  surfaceRockVisual,
  surfaceRockShape,
} from '../src/game/planets/planetarySurfaceRocks.js';
import { isGiantFlora } from '../src/game/planets/planetaryFlora.js';
import { PlanetaryFloraRenderer } from '../src/game/planets/planetaryFloraRenderer.js';
import { PlanetaryShipSurface } from '../src/demos/planetaryShipSurface.js';

test('all 50 rock geometries are distinct, finite and disposable', () => {
  const signatures = new Set();

  for (let i = 0; i < 50; i++) {
    const geometry = createRockGeometry(i);
    const array = geometry.getAttribute('position').array;

    assert.ok([...array].every(Number.isFinite));
    signatures.add(Array.from(array).join(','));
    geometry.dispose();
  }

  assert.equal(signatures.size, 50);
});

test('rock and flora size decisions are stable and include rare giants', () => {
  const giants = [];

  for (let i = 0; i < 10000; i++) {
    const args = ['seed', 'positive-x', 10, i, 3, 0];
    const visual = surfaceRockVisual(...args);

    assert.deepEqual(visual, surfaceRockVisual(...args));
    assert.ok(surfaceRockShape('seed', 'positive-x', 10, i, 3) < 50);

    if (visual.giant) giants.push(visual);
  }

  assert.ok(giants.length > 0);

  assert.ok(
    Array.from({ length: 10000 }, (_, i) =>
      isGiantFlora('seed', String(i)),
    ).some(Boolean),
  );
});

test('giant flora reaches building height and retains instanced rendering', () => {
  const renderer = new PlanetaryFloraRenderer();
  const parent = new THREE.Group();

  const chunk = renderer.createProjectedChunk(
    parent,
    [
      {
        form: 'tree',
        size: 1,
        width: 1,
        yaw: 0,
        tint: 1,
        direction: [0, 1, 0],
        giant: true,
      },
    ],
    (_plant, point) => {
      point.set(0, 0, 0);
      return true;
    },
  );

  const mesh = chunk.batches[0].mesh;
  const matrix = new THREE.Matrix4();

  mesh.getMatrixAt(0, matrix);

  const size = new THREE.Vector3();

  matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), size);
  mesh.geometry.computeBoundingBox();

  assert.ok(
    (mesh.geometry.boundingBox.max.y - mesh.geometry.boundingBox.min.y) *
      size.y >=
      17.999,
  );

  renderer.disposeChunk(chunk);
  renderer.dispose();
});

test('giant rocks cannot be selected for mining', () => {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);

  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const mesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1),
    new THREE.MeshBasicMaterial(),
    1,
  );

  mesh.setMatrixAt(0, new THREE.Matrix4());

  mesh.userData.rockResources = [
    { id: 'rock', resource: 'stone', estimatedUnits: 1, harvestable: false },
  ];

  const subject = {
    onFoot: true,
    rockInspectElapsed: 0,
    demo: {
      travel: { mapOpen: false },
      terrain: { rockStream: { regions: new Map([['r', mesh]]) } },
      engine: { camera },
      playerMultiTool: { stats: { miningRangeMetres: 10 } },
      suitInventory: { isRockDepleted: () => false },
    },
    rockRaycaster: new THREE.Raycaster(),
    screenCentre: new THREE.Vector2(),
  };

  PlanetaryShipSurface.prototype.updateRockInspection.call(subject, 1);
  assert.equal(subject.rockInspection, null);

  mesh.userData.rockResources[0].harvestable = true;

  PlanetaryShipSurface.prototype.updateRockInspection.call(subject, 1);
  assert.equal(subject.rockInspection.id, 'rock');

  mesh.geometry.dispose();
  mesh.material.dispose();
  mesh.dispose();
});
