import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
} from './planetaryTerrain.js';
import {
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from './planetaryClimate.js';

/** Samples the same terrain height and climate used by streamed surface meshes. */
export function createPlanetarySurfaceAppearance(body, { version } = {}) {
  const terrain = createPlanetTerrainDescriptor(body, {
    isMoon: Boolean(body.parentPlanetId),
    version,
  });
  const height = createPlanetaryHeightSampler(terrain);
  const climate = createPlanetaryClimateSampler(
    createPlanetaryClimateDescriptor(body),
  );
  return (direction) => climate(direction, height(direction));
}
