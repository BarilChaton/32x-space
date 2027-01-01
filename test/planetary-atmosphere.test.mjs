import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveSeed } from '../src/engine/procedural/index.js';
import {
  atmosphericDensityAtAltitude,
  createPlanetaryAtmosphereDescriptor,
} from '../src/game/planets/planetaryAtmosphere.js';
import { PlanetGenerator } from '../src/game/universe/planetGenerator.js';
import { SolarSystemState } from '../src/game/universe/solarSystemState.js';
import { calculateDominantStellarIllumination } from '../src/game/universe/stellarIllumination.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import {
  createCompositionCalibratedAtmosphereProfile,
  createPlanetaryAtmospherePreset,
} from '../src/demos/planetaryAtmospherePresets.js';

const body = {
  id: 'planet-1',
  seed: 123,
  radiusKm: 6371,
  surfaceGravityMS2: 9.81,
  estimatedTemperatureK: 288,
  atmosphericPresence: true,
  atmosphericComposition: ['nitrogen', 'argon'],
  atmosphericPressureAtm: 1,
};

test('atmospheres derive independent seeds and retain generated physical data', () => {
  const first = createPlanetaryAtmosphereDescriptor(body);
  createPlanetaryAtmosphereDescriptor({ ...body, seed: 345 });
  assert.deepEqual(createPlanetaryAtmosphereDescriptor(body), first);
  assert.equal(first.seed, deriveSeed(body.seed, 'atmosphere'));
  assert.equal(first.clouds.seed, deriveSeed(first.seed, 'clouds'));
  assert.equal(first.radiusMetres, 6_371_000);
  assert.equal(first.physical.surfacePressureAtm, 1);
  assert.deepEqual(first.physical.composition, body.atmosphericComposition);
  assert.ok(first.physical.scaleHeightMetres > 0);
  assert.ok(first.physical.thicknessMetres > first.clouds.altitudeMetres);
  assert.ok(first.clouds.coverage >= 0 && first.clouds.coverage <= 1);
  assert.ok(first.visual.anisotropy > 0 && first.visual.anisotropy < 1);
  assert.notDeepEqual(
    createPlanetaryAtmosphereDescriptor({ ...body, seed: 345 }),
    first,
  );
  assert.throws(
    () => createPlanetaryAtmosphereDescriptor({ ...body, radiusKm: 0 }),
    /valid generated/,
  );
  assert.throws(
    () =>
      createPlanetaryAtmosphereDescriptor({
        ...body,
        atmosphericComposition: ['unknown'],
      }),
    /unsupported gas/,
  );
  assert.throws(
    () =>
      createPlanetaryAtmosphereDescriptor({
        ...body,
        atmosphericPresence: false,
      }),
    /invalid/,
  );
});

test('airless bodies have no clouds and density falls with altitude', () => {
  const airless = createPlanetaryAtmosphereDescriptor({
    ...body,
    atmosphericPresence: false,
    atmosphericPressureAtm: 0,
    atmosphericComposition: [],
  });
  assert.equal(airless.present, false);
  assert.equal(airless.clouds, null);
  assert.equal(atmosphericDensityAtAltitude(airless, 0), 0);
  const atmosphere = createPlanetaryAtmosphereDescriptor(body);
  const density = atmosphere.physical.surfaceDensityKgM3;
  assert.equal(atmosphericDensityAtAltitude(atmosphere, -1), density);
  assert.ok(
    Math.abs(
      atmosphericDensityAtAltitude(
        atmosphere,
        atmosphere.physical.scaleHeightMetres,
      ) -
        density / Math.E,
    ) < 1e-12,
  );
  assert.throws(() => atmosphericDensityAtAltitude(atmosphere, NaN), /finite/);
});

test('lunar atmospheres are reproducible and not assigned to every moon', () => {
  const moon = {
    ...body,
    parentPlanetId: 'parent',
    radiusKm: 3000,
    surfaceGravityMS2: 8,
  };
  const results = Array.from({ length: 100 }, (_, seed) =>
    createPlanetaryAtmosphereDescriptor({ ...moon, seed }),
  );
  assert.ok(results.some((result) => result.present));
  assert.ok(results.some((result) => !result.present));
  for (const result of results) {
    if (!result.present) assert.equal(result.clouds, null);
    assert.deepEqual(
      createPlanetaryAtmosphereDescriptor({
        ...moon,
        seed: results.indexOf(result),
      }),
      result,
    );
  }
});

test('generated planet and moon atmospheres preserve original bodies and old saved selection', () => {
  const generator = new UniverseGenerator();
  const universe = generator.generate('atmosphere-compatibility');
  const system = universe.systems.find((candidate) => {
    const solar = generator.generateSolarSystem(universe, candidate.id);
    return solar.planets.length > 0 && solar.moons.length > 0;
  });
  assert.ok(system);
  const solar = generator.generateSolarSystem(universe, system.id);
  const planet = solar.planets[0];
  const original = new PlanetGenerator(universe.config.solarSystem).generate({
    system,
    index: 0,
    seed: planet.seed,
    orbit: planet.orbit,
    habitableZoneAu: solar.habitableZoneAu,
  });
  const { atmosphere, ...unchangedPlanet } = planet;
  // Tidal rotation is applied by the system generator, after the planet's own.
  const { rotationPeriodHours, axialTiltRad } = unchangedPlanet;
  delete unchangedPlanet.synchronousSpin;
  assert.deepEqual(unchangedPlanet, {
    ...original,
    rotationPeriodHours,
    axialTiltRad,
  });
  assert.deepEqual(atmosphere, createPlanetaryAtmosphereDescriptor(original));
  for (const moon of solar.moons) {
    assert.deepEqual(
      moon.atmosphere,
      createPlanetaryAtmosphereDescriptor(moon),
    );
    assert.equal(moon.atmosphere.seed, deriveSeed(moon.seed, 'atmosphere'));
  }
  const state = new SolarSystemState();
  assert.equal(
    state.restoreGameState(
      {
        solarSystem: {
          version: 1,
          systemId: system.id,
          selectedBodyId: planet.id,
          simulationTimeSeconds: 100,
        },
      },
      solar,
    ),
    true,
  );
  assert.equal(state.selectedBodyId, planet.id);
  assert.equal(solar.generatorVersion, '3');
});

test('dominant stellar direction uses evaluated positions and incident flux', () => {
  const orbit = (radius, phase = 0) => ({
    semiMajorAxisAu: radius,
    eccentricity: 0,
    inclinationRad: 0,
    ascendingNodeRad: 0,
    argumentOfPeriapsisRad: 0,
    meanAnomalyAtEpochRad: phase,
    periodSeconds: 100,
  });
  const planet = { id: 'planet', orbit: orbit(4) };
  const system = {
    stars: [
      { id: 'star-a', orbit: null, luminositySolar: 1 },
      { id: 'star-b', orbit: orbit(1), luminositySolar: 4 },
    ],
    planets: [planet],
    moons: [],
  };
  const initial = calculateDominantStellarIllumination(system, planet, 0);
  assert.equal(initial.starId, 'star-b');
  assert.deepEqual(initial.direction, [-1, 0, 0]);
  assert.equal(initial.distanceAu, 3);
  const later = calculateDominantStellarIllumination(system, planet, 25);
  assert.ok(Math.abs(later.direction[2] + 1) < 1e-12);
  assert.throws(
    () => calculateDominantStellarIllumination(system, { id: 'missing' }, 0),
    /Unknown celestial body/,
  );
});

test('diagnostic atmosphere presets are deterministic render-only overrides', () => {
  const generated = createPlanetaryAtmosphereDescriptor(body);
  const diagnosticBody = { ...body, atmosphere: generated };
  const before = structuredClone(diagnosticBody);
  const earth = createPlanetaryAtmospherePreset(diagnosticBody, 'earth-like');
  const earthAgain = createPlanetaryAtmospherePreset(
    diagnosticBody,
    'earth-like',
  );
  assert.deepEqual(earth, earthAgain);
  assert.equal(earth.bodyId, body.id);
  assert.equal(earth.radiusMetres, generated.radiusMetres);
  assert.ok(Math.abs(earth.physical.surfaceDensityKgM3 - 1.225) < 0.01);
  assert.ok(earth.physical.scaleHeightMetres > 7_000);
  assert.deepEqual(earth.visual.rayleigh, [1, 1, 1]);
  assert.notDeepEqual(earth.visual, generated.visual);
  assert.deepEqual(diagnosticBody, before);
  const airless = createPlanetaryAtmospherePreset(diagnosticBody, 'airless');
  assert.equal(airless.present, false);
  assert.equal(airless.physical, null);
  assert.equal(
    createPlanetaryAtmospherePreset(diagnosticBody, 'desert').visual.color,
    '#e3b17c',
  );
  const nitrogenTint = createCompositionCalibratedAtmosphereProfile(generated);
  const carbonDioxideProfile = createPlanetaryAtmosphereDescriptor({
    ...body,
    atmosphericComposition: ['carbonDioxide'],
    seed: 456,
  });
  const carbonDioxideTint =
    createCompositionCalibratedAtmosphereProfile(carbonDioxideProfile);
  assert.notEqual(nitrogenTint.visual.color, carbonDioxideTint.visual.color);
  assert.deepEqual(generated, diagnosticBody.atmosphere);
  assert.throws(
    () => createPlanetaryAtmospherePreset(diagnosticBody, 'unknown'),
    /Unknown atmosphere preset/,
  );
});
