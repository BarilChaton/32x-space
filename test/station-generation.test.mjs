import assert from 'node:assert/strict';
import test from 'node:test';
import { UniverseConfig } from '../src/game/config/universeConfig.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import {
  generateSettledStations,
  initializeSettledStations,
  savedStartingSystemVersion,
  selectStartingStation,
} from '../src/game/stations/stationGenerator.js';
import { isFloraEligibleBody } from '../src/game/planets/planetaryFlora.js';
import { supportsSolidTerrain } from '../src/game/planets/planetaryTerrain.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { SaveManager } from '../src/engine/persistence/saveManager.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';

function generate(seed, configuration = { starSystemCount: 80 }) {
  const generator = new UniverseGenerator(configuration);
  const universe = generator.generate(seed);
  const starter = initializeSettledStations(universe, generator);
  return { generator, universe, starter };
}

test('settled station records are deterministic, unique and associated with generated bodies', () => {
  const first = generate('station-records');
  const repeat = generate('station-records');
  const other = generate('station-records-other');
  assert.deepEqual(first.universe.stations, repeat.universe.stations);
  assert.deepEqual(
    first.universe.settledSystemIds,
    repeat.universe.settledSystemIds,
  );
  assert.notDeepEqual(first.universe.stations, other.universe.stations);
  const { universe, generator, starter } = first;
  const settled = new Set(universe.settledSystemIds);
  assert.equal(
    new Set(universe.stations.map((station) => station.id)).size,
    universe.stations.length,
  );
  for (const system of universe.systems) {
    const records = universe.stations.filter(
      (station) => station.systemId === system.id,
    );
    if (!settled.has(system.id)) {
      assert.equal(records.length, 0);
      continue;
    }
    assert.ok(records.length >= 1 && records.length <= 3);
    const solar = generator.generateSolarSystem(universe, system.id);
    const bodyIds = new Set(
      [...solar.planets, ...solar.moons, ...solar.stars].map((body) => body.id),
    );
    for (const record of records) {
      assert.ok(record.name);
      assert.ok(bodyIds.has(record.bodyId));
      assert.ok(['mining', 'refinery', 'industrial'].includes(record.role));
    }
  }
  assert.deepEqual(
    universe.stations.filter((station) =>
      station.id.startsWith('starter-station:'),
    ),
    [
      {
        id: `starter-station:${starter.systemId}:${starter.bodyId}`,
        name: 'STARTER STATION',
        systemId: starter.systemId,
        bodyId: starter.bodyId,
        role: 'industrial',
      },
    ],
  );
});

test('station counts are configurable and systems without planets use their primary star', () => {
  const { universe } = generate('station-count', {
    starSystemCount: 50,
    stationGeneration: { minimumCount: 4, maximumCount: 4 },
  });
  for (const id of universe.settledSystemIds) {
    assert.equal(
      universe.stations.filter((station) => station.systemId === id).length,
      4,
    );
  }
  assert.throws(
    () => new UniverseConfig({ stationGeneration: { minimumCount: 0 } }),
    RangeError,
  );
  assert.throws(
    () =>
      new UniverseConfig({
        stationGeneration: { minimumCount: 4, maximumCount: 3 },
      }),
    RangeError,
  );
  assert.throws(
    () =>
      new UniverseGenerator().generate('seed', undefined, {
        stationGeneratorVersion: 'future',
      }),
    RangeError,
  );

  const system = { id: 'empty', name: 'Empty', seed: 1 };
  const home = { id: 'home', name: 'Home', seed: 2 };
  const empty = {
    settledSystemIds: ['home', 'empty'],
    query: { findByIdentifier: (id) => (id === 'empty' ? system : home) },
    config: { stationGeneration: { minimumCount: 1, maximumCount: 1 } },
  };
  const stations = generateSettledStations(
    empty,
    (value) => ({
      planets: value.id === 'home' ? [{ id: 'home:planet' }] : [],
      moons: [],
      stars: [{ id: `${value.id}:star-0` }],
    }),
    { systemId: 'home', bodyId: 'home:planet' },
  );
  assert.equal(
    stations.find((station) => station.systemId === 'empty').bodyId,
    'empty:star-0',
  );
});

test('old saves regenerate stations while retaining navigation, player cargo and starter economy', async () => {
  const { universe, starter } = generate('legacy-stations');
  const stationId = `starter-station:${starter.systemId}:${starter.bodyId}`;
  const navigation = new NavigationState(universe, {
    currentSystemId: starter.systemId,
  });
  const oldNavigation = navigation.serialize();
  delete oldNavigation.configuration.stationGeneration;
  delete oldNavigation.generatorVersions.stations;
  const oldManifest = structuredClone(universe.manifest);
  delete oldManifest.configuration.stationGeneration;
  delete oldManifest.generatorVersions.stations;

  const demo = new PlanetaryExplorationEnvironment(
    { world: { addSystem: (system) => system } },
    {},
  );
  demo.starterStation = { id: stationId };
  demo.travel = { universe };
  demo.initializeStarterStationProduction();
  demo.stationStorage.forStation(stationId).add('iron', 7);
  demo.stationMarket.playerCredits = 321;
  demo.stationMarket.forStation(stationId).credits = 456;
  const cargo = new SuitInventory();
  cargo.add('iron', 3);
  const gameState = {
    navigation: oldNavigation,
    shipCargo: cargo.serialize(),
    stationStorage: demo.stationStorage.serialize(),
    stationMarket: demo.stationMarket.serialize(),
    marketProduction: demo.marketProduction.serialize(),
    marketConsumption: demo.marketConsumption.serialize(),
    marketTrader: demo.marketTrader.serialize(),
  };
  let document;
  const manager = new SaveManager({
    storage: {
      list: async () => [],
      write: async (id, value) => {
        document = structuredClone(value);
      },
      read: async () => structuredClone(document),
    },
    serializationRegistry: createDefaultSerializationRegistry(),
  });
  await manager.create('legacy', {
    manifest: oldManifest,
    world: { entities: [] },
    gameState,
  });
  const { save } = await manager.load('legacy', { restore: false });
  const generator = new UniverseGenerator(save.manifest.configuration);
  const restored = generator.generate(save.manifest.masterSeed, undefined, {
    stationGeneratorVersion: save.manifest.generatorVersions.stations,
  });
  const restoredStarter = initializeSettledStations(restored, generator, {
    startingSystemVersion: savedStartingSystemVersion(save.gameState),
  });
  assert.equal(savedStartingSystemVersion(save.gameState), '1');
  assert.deepEqual(restored.stations, universe.stations);
  assert.deepEqual(restoredStarter, starter);
  const restoredNavigation = new NavigationState(restored);
  assert.equal(restoredNavigation.restoreGameState(save.gameState), true);
  assert.equal(restoredNavigation.currentSystemId, starter.systemId);
  const incompatible = structuredClone(save.gameState.navigation);
  incompatible.configuration.stationGeneration = {
    minimumCount: 2,
    maximumCount: 3,
  };
  assert.equal(restoredNavigation.restore(incompatible), false);

  const restoredDemo = new PlanetaryExplorationEnvironment(
    { world: { addSystem: (system) => system } },
    {},
  );
  restoredDemo.starterStation = { id: stationId };
  restoredDemo.travel = { universe: restored };
  restoredDemo.initializeStarterStationProduction();
  restoredDemo.restoreStationState(save.gameState);
  const restoredCargo = new SuitInventory();
  restoredCargo.restore(save.gameState.shipCargo);
  assert.deepEqual(restoredCargo.serialize(), cargo.serialize());
  assert.deepEqual(
    restoredDemo.stationStorage.serialize(),
    demo.stationStorage.serialize(),
  );
  assert.deepEqual(
    restoredDemo.stationMarket.serialize(),
    demo.stationMarket.serialize(),
  );
  await manager.update('legacy', {
    manifest: restored.manifest,
    world: { entities: [] },
    gameState: {
      ...save.gameState,
      navigation: restoredNavigation.serialize(),
    },
  });
  const updated = (await manager.load('legacy', { restore: false })).save;
  assert.equal(updated.manifest.generatorVersions.stations, '1');
  assert.deepEqual(updated.gameState.shipCargo, gameState.shipCargo);
  assert.deepEqual(updated.gameState.stationStorage, gameState.stationStorage);
  assert.deepEqual(updated.gameState.stationMarket, gameState.stationMarket);
});

test('station generation can omit the starter deterministically', () => {
  function generateWithoutStarter() {
    const generator = new UniverseGenerator({ starSystemCount: 80 });
    const universe = generator.generate('no-starter-test');

    const startingLocation = initializeSettledStations(
      universe,
      generator,
      { includeStarter: false },
    );

    return { universe, startingLocation };
  }

  const first = generateWithoutStarter();
  const second = generateWithoutStarter();

  assert.deepEqual(first.universe.stations, second.universe.stations);
  assert.equal(
    first.universe.stations.some((station) =>
      station.id.startsWith('starter-station:'),
    ),
    false,
  );

  // The starting system still has a generated station.
  assert.ok(
    first.universe.stations.some(
      (station) => station.systemId === first.startingLocation.systemId,
    ),
  );
});

test("version '2' saves keep starting in a flora-eligible system", () => {
  let relocated = 0;
  for (const seed of ['flora-start-a', 'flora-start-b', 'flora-demo-46']) {
    const create = (startingSystemVersion) => {
      const generator = new UniverseGenerator();
      const universe = generator.generate(seed);
      const start = initializeSettledStations(universe, generator, {
        includeStarter: false,
        startingSystemVersion,
      });
      const solar = generator.generateSolarSystem(universe, start.systemId);
      return { universe, start, solar };
    };
    const legacy = create('1');
    const current = create('2');
    const repeat = create('2');

    assert.ok(current.solar.planets.some(isFloraEligibleBody), seed);
    assert.deepEqual(current.start, repeat.start);
    assert.deepEqual(current.universe.stations, repeat.universe.stations);
    assert.deepEqual(current.universe.systems, legacy.universe.systems);
    assert.ok(
      [...current.solar.planets, ...current.solar.moons]
        .filter(supportsSolidTerrain)
        .some((body) => body.id === current.start.bodyId),
    );
    assert.ok(
      current.universe.settledSystemIds.includes(current.start.systemId),
    );
    assert.ok(selectStartingStation(current.universe.stations, current.start));

    if (legacy.solar.planets.some(isFloraEligibleBody)) {
      assert.deepEqual(current.start, legacy.start);
    } else {
      relocated += 1;
      assert.notEqual(current.start.systemId, legacy.start.systemId);
    }
  }
  assert.ok(relocated > 0);
});

test('starting selection rejects universes without flora and unknown versions', () => {
  const universe = { systems: [{ id: 'barren' }] };
  const generator = {
    generateSolarSystem: () => ({
      planets: [
        { id: 'rock', seed: 'rock', radiusKm: 1000, classification: 'rocky' },
      ],
      moons: [],
    }),
  };
  assert.throws(
    () =>
      initializeSettledStations(universe, generator, {
        startingSystemVersion: '2',
      }),
    /no flora-eligible/,
  );
  assert.throws(
    () =>
      initializeSettledStations(universe, generator, {
        startingSystemVersion: 'future',
      }),
    RangeError,
  );
});

test('starting station selection prefers the starting body', () => {
  const stations = [
    { id: 'station-b', systemId: 'home', bodyId: 'other-body' },
    { id: 'station-c', systemId: 'home', bodyId: 'home-body' },
    { id: 'station-a', systemId: 'home', bodyId: 'home-body' },
    { id: 'starter-station:home:home-body', systemId: 'home', bodyId: 'home-body' },
    { id: 'station-elsewhere', systemId: 'away', bodyId: 'home-body' },
  ];

  const selected = selectStartingStation(stations, {
    systemId: 'home',
    bodyId: 'home-body',
  });

  assert.equal(selected?.id, 'station-a');
});