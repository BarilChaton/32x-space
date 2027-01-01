import { createNoise } from './noise.js';

export const NEBULA_TEXTURE_SIZE = 96;

/**
 * Produces bounded RGBA wisps in short row batches, yielding to the host.
 * Dust reduces emission rather than obscuring foreground stars.
 */
export async function createNebulaCloudTextureData({
  seed,
  colors,
  brightness,
}) {
  const size = NEBULA_TEXTURE_SIZE;
  const data = new Uint8Array(size * size * 4);
  const noise = createNoise(seed).value2D;
  for (let row = 0; row < size; row += 1) {
    const y = (row / (size - 1)) * 2 - 1;
    for (let column = 0; column < size; column += 1) {
      const x = (column / (size - 1)) * 2 - 1;
      const warp = noise(x * 2 + 13, y * 2 + 7);
      const cloud = noise(x * 4 + warp, y * 4 + 19);
      const detail = noise(x * 13 + 31, y * 13 + 43);
      const dust = noise(x * 6 + 71, y * 6 + warp);
      const ridge = Math.exp(-((y + warp * 0.55) ** 2) * 12);
      const edge = (1 - x * x) ** 2 * (1 - y * y) ** 2;
      const density = Math.max(0, 0.48 + cloud * 0.7 + detail * 0.22);
      const emission =
        ridge *
        edge *
        density *
        Math.max(0.04, 1 - Math.max(0, dust + 0.15) * 2);
      const blend = Math.max(0, Math.min(1, 0.5 + cloud));
      const offset = (row * size + column) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const color =
          colors[0][channel] * (1 - blend) + colors[1][channel] * blend;
        data[offset + channel] = Math.round(color * brightness * 255);
      }
      data[offset + 3] = Math.round(Math.min(0.6, emission * 0.75) * 255);
    }
    if (row % 8 === 7) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return data;
}
