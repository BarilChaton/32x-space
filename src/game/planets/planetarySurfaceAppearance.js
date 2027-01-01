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
  const { height, climate } = createSurfaceSamplers(body, version);
  return (direction) => climate(direction, height(direction));
}

/** Bakes actual height and climate samples into a transient linear-RGB map. */
export function createPlanetarySurfaceTextureData(body, { version } = {}) {
  const width = 64;
  const height = 32;
  const {
    terrain,
    height: sampleHeight,
    climate,
  } = createSurfaceSamplers(body, version);
  const data = new Uint8Array(width * height * 4);
  const averageColor = [0, 0, 0];
  const direction = [0, 0, 0];
  let totalWeight = 0;
  for (let row = 0; row < height; row += 1) {
    const latitude = ((row + 0.5) / height - 0.5) * Math.PI;
    const weight = Math.cos(latitude);
    direction[1] = Math.sin(latitude);
    for (let column = 0; column < width; column += 1) {
      const longitude = ((column + 0.5) / width) * Math.PI * 2;
      direction[0] = -Math.cos(longitude) * weight;
      direction[2] = Math.sin(longitude) * weight;
      if (row === 0 || row === height - 1) {
        direction[0] = 0;
        direction[1] = row === 0 ? -1 : 1;
        direction[2] = 0;
      }
      const elevation = sampleHeight(direction);
      const { color } = climate(direction, elevation);
      // Broad relief remains visible even when climate gives one uniform biome.
      const contrast =
        0.82 +
        0.18 *
          Math.tanh(elevation / terrain.profile.continentalAmplitudeMetres);
      const offset = (row * width + column) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = Math.round(color[channel] * contrast * 255);
        data[offset + channel] = value;
        averageColor[channel] += (value / 255) * weight;
      }
      data[offset + 3] = 255;
      totalWeight += weight;
    }
  }
  return {
    width,
    height,
    data,
    averageColor: averageColor.map((value) => value / totalWeight),
  };
}

function createSurfaceSamplers(body, version) {
  const terrain = createPlanetTerrainDescriptor(body, {
    isMoon: Boolean(body.parentPlanetId),
    version,
  });
  const height = createPlanetaryHeightSampler(terrain);
  const climate = createPlanetaryClimateSampler(
    createPlanetaryClimateDescriptor(body),
  );
  return { terrain, height, climate };
}
