import assert from 'node:assert/strict';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import {
  NewGameSettings,
  newGameOptions,
} from '../src/game/ui/newGameSettings.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import {
  initializeSettledStations,
  savedStartingSystemVersion,
} from '../src/game/stations/stationGenerator.js';
import { findFloraPatch } from '../src/game/planets/planetaryFloraPatch.js';
import { generateGameShipDesign } from '../src/game/ships/gameShip.js';
import { SaveManager } from '../src/engine/persistence/saveManager.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';

function generate(seed, count, version, surfacePlacementVersion) {
  const generator = new UniverseGenerator({ starSystemCount: count });
  const universe = generator.generate(seed, undefined, { surfacePlacementVersion });
  const start = initializeSettledStations(universe, generator, {
    startingSystemVersion: version,
    includeStarter: false,
  });
  return { generator, universe, start };
}

test('new-game seed and exact count validation', () => {
  let next = 0;
  const random = { getRandomValues: (values) => values.fill(++next) };
  const first = newGameOptions('', '1500', random);
  const second = newGameOptions('', '1500', random);
  assert.notEqual(first.seed, second.seed);
  assert.deepEqual(newGameOptions('  my seed  ', '1501', random), {
    seed: '  my seed  ',
    universeConfig: { starSystemCount: 1501 },
  });
  for (const count of [
    '',
    '1499',
    '1.5',
    '1500.0',
    '1e3',
    '-1500',
    'abc',
    '5001',
    'Infinity',
  ]) {
    assert.throws(() => newGameOptions('seed', count, random), /whole number/);
  }
});

for (const count of [1500, 2500]) {
  test(`version 5 generates exactly 157 settled systems at ${count}`, (t) => {
    const started = performance.now();
    const { generator, universe, start } = generate(
      'new-game-test',
      count,
      '5',
    );
    t.diagnostic(
      `sector and stations: ${Math.round(performance.now() - started)} ms`,
    );
    assert.equal(universe.systems.length, count);
    assert.equal(universe.settledSystemIds.length, 157);
    assert.ok(universe.settledSystemIds.includes(start.systemId));
    const body = generator
      .generateSolarSystem(universe, start.systemId)
      .planets.find((planet) => planet.id === start.floraPatch.bodyId);
    assert.deepEqual(
      findFloraPatch(body, {
        terrainVersion: universe.generatorVersions.planetaryTerrain,
        placementVersion: universe.generatorVersions.surfacePlacement ?? '1',
        giantRocks: true,
      }),
      start.floraPatch,
    );
  });
}

test('saved seeds, settings, ships and all starting rules regenerate unchanged', async () => {
  let document;
  const manager = new SaveManager({
    storage: {
      list: async () => [],
      write: async (_id, value) => {
        document = structuredClone(value);
      },
      read: async () => structuredClone(document),
    },
    serializationRegistry: createDefaultSerializationRegistry(),
  });
  for (const version of ['1', '2', '3', '4', '5']) {
    const seed = 'flora-demo-46';
    const count = version === '5' ? 1501 : 180;
    const before = generate(seed, count, version);
    const design = generateGameShipDesign(`${seed}:player-ship`, {
      family: null,
      assetCatalogue: before.universe.assetCatalogue,
    });
    const gameState = {
      startingSystemVersion: version,
      playerShip: { design },
      stationMarket: { playerCredits: 123 },
    };
    await manager.create('roundtrip', {
      manifest: before.universe.manifest,
      world: { entities: [] },
      gameState,
    });
    const { save } = await manager.load('roundtrip', { restore: false });
    const after = generate(
      save.manifest.masterSeed,
      save.manifest.configuration.starSystemCount,
      savedStartingSystemVersion(save.gameState),
    );
    assert.equal(save.manifest.masterSeed, seed);
    assert.equal(after.universe.systems.length, count);
    assert.deepEqual(after.universe.systems, before.universe.systems);
    assert.deepEqual(after.start, before.start);
    assert.deepEqual(
      after.universe.settledSystemIds,
      before.universe.settledSystemIds,
    );
    assert.deepEqual(after.universe.stations, before.universe.stations);
    assert.deepEqual(save.gameState.playerShip.design, design);
    assert.deepEqual(
      generateGameShipDesign(`${save.manifest.masterSeed}:player-ship`, {
        family: null,
        assetCatalogue: after.universe.assetCatalogue,
      }),
      design,
    );
    assert.equal(save.gameState.stationMarket.playerCredits, 123);
    assert.equal(
      before.universe.settledSystemIds.length,
      version === '5' ? 157 : Math.round(count * 0.055),
    );
  }
  assert.equal(savedStartingSystemVersion({}), '1');
});

test('version 5 preserves version 4 giant-rock-aware starting patch', () => {
  const old = generate('flora-demo-46', 180, '4');
  const current = generate('flora-demo-46', 180, '5');
  assert.deepEqual(current.start, old.start);
  for (const station of old.universe.stations) {
    assert.deepEqual(
      current.universe.stations.find((item) => item.id === station.id),
      station,
    );
  }
});

test('legacy starting and station rules match committed generation snapshots', () => {
  const fingerprints = {
    1: '4e50c7edd7e265eab2c8659f96f3ea2e52eb352352ba0f12a5bbadf52edd3e38',
    2: '4e50c7edd7e265eab2c8659f96f3ea2e52eb352352ba0f12a5bbadf52edd3e38',
    3: '49d978ea148d51b8f0257e21da89a01d53822fd25529eb9cf2e85ba73a4ad1f6',
    4: '51ea155bab732100986391d6a720821acc8b12e22d10c7d08a8603406b578e28',
  };
  for (const version of ['1', '2', '3', '4']) {
    const { universe, start } = generate('flora-demo-46', 180, version, '1');
    const snapshot = {
      start,
      settledSystemIds: universe.settledSystemIds,
      stations: universe.stations,
    };
    assert.equal(
      createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
      fingerprints[version],
      `starting rule ${version}`,
    );
  }
});

test('settings remain usable after a startup error and back does not start a game', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const element = () => ({
    value: '',
    hidden: false,
    disabled: false,
    inert: false,
    textContent: '',
    addEventListener() {},
    focus() {
      this.focused = true;
    },
  });
  const form = element();
  const seed = element();
  const count = element();
  const status = element();
  const submit = element();
  const backButton = element();
  const root = {
    hidden: true,
    querySelector(selector) {
      return {
        form,
        '#new-game-seed': seed,
        '#new-game-count': count,
        output: status,
        '[type="submit"]': submit,
        '#new-game-back': backButton,
      }[selector];
    },
  };
  const underlying = element();
  const host = {
    children: [underlying],
    append(child) {
      if (!this.children.includes(child)) this.children.push(child);
      child.parentElement = this;
    },
  };
  let releasePaint;
  let starts = 0;
  let backs = 0;
  const originalError = console.error;
  console.error = () => {};
  try {
    const settings = new NewGameSettings(root, {
      paint: () =>
        new Promise((resolve) => {
          releasePaint = resolve;
        }),
      start: async () => {
        starts += 1;
        throw new Error('generation failed');
      },
      back: () => {
        backs += 1;
      },
    });
    settings.open(host, null);
    assert.equal(underlying.inert, true);
    assert.equal(settings.close(), true);
    assert.equal(starts, 0);
    assert.equal(backs, 1);
    assert.equal(underlying.inert, false);
    settings.open(host, null);
    seed.value = 'seed';
    const pending = settings.submit();
    assert.match(status.textContent, /GENERATING/);
    assert.equal(settings.close(), false);
    assert.equal(submit.disabled, true);
    releasePaint();
    await pending;
    assert.match(status.textContent, /generation failed/);
    assert.equal(root.hidden, false);
    assert.equal(submit.disabled, false);
    assert.equal(settings.close(), true);
    assert.equal(underlying.inert, false);
  } finally {
    console.error = originalError;
    globalThis.window = originalWindow;
  }
});
