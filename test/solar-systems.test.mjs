import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { World } from '../src/engine/ecs/world.js';
import { SolarSystemDemo } from '../src/demos/solarSystemDemo.js';
import { LocalCelestialTargetingSystem } from '../src/game/navigation/localCelestialTargetingSystem.js';
import { UniverseConfig } from '../src/game/config/universeConfig.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import { calculateOrbitalPosition } from '../src/game/universe/orbitalMechanics.js';
import { calculateSolarSystemPositions } from '../src/game/universe/solarSystemPositions.js';
import { SolarSystemState } from '../src/game/universe/solarSystemState.js';

test('solar systems and each celestial body are deterministic and visitation independent', () => {
  const generator = new UniverseGenerator();
  const universe = generator.generate('solar-deterministic');
  const first = generator.generateSolarSystem(
    universe,
    universe.systems[18].id,
  );
  generator.generateSolarSystem(universe, universe.systems[4].id);
  const second = generator.generateSolarSystem(
    universe,
    universe.systems[18].id,
  );
  assert.deepEqual(first, second);
  assert.equal(first.systemId, universe.systems[18].id);
  assert.equal(first.seed, universe.systems[18].solarSystemSeed);
  const bodies = [
    ...first.planets,
    ...first.moons,
    ...first.rings,
    ...first.asteroidBelts,
  ];
  assert.equal(new Set(bodies.map((body) => body.id)).size, bodies.length);
  assert.equal(new Set(bodies.map((body) => body.seed)).size, bodies.length);
  for (const planet of first.planets) {
    assert.deepEqual(Object.keys(planet.proceduralSeeds).sort(), [
      'atmosphere',
      'climate',
      'fauna',
      'flora',
      'geology',
      'terrain',
    ]);
  }
});

test('generated planets, moons, belts and rings have coherent physical data', () => {
  const generator = new UniverseGenerator();
  const universe = generator.generate('solar-physics');
  const solar = generator.generateSolarSystem(universe, universe.systems[0].id);
  assert.ok(solar.planets.length >= 0 && solar.planets.length <= 12);
  for (const planet of solar.planets) {
    assert.ok(planet.massKg > 0 && planet.radiusKm > 0);
    const derivedDensity =
      planet.massKg / ((4 / 3) * Math.PI * (planet.radiusKm * 1000) ** 3);
    assert.ok(Math.abs(derivedDensity - planet.densityKgM3) < 1e-6);
    assert.ok(
      Number.isFinite(planet.surfaceGravityMS2) && planet.surfaceGravityMS2 > 0,
    );
    assert.ok(
      planet.orbitalEccentricity >= 0 && planet.orbitalEccentricity < 1,
    );
    assert.ok(planet.estimatedTemperatureK > 0);
  }
  const planetsById = new Map(
    solar.planets.map((planet) => [planet.id, planet]),
  );
  for (const moon of solar.moons) {
    assert.ok(planetsById.has(moon.parentPlanetId));
    assert.ok(moon.radiusKm > 0 && moon.massKg > 0);
    assert.ok(moon.surfaceGravityMS2 > 0);
    assert.ok(moon.estimatedTemperatureK > 0);
  }
  for (const belt of solar.asteroidBelts) {
    assert.ok(belt.outerRadiusAu > belt.innerRadiusAu);
    assert.equal(belt.particleCountForRendering, 0);
  }
  for (const ring of solar.rings) {
    assert.ok(planetsById.has(ring.parentPlanetId));
    assert.ok(ring.outerRadiusPlanetRadii > ring.innerRadiusPlanetRadii);
  }
});

test('configurable planet-count limits are respected and multiple-star systems generate', () => {
  const config = new UniverseConfig({
    binarySystemProbability: 0.5,
    trinarySystemProbability: 0.25,
    solarSystem: {
      minimumPlanetCount: 2,
      maximumPlanetCount: 4,
    },
  });
  const generator = new UniverseGenerator(config);
  const universe = generator.generate('solar-multiples');
  const multiplicities = new Set(
    universe.systems.map((system) => system.starCount),
  );
  assert.deepEqual([...multiplicities].sort(), [1, 2, 3]);
  for (const system of universe.systems) {
    const solar = generator.generateSolarSystem(universe, system.id);
    assert.ok(solar.planets.length >= 2 && solar.planets.length <= 4);
    assert.equal(solar.stars.length, system.starCount);
    assert.ok(
      ['single', 'binary', 'trinary-hierarchical-approximation'].includes(
        solar.stellarArchitecture.type,
      ),
    );
  }
});

test('Kepler positions repeat after one period and vary from the fixed epoch', () => {
  const orbit = {
    semiMajorAxisAu: 2,
    eccentricity: 0.35,
    inclinationRad: 0.2,
    ascendingNodeRad: 0.4,
    argumentOfPeriapsisRad: 0.7,
    meanAnomalyAtEpochRad: 0.3,
    periodSeconds: 900_000,
  };
  const atEpoch = calculateOrbitalPosition(orbit, 0);
  const atPeriod = calculateOrbitalPosition(orbit, orbit.periodSeconds);
  const halfPeriod = calculateOrbitalPosition(orbit, orbit.periodSeconds / 2);
  assert.ok(
    new THREE.Vector3(...atEpoch).distanceTo(new THREE.Vector3(...atPeriod)) <
      1e-9,
  );
  assert.ok(
    new THREE.Vector3(...atEpoch).distanceTo(new THREE.Vector3(...halfPeriod)) >
      1,
  );
});

test('lunar orbital positions are evaluated relative to their generated parent', () => {
  const generator = new UniverseGenerator(
    new UniverseConfig({
      starSystemCount: 18,
      solarSystem: {
        minimumPlanetCount: 2,
        maximumPlanetCount: 2,
        planetCategoryWeights: {
          rocky: 0,
          gasGiant: 1,
          iceGiant: 0,
          dwarfPlanet: 0,
        },
      },
    }),
  );
  const universe = generator.generate('lunar-orbits');
  const solar = generator.generateSolarSystem(universe, universe.systems[0].id);
  const moon = solar.moons[0];
  const initial = calculateSolarSystemPositions(solar, 0);
  const afterMoonPeriod = calculateSolarSystemPositions(
    solar,
    moon.orbit.periodSeconds,
  );
  const relativeAtEpoch = initial
    .get(moon.id)
    .map((value, axis) => value - initial.get(moon.parentPlanetId)[axis]);
  const relativeAfterPeriod = afterMoonPeriod
    .get(moon.id)
    .map(
      (value, axis) => value - afterMoonPeriod.get(moon.parentPlanetId)[axis],
    );
  assert.ok(
    new THREE.Vector3(...relativeAtEpoch).distanceTo(
      new THREE.Vector3(...relativeAfterPeriod),
    ) < 1e-8,
  );
});

test('solar-system positions are independent of floating-origin rebases', () => {
  const generator = new UniverseGenerator();
  const universe = generator.generate('solar-origin');
  const solar = generator.generateSolarSystem(universe, universe.systems[0].id);
  const before = calculateSolarSystemPositions(solar, 123_456);
  const world = new World();
  const floatingOrigin = new FloatingOriginSystem(world, { automatic: false });
  floatingOrigin.rebase(new THREE.Vector3(40_000, -15_000, 900));
  const after = calculateSolarSystemPositions(solar, 123_456);
  assert.deepEqual([...after], [...before]);
  floatingOrigin.dispose();
  world.dispose();
});

test('local targeting acquires planets and keeps interstellar targeting independent', () => {
  const star = {
    id: 'star-1',
    name: 'Test Star',
    spectralClassification: 'G',
  };
  const planet = {
    id: 'planet-1',
    name: 'Test World',
    classification: 'rocky',
  };
  const solar = { stars: [star], planets: [planet], moons: [] };
  const targeting = new LocalCelestialTargetingSystem(solar, {
    positionForBody: (body) =>
      body.id === star.id
        ? new THREE.Vector3(20, 0, 0)
        : new THREE.Vector3(0, 0, -20),
  });
  assert.equal(
    targeting.update(new THREE.Vector3(), new THREE.Quaternion(), 0),
    planet,
  );
  const away = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI / 2,
  );
  assert.equal(targeting.update(new THREE.Vector3(), away, 0), null);
  const towardStar = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    -Math.PI / 2,
  );
  assert.equal(targeting.update(new THREE.Vector3(), towardStar, 0), star);
});

test('solar simulation time and stable selected IDs round-trip through gameState', () => {
  const state = new SolarSystemState({
    simulationTimeSeconds: 12_345,
    systemId: 'system-1',
    selectedBodyId: 'body-1',
  });
  const gameState = state.toGameState({ unrelated: true });
  const restored = new SolarSystemState();
  assert.equal(
    restored.restoreGameState(gameState, {
      systemId: 'system-1',
      stars: [],
      planets: [{ id: 'body-1' }],
      moons: [],
      rings: [],
      asteroidBelts: [],
    }),
    true,
  );
  assert.equal(restored.simulationTimeSeconds, 12_345);
  assert.equal(restored.selectedBodyId, 'body-1');
  assert.equal(restored.toGameState().unrelated, undefined);
  assert.equal(
    restored.restoreGameState(gameState, {
      systemId: 'different-system',
      stars: [],
      planets: [],
      moons: [],
      rings: [],
      asteroidBelts: [],
    }),
    false,
  );
});

test('all 2,500 systems across multiple universe seeds support deterministic solar generation', () => {
  const generator = new UniverseGenerator();
  for (const seed of ['all-systems-solar-a', 'all-systems-solar-b']) {
    const universe = generator.generate(seed);
    assert.equal(universe.systems.length, 2500);
    for (const system of universe.systems) {
      const solar = generator.generateSolarSystem(universe, system.id);
      assert.equal(solar.systemId, system.id);
      assert.equal(solar.generatorVersion, '3');
      assert.ok(solar.planets.length <= 12);
      assertGeneratedOrbitalShells(solar);
      assert.equal(
        generator.generateSolarSystem(universe, system.id).seed,
        solar.seed,
      );
    }
  }
});

function assertGeneratedOrbitalShells(solar) {
  const metresPerAu = 149_597_870_700;
  const kilometresPerAu = metresPerAu / 1_000;
  const solarMassKg = 1.98847e30;
  const centralMassSolar = solar.stars.reduce(
    (total, star) => total + star.massSolar,
    0,
  );
  const planets = [...solar.planets].sort(
    (left, right) => left.orbit.semiMajorAxisAu - right.orbit.semiMajorAxisAu,
  );
  for (let index = 1; index < planets.length; index += 1) {
    const previous = planets[index - 1];
    const current = planets[index];
    const previousOuterAu =
      previous.orbit.semiMajorAxisAu * (1 + previous.orbit.eccentricity) +
      previous.radiusKm / kilometresPerAu;
    const currentInnerAu =
      current.orbit.semiMajorAxisAu * (1 - current.orbit.eccentricity) -
      current.radiusKm / kilometresPerAu;
    assert.ok(
      currentInnerAu > previousOuterAu,
      `${previous.id} and ${current.id} planetary shells overlap`,
    );
  }

  const moonsByPlanet = new Map();
  for (const moon of solar.moons) {
    const moons = moonsByPlanet.get(moon.parentPlanetId) ?? [];
    moons.push(moon);
    moonsByPlanet.set(moon.parentPlanetId, moons);
  }
  for (const planet of planets) {
    const moons = (moonsByPlanet.get(planet.id) ?? []).sort(
      (left, right) => left.orbit.semiMajorAxisAu - right.orbit.semiMajorAxisAu,
    );
    const hillRadiusAu =
      planet.orbit.semiMajorAxisAu *
      (1 - planet.orbit.eccentricity) *
      Math.cbrt(planet.massKg / (3 * centralMassSolar * solarMassKg));
    let previousOuterAu = -Infinity;
    for (const moon of moons) {
      const moonRadiusAu = moon.radiusKm / kilometresPerAu;
      const innerAu =
        moon.orbit.semiMajorAxisAu * (1 - moon.orbit.eccentricity) -
        moonRadiusAu;
      const outerAu =
        moon.orbit.semiMajorAxisAu * (1 + moon.orbit.eccentricity) +
        moonRadiusAu;
      assert.ok(innerAu > previousOuterAu, `${moon.id} overlaps a moon orbit`);
      assert.ok(
        outerAu <= hillRadiusAu * 0.4 + 1e-12,
        `${moon.id} exceeds the stable Hill-radius limit`,
      );
      previousOuterAu = outerAu;
    }
  }
}

test('generation remains valid across different universe seeds', () => {
  const generator = new UniverseGenerator(
    new UniverseConfig({ starSystemCount: 24 }),
  );
  for (const seed of ['solar-seed-a', 'solar-seed-b', 14_014]) {
    const universe = generator.generate(seed);
    for (const system of universe.systems) {
      const solar = generator.generateSolarSystem(universe, system.id);
      assert.equal(solar.systemId, system.id);
      assert.ok(solar.stars.length >= 1 && solar.stars.length <= 3);
      assert.ok(solar.planets.every((planet) => planet.massKg > 0));
      assert.ok(solar.moons.every((moon) => moon.parentPlanetId));
    }
  }
});

test('switch cleanup disposes each transient mesh and orbit-path resource', () => {
  const resources = [];
  const mesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshBasicMaterial(),
  );
  const path = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial(),
  );
  for (const resource of [
    mesh.geometry,
    mesh.material,
    path.geometry,
    path.material,
  ]) {
    resource.addEventListener('dispose', () => resources.push(resource));
  }
  const demo = {
    group: { remove() {} },
    meshes: [mesh],
    pathObjects: [path],
  };
  SolarSystemDemo.prototype.disposeSystem.call(demo);
  assert.equal(resources.length, 4);
  assert.deepEqual(demo.meshes, []);
  assert.deepEqual(demo.pathObjects, []);
});
