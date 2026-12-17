import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { calculateOrbitalPosition } from './orbitalMechanics.js';
import { createOrbitalConfiguration } from './orbitalConfiguration.js';
import { EARTH_MASS_KG, EARTH_RADIUS_KM } from './planetGenerator.js';

const GRAVITY = 9.80665;

export class MoonGenerator {
  generate({
    system,
    planet,
    index,
    seed = deriveSeed(planet.seed, 'moon', index),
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
    const semiMajorAxisPlanetRadii = random.float(5, 65);
    const semiMajorAxisAu =
      (planet.radiusKm * semiMajorAxisPlanetRadii) / 149_597_870.7;
    const parentMassSolar = planet.massKg / 1.98847e30;
    const orbit = createOrbitalConfiguration({
      random,
      semiMajorAxisAu,
      centralMassSolar: parentMassSolar,
      eccentricityMaximum: 0.12,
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

  static positionAt(moon, simulationTimeSeconds, planetPositionAu) {
    const relative = calculateOrbitalPosition(
      moon.orbit,
      simulationTimeSeconds,
    );
    return relative.map((value, axis) => value + planetPositionAu[axis]);
  }
}
