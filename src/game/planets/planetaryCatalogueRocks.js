import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createPartGeometry } from '../editor/partGeometry.js';

function createMultipartRockGeometry(asset) {
  const parts = [];
  let merged;
  try {
    for (const part of asset.document.parts) {
      let geometry = createPartGeometry(part);
      if (geometry.index) {
        const nonIndexed = geometry.toNonIndexed();
        geometry.dispose();
        geometry = nonIndexed;
      }
      parts.push(geometry);
      geometry.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3(...part.position),
          new THREE.Quaternion().setFromEuler(
            new THREE.Euler(...part.rotation.map(THREE.MathUtils.degToRad)),
          ),
          new THREE.Vector3(...part.scale),
        ),
      );
      const color = new THREE.Color(part.color);
      const colors = new Float32Array(
        geometry.getAttribute('position').count * 3,
      );
      for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    merged = mergeGeometries(parts);
    if (!merged) throw new Error(`Unable to merge rock asset ${asset.id}.`);
    merged.computeBoundingBox();
    const box = merged.boundingBox;
    const size = box.getSize(new THREE.Vector3());
    if (
      size
        .toArray()
        .some((value) => !Number.isFinite(value) || value < 0.3 || value > 10)
    ) {
      throw new RangeError(
        `Rock asset ${asset.id} has invalid complete-design bounds.`,
      );
    }
    const scale = Math.min(1.4 / size.x, 0.95 / size.y, 1.4 / size.z);
    if (Math.min(size.x, size.y, size.z) * scale < 0.3) {
      throw new RangeError(
        `Rock asset ${asset.id} is too thin for its collision envelope.`,
      );
    }
    const centre = box.getCenter(new THREE.Vector3());
    merged.translate(-centre.x, -box.min.y, -centre.z);
    merged.scale(scale, scale, scale);
    merged.translate(0, -0.25, 0);
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  } catch (error) {
    merged?.dispose();
    throw error;
  } finally {
    for (const geometry of parts) geometry.dispose();
  }
}

/**
 * The existing rock box collider and starting-patch clearance assume a
 * centered silhouette contained within 0.7 local units on every axis.
 */
export function createCatalogueRockGeometry(asset) {
  if (asset.compatibility?.usage === 'surface-rock-v2')
    return createMultipartRockGeometry(asset);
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
