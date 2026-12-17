import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

const EARTH_RADIUS_KM = 6_371;
const EARTH_MASS_KG = 5.9722e24;
const EARTH_SURFACE_GRAVITY = 9.80665;
const EARTH_DENSITY_KG_M3 = 5_514;
const BASE_COLORS = Object.freeze({
  rocky: ['#9b795e', '#796c62', '#b08b65', '#526d73'],
  gasGiant: ['#c18a61', '#d2ad79', '#9d6553', '#d4c09a'],
  iceGiant: ['#6babc0', '#86c1d0', '#548baf', '#a0d4d7'],
  dwarfPlanet: ['#817b76', '#a69a87', '#706c78', '#b7a99a'],
});

export class PlanetGenerator {
  constructor(config = {}) {
    this.config = config;
  }

  generate({
    system,
    index,
    seed = deriveSeed(system.seed, 'solar-system', 'planet', index),
    orbit,
    habitableZoneAu,
  }) {
    if (!system?.id || !Number.isInteger(index) || index < 0 || !orbit) {
      throw new TypeError(
        'Planet generation requires a system, index and orbit.',
      );
    }
    const random = new SeededRandom(seed);
    const metallicity = average(system.stars, 'metallicity');
    const category = random.weighted(
      Object.entries(this.config.planetCategoryWeights ?? defaultWeights()).map(
        ([value, weight]) => ({
          value,
          weight: categoryWeight(
            value,
            weight,
            orbit.semiMajorAxisAu,
            metallicity,
          ),
        }),
      ),
    );
    const ranges = {
      rocky: [0.12, 2.4],
      gasGiant: [35, 360],
      iceGiant: [8, 24],
      dwarfPlanet: [0.001, 0.12],
    };
    const [minimumMass, maximumMass] = ranges[category];
    const massEarth =
      category === 'gasGiant'
        ? random.float(minimumMass, maximumMass)
        : Math.exp(random.float(Math.log(minimumMass), Math.log(maximumMass)));
    const densityMultiplier = {
      rocky: random.float(0.82, 1.3),
      gasGiant: random.float(0.12, 0.42),
      iceGiant: random.float(0.32, 0.8),
      dwarfPlanet: random.float(0.35, 0.95),
    }[category];
    const densityKgM3 = EARTH_DENSITY_KG_M3 * densityMultiplier;
    const radiusEarth = Math.cbrt(
      (massEarth * EARTH_DENSITY_KG_M3) / densityKgM3,
    );
    const surfaceGravityEarth = massEarth / radiusEarth ** 2;
    const albedo = random.float(
      category === 'gasGiant' ? 0.25 : 0.08,
      category === 'iceGiant' ? 0.82 : 0.58,
    );
    const luminosity = Math.max(
      0.0001,
      average(system.stars, 'luminositySolar'),
    );
    const estimatedTemperatureK = Math.max(
      20,
      Math.min(
        2_500,
        278 *
          (luminosity ** 0.25 / Math.sqrt(orbit.semiMajorAxisAu)) *
          ((1 - albedo) / 0.7) ** 0.25,
      ),
    );
    const inHabitableZone =
      orbit.semiMajorAxisAu >= habitableZoneAu.innerAu &&
      orbit.semiMajorAxisAu <= habitableZoneAu.outerAu;
    const atmosphere = createAtmosphere(random, category, massEarth);
    const name = `${system.name} ${planetName(index)}`;
    return {
      id: `${system.id}:planet-${index}`,
      name,
      seed,
      classification: category,
      massEarth,
      massKg: massEarth * EARTH_MASS_KG,
      radiusEarth,
      radiusKm: radiusEarth * EARTH_RADIUS_KM,
      densityKgM3,
      surfaceGravityMS2: surfaceGravityEarth * EARTH_SURFACE_GRAVITY,
      orbitalDistanceAu: orbit.semiMajorAxisAu,
      orbitalEccentricity: orbit.eccentricity,
      orbitalInclinationRad: orbit.inclinationRad,
      orbitalPeriodDays: orbit.periodSeconds / 86_400,
      orbit,
      rotationPeriodHours:
        category === 'gasGiant' ? random.float(8, 30) : random.float(8, 1600),
      axialTiltRad: random.float(0, Math.PI),
      estimatedTemperatureK,
      atmosphericPresence: atmosphere.present,
      atmosphericComposition: atmosphere.composition,
      atmosphericPressureAtm: atmosphere.pressureAtm,
      surfaceWaterPotential:
        category === 'rocky' &&
        inHabitableZone &&
        random.boolean(0.3 + metallicityFactor(metallicity) * 0.12),
      albedo,
      baseColorPalette: random.shuffle(BASE_COLORS[category]).slice(0, 3),
      habitableZoneCandidate: inHabitableZone,
      proceduralSeeds: Object.fromEntries(
        ['terrain', 'atmosphere', 'climate', 'geology', 'flora', 'fauna'].map(
          (domain) => [domain, deriveSeed(seed, domain)],
        ),
      ),
    };
  }
}

export { EARTH_MASS_KG, EARTH_RADIUS_KM };

function createAtmosphere(random, classification, massEarth) {
  const likelihood = {
    rocky: Math.min(0.92, 0.22 + massEarth * 0.2),
    gasGiant: 1,
    iceGiant: 1,
    dwarfPlanet: 0.18,
  }[classification];
  if (!random.boolean(likelihood)) {
    return { present: false, composition: [], pressureAtm: 0 };
  }
  const composition = {
    rocky: ['nitrogen', 'carbonDioxide', 'argon', 'waterVapour'],
    gasGiant: ['hydrogen', 'helium', 'methane', 'ammonia'],
    iceGiant: ['hydrogen', 'helium', 'methane', 'waterVapour'],
    dwarfPlanet: ['nitrogen', 'methane', 'carbonMonoxide'],
  }[classification];
  return {
    present: true,
    composition: random.shuffle(composition).slice(0, 2 + random.integer(0, 1)),
    pressureAtm:
      classification === 'gasGiant'
        ? random.float(1_000, 10_000)
        : classification === 'iceGiant'
          ? random.float(500, 3_000)
          : random.float(0.0001, Math.max(0.1, massEarth * 3)),
  };
}

function categoryWeight(category, weight, distanceAu, metallicity) {
  const outerBias = Math.min(1, Math.log2(Math.max(1, distanceAu)) / 5);
  if (category === 'gasGiant')
    return weight * (0.45 + metallicityFactor(metallicity)) * (0.5 + outerBias);
  if (category === 'iceGiant') return weight * (0.65 + outerBias);
  if (category === 'rocky')
    return (
      weight * (1.25 - outerBias * 0.35 + metallicityFactor(metallicity) * 0.2)
    );
  return weight;
}

function metallicityFactor(value) {
  return Math.max(0.15, Math.min(1.8, 1 + value));
}

function average(items, property) {
  return (
    items.reduce((sum, item) => sum + (item[property] ?? 0), 0) /
    Math.max(1, items.length)
  );
}

function defaultWeights() {
  return { rocky: 0.62, gasGiant: 0.16, iceGiant: 0.16, dwarfPlanet: 0.06 };
}

function planetName(index) {
  const names = [
    'Aster',
    'Boreal',
    'Cinder',
    'Dione',
    'Eos',
    'Fjord',
    'Gaia',
    'Helix',
    'Iris',
    'Juno',
    'Kestrel',
    'Lumen',
  ];
  return (
    names[index % names.length] +
    (index >= names.length ? ` ${Math.floor(index / names.length) + 1}` : '')
  );
}
