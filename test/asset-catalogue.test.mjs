import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import official from '../src/game/assets/officialAssets.json' with { type: 'json' };
import {
  assetFingerprint,
  loadAssetCatalogue,
  savedAssetCatalogueVersion,
  selectCatalogueAsset,
} from '../src/game/assets/assetCatalogue.js';
import {
  createPlanetaryFloraGenerator,
  floraCellLevel,
} from '../src/game/planets/planetaryFlora.js';
import {
  createCatalogueFloraGeometry,
  PlanetaryFloraRenderer,
} from '../src/game/planets/planetaryFloraRenderer.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';
import { initializeSettledStations } from '../src/game/stations/stationGenerator.js';
import { directionToCubeSphere } from '../src/engine/procedural/cubeSphere.js';
import {
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from '../src/game/planets/planetaryClimate.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
} from '../src/game/planets/planetaryTerrain.js';
import { SaveManager } from '../src/engine/persistence/saveManager.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { createSaveStorage } from '../src/main/saveStorage.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';

const catalogue = loadAssetCatalogue('1');
const flora = catalogue.find((record) => record.id === 'flora-stemleaf');
const tile = {
  face: 'positive-z',
  level: 6,
  x: 32,
  y: 32,
  maximumVertexSpacingMetres: 2,
};
const floraGenerator = (assetCatalogue) =>
  createPlanetaryFloraGenerator({
    seed: 'flora-test',
    radiusMetres: 4096,
    climate: { atmospheric: true, surfaceWaterPotential: true },
    sampleClimate: () => ({
      biome: 'temperate',
      temperatureK: 290,
      moisture: 0.65,
    }),
    sampleHeight: () => 0,
    appearanceVersion: '3',
    assetCatalogue,
  });

test('catalogue validates all five editor categories and a reusable part', () => {
  assert.deepEqual(
    [...new Set(catalogue.map((asset) => asset.category))].sort(),
    ['cockpits', 'flora', 'rocks', 'ships', 'stations'],
  );
  assert.ok(
    catalogue.some(
      (asset) => asset.document.kind === 'part' && !asset.procedural,
    ),
  );
  assert.deepEqual(
    catalogue.filter((asset) => asset.procedural).map((asset) => asset.id),
    ['flora-stemleaf'],
  );
  assert.equal(assetFingerprint(flora), 'a7518c82');
});

test('snapshots ignore source order and unrelated additions, but reject missing or changed records', () => {
  const extra = structuredClone(official[1]);
  extra.id = extra.document.id = 'later-asset';
  assert.deepEqual(
    loadAssetCatalogue('1', [extra, ...official.toReversed()]),
    catalogue,
  );
  assert.throws(
    () =>
      loadAssetCatalogue(
        '1',
        official.filter((asset) => asset.id !== flora.id),
      ),
    /Missing official asset flora-stemleaf@1/,
  );
  const changed = structuredClone(official);
  changed.find((asset) => asset.id === flora.id).document.parts[0].color =
    '#ffffff';
  assert.throws(
    () => loadAssetCatalogue('1', changed),
    /changed or is incompatible/,
  );
  changed.find(
    (asset) => asset.id === flora.id,
  ).document.parts[0].shape.height = Infinity;
  assert.throws(() => loadAssetCatalogue('1', changed), /Invalid shape/);
  const unsafe = structuredClone(official);
  unsafe.find((asset) => asset.id === 'ship-sample').procedural = true;
  assert.throws(() => loadAssetCatalogue('1', unsafe), /not approved/);
  assert.throws(
    () => loadAssetCatalogue('1', [...official, official[0]]),
    /Duplicate/,
  );
  assert.throws(() => loadAssetCatalogue('future'), /Unsupported/);
  assert.deepEqual(loadAssetCatalogue('0'), []);
  assert.equal(savedAssetCatalogueVersion({}, {}), '0');
  assert.equal(
    savedAssetCatalogueVersion(
      { assetCatalogue: '1' },
      { assetCatalogue: '1' },
    ),
    '1',
  );
  assert.throws(
    () => savedAssetCatalogueVersion({ assetCatalogue: '1' }, {}),
    /inconsistent/,
  );
  assert.throws(
    () =>
      savedAssetCatalogueVersion(
        { assetCatalogue: null },
        { assetCatalogue: null },
      ),
    /Unsupported/,
  );
});

test('selection uses only enabled, compatible assets and stable IDs', () => {
  const context = { floraAppearanceVersion: '3' };
  assert.equal(
    selectCatalogueAsset(catalogue, 'flora', 'seed', 'plant-1', context).id,
    flora.id,
  );
  assert.equal(
    selectCatalogueAsset(
      catalogue.toReversed(),
      'flora',
      'seed',
      'plant-1',
      context,
    ).id,
    flora.id,
  );
  const second = structuredClone(flora);
  second.id = 'flora-second';
  const candidates = [flora, second];
  const choices = Array.from(
    { length: 30 },
    (_, index) =>
      selectCatalogueAsset(
        candidates,
        'flora',
        'seed',
        `plant-${index}`,
        context,
      ).id,
  );
  assert.equal(new Set(choices).size, 2);
  assert.deepEqual(choices.slice(0, 10), [
    'flora-second',
    'flora-stemleaf',
    'flora-second',
    'flora-stemleaf',
    'flora-second',
    'flora-stemleaf',
    'flora-stemleaf',
    'flora-second',
    'flora-stemleaf',
    'flora-second',
  ]);
  assert.deepEqual(
    choices,
    Array.from(
      { length: 30 },
      (_, index) =>
        selectCatalogueAsset(
          candidates.toReversed(),
          'flora',
          'seed',
          `plant-${index}`,
          context,
        ).id,
    ),
  );
  assert.throws(
    () => selectCatalogueAsset(catalogue, 'ships', 'seed', 'ship-1', context),
    /No compatible enabled ships/,
  );
  assert.throws(
    () =>
      selectCatalogueAsset(catalogue, 'flora', 'seed', 'plant-1', {
        floraAppearanceVersion: '2',
      }),
    /No compatible enabled flora/,
  );
});

test('catalogue flora changes only form choices, not placement or other plant properties', () => {
  const legacy = floraGenerator([])(tile);
  const plants = floraGenerator(catalogue)(tile);
  assert.ok(
    plants.some((plant) => plant.form === 'catalogue:flora-stemleaf@1'),
    `No catalogue flora in ${plants.length} plants.`,
  );
  assert.deepEqual(
    plants
      .filter((plant) => plant.form === 'catalogue:flora-stemleaf@1')
      .map((plant) => plant.id),
    [
      'positive-z/10/513/512',
      'positive-z/10/516/512',
      'positive-z/10/522/512',
      'positive-z/10/514/513',
      'positive-z/10/519/513',
      'positive-z/10/520/513',
      'positive-z/10/521/513',
      'positive-z/10/512/515',
      'positive-z/10/517/515',
      'positive-z/10/518/515',
      'positive-z/10/526/515',
      'positive-z/10/514/518',
      'positive-z/10/514/523',
    ],
  );
  assert.deepEqual(plants, floraGenerator(catalogue)(tile));
  assert.deepEqual(
    plants.map(({ form: _form, ...plant }) => plant),
    legacy.map(({ form: _form, ...plant }) => plant),
  );
  const children = [];
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 2; x++) {
      children.push(
        ...floraGenerator(catalogue)({
          ...tile,
          level: 7,
          x: tile.x * 2 + x,
          y: tile.y * 2 + y,
        }),
      );
    }
  assert.deepEqual(
    children
      .map(({ id, form }) => ({ id, form }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    plants
      .map(({ id, form }) => ({ id, form }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  );
});

test('catalogue version round-trips through save storage and legacy worlds stay legacy', async () => {
  const generator = new UniverseGenerator({ starSystemCount: 12 });
  const world = generator.generate('catalogue-save');
  const navigation = new NavigationState(world);
  const inventory = new SuitInventory();
  inventory.collectRock('saved-rock', 'stone', 1);
  const directory = await mkdtemp(
    path.join(os.tmpdir(), '32x-catalogue-save-'),
  );
  let saved;
  try {
    const manager = new SaveManager({
      storage: createSaveStorage(directory),
      serializationRegistry: createDefaultSerializationRegistry(),
    });
    await manager.create('catalogue-test', {
      manifest: world.manifest,
      world: { entities: [] },
      gameState: {
        navigation: navigation.serialize(),
        suitInventory: inventory.serialize(),
      },
    });
    saved = (await manager.load('catalogue-test', { restore: false })).save;
    manager.dispose();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.equal(saved.manifest.generatorVersions.assetCatalogue, '2');
  const restored = generator.generate(
    saved.manifest.masterSeed,
    saved.manifest.configuration,
    {
      assetCatalogueVersion: saved.manifest.generatorVersions.assetCatalogue,
    },
  );
  assert.equal(
    new NavigationState(restored).restore(saved.gameState.navigation),
    true,
  );
  assert.deepEqual(restored.systems, world.systems);
  const restoredInventory = new SuitInventory();
  restoredInventory.restore(saved.gameState.suitInventory);
  assert.equal(restoredInventory.isRockDepleted('saved-rock'), true);
  const rockChoice = (assets) =>
    selectCatalogueAsset(assets, 'rocks', 'body-seed', 'face/7/64/64', {
      surfaceRockVersion: '1',
    }).id;
  assert.equal(
    rockChoice(restored.assetCatalogue),
    rockChoice(world.assetCatalogue),
  );
  assert.deepEqual(
    floraGenerator(restored.assetCatalogue)(tile),
    floraGenerator(world.assetCatalogue)(tile),
  );
  const legacy = generator.generate('catalogue-save', undefined, {
    assetCatalogueVersion: '0',
  });
  assert.equal(legacy.manifest.generatorVersions.assetCatalogue, undefined);
  assert.deepEqual(legacy.systems, world.systems);
  const oldNav = new NavigationState(legacy).serialize();
  const legacyRestored = generator.generate(
    'catalogue-save',
    legacy.configuration,
    { assetCatalogueVersion: '0' },
  );
  assert.equal(new NavigationState(legacyRestored).restore(oldNav), true);
  assert.deepEqual(
    floraGenerator(legacyRestored.assetCatalogue)(tile),
    floraGenerator([])(tile),
  );
  assert.equal(new NavigationState(world).restore(oldNav), false);
  const versionOne = generator.generate('catalogue-save', undefined, {
    assetCatalogueVersion: '1',
  });
  assert.equal(
    versionOne.assetCatalogue.some(
      (asset) => asset.category === 'rocks' && asset.procedural,
    ),
    false,
  );
  assert.deepEqual(
    floraGenerator(versionOne.assetCatalogue)(tile),
    floraGenerator(world.assetCatalogue)(tile),
  );
  assert.throws(
    () =>
      generator.generate('catalogue-save', undefined, {
        assetCatalogueVersion: 'missing',
      }),
    /Unsupported official asset catalogue/,
  );
});

test('a new settled world generates catalogue flora at its actual starting patch', () => {
  const generator = new UniverseGenerator();
  const world = generator.generate('alpha');
  const start = initializeSettledStations(world, generator, {
    startingSystemVersion: '4',
  });
  const solar = generator.generateSolarSystem(world, start.systemId);
  const body = solar.planets.find(
    (planet) => planet.id === start.floraPatch.bodyId,
  );
  const descriptor = createPlanetTerrainDescriptor(body, {
    version: world.generatorVersions.planetaryTerrain,
  });
  const climate = createPlanetaryClimateDescriptor(body);
  const generate = createPlanetaryFloraGenerator({
    seed: body.seed,
    radiusMetres: descriptor.radiusMetres,
    climate,
    sampleClimate: createPlanetaryClimateSampler(climate),
    sampleHeight: createPlanetaryHeightSampler(descriptor),
    appearanceVersion: '3',
    assetCatalogue: world.assetCatalogue,
  });
  const { face, u, v } = directionToCubeSphere(start.floraPatch.direction);
  const level = floraCellLevel(descriptor.radiusMetres) - 2;
  const plants = generate({
    face,
    level,
    x: Math.floor(((u + 1) / 2) * 2 ** level),
    y: Math.floor(((v + 1) / 2) * 2 ** level),
    maximumVertexSpacingMetres: 2,
  });
  assert.ok(
    plants.some((plant) => plant.form === 'catalogue:flora-stemleaf@1'),
  );
  assert.ok(
    start.floraPatch.plantIds.every((id) =>
      plants.some((plant) => plant.id === id),
    ),
  );
});

test('catalogue flora has bounded geometry, shares instances and releases resources', () => {
  const geometry = createCatalogueFloraGeometry(flora);
  const { min, max } = geometry.boundingBox;
  assert.ok(min.y >= -0.15 && max.y <= 4 && min.x >= -3 && max.x <= 3);
  assert.ok(geometry.getAttribute('color'));
  geometry.dispose();
  const renderer = new PlanetaryFloraRenderer(catalogue);
  const parent = new THREE.Group();
  const plant = {
    id: 'a',
    form: 'catalogue:flora-stemleaf@1',
    direction: [0, 1, 0],
    size: 1,
    width: 1,
    yaw: 0,
    tint: 1,
  };
  const project = (_item, point) => {
    point.set(0, 0, 0);
    return true;
  };
  const first = renderer.createProjectedChunk(parent, [plant], project);
  const second = renderer.createProjectedChunk(
    parent,
    [{ ...plant, id: 'b' }],
    project,
  );
  assert.equal(first.batches[0].mesh.geometry, second.batches[0].mesh.geometry);
  let disposed = false;
  first.batches[0].mesh.geometry.addEventListener('dispose', () => {
    disposed = true;
  });
  renderer.disposeChunk(first);
  renderer.disposeChunk(second);
  assert.equal(parent.children.length, 0);
  assert.equal(disposed, false);
  renderer.dispose();
  assert.equal(disposed, true);
  const outOfBounds = structuredClone(flora);
  outOfBounds.document.parts[0].position[1] = -3;
  assert.throws(
    () => createCatalogueFloraGeometry(outOfBounds),
    /visual bounds/,
  );
});
