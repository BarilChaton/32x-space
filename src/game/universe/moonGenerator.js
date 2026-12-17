import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { calculateOrbitalPosition } from './orbitalMechanics.js';
import { createOrbitalConfiguration } from './orbitalConfiguration.js';
import { EARTH_MASS_KG, EARTH_RADIUS_KM } from './planetGenerator.js';

const GRAVITY = 9.80665;
const SOLAR_MASS_KG = 1.98847e30;
const METRES_PER_AU = 149_597_870_700;
const MAX_MOON_ECCENTRICITY = 0.12;
const MAX_STABLE_HILL_FRACTION = 0.4;
const MIN_ORBITAL_GAP_PLANET_RADII = 0.1;

export class MoonGenerator {
  generate({
    system,
    planet,
    index,
    seed = deriveSeed(planet.seed, 'moon', index),
    previousMoon = null,
    centralMassSolar = sum(system?.stars ?? [], 'massSolar'),
  }) {
    if (!system?.id || !planet?.id || !Number.isInteger(index) || index < 0) {
      throw new TypeError(
        'Moon generation requires a system, planet and index.',
      );
    }
    const random = new SeededRandom(seed);
    const radiusPlanet = random.float(
      planet.classification === 'gasGiant' ? 0.04 : 0.08,
      planet.classification === 'gasGiant' ? 0.28 : 0.45,
    );
    const radiusKm = Math.max(120, planet.radiusKm * radiusPlanet);
    const densityKgM3 = random.float(1_300, 5_500);
    const massKg = (4 / 3) * Math.PI * (radiusKm * 1000) ** 3 * densityKgM3;
    const radiusEarth = radiusKm / EARTH_RADIUS_KM;
    const massEarth = massKg / EARTH_MASS_KG;
    const radiusPlanetRadii = radiusKm / planet.radiusKm;
    const stableOrbit = this.createStableOrbit({
      random,
      planet,
      radiusPlanetRadii,
      previousMoon,
      centralMassSolar,
    });
    if (!stableOrbit) return null;
    const { semiMajorAxisPlanetRadii, semiMajorAxisAu } = stableOrbit;
    const parentMassSolar = planet.massKg / SOLAR_MASS_KG;
    const orbit = createOrbitalConfiguration({
      random,
      semiMajorAxisAu,
      centralMassSolar: parentMassSolar,
      eccentricityMaximum: MAX_MOON_ECCENTRICITY,
      inclinationMaximumRad: 0.25,
    });
    const composition = random.weighted([
      { value: 'silicate', weight: 0.48 },
      { value: 'icy', weight: 0.32 },
      { value: 'metal-rich', weight: 0.12 },
      { value: 'captured-mixed', weight: 0.08 },
    ]);
    return {
      id: `${planet.id}:moon-${index}`,
      name: `${planet.name} ${String.fromCharCode(97 + (index % 26))}`,
      seed,
      parentPlanetId: planet.id,
      radiusKm,
      radiusEarth,
      massKg,
      massEarth,
      densityKgM3,
      surfaceGravityMS2: (GRAVITY * massEarth) / radiusEarth ** 2,
      semiMajorAxisPlanetRadii,
      orbit,
      orbitalPeriodDays: orbit.periodSeconds / 86_400,
      composition,
      estimatedTemperatureK: Math.max(
        20,
        planet.estimatedTemperatureK * random.float(0.72, 1.04),
      ),
      proceduralSeeds: {
        terrain: deriveSeed(seed, 'terrain'),
        geology: deriveSeed(seed, 'geology'),
      },
    };
  }

  createStableOrbit({
    random,
    planet,
    radiusPlanetRadii,
    previousMoon,
    centralMassSolar,
  }) {
    if (
      !Number.isFinite(centralMassSolar) ||
      centralMassSolar <= 0 ||
      !planet.orbit
    ) {
      return null;
    }
    const hillRadiusPlanetRadii =
      (planet.orbit.semiMajorAxisAu *
        (1 - planet.orbit.eccentricity) *
        METRES_PER_AU *
        Math.cbrt(planet.massKg / (3 * centralMassSolar * SOLAR_MASS_KG))) /
      (planet.radiusKm * 1_000);
    const maximumSemiMajorAxisPlanetRadii = Math.min(
      65,
      (hillRadiusPlanetRadii * MAX_STABLE_HILL_FRACTION - radiusPlanetRadii) /
        (1 + MAX_MOON_ECCENTRICITY),
    );
    const previousOuterRadius = previousMoon
      ? previousMoon.semiMajorAxisPlanetRadii *
          (1 + previousMoon.orbit.eccentricity) +
        previousMoon.radiusKm / planet.radiusKm
      : 0;
    const minimumSemiMajorAxisPlanetRadii = previousMoon
      ? Math.max(
          5,
          (previousOuterRadius +
            radiusPlanetRadii +
            MIN_ORBITAL_GAP_PLANET_RADII) /
            (1 - MAX_MOON_ECCENTRICITY),
        )
      : 5;
    if (maximumSemiMajorAxisPlanetRadii < minimumSemiMajorAxisPlanetRadii) {
      return null;
    }
    const upperOrbit = Math.min(
      maximumSemiMajorAxisPlanetRadii,
      minimumSemiMajorAxisPlanetRadii * 1.35,
    );
    const semiMajorAxisPlanetRadii = random.float(
      minimumSemiMajorAxisPlanetRadii,
      upperOrbit,
    );
    return {
      semiMajorAxisPlanetRadii,
      semiMajorAxisAu:
        (planet.radiusKm * semiMajorAxisPlanetRadii * 1_000) / METRES_PER_AU,
    };
  }

  static positionAt(moon, simulationTimeSeconds, planetPositionAu) {
    const relative = calculateOrbitalPosition(
      moon.orbit,
      simulationTimeSeconds,
    );
    return relative.map((value, axis) => value + planetPositionAu[axis]);
  }
}

function sum(items, property) {
  return items.reduce((total, item) => total + (item[property] ?? 0), 0);
}
