import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

const REGION_METRES = 80;
const PATCH_CELLS = 6;
export const SURFACE_ROCKS_PER_REGION = 8;

/** Cube-face level of the cells that own streamed surface rocks. */
export function surfaceRockLevel(radiusMetres) {
  return Math.max(
    0,
    Math.min(28, Math.ceil(Math.log2((2 * radiusMetres) / REGION_METRES))),
  );
}

/** Whether a rock cell lies inside one of the deterministic rock patches. */
export function isSurfaceRockRegion(seed, face, level, cellX, cellY) {
  const patchX = Math.floor(cellX / PATCH_CELLS);
  const patchY = Math.floor(cellY / PATCH_CELLS);

  // Check neighboring patches too, so patches can cross their grid boundaries.
  for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
    for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
      const candidateX = patchX + offsetX;
      const candidateY = patchY + offsetY;
      const random = new SeededRandom(
        deriveSeed(
          seed,
          'surface-rock-patch',
          `${face}/${level}/${candidateX}/${candidateY}`,
        ),
      );

      // Some areas have no patch at all.
      if (random.float() > 0.55) continue;

      const centreX = candidateX + random.float();
      const centreY = candidateY + random.float();
      const patchRadius = 0.3 + random.float() * 0.3;

      if (
        Math.hypot(
          (cellX + 0.5) / PATCH_CELLS - centreX,
          (cellY + 0.5) / PATCH_CELLS - centreY,
        ) < patchRadius
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Face coordinates and unscaled dimensions of a region's rocks, in instance
 * order. Ore type later scales `width` and `height`.
 */
export function surfaceRockLayout(seed, face, level, x, y) {
  const random = new SeededRandom(
    deriveSeed(seed, 'surface-rock-region', `${face}/${level}/${x}/${y}`),
  );
  const cellWidth = 2 / 2 ** level;
  return Array.from({ length: SURFACE_ROCKS_PER_REGION }, () => ({
    u: -1 + x * cellWidth + random.float() * cellWidth,
    v: -1 + y * cellWidth + random.float() * cellWidth,
    width: random.float(0.35, 2.5),
    height: random.float(0.3, 1.8),
    depth: random.float(0.6, 1.3),
  }));
}

/** Stable visual choices, independent of placement and resource randomness. */
export function surfaceRockVisual(seed, face, level, x, y, index) {
  const random = new SeededRandom(
    deriveSeed(
      seed,
      'surface-rock-visual-v1',
      `${face}/${level}/${x}/${y}/${index}`,
    ),
  );
  const giant = random.float() < 0.001;
  return {
    giant,
    multiplier: giant ? random.float(10, 24) : random.float(0.7, 2.4),
  };
}

/** One shared silhouette per region keeps draw calls bounded. */
export function surfaceRockShape(seed, face, level, x, y) {
  return (
    deriveSeed(seed, 'surface-rock-shape-v1', `${face}/${level}/${x}/${y}`) % 50
  );
}
