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
  icy: [
    ['#9bb7c2', '#e0eef0'], // pale blue ice
    ['#738f9e', '#c4dce1'], // blue-grey ice
    ['#a4a8b7', '#e2e1ed'], // lavender-grey ice
  ],
  'metal-rich': [
    ['#35393f', '#737b83'], // charcoal
    ['#4b403c', '#89766a'], // dark brown
    ['#454a55', '#858d9c'], // blue-grey metal
  ],
  silicate: [
    ['#6b5144', '#b48c6b'], // warm brown
    ['#625950', '#a69a87'], // grey-brown
    ['#765044', '#b97855'], // rusty rock
  ],
  'captured-mixed': [
    ['#55445f', '#9c80a5'], // violet-grey
    ['#806022', '#d2a44e'], // ochre
    ['#394d62', '#799aab'], // cool blue-grey
  ],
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

  const availablePalettes = MOON_COMPOSITION_PALETTES[body.composition] ?? BARREN_PALETTES;
  const barrenPalette = availablePalettes[barrenRandom.integer(0, availablePalettes.length - 1)];

  return {
    seed,
    atmospheric,
    surfaceWaterPotential: Boolean(body.surfaceWaterPotential),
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
      const blend = clamp(0.45 + region * 0.55, 0, 1);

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
      (profile.surfaceWaterPotential ? 1 : 0) *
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
