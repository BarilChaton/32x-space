import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { createTerrainChunkId } from '../../engine/procedural/cubeSphere.js';
import {
  createSphericalHeightSampler,
  sampleSphericalSurface,
} from '../../engine/procedural/sphericalTerrain.js';

export const PLANETARY_TERRAIN_GENERATOR_VERSION = '2';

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
export function createPlanetTerrainDescriptor(body, { isMoon = false } = {}) {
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
    version: PLANETARY_TERRAIN_GENERATOR_VERSION,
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
  return {
    version: PLANETARY_TERRAIN_GENERATOR_VERSION,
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
    descriptor.version !== PLANETARY_TERRAIN_GENERATOR_VERSION
  ) {
    throw new TypeError('Invalid or unsupported planetary terrain descriptor.');
  }
}
