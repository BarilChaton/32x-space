import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { AsteroidBeltGenerator } from './asteroidBeltGenerator.js';
import { generateBodyRotation } from './bodyRotation.js';
import { MoonGenerator } from './moonGenerator.js';
import { PlanetGenerator } from './planetGenerator.js';
import { PlanetaryRingGenerator } from './planetaryRingGenerator.js';
import { createOrbitalConfiguration } from './orbitalConfiguration.js';
import { createPlanetaryAtmosphereDescriptor } from '../planets/planetaryAtmosphere.js';

/** Version 3 added tidal rotation; versions 1 and 2 keep their recorded spin. */
export const SOLAR_SYSTEM_GENERATOR_VERSION = '3';

export function validateSolarSystemVersion(version) {
  if (!['1', '2', SOLAR_SYSTEM_GENERATOR_VERSION].includes(version)) {
    throw new RangeError(`Unsupported solar-system version: ${version}`);
  }
  return version;
}

const SOLAR_MASS_KG = 1.98847e30;

export class PlanetarySystemGenerator {
  constructor(config = {}) {
    this.config = config.solarSystem ?? config;
    this.planetGenerator = new PlanetGenerator(this.config);
    this.moonGenerator = new MoonGenerator();
    this.ringGenerator = new PlanetaryRingGenerator();
    this.beltGenerator = new AsteroidBeltGenerator();
  }

  /** Generates a JSON-compatible stellar neighborhood without runtime objects. */
  generate(system, { version = SOLAR_SYSTEM_GENERATOR_VERSION } = {}) {
    validateSolarSystemVersion(version);
    if (
      !system?.id ||
      system.seed === undefined ||
      !Array.isArray(system.stars) ||
      system.stars.length < 1 ||
      system.stars.length > 3
    ) {
      throw new TypeError(
        'Solar-system generation requires a generated star system.',
      );
    }
    const seed = deriveSeed(system.seed, 'solar-system');
    const random = new SeededRandom(seed);
    const count = this.selectPlanetCount(random);
    const centralMassSolar = sum(system.stars, 'massSolar');
    const luminositySolar = sum(system.stars, 'luminositySolar');
    const ageByr = average(system.stars, 'ageByr');
    const metallicity = average(system.stars, 'metallicity');
    const habitableZoneAu = {
      innerAu: Math.sqrt(Math.max(0.0001, luminositySolar) / 1.1),
      outerAu: Math.sqrt(Math.max(0.0001, luminositySolar) / 0.53),
    };
    const architecture = this.createStellarArchitecture(system, random);
    const innerLimitAu =
      system.stars.length === 1 ? 0.12 : architecture.outerSeparationAu * 3.5;
    const planets = [];
    const moons = [];
    const rings = [];
    let orbitalDistanceAu = Math.max(0.12, innerLimitAu);

    for (let index = 0; index < count; index += 1) {
      const bodySeed = deriveSeed(seed, 'planet', index);
      orbitalDistanceAu *= random.float(1.48, 1.9);
      const orbit = createOrbitalConfiguration({
        random: new SeededRandom(deriveSeed(bodySeed, 'orbit')),
        semiMajorAxisAu: orbitalDistanceAu,
        centralMassSolar,
      });
      const planet = this.planetGenerator.generate({
        system,
        index,
        seed: bodySeed,
        orbit,
        habitableZoneAu,
      });
      planet.atmosphere = createPlanetaryAtmosphereDescriptor(planet);
      planets.push(planet);

      const moonCount = this.selectMoonCount(
        planet,
        new SeededRandom(deriveSeed(bodySeed, 'moon-count')),
      );
      let previousMoon = null;
      for (let moonIndex = 0; moonIndex < moonCount; moonIndex += 1) {
        const moon = this.moonGenerator.generate({
          system,
          planet,
          index: moonIndex,
          seed: deriveSeed(bodySeed, 'moon', moonIndex),
          previousMoon,
          centralMassSolar,
        });
        if (!moon) break;
        moon.atmosphere = createPlanetaryAtmosphereDescriptor(moon);
        moons.push(moon);
        previousMoon = moon;
      }

      const ring = this.ringGenerator.generate({
        planet,
        seed: deriveSeed(bodySeed, 'rings', 0),
      });
      if (ring) rings.push(ring);
    }

    if (version === SOLAR_SYSTEM_GENERATOR_VERSION) {
      // Circumbinary tides are not modelled, so those planets never lock.
      const starMassKg =
        system.stars.length === 1 ? centralMassSolar * SOLAR_MASS_KG : null;
      for (const moon of moons) {
        const parent = planets.find(
          (planet) => planet.id === moon.parentPlanetId,
        );
        Object.assign(
          moon,
          generateBodyRotation({
            body: moon,
            parentMassKg: parent.massKg,
            ageByr,
          }),
        );
      }
      for (const planet of planets) {
        Object.assign(
          planet,
          generateBodyRotation({
            body: planet,
            parentMassKg: starMassKg,
            ageByr,
          }),
        );
      }
    }

    const asteroidBelts = this.generateBelts({
      system,
      seed,
      random,
      planets,
      luminositySolar,
    });
    return {
      id: `${system.id}:solar-system`,
      systemId: system.id,
      seed,
      generatorVersion: version,
      coordinates: {
        frame: 'stellar',
        unit: 'astronomicalUnits',
        originSystemId: system.id,
        positionAu: [0, 0, 0],
      },
      stars: system.stars.map((star) => ({
        ...star,
        orbit: architecture.starOrbits[star.id] ?? null,
      })),
      stellarArchitecture: architecture,
      planets,
      moons,
      rings,
      asteroidBelts,
      habitableZoneAu,
      aggregate: {
        stellarAgeByr: ageByr,
        stellarMetallicity: metallicity,
        totalLuminositySolar: luminositySolar,
        totalMassSolar: centralMassSolar,
      },
    };
  }

  selectPlanetCount(random) {
    const minimum = this.config.minimumPlanetCount ?? 0;
    const maximum = this.config.maximumPlanetCount ?? 12;
    const weights = this.config.planetCountWeights ?? defaultCountWeights();
    const count = random.weighted(
      weights
        .slice(minimum, maximum + 1)
        .map((weight, offset) => ({ value: minimum + offset, weight })),
    );
    return count;
  }

  selectMoonCount(planet, random) {
    const ranges = {
      rocky: [0, 2],
      gasGiant: [2, 8],
      iceGiant: [1, 5],
      dwarfPlanet: [0, 1],
    };
    const [minimum, maximum] = ranges[planet.classification];
    if (planet.classification === 'rocky' && !random.boolean(0.55)) return 0;
    if (planet.classification === 'dwarfPlanet' && !random.boolean(0.12))
      return 0;
    return random.integer(minimum, maximum);
  }

  createStellarArchitecture(system, random) {
    const starOrbits = {};
    if (system.stars.length === 1) {
      starOrbits[system.stars[0].id] = null;
      return { type: 'single', outerSeparationAu: 0, starOrbits };
    }
    const outerSeparationAu = random.float(
      system.stars.length === 2 ? 0.04 : 2,
      system.stars.length === 2 ? 12 : 40,
    );
    const totalMass = sum(system.stars, 'massSolar');
    const periodSeconds =
      365.256363004 * 86_400 * Math.sqrt(outerSeparationAu ** 3 / totalMass);
    const phase = random.float(0, Math.PI * 2);
    if (system.stars.length === 2) {
      const [left, right] = system.stars;
      const combinedMass = left.massSolar + right.massSolar;
      starOrbits[left.id] = circularOrbit(
        outerSeparationAu * (right.massSolar / combinedMass),
        periodSeconds,
        phase,
      );
      starOrbits[right.id] = circularOrbit(
        outerSeparationAu * (left.massSolar / combinedMass),
        periodSeconds,
        phase + Math.PI,
      );
      return { type: 'binary', outerSeparationAu, starOrbits };
    }
    const innerSeparationAu = random.float(
      0.04,
      Math.min(2, outerSeparationAu / 5),
    );
    const innerMass = system.stars[0].massSolar + system.stars[1].massSolar;
    const innerPeriod =
      365.256363004 * 86_400 * Math.sqrt(innerSeparationAu ** 3 / innerMass);
    starOrbits[system.stars[0].id] = circularOrbit(
      innerSeparationAu / 2,
      innerPeriod,
      phase,
    );
    starOrbits[system.stars[1].id] = circularOrbit(
      innerSeparationAu / 2,
      innerPeriod,
      phase + Math.PI,
    );
    starOrbits[system.stars[2].id] = circularOrbit(
      outerSeparationAu,
      periodSeconds,
      random.float(0, Math.PI * 2),
    );
    return {
      type: 'trinary-hierarchical-approximation',
      innerSeparationAu,
      outerSeparationAu,
      starOrbits,
    };
  }

  generateBelts({ system, seed, random, planets, luminositySolar }) {
    if (planets.length < 2 || !random.boolean(0.52)) return [];
    const gapIndex = random.integer(0, planets.length - 2);
    const inner = planets[gapIndex].orbitalDistanceAu;
    const outer = planets[gapIndex + 1].orbitalDistanceAu;
    const beltCenter = Math.sqrt(inner * outer);
    const halfWidth = Math.min((outer - inner) * 0.22, beltCenter * 0.18);
    if (halfWidth <= 0) return [];
    return [
      this.beltGenerator.generate({
        system,
        index: 0,
        seed: deriveSeed(seed, 'asteroid-belt', 0),
        innerRadiusAu: Math.max(0.01, beltCenter - halfWidth),
        outerRadiusAu:
          (beltCenter + halfWidth) *
          (1 + Math.min(ageByrFactor(system), 0.08)) *
          (luminositySolar > 10 ? 1.1 : 1),
      }),
    ];
  }
}

function circularOrbit(semiMajorAxisAu, periodSeconds, meanAnomalyAtEpochRad) {
  return {
    semiMajorAxisAu,
    eccentricity: 0,
    inclinationRad: 0,
    ascendingNodeRad: 0,
    argumentOfPeriapsisRad: 0,
    meanAnomalyAtEpochRad,
    periodSeconds,
  };
}

function defaultCountWeights() {
  return [
    0.03, 0.08, 0.12, 0.14, 0.15, 0.14, 0.12, 0.09, 0.06, 0.035, 0.02, 0.01,
    0.005,
  ];
}

function sum(items, property) {
  return items.reduce((total, item) => total + (item[property] ?? 0), 0);
}

function average(items, property) {
  return sum(items, property) / Math.max(1, items.length);
}

function ageByrFactor(system) {
  return average(system.stars, 'ageByr') / 13.8;
}
