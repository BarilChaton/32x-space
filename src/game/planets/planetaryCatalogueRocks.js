import { createPartGeometry } from '../editor/partGeometry.js';

/**
 * The existing rock box collider and starting-patch clearance assume a
 * centered silhouette contained within 0.7 local units on every axis.
 */
export function createCatalogueRockGeometry(asset) {
  const geometry = createPartGeometry(asset.document.parts[0]);
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  if (
    ['x', 'y', 'z'].some(
      (axis) =>
        !Number.isFinite(min[axis]) ||
        !Number.isFinite(max[axis]) ||
        min[axis] < -0.7 ||
        max[axis] > 0.7 ||
        min[axis] > -0.3 ||
        max[axis] < 0.3,
    )
  ) {
    geometry.dispose();
    throw new RangeError(
      `Rock asset ${asset.id} exceeds the supported collision and clearance bounds.`,
    );
  }
  return geometry;
}

/** Validate geometry before entering a world or replacing a loaded world. */
export function validateCatalogueRockAssets(catalogue) {
  for (const asset of catalogue) {
    if (asset.procedural && asset.category === 'rocks') {
      const geometry = createCatalogueRockGeometry(asset);
      geometry.dispose();
    }
  }
}
