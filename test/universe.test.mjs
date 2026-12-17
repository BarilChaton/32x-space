import assert from 'node:assert/strict';
import test from 'node:test';
import {
  UniverseConfig,
  UNIVERSE_GENERATOR_VERSION,
} from '../src/game/config/universeConfig.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import { UniverseQuery } from '../src/game/universe/universeQuery.js';
import { SectorGenerator } from '../src/game/universe/sectorGenerator.js';
import { StellarGenerator } from '../src/game/universe/stellarGenerator.js';

test('generates exactly 250 deterministic star systems by default', () => {
  const generator = new UniverseGenerator();
  const left = generator.generate('phase-12-test');
  const right = generator.generate('phase-12-test');
  assert.equal(left.systems.length, 250);
  assert.equal(left.generatorVersion, UNIVERSE_GENERATOR_VERSION);
  assert.deepEqual(left.systems, right.systems);
  assert.equal(new Set(left.systems.map((system) => system.id)).size, 250);
  assert.equal(new Set(left.systems.map((system) => system.name)).size, 250);
});

test('different seeds and alternative test counts produce independent universes', () => {
  const generator = new UniverseGenerator();
  const alpha = generator.generate('alpha');
  const beta = generator.generate('beta');
  const small = generator.generate('small', { starSystemCount: 40 });
  assert.notDeepEqual(alpha.systems, beta.systems);
  assert.equal(small.systems.length, 40);
});

test('sector positions stay in bounds, preserve separation and connectivity', () => {
  const config = new UniverseConfig({
    starSystemCount: 250,
    minimumSystemSeparationLy: 1.5,
  });
  const sector = new SectorGenerator(config).generate('bounds');
  let minimum = Infinity;
  for (let i = 0; i < sector.systems.length; i += 1) {
    for (const axis of sector.systems[i].positionLy)
      assert.ok(Math.abs(axis) <= config.sectorDiameterLy / 2);
    for (let j = i + 1; j < sector.systems.length; j += 1) {
      const left = sector.systems[i].positionLy;
      const right = sector.systems[j].positionLy;
      const distance = Math.sqrt(
        left.reduce((sum, value, axis) => sum + (value - right[axis]) ** 2, 0),
      );
      minimum = Math.min(minimum, distance);
    }
  }
  assert.ok(minimum >= 1.5 - 1e-9);
  const connectivity = new SectorGenerator(config).getConnectivity(
    sector.systems,
    config.baselineJumpRangeLy,
  );
  assert.equal(connectivity.connected, true);
  assert.equal(connectivity.edges.length, sector.systems.length - 1);
});

test('supports single, binary and trinary system counts deterministically', () => {
  const config = new UniverseConfig({
    starSystemCount: 250,
    binarySystemProbability: 0.5,
    trinarySystemProbability: 0.25,
  });
  const universe = new UniverseGenerator(config).generate('multiplicity');
  const counts = { 1: 0, 2: 0, 3: 0 };
  for (const system of universe.systems) counts[system.starCount] += 1;
  assert.ok(counts[1] > 0);
  assert.ok(counts[2] > 0);
  assert.ok(counts[3] > 0);
  assert.equal(counts[1] + counts[2] + counts[3], 250);
});

test('stellar properties satisfy basic deterministic parameter constraints', () => {
  const generator = new StellarGenerator();
  const star = generator.generate({ seed: 'stellar-test', index: 0 });
  assert.ok(star.ageByr >= 0.01 && star.ageByr <= 13.8);
  assert.ok(star.massSolar > 0);
  assert.ok(star.radiusSolar > 0);
  assert.ok(star.luminositySolar > 0);
  assert.equal(typeof star.color, 'string');
});

test('query API supports names, identifiers, distances, direction and nearby searches', () => {
  const universe = new UniverseGenerator(
    new UniverseConfig({ starSystemCount: 30 }),
  ).generate('queries');
  const query = new UniverseQuery(universe);
  const first = universe.systems[0];
  assert.equal(query.findByIdentifier(first.id)?.id, first.id);
  assert.equal(query.findByName(first.name)?.name, first.name);
  assert.equal(query.findById(first.id)?.id, first.id);
  assert.equal(
    query.calculateInterstellarDistance(first.positionLy, first.positionLy),
    0,
  );
  const nearest = query.findNearest(first.positionLy);
  assert.ok(nearest);
  const direction = query.calculateDirection(
    first.positionLy,
    first.positionLy,
  );
  assert.deepEqual(direction, [0, 0, 0]);
  assert.ok(query.findNearestSystems(first.positionLy, 5).length <= 5);
});

test('universe manifest and serialized data carry generator version and configuration', () => {
  const universe = new UniverseGenerator().generate('manifest-test');
  assert.equal(universe.manifest.masterSeed, 'manifest-test');
  assert.equal(
    universe.manifest.generatorVersions.universe,
    UNIVERSE_GENERATOR_VERSION,
  );
  assert.equal(universe.configuration.starSystemCount, 250);
  const serialized = new UniverseGenerator().serialize(universe);
  assert.deepEqual(
    JSON.parse(JSON.stringify(serialized)).systems,
    universe.systems,
  );
});
