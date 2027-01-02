/**
 * Decides when local terrain colliders are needed, using surface altitude and
 * closing speed rather than distance above a planet-wide relief bound.
 */
export const TERRAIN_COLLISION_ACTIVATION = Object.freeze({
  leadSeconds: 5,
  releaseFactor: 1.5,
});

export function evaluateTerrainCollision(
  {
    clearanceMetres,
    speedMetresPerSecond,
    surfaceDetailDistanceMetres,
    active,
    forced = false,
  },
  config = TERRAIN_COLLISION_ACTIVATION,
) {
  // Unknown speed or altitude must never defer collision.
  const activationClearanceMetres =
    surfaceDetailDistanceMetres + speedMetresPerSecond * config.leadSeconds;
  const releaseClearanceMetres =
    activationClearanceMetres * config.releaseFactor;
  const limit = active ? releaseClearanceMetres : activationClearanceMetres;
  return {
    required: forced || !(clearanceMetres > limit),
    activationClearanceMetres,
    releaseClearanceMetres,
  };
}
import { directionToCubeSphere } from '../../engine/procedural/cubeSphere.js';
import { measureSphericalNode } from '../../engine/streaming/sphericalQuadtree.js';

/** Whether the resident leaf under the observer has reached surface detail. */
export function isTerrainCollisionDetailReady(leaves, position, radius, config) {
  const { face, u, v } = directionToCubeSphere(position.toArray());
  const leaf = leaves.find((node) => {
    const divisions = 2 ** node.level;
    const index = (value) =>
      Math.min(divisions - 1, Math.floor(((value + 1) / 2) * divisions));
    return node.face === face && node.x === index(u) && node.y === index(v);
  });
  return Boolean(
    leaf &&
      (leaf.level >= config.maxSubdivisionDepth ||
        measureSphericalNode(leaf, radius, config.chunkResolution)
          .vertexSpacingMetres <= config.targetVertexSpacingMetres),
  );
}

