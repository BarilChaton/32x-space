import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

const PEAK_CLEARANCE_METRES = 1_500;
const PEAK_CLEARANCE_FRACTION = 0.03;

/**
 * Derives render-only cloud parameters without changing the atmosphere profile.
 * Altitudes are above the body radius. With `terrain` heights (metres above the
 * same radius) the layer sits at its generated height above typical ground,
 * raised where needed to clear the highest peak.
 */
export function createPlanetaryCloudDescriptor(
  atmosphere,
  { terrain = null } = {},
) {
  if (!atmosphere || typeof atmosphere.present !== 'boolean') {
    throw new TypeError('An atmospheric profile is required.');
  }
  const { typicalElevationMetres = 0, highestElevationMetres = 0 } =
    terrain ?? {};
  if (
    ![typicalElevationMetres, highestElevationMetres].every(
      (value) => Number.isFinite(value) && value >= 0,
    )
  ) {
    throw new RangeError('Terrain heights must be finite and non-negative.');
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
  const altitudeMetres = terrain
    ? Math.max(
      typicalElevationMetres + cloud.altitudeMetres,
      highestElevationMetres +
      Math.max(
        PEAK_CLEARANCE_METRES,
        highestElevationMetres * PEAK_CLEARANCE_FRACTION,
      ) +
      cloud.thicknessMetres / 2,
    )
    : cloud.altitudeMetres;
  return {
    radiusMetres: atmosphere.radiusMetres,
    seed: cloud.seed,
    layers: [
      {
        ...cloud,
        altitudeMetres,
        seed,
        opacity: random.float(0.7, 0.95),
        formationScale: random.float(6, 12),
        detailScale: random.float(3, 5),
        direction: random.boolean() ? 1 : -1,
      },
    ],
  };
}
