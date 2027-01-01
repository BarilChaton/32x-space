import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { createTerrainChunkId } from '../../engine/procedural/cubeSphere.js';
import {
  createSphericalHeightSampler,
  sampleSphericalSurface,
} from '../../engine/procedural/sphericalTerrain.js';

export const PLANETARY_TERRAIN_GENERATOR_VERSION = '5';
export const PREVIOUS_PLANETARY_TERRAIN_GENERATOR_VERSION = '4';
export const LANDMARK_PLANETARY_TERRAIN_GENERATOR_VERSION = '3';
export const LEGACY_PLANETARY_TERRAIN_GENERATOR_VERSION = '2';

/** Conservative bound on the magnitude of generated terrain relief. */
export function terrainReliefBound(descriptor) {
  const { profile } = descriptor;
  const regional =
    profile.regionalAmplitudeMetres * (1 + 0.48 + 0.48 ** 2 + 0.48 ** 3);
  const mountains =
    profile.mountainAmplitudeMetres * (1 + 0.52 + 0.52 ** 2 + 0.52 ** 3);
  const local = profile.localAmplitudeMetres * 1.6;
  const crater = profile.craters.reduce((total, { depth }) => total + depth, 0);
  const surface = profile.surfaceBands.reduce(
    (total, { amplitudeMetres }) => total + amplitudeMetres,
    0,
  );
  const landforms = profile.landforms
    ? profile.landforms.hillAmplitudeMetres +
    profile.landforms.mountainAmplitudeMetres +
    profile.landforms.canyonDepthMetres * 1.2
    : 0;
  const erosion = profile.erosion
    ? profile.erosion.ridgeAmplitudeMetres +
      profile.erosion.gullyDepthMetres +
      profile.erosion.groundAmplitudeMetres
    : 0;
  return (
    profile.continentalAmplitudeMetres +
    regional +
    mountains +
    local +
    crater +
    surface +
    landforms +
    erosion
  );
}

/** Rejects terrain versions that cannot be regenerated faithfully. */
export function validatePlanetaryTerrainVersion(version) {
  if (
    version !== PLANETARY_TERRAIN_GENERATOR_VERSION &&
    version !== PREVIOUS_PLANETARY_TERRAIN_GENERATOR_VERSION &&
    version !== LANDMARK_PLANETARY_TERRAIN_GENERATOR_VERSION &&
    version !== LEGACY_PLANETARY_TERRAIN_GENERATOR_VERSION
  ) {
    throw new RangeError(`Unsupported planetary terrain version: ${version}`);
  }

  return version;
}

/** Returns whether a generated celestial descriptor has a solid surface. */
export function supportsSolidTerrain(body) {
  return Boolean(
    body &&
    body.classification !== 'gasGiant' &&
    body.classification !== 'iceGiant' &&
    Number.isFinite(body.radiusKm) &&
    body.radiusKm > 0,
  );
}

/**
 * Derives stable terrain data from a generated planet or moon descriptor.
 * The returned descriptor contains no mesh, renderer, or runtime entity state.
 */
export function createPlanetTerrainDescriptor(
  body,
  { isMoon = false, version = PLANETARY_TERRAIN_GENERATOR_VERSION } = {},
) {
  validatePlanetaryTerrainVersion(version);
  if (!supportsSolidTerrain(body)) {
    throw new RangeError(
      'Gas giants, ice giants, and invalid bodies have no solid terrain.',
    );
  }
  const radiusMetres = body.radiusKm * 1_000;
  const terrainSeed =
    body.proceduralSeeds?.terrain ?? deriveSeed(body.seed, 'terrain');
  const profileSeed = deriveSeed(terrainSeed, 'spherical-terrain', 'v1');
  const random = new SeededRandom(profileSeed);
  const amplitudeScale =
    body.classification === 'dwarfPlanet' || isMoon
      ? random.float(0.0015, 0.008)
      : random.float(0.002, 0.014);
  const colors = Array.isArray(body.baseColorPalette)
    ? body.baseColorPalette.slice(0, 3)
    : isMoon
      ? ['#6b6d70', '#9b8f82', '#c2b9ad']
      : ['#526d73', '#9b795e', '#d2ad79'];
  while (colors.length < 3) colors.push(colors[colors.length - 1] ?? '#808080');
  const craterCount = isMoon ? random.integer(18, 42) : random.integer(8, 24);
  const craterRandom = new SeededRandom(deriveSeed(profileSeed, 'craters'));
  const craters = Array.from({ length: craterCount }, () => ({
    direction: craterRandom.sphereSurface(1),
    radius: craterRandom.float(0.008, isMoon ? 0.09 : 0.055),
    depth: radiusMetres * amplitudeScale * craterRandom.float(0.08, 0.48),
  }));
  const profile = {
    version,
    seeds: {
      continents: deriveSeed(profileSeed, 'continents'),
      regions: deriveSeed(profileSeed, 'regions'),
      mountains: deriveSeed(profileSeed, 'mountains'),
      detail: deriveSeed(profileSeed, 'detail'),
    },
    continentFrequency: random.float(0.7, 1.8),
    regionalFrequency: random.float(3.2, 7.5),
    mountainFrequency: random.float(7, 18),
    localFrequency: random.float(22, 48),
    continentalAmplitudeMetres: radiusMetres * amplitudeScale,
    regionalAmplitudeMetres:
      radiusMetres * amplitudeScale * random.float(0.12, 0.48),
    mountainAmplitudeMetres:
      radiusMetres * amplitudeScale * random.float(0.08, 0.36),
    localAmplitudeMetres:
      radiusMetres * amplitudeScale * random.float(0.015, 0.075),
    warpStrength: random.float(0.08, 0.42),
    normalSampleStepMetres: 0.25,
    surfaceBands: [
      { wavelengthMetres: 8_000, amplitudeMetres: 150 },
      { wavelengthMetres: 1_000, amplitudeMetres: 65 },
      { wavelengthMetres: 160, amplitudeMetres: 18 },
      { wavelengthMetres: 32, amplitudeMetres: 8 },
      { wavelengthMetres: 8, amplitudeMetres: 2 },
    ].map((band, index) => ({
      ...band,
      frequency: radiusMetres / band.wavelengthMetres,
      seed: deriveSeed(profileSeed, 'surface-band', index),
    })),
    craters,
    colors,
  };
  if (version !== LEGACY_PLANETARY_TERRAIN_GENERATOR_VERSION) {
    const landformSeed = deriveSeed(terrainSeed, 'landforms', 'v3');
    const landformRandom = new SeededRandom(landformSeed);
    const relief = Math.min(radiusMetres * amplitudeScale, 8_000);
    profile.landforms = {
      regionSeed: deriveSeed(landformSeed, 'regions'),
      hillSeed: deriveSeed(landformSeed, 'hills'),
      mountainSeed: deriveSeed(landformSeed, 'mountains'),
      canyonSeed: deriveSeed(landformSeed, 'canyons'),
      regionFrequency: radiusMetres / landformRandom.float(45_000, 90_000),
      hillFrequency: radiusMetres / landformRandom.float(7_000, 15_000),
      mountainFrequency: radiusMetres / landformRandom.float(12_000, 25_000),
      canyonFrequency: radiusMetres / landformRandom.float(14_000, 30_000),
      hillAmplitudeMetres: relief * landformRandom.float(0.025, 0.06),
      mountainAmplitudeMetres: relief * landformRandom.float(0.18, 0.38),
      canyonDepthMetres: relief * landformRandom.float(0.1, 0.22),
      canyonWidth: landformRandom.float(0.025, 0.045),
      sharpness: landformRandom.float(0.25, 0.75),
    };

    if (version !== LANDMARK_PLANETARY_TERRAIN_GENERATOR_VERSION) {
      // Choose a consistent landscape style from the planet's terrain seed.
      const styles = [
        {
          name: 'rolling',
          hills: 2.2,
          mountains: 0.35,
          canyons: 0.2,
          sharpness: 0.15,
        },
        {
          name: 'alpine',
          hills: 0.5,
          mountains: 2.0,
          canyons: 0.45,
          sharpness: 0.9,
        },
        {
          name: 'canyon',
          hills: 0.55,
          mountains: 0.55,
          canyons: 2.0,
          sharpness: 0.5,
        },
        {
          name: 'mixed',
          hills: 1.0,
          mountains: 1.0,
          canyons: 1.0,
          sharpness: 0.5,
        },
      ];

      const styleRandom = new SeededRandom(
        deriveSeed(terrainSeed, 'terrain-style'),
      );

      const style = styles[styleRandom.integer(0, styles.length - 1)];

      profile.landforms.hillAmplitudeMetres *= style.hills;
      profile.landforms.mountainAmplitudeMetres *= style.mountains;
      profile.landforms.canyonDepthMetres *= style.name === 'canyon' ? style.canyons : 0;;
      profile.landforms.sharpness = style.sharpness;
      profile.landforms.style = style.name;
    }
    if (version === PLANETARY_TERRAIN_GENERATOR_VERSION) {
      const erosionSeed = deriveSeed(terrainSeed, 'erosion-detail-v5');
      const erosionRandom = new SeededRandom(erosionSeed);
      profile.erosion = {
        ridgeSeed: deriveSeed(erosionSeed, 'ridges'),
        groundSeed: deriveSeed(erosionSeed, 'ground'),
        ridgeFrequency: radiusMetres / erosionRandom.float(140, 220),
        groundFrequency: radiusMetres / erosionRandom.float(24, 40),
        ridgeAmplitudeMetres: erosionRandom.float(9, 14),
        gullyDepthMetres: erosionRandom.float(2, 4),
        groundAmplitudeMetres: erosionRandom.float(1, 2),
      };
    }
  }
  return {
    version,
    planetId: body.id,
    planetName: body.name ?? body.id,
    seed: terrainSeed,
    profile,
    radiusMetres,
    surfaceGravityMS2: body.surfaceGravityMS2 ?? 0,
    classification: body.classification ?? 'solid-surface-moon',
  };
}

/** Returns the shared deterministic height sampler for a terrain descriptor. */
export function createPlanetaryHeightSampler(descriptor) {
  validateDescriptor(descriptor);
  return createSphericalHeightSampler(descriptor.profile);
}

const typicalElevations = new WeakMap();
const highestElevations = new WeakMap();
const ELEVATION_SAMPLES = 512;
const PEAK_SAMPLES = 2048;
const PEAK_CANDIDATES = 24;
const PEAK_REFINEMENT_RADIANS = 0.001;
const GOLDEN_ANGLE_RADIANS = Math.PI * (3 - Math.sqrt(5));

/** Evenly spread directions on a Fibonacci sphere. */
function sphereDirections(count) {
  return Array.from({ length: count }, (_, index) => {
    const y = 1 - (2 * index + 1) / count;
    const ring = Math.sqrt(1 - y * y);
    const angle = index * GOLDEN_ANGLE_RADIANS;
    return [ring * Math.cos(angle), y, ring * Math.sin(angle)];
  });
}

/**
 * Median terrain height in metres above the body radius, never negative.
 * Visual effects use it as the ground reference; it does not alter terrain.
 */
export function typicalTerrainElevation(descriptor) {
  let elevation = typicalElevations.get(descriptor);
  if (elevation !== undefined) return elevation;
  const sample = createPlanetaryHeightSampler(descriptor);
  const heights = sphereDirections(ELEVATION_SAMPLES).map(sample);
  heights.sort((first, second) => first - second);
  elevation = Math.max(0, heights[ELEVATION_SAMPLES >> 1]);
  typicalElevations.set(descriptor, elevation);
  return elevation;
}

/**
 * Estimated highest terrain in metres above the body radius, never negative.
 * A coarse global search is refined uphill from its best points. Unlike
 * `terrainReliefBound` it is close to the real peak but not a strict bound.
 */
export function highestTerrainElevation(descriptor) {
  let highest = highestElevations.get(descriptor);
  if (highest !== undefined) return highest;
  const sample = createPlanetaryHeightSampler(descriptor);
  const candidates = sphereDirections(PEAK_SAMPLES)
    .map((direction) => ({ direction, height: sample(direction) }))
    .sort((first, second) => second.height - first.height)
    .slice(0, PEAK_CANDIDATES);
  highest = 0;
  for (let { direction, height } of candidates) {
    let step = Math.sqrt((4 * Math.PI) / PEAK_SAMPLES);
    while (step > PEAK_REFINEMENT_RADIANS) {
      let improved = false;
      for (let axis = 0; axis < 3; axis += 1) {
        for (const offset of [-step, step]) {
          const next = direction.slice();
          next[axis] += offset;
          const length = Math.hypot(...next);
          const unit = next.map((value) => value / length);
          const nextHeight = sample(unit);
          if (nextHeight > height) {
            direction = unit;
            height = nextHeight;
            improved = true;
          }
        }
      }
      if (!improved) step /= 2;
    }
    highest = Math.max(highest, height);
  }
  highestElevations.set(descriptor, highest);
  return highest;
}

/** Samples height, surface pose, normal, slope and stable face coordinates. */
export function samplePlanetarySurface(descriptor, planetRelativeDirection) {
  validateDescriptor(descriptor);
  return sampleSphericalSurface(
    descriptor.profile,
    descriptor.radiusMetres,
    planetRelativeDirection,
  );
}

/** Creates the stable planet/face/level/x/y key used by streaming and saves. */
export function planetaryTerrainChunkId(planetId, face, level, x, y) {
  return createTerrainChunkId(planetId, face, level, x, y);
}

function validateDescriptor(descriptor) {
  if (
    !descriptor ||
    typeof descriptor.planetId !== 'string' ||
    !Number.isFinite(descriptor.radiusMetres) ||
    descriptor.radiusMetres <= 0 ||
    (descriptor.version !== PLANETARY_TERRAIN_GENERATOR_VERSION &&
      descriptor.version !== PREVIOUS_PLANETARY_TERRAIN_GENERATOR_VERSION &&
      descriptor.version !== LANDMARK_PLANETARY_TERRAIN_GENERATOR_VERSION &&
      descriptor.version !== LEGACY_PLANETARY_TERRAIN_GENERATOR_VERSION) ||
    descriptor.profile?.version !== descriptor.version
  ) {
    throw new TypeError('Invalid or unsupported planetary terrain descriptor.');
  }
}
