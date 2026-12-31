import { performance } from 'node:perf_hooks';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import { loadAssetCatalogue } from '../src/game/assets/assetCatalogue.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { PlanetaryFloraRenderer } from '../src/game/planets/planetaryFloraRenderer.js';
import { PlanetaryFloraColliders } from '../src/game/planets/planetaryFloraColliders.js';
import { PlanetaryFloraStream } from '../src/game/planets/planetaryFloraStream.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';

const catalogue = loadAssetCatalogue('3');
const world = new World();
const physics = world.addSystem(await PhysicsSystem.create());
const planet = world.createEntity('planet');
world.addComponent(
  planet,
  new TransformComponent({ position: new THREE.Vector3(0, 0, -4096) }),
);
const ship = world.createEntity('ship');
const shipTransform = world.addComponent(
  ship,
  new TransformComponent({ position: new THREE.Vector3(1000, 0, 0) }),
);
const player = world.createEntity('player');
const playerTransform = world.addComponent(
  player,
  new TransformComponent({ position: new THREE.Vector3(20, 0, 0) }),
);
world.initialize();

const inventory = new SuitInventory();
const rockStream = {
  regions: new Map(),
  geometry: new THREE.IcosahedronGeometry(1, 0),
  geometries: new Map(),
  material: new THREE.MeshStandardMaterial({
    color: 0xffffff,
    flatShading: true,
  }),
};
const terrain = {
  universe: { assetCatalogue: catalogue },
  descriptor: { seed: 'multipart-profile', radiusMetres: 4096 },
  selectedBody: { id: 'planet' },
  heightSampler: () => 0,
  exploration: { startingSystemVersion: '4', suitInventory: inventory },
  rockStream,
  terrainGroup: new THREE.Group(),
};
const environment = {
  engine: { world },
  terrain,
  planetEntity: planet,
  planetFrameBodyId: 'planet',
  travel: { flight: { entity: ship, player } },
  surface: { onFoot: true },
  suitInventory: inventory,
  physics,
  clearRockColliders:
    PlanetaryExplorationEnvironment.prototype.clearRockColliders,
};
const renderer = new PlanetaryFloraRenderer(catalogue);
const floraParent = new THREE.Group();
const floraStream = new PlanetaryFloraStream({
  radiusMetres: 4096,
  sampleHeight: () => 0,
  generate: () => [],
  renderer,
  parent: floraParent,
});
floraStream.level = 7;
const terrainGeometry = new THREE.BufferGeometry();
terrainGeometry.setAttribute(
  'position',
  new THREE.Float32BufferAttribute(
    [
      -4096, -4096, 4096, 4096, -4096, 4096, -4096, 4096, 4096, 4096, 4096,
      4096,
    ],
    3,
  ),
);
terrainGeometry.setIndex([0, 1, 2, 1, 3, 2]);
const terrainMesh = new THREE.Mesh(terrainGeometry);
const cover = new Map([
  ['positive-z/0/0/0', { mesh: terrainMesh, resolution: 1 }],
]);
const floraColliders = new PlanetaryFloraColliders({
  world,
  physics,
  planetEntity: planet,
  stream: floraStream,
});
const elapsed = (start) => Number((performance.now() - start).toFixed(2));
try {
  const startRocks = performance.now();
  for (let x = 60; x < 68; x++) {
    for (let y = 56; y < 72; y++) {
      const region = { face: 'positive-z', level: 7, x, y, cellsPerFace: 128 };
      const mesh = PlanetaryTerrainDemo.prototype.createRockRegion.call(
        terrain,
        region,
        rockStream,
      );
      terrain.terrainGroup.add(mesh);
      rockStream.regions.set(`${x}/${y}`, mesh);
    }
  }
  const rockStreamMs = elapsed(startRocks);
  const multipartRegions = [...rockStream.regions.values()].filter((mesh) =>
    mesh.geometry.hasAttribute('color'),
  ).length;
  const rockGeometryCount = rockStream.geometries.size;

  const startFlora = performance.now();
  for (let regionIndex = 0; regionIndex < 16; regionIndex++) {
    const group = new THREE.Group();
    group.position.set(
      (regionIndex % 4) * 12 - 18,
      Math.floor(regionIndex / 4) * 12 - 18,
      4096,
    );
    floraParent.add(group);
    const plants = Array.from({ length: 32 }, (_, i) => ({
      id: `${regionIndex}-${i}`,
      form: 'catalogue:flora-sprig@1',
      direction: new THREE.Vector3(
        group.position.x + (i % 8) * 1.4 - 5,
        group.position.y + Math.floor(i / 8) * 1.4 - 2,
        4096,
      )
        .normalize()
        .toArray(),
      size: i % 2 ? 2 : 0.4,
      width: 1,
      yaw: 0,
      tint: 1,
    }));
    const region = {
      group,
      plants,
      chunk: null,
      anchor: group.position.clone(),
      sources: new Map(),
    };
    if (!floraStream.projectRegion(region, cover, 0)) {
      throw new Error('Failed to project profile flora onto terrain');
    }
    floraStream.regions.set(String(regionIndex), region);
  }
  const floraStreamMs = elapsed(startFlora);

  const samples = [];
  for (let i = 0; i < 24; i++) {
    const start = performance.now();
    PlanetaryExplorationEnvironment.prototype.updateRockColliders.call(
      environment,
      0.2,
    );
    floraColliders.update(0.2, playerTransform, shipTransform, 0.92, 12);
    world.fixedUpdate(1 / 60);
    samples.push(elapsed(start));
  }
  samples.sort((a, b) => a - b);
  const floraActive = floraColliders.active.size;
  const rockActive = environment.rockColliders?.size ?? 0;
  const startCleanup = performance.now();
  floraColliders.dispose();
  environment.clearRockColliders();
  floraStream.clear();
  PlanetaryTerrainDemo.prototype.clearRockStream.call(terrain);
  const cleanupMs = elapsed(startCleanup);
  console.log(
    JSON.stringify(
      {
        rockRegions: 128,
        rockInstances: 1024,
        multipartRockRegions: multipartRegions,
        floraRegions: 16,
        floraInstances: 512,
        rockGeometryCount,
        rockStreamMs,
        floraStreamMs,
        collisionSteps: samples.length,
        collisionStepMedianMs: samples[Math.floor(samples.length / 2)],
        collisionStepMaximumMs: samples.at(-1),
        rockActive,
        floraActive,
        cleanupMs,
        remainingColliders: physics.colliders.size,
        note: 'CPU-only forced dense region creation, terrain projection and collision updates; not full streaming scheduling, GPU or frame-time profiling.',
      },
      null,
      2,
    ),
  );
} finally {
  floraColliders.dispose();
  environment.clearRockColliders();
  floraStream.clear();
  terrainGeometry.dispose();
  terrainMesh.material.dispose();
  renderer.dispose();
  world.dispose();
}
