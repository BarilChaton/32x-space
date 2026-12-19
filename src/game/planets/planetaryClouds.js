import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

/** Derives render-only cloud parameters without changing the atmosphere profile. */
export function createPlanetaryCloudDescriptor(atmosphere) {
  if (!atmosphere || typeof atmosphere.present !== 'boolean') {
    throw new TypeError('An atmospheric profile is required.');
  }
  if (!atmosphere.present || !atmosphere.clouds) return null;
  const cloud = atmosphere.clouds;
  if (
    !Number.isFinite(atmosphere.radiusMetres) ||
    atmosphere.radiusMetres <= 0 ||
    !Number.isFinite(cloud.seed) ||
    !Number.isFinite(cloud.coverage) ||
    cloud.coverage < 0 ||
    cloud.coverage > 1 ||
    !Number.isFinite(cloud.density) ||
    cloud.density < 0 ||
    cloud.density > 1 ||
    !Number.isFinite(cloud.altitudeMetres) ||
    cloud.altitudeMetres <= 0 ||
    !Number.isFinite(cloud.thicknessMetres) ||
    cloud.thicknessMetres <= 0 ||
    !Number.isFinite(cloud.movementRadiansPerSecond) ||
    cloud.movementRadiansPerSecond < 0 ||
    !/^#[0-9a-f]{6}$/i.test(cloud.color)
  ) {
    throw new TypeError('Invalid generated cloud properties.');
  }
  const seed = deriveSeed(cloud.seed, 'layer', 0);
  const random = new SeededRandom(seed);
  return {
    radiusMetres: atmosphere.radiusMetres,
    seed: cloud.seed,
    layers: [
      {
        ...cloud,
        seed,
        opacity: random.float(0.7, 0.95),
        formationScale: random.float(6, 12),
        detailScale: random.float(3, 5),
        direction: random.boolean() ? 1 : -1,
      },
    ],
  };
}
