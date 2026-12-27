import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { createNoise } from '../../engine/procedural/noise.js';

const COLORS = {
  rocky: [0.29, 0.25, 0.21],
  desert: [0.58, 0.39, 0.19],
  temperate: [0.17, 0.3, 0.13],
  icy: [0.7, 0.77, 0.79],
};

const BARREN_PALETTES = [
  ['#777675', '#a39e94'], // grey rock
  ['#6b5144', '#a57a5a'], // brown rock
  ['#765044', '#b46f4d'], // rusty surface
  ['#555b62', '#89959a'], // blue-grey rock
  ['#393d43', '#6b7176'], // dark rock
  ['#a7b6ba', '#e0e6df'], // pale icy surface
];

const MOON_COMPOSITION_PALETTES = {
  icy: ['#a7b6ba', '#e0e6df'],
  'metal-rich': ['#393d43', '#777c80'],
};

function hexToRgb(hex) {
  return [1, 3, 5].map(
    (index) => parseInt(hex.slice(index, index + 2), 16) / 255,
  );
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const smooth = (min, max, value) => {
  const t = clamp((value - min) / (max - min), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Derives climate parameters independently of terrain and other generation streams. */
export function createPlanetaryClimateDescriptor(body) {
  if (!body || body.seed === undefined) {
    throw new TypeError('Climate requires a seeded celestial body.');
  }
  const seed =
    body.proceduralSeeds?.climate ?? deriveSeed(body.seed, 'climate');
  const random = new SeededRandom(deriveSeed(seed, 'profile', 'v1'));
  const atmospheric =
    body.atmosphere?.present ?? body.atmosphericPresence ?? false;
  const pressure =
    body.atmosphere?.physical?.surfacePressureAtm ??
    body.atmosphericPressureAtm ??
    0;

  const barrenRandom = new SeededRandom(
    deriveSeed(seed, 'barren-palette'),
  );

  const barrenPalette =
    MOON_COMPOSITION_PALETTES[body.composition] ??
    BARREN_PALETTES[
    barrenRandom.integer(0, BARREN_PALETTES.length - 1)
    ];
  return {
    seed,
    atmospheric,
    temperatureSeed: deriveSeed(seed, 'temperature'),
    moistureSeed: deriveSeed(seed, 'moisture'),
    meanTemperatureK:
      (body.estimatedTemperatureK ?? 260) +
      (atmospheric ? Math.min(25, Math.max(0, pressure) * 12) : 0) +
      random.float(-5, 5),
    moistureBaseline: body.surfaceWaterPotential
      ? random.float(0.48, 0.7)
      : random.float(0.18, 0.48),
    regionalFrequency: random.float(2.5, 5),
    barrenColor: hexToRgb(barrenPalette[0]),
    barrenSecondaryColor: hexToRgb(barrenPalette[1]),
    barrenRegionSeed: deriveSeed(seed, 'barren-regions'),
  };
}

/**
 * Returns a continuous, planet-relative climate sampler. Temperature is in K
 * and moisture is a dimensionless relative index in [0, 1].
 */
export function createPlanetaryClimateSampler(profile) {
  const temperatureNoise = createNoise(profile.temperatureSeed).value3D;
  const moistureNoise = createNoise(profile.moistureSeed).value3D;
  const barrenNoise = createNoise(profile.barrenRegionSeed).value3D;
  return (direction, elevationMetres) => {
    const length = Math.hypot(...direction);
    if (
      !Number.isFinite(length) ||
      length === 0 ||
      !Number.isFinite(elevationMetres)
    ) {
      throw new TypeError(
        'Climate sampling requires a direction and finite elevation.',
      );
    }
    const [x, y, z] = direction.map((value) => value / length);
    const frequency = profile.regionalFrequency;
    const latitude = Math.abs(y);
    const temperatureK = Math.max(
      0,
      profile.meanTemperatureK +
      18 -
      58 * latitude ** 1.5 -
      clamp(elevationMetres, -5000, 12000) * 0.0065 +
      temperatureNoise(x * frequency, y * frequency, z * frequency) * 14,
    );
    const moisture = profile.atmospheric
      ? clamp(
        profile.moistureBaseline +
        moistureNoise(x * frequency, y * frequency, z * frequency) * 0.35 -
        latitude * 0.12 -
        Math.max(0, elevationMetres) * 0.000008,
        0,
        1,
      )
      : 0;

    if (!profile.atmospheric) {
      const region = barrenNoise(
        x * frequency,
        y * frequency,
        z * frequency,
      );

      // Keep the patches subtle and continuous across the planet.
      const blend = clamp(0.35 + region * 0.35, 0, 0.7);

      const color = profile.barrenColor.map(
        (base, index) =>
          base * (1 - blend) +
          profile.barrenSecondaryColor[index] * blend,
      );

      return {
        biome: 'barren',
        temperatureK,
        moisture,
        color,
      };
    }

    const ice = 1 - smooth(263, 277, temperatureK);
    const vegetation =
      smooth(0.25, 0.5, moisture) *
      smooth(268, 285, temperatureK) *
      (1 - smooth(310, 335, temperatureK));
    const desert =
      (1 - smooth(0.18, 0.38, moisture)) * smooth(275, 295, temperatureK);
    const temperateWeight = (1 - ice) * vegetation;
    const desertWeight = (1 - ice) * (1 - vegetation) * desert;
    const rockyWeight = (1 - ice) * (1 - vegetation) * (1 - desert);
    let biome = 'icy';
    let strongest = ice;
    for (const [name, weight] of [
      ['temperate', temperateWeight],
      ['desert', desertWeight],
      ['rocky', rockyWeight],
    ]) {
      if (weight > strongest) {
        biome = name;
        strongest = weight;
      }
    }
    const color = [0, 1, 2].map(
      (axis) =>
        ice * COLORS.icy[axis] +
        temperateWeight * COLORS.temperate[axis] +
        desertWeight * COLORS.desert[axis] +
        rockyWeight * COLORS.rocky[axis],
    );
    return { biome, temperatureK, moisture, color };
  };
}

/** Colors the worker-generated mesh without modifying its positions or normals. */
export function colorPlanetaryTerrainChunk(
  result,
  radiusMetres,
  sampleClimate,
) {
  const { positions, localOrigin, colors, surfaceVertexCount } = result;
  for (let offset = 0; offset < surfaceVertexCount * 3; offset += 3) {
    const direction = [
      positions[offset] + localOrigin[0],
      positions[offset + 1] + localOrigin[1],
      positions[offset + 2] + localOrigin[2],
    ];
    const elevation = Math.hypot(...direction) - radiusMetres;
    colors.set(sampleClimate(direction, elevation).color, offset);
  }
  const resolution = Math.sqrt(surfaceVertexCount) - 1;
  const edges = [
    (index) => index,
    (index) => resolution * (resolution + 1) + index,
    (index) => index * (resolution + 1),
    (index) => index * (resolution + 1) + resolution,
  ];
  for (
    let index = surfaceVertexCount;
    index < positions.length / 3;
    index += 1
  ) {
    const edgeIndex = index - surfaceVertexCount;
    const source = edges[Math.floor(edgeIndex / (resolution + 1))](
      edgeIndex % (resolution + 1),
    );
    colors.set(colors.subarray(source * 3, source * 3 + 3), index * 3);
  }
}
