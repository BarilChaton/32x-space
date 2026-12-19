import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

export const PLANETARY_ATMOSPHERE_GENERATOR_VERSION = '1';

const GAS_CONSTANT = 8.314462618;
const MOLAR_MASS = {
  nitrogen: 0.028,
  carbonDioxide: 0.044,
  argon: 0.04,
  waterVapour: 0.018,
  hydrogen: 0.002,
  helium: 0.004,
  methane: 0.016,
  ammonia: 0.017,
  carbonMonoxide: 0.028,
};

/**
 * Derives a data-only atmosphere without consuming the body's generation stream.
 * Physical values are approximate; visual coefficients are artistic parameters.
 */
export function createPlanetaryAtmosphereDescriptor(body) {
  if (
    !body ||
    typeof body.id !== 'string' ||
    body.seed === undefined ||
    !Number.isFinite(body.radiusKm) ||
    body.radiusKm <= 0 ||
    !Number.isFinite(body.surfaceGravityMS2) ||
    body.surfaceGravityMS2 <= 0 ||
    !Number.isFinite(body.estimatedTemperatureK) ||
    body.estimatedTemperatureK <= 0
  ) {
    throw new TypeError(
      'Atmosphere requires a valid generated celestial body.',
    );
  }
  const isMoon = typeof body.parentPlanetId === 'string';
  if (
    !isMoon &&
    (typeof body.atmosphericPresence !== 'boolean' ||
      !Number.isFinite(body.atmosphericPressureAtm) ||
      body.atmosphericPressureAtm < 0 ||
      !Array.isArray(body.atmosphericComposition) ||
      (body.atmosphericPresence &&
        (body.atmosphericPressureAtm <= 0 ||
          body.atmosphericComposition.length === 0)) ||
      (!body.atmosphericPresence &&
        (body.atmosphericPressureAtm !== 0 ||
          body.atmosphericComposition.length !== 0)))
  ) {
    throw new TypeError('Planet atmospheric properties are invalid.');
  }
  const seed =
    body.proceduralSeeds?.atmosphere ?? deriveSeed(body.seed, 'atmosphere');
  const random = new SeededRandom(deriveSeed(seed, 'profile', 'v1'));
  const radiusMetres = body.radiusKm * 1_000;
  const retention = Math.min(
    1,
    ((body.surfaceGravityMS2 * radiusMetres) / (9.80665 * 6_371_000)) *
      (288 / body.estimatedTemperatureK),
  );
  const present = isMoon
    ? random.boolean(Math.min(0.3, retention * 0.3))
    : body.atmosphericPresence;
  if (!present) {
    return {
      version: PLANETARY_ATMOSPHERE_GENERATOR_VERSION,
      bodyId: body.id,
      seed,
      radiusMetres,
      present: false,
      physical: null,
      visual: null,
      clouds: null,
    };
  }

  const composition = isMoon
    ? [body.estimatedTemperatureK < 130 ? 'methane' : 'nitrogen']
    : [...body.atmosphericComposition];
  if (composition.some((gas) => !MOLAR_MASS[gas])) {
    throw new RangeError('Atmosphere contains an unsupported gas.');
  }
  const molarMass =
    composition.reduce((sum, gas) => sum + MOLAR_MASS[gas], 0) /
    composition.length;
  const pressureAtm = isMoon
    ? random.float(0.0001, Math.max(0.001, retention * 0.3))
    : body.atmosphericPressureAtm;
  const temperatureK = body.estimatedTemperatureK;
  const scaleHeightMetres =
    (GAS_CONSTANT * temperatureK) / (molarMass * body.surfaceGravityMS2);
  const densityKgM3 =
    (pressureAtm * 101_325 * molarMass) / (GAS_CONSTANT * temperatureK);
  const thicknessMetres = Math.min(scaleHeightMetres * 8, radiusMetres * 0.2);
  const hue = random.float(0, 1);
  const palettes = [
    { color: '#78a9e3', rayleigh: [0.35, 0.58, 1] },
    { color: '#d59a70', rayleigh: [1, 0.57, 0.3] },
    { color: '#90c9c4', rayleigh: [0.38, 0.85, 0.75] },
    { color: '#b793ce', rayleigh: [0.7, 0.43, 1] },
    { color: '#b5c377', rayleigh: [0.7, 0.85, 0.32] },
  ];
  const palette = palettes[Math.floor(hue * palettes.length)];
  const hasClouds = random.boolean(Math.min(0.9, 0.2 + pressureAtm * 0.35));
  const cloudAltitudeMetres = thicknessMetres * random.float(0.08, 0.35);
  return {
    version: PLANETARY_ATMOSPHERE_GENERATOR_VERSION,
    bodyId: body.id,
    seed,
    radiusMetres,
    present: true,
    physical: {
      composition,
      surfacePressureAtm: pressureAtm,
      surfaceDensityKgM3: densityKgM3,
      temperatureK,
      scaleHeightMetres,
      thicknessMetres,
    },
    visual: {
      color: palette.color,
      rayleigh: palette.rayleigh,
      mie: random.float(0.04, 0.25),
      absorption: [
        random.float(0.01, 0.15),
        random.float(0.01, 0.15),
        random.float(0.01, 0.15),
      ],
      aerosolDensity: random.float(0.1, 1),
      anisotropy: random.float(0.55, 0.85),
      hazeIntensity: random.float(0.1, 0.8),
    },
    clouds: {
      seed: deriveSeed(seed, 'clouds'),
      coverage: hasClouds ? random.float(0.15, 0.8) : 0,
      altitudeMetres: cloudAltitudeMetres,
      thicknessMetres: thicknessMetres * random.float(0.02, 0.08),
      density: hasClouds ? random.float(0.3, 1) : 0,
      color: random.pick(['#ffffff', '#e9e3d4', '#d2d7e1']),
      movementRadiansPerSecond: random.float(0.000001, 0.00003),
    },
  };
}

/** Evaluates the isothermal exponential density approximation at an altitude. */
export function atmosphericDensityAtAltitude(atmosphere, altitudeMetres) {
  if (!atmosphere || !Number.isFinite(altitudeMetres)) {
    throw new TypeError('Atmosphere and finite altitude are required.');
  }
  if (!atmosphere.present) return 0;
  const { surfaceDensityKgM3, scaleHeightMetres } = atmosphere.physical ?? {};
  if (
    !Number.isFinite(surfaceDensityKgM3) ||
    surfaceDensityKgM3 < 0 ||
    !Number.isFinite(scaleHeightMetres) ||
    scaleHeightMetres <= 0
  ) {
    throw new TypeError('Atmospheric density parameters are invalid.');
  }
  return (
    surfaceDensityKgM3 *
    Math.exp(-Math.max(0, altitudeMetres) / scaleHeightMetres)
  );
}
