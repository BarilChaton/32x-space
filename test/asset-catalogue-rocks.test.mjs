import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import official from '../src/game/assets/officialAssets.json' with { type: 'json' };
import {
  loadAssetCatalogue,
  selectCatalogueAsset,
} from '../src/game/assets/assetCatalogue.js';
import { createCatalogueRockGeometry } from '../src/game/planets/planetaryCatalogueRocks.js';
import { surfaceRockVisual } from '../src/game/planets/planetarySurfaceRocks.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { PlanetaryShipSurface } from '../src/demos/planetaryShipSurface.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';

const catalogue = loadAssetCatalogue('2');
const rockAsset = catalogue.find((asset) => asset.id === 'rock-fieldstone');
const level = 7;
const region = (x) => ({
  face: 'positive-z',
  level,
  x,
  y: 64,
  cellsPerFace: 2 ** level,
});
const stream = () => ({
  regions: new Map(),
  geometry: new THREE.IcosahedronGeometry(1, 0),
  geometries: new Map(),
  material: new THREE.MeshBasicMaterial(),
});
const demo = (assets, inventory = new SuitInventory()) => ({
  universe: { assetCatalogue: assets },
  descriptor: { seed: 'rock-catalogue', radiusMetres: 4096 },
  selectedBody: { id: 'planet-0' },
  heightSampler: () => 0,
  exploration: { startingSystemVersion: '4', suitInventory: inventory },
});
function disposeStream(value) {
  for (const mesh of value.regions.values()) mesh.dispose();
  value.geometry.dispose();
  for (const geometry of value.geometries.values()) geometry.dispose();
  value.material.dispose();
}

test('rock selection is seeded, order independent, versioned and rejects missing or incompatible assets', () => {
  const second = structuredClone(rockAsset);
  second.id = 'rock-second';
  const candidates = [rockAsset, second];
  const select = (assets, id) =>
    selectCatalogueAsset(assets, 'rocks', 'seed', id, {
      surfaceRockVersion: '1',
    }).id;
  const choices = Array.from({ length: 30 }, (_, i) =>
    select(candidates, `region-${i}`),
  );
  assert.equal(new Set(choices).size, 2);
  assert.deepEqual(
    choices,
    Array.from({ length: 30 }, (_, i) =>
      select(candidates.toReversed(), `region-${i}`),
    ),
  );
  assert.throws(
    () =>
      selectCatalogueAsset(catalogue, 'rocks', 'seed', 'r', {
        surfaceRockVersion: '2',
      }),
    /No compatible enabled rocks/,
  );
  assert.deepEqual(loadAssetCatalogue('2', official.toReversed()), catalogue);
  assert.throws(
    () =>
      loadAssetCatalogue(
        '2',
        official.filter((asset) => asset.id !== rockAsset.id),
      ),
    /Missing official asset rock-fieldstone@1/,
  );
  assert.equal(
    loadAssetCatalogue('1').some((asset) => asset.id === rockAsset.id),
    false,
  );
  const unsafe = structuredClone(rockAsset);
  unsafe.document.parts[0].shape.width = 3;
  assert.throws(
    () => createCatalogueRockGeometry(unsafe),
    /collision and clearance bounds/,
  );
});

test('catalogue rocks preserve placement, ore, mining, collision, depletion and streaming ownership', async () => {
  const inventory = new SuitInventory();
  const current = demo(catalogue, inventory);
  const previous = demo(loadAssetCatalogue('1'));
  const currentStream = stream();
  const oldStream = stream();
  let mesh;
  let old;
  let selectedRegion;
  const matrix = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  for (let x = 0; x < 128; x += 1) {
    const candidate = region(x);
    const next = PlanetaryTerrainDemo.prototype.createRockRegion.call(
      current,
      candidate,
      currentStream,
    );
    next.getMatrixAt(0, matrix);
    matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    if (scale.x >= 0.8 && next.userData.rockResources[0].harvestable) {
      mesh = next;
      selectedRegion = candidate;
      break;
    }
    next.dispose();
  }
  assert.ok(mesh);
  old = PlanetaryTerrainDemo.prototype.createRockRegion.call(
    previous,
    selectedRegion,
    oldStream,
  );
  assert.deepEqual(mesh.userData.rockResources, old.userData.rockResources);
  assert.deepEqual(
    Array.from(mesh.instanceMatrix.array),
    Array.from(old.instanceMatrix.array),
  );
  assert.notEqual(mesh.geometry, old.geometry);
  old.dispose();
  mesh.count = 1;
  currentStream.regions.set('region', mesh);
  mesh.getMatrixAt(0, matrix);
  const rockPosition = new THREE.Vector3()
    .setFromMatrixPosition(matrix)
    .add(mesh.position);

  const world = new World();
  const physics = world.addSystem(await PhysicsSystem.create());
  const planet = world.createEntity('planet');
  world.addComponent(planet, new TransformComponent());
  const ship = world.createEntity('ship');
  world.addComponent(
    ship,
    new TransformComponent({
      position: rockPosition.clone().add(new THREE.Vector3(30, 0, 0)),
    }),
  );
  world.initialize();
  const environment = {
    engine: { world },
    terrain: { selectedBody: { id: 'planet-0' }, rockStream: currentStream },
    planetEntity: planet,
    planetFrameBodyId: 'planet-0',
    travel: { flight: { entity: ship } },
    suitInventory: inventory,
    physics,
    clearRockColliders:
      PlanetaryExplorationEnvironment.prototype.clearRockColliders,
  };
  PlanetaryExplorationEnvironment.prototype.updateRockColliders.call(
    environment,
    1,
  );
  assert.equal(physics.colliders.size, 1);
  assert.equal(environment.rockColliders.size, 1);
  const expectedScale = new THREE.Vector3();
  matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), expectedScale);
  const halfExtents = [...physics.colliders.values()][0].halfExtents();
  assert.ok(
    new THREE.Vector3(halfExtents.x, halfExtents.y, halfExtents.z).distanceTo(
      expectedScale.multiplyScalar(0.7),
    ) < 1e-6,
  );
  const collisionRay = new RAPIER.Ray(
    rockPosition.clone().add(new THREE.Vector3(0, 0, 10)),
    { x: 0, y: 0, z: -1 },
  );
  world.fixedUpdate(1 / 60);
  assert.ok(physics.physics.castRay(collisionRay, 20, true));

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.copy(rockPosition).add(new THREE.Vector3(0, 0, 6));
  camera.lookAt(rockPosition);
  camera.updateMatrixWorld(true);
  const subject = {
    onFoot: true,
    input: { activeContext: 'demo.planetary-walk' },
    miningSeconds: 1,
    rockInspectElapsed: 0,
    rockRaycaster: new THREE.Raycaster(),
    screenCentre: new THREE.Vector2(),
    updateRockInspection: PlanetaryShipSurface.prototype.updateRockInspection,
    demo: {
      travel: { mapOpen: false },
      terrain: { rockStream: currentStream },
      engine: { camera },
      playerMultiTool: { stats: { miningRangeMetres: 10 } },
      suitInventory: inventory,
      removeMinedRockCollider: (target, index) =>
        PlanetaryExplorationEnvironment.prototype.removeMinedRockCollider.call(
          environment,
          target,
          index,
        ),
    },
  };
  subject.updateRockInspection(1);
  const rock = mesh.userData.rockResources[0];
  assert.equal(subject.rockInspection?.id, rock.id);
  PlanetaryShipSurface.prototype.updateMining.call(
    subject,
    { getAction: (action) => ({ pressed: false, held: action === 'mine' }) },
    1,
  );
  assert.equal(inventory.isRockDepleted(rock.id), true);
  assert.equal(physics.colliders.size, 0);
  world.fixedUpdate(1 / 60);
  assert.equal(physics.physics.castRay(collisionRay, 20, true), null);
  const restored = new SuitInventory();
  restored.restore(JSON.parse(JSON.stringify(inventory.serialize())));
  current.exploration.suitInventory = restored;
  const reloaded = PlanetaryTerrainDemo.prototype.createRockRegion.call(
    current,
    selectedRegion,
    currentStream,
  );
  assert.equal(reloaded.geometry, mesh.geometry);
  assert.deepEqual(reloaded.userData.rockResources[0], rock);
  reloaded.getMatrixAt(0, matrix);
  assert.deepEqual(
    [0, 1, 2, 4, 5, 6, 8, 9, 10].map((index) =>
      Math.abs(matrix.elements[index]),
    ),
    Array(9).fill(0),
  );
  reloaded.dispose();
  let disposed = false;
  mesh.geometry.addEventListener('dispose', () => {
    disposed = true;
  });
  mesh.dispose();
  currentStream.regions.clear();
  assert.equal(disposed, false);
  disposeStream(currentStream);
  assert.equal(disposed, true);
  disposeStream(oldStream);
  world.dispose();
});

test('a generated catalogue giant rock is not inspectable or mineable', () => {
  const s = stream();
  const d = demo(catalogue);
  let seed = 0;
  while (
    seed < 100000 &&
    !surfaceRockVisual(seed, 'positive-z', level, 64, 64, 0).giant
  )
    seed += 1;
  assert.ok(seed < 100000);
  d.descriptor.seed = seed;
  const mesh = PlanetaryTerrainDemo.prototype.createRockRegion.call(
    d,
    region(64),
    s,
  );
  mesh.count = 1;
  s.regions.set('giant', mesh);
  assert.equal(mesh.userData.rockResources[0].harvestable, false);
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0, matrix);
  const position = new THREE.Vector3()
    .setFromMatrixPosition(matrix)
    .add(mesh.position);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  const scale = new THREE.Vector3();
  matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
  camera.position
    .copy(position)
    .add(
      new THREE.Vector3(0, 0, Math.max(scale.x, scale.y, scale.z) * 1.25 + 5),
    );
  camera.lookAt(position);
  camera.updateMatrixWorld(true);
  const subject = {
    onFoot: true,
    rockInspectElapsed: 0,
    rockRaycaster: new THREE.Raycaster(),
    screenCentre: new THREE.Vector2(),
    demo: {
      travel: { mapOpen: false },
      terrain: { rockStream: s },
      engine: { camera },
      playerMultiTool: { stats: { miningRangeMetres: 200 } },
      suitInventory: d.exploration.suitInventory,
    },
  };
  mesh.updateWorldMatrix(true, false);
  subject.rockRaycaster.setFromCamera(subject.screenCentre, camera);
  assert.ok(subject.rockRaycaster.intersectObject(mesh).length > 0);
  assert.ok(mesh.position.distanceTo(camera.position) <= 140);
  PlanetaryShipSurface.prototype.updateRockInspection.call(subject, 1);
  assert.equal(subject.rockInspection, null);
  mesh.userData.rockResources[0].harvestable = true;
  PlanetaryShipSurface.prototype.updateRockInspection.call(subject, 1);
  assert.equal(subject.rockInspection?.id, mesh.userData.rockResources[0].id);
  disposeStream(s);
});
