import * as THREE from 'three';
import { TransformComponent } from '../../engine/ecs/components.js';
import { ReferenceFrameComponent } from '../../engine/coordinates/referenceFrameSystem.js';
import {
  cubeSphereDirection,
  directionToCubeSphere,
} from '../../engine/procedural/cubeSphere.js';
import { getSphericalCoarserEdges } from '../../engine/streaming/sphericalQuadtree.js';
import {
  stitchSphericalTerrainEdges,
  stitchSphericalTerrainIndices,
} from '../../engine/streaming/sphericalTerrainStitching.js';

/**
 * Owns a local collision cover derived from an already-generated terrain cover.
 * The parent frame and observer positions are expressed in planet-local metres.
 */
export class PlanetaryTerrainColliderManager {
  constructor({
    world,
    physics,
    planetEntity,
    radiusMetres,
    regionRadiusMetres,
    collisionResolution = null,
    maxDeviationMetres = 0,
  }) {
    if (
      !world ||
      !physics ||
      !world.getComponent(planetEntity, TransformComponent) ||
      !Number.isFinite(radiusMetres) ||
      radiusMetres <= 0 ||
      !Number.isFinite(regionRadiusMetres) ||
      regionRadiusMetres <= 0 ||
      (collisionResolution !== null &&
        (!Number.isInteger(collisionResolution) ||
          collisionResolution < 2 ||
          collisionResolution % 2 !== 0)) ||
      !Number.isFinite(maxDeviationMetres) ||
      maxDeviationMetres < 0
    ) {
      throw new RangeError('Invalid planetary collider configuration.');
    }
    this.world = world;
    this.physics = physics;
    this.planetEntity = planetEntity;
    this.radiusMetres = radiusMetres;
    this.regionRadiusMetres = regionRadiusMetres;
    this.collisionResolution = collisionResolution;
    this.maxDeviationMetres = maxDeviationMetres;
    this.active = new Map();
    this.key = '';
    this.coverageDirection = null;
    this.coverageLevel = 0;
    this.disposed = false;
  }

  /**
   * Atomically publishes colliders for a complete balanced render cover.
   * getChunk must return the original mesh arrays and local origin, or null
   * while a requested leaf is not ready. False retains the previous cover.
   */
  update(leaves, observerPosition, getChunk, { canReplace = null } = {}) {
    if (this.disposed)
      throw new Error('Planetary collider manager is disposed.');
    if (
      !Array.isArray(leaves) ||
      !leaves.length ||
      !observerPosition?.isVector3 ||
      !observerPosition.toArray().every(Number.isFinite) ||
      observerPosition.lengthSq() === 0 ||
      typeof getChunk !== 'function' ||
      (canReplace !== null && typeof canReplace !== 'function')
    ) {
      throw new TypeError(
        'A terrain cover and finite body-local observer are required.',
      );
    }
    if (
      this.coverageDirection &&
      surfaceDistanceMetres(
        observerPosition,
        this.coverageDirection,
        this.radiusMetres,
      ) <=
        this.regionRadiusMetres * 0.5 &&
      // A stationary observer must not keep a cover built before terrain
      // refined. One level of difference is tolerated to avoid churn.
      levelAt(leaves, this.coverageDirection) - this.coverageLevel < 2
    ) {
      return true;
    }
    const direction = observerPosition.clone().normalize();
    const selected = leaves.filter((node) =>
      intersectsRegion(
        node,
        direction,
        this.radiusMetres,
        this.regionRadiusMetres,
      ),
    );
    const edges = getSphericalCoarserEdges(leaves, selected);
    const key = selected
      .map((node) => `${node.id}:${(edges.get(node.id) ?? []).join(',')}`)
      .sort()
      .join('|');
    if (key === this.key && this.active.size === selected.length) {
      this.coverageDirection = direction;
      this.coverageLevel = levelAt(selected, direction);
      return true;
    }
    const prepared = [];
    for (const node of selected) {
      const source = getChunk(node.id);
      if (!source) return false;
      const nodeEdges = edges.get(node.id) ?? [];
      const edgeKey = nodeEdges.join(',');
      const previous = this.active.get(node.id);
      if (previous?.source === source && previous.edgeKey === edgeKey) {
        prepared.push(previous);
      } else {
        prepared.push({
          ...this.prepare(node, source, nodeEdges),
          source,
          edgeKey,
        });
      }
    }
    const replacement = new Map();
    const created = new Map();
    try {
      for (const geometry of prepared) {
        if (geometry.entity !== undefined) {
          replacement.set(geometry.id, geometry);
          continue;
        }
        const entity = this.world.createEntity(
          `Planet terrain collider ${geometry.id}`,
        );
        const entry = { ...geometry, entity };
        replacement.set(geometry.id, entry);
        created.set(geometry.id, entry);
        const parent = this.world.getComponent(
          this.planetEntity,
          TransformComponent,
        );
        const position = new THREE.Vector3()
          .fromArray(geometry.localOrigin)
          .applyQuaternion(parent.rotation)
          .add(parent.position);
        const transform = this.world.addComponent(
          entity,
          new TransformComponent({
            position,
            rotation: parent.rotation.clone(),
          }),
        );
        this.world.addComponent(
          entity,
          new ReferenceFrameComponent(
            this.planetEntity,
            new THREE.Vector3().fromArray(geometry.localOrigin),
            new THREE.Quaternion(),
          ),
        );
        this.physics.createTrimesh(
          entity,
          geometry.positions,
          geometry.indices,
          transform,
        );
      }
      if (canReplace && !canReplace(replacement)) {
        this.release(created);
        return false;
      }
    } catch (error) {
      this.release(created);
      throw error;
    }
    const obsolete = new Map(
      [...this.active].filter(([id, entry]) => replacement.get(id) !== entry),
    );
    this.release(obsolete);
    this.active = replacement;
    this.key = key;
    this.coverageDirection = direction;
    this.coverageLevel = levelAt(selected, direction);
    return true;
  }

  /** Tests whether a body-local footprint is contained in the published cover. */
  covers(position, marginMetres = 0) {
    if (
      !position?.isVector3 ||
      !position.toArray().every(Number.isFinite) ||
      position.lengthSq() === 0 ||
      !Number.isFinite(marginMetres) ||
      marginMetres < 0
    ) {
      throw new TypeError(
        'Coverage requires a finite position and nonnegative margin.',
      );
    }
    if (this.disposed || !this.coverageDirection || this.active.size === 0) {
      return false;
    }
    const direction = position.clone().normalize();
    const angle = Math.atan2(
      direction.clone().cross(this.coverageDirection).length(),
      direction.dot(this.coverageDirection),
    );
    return angle * this.radiusMetres + marginMetres <= this.regionRadiusMetres;
  }

  prepare(node, source, edges) {
    const { originalPositions, originalIndices, localOrigin, resolution } =
      source;
    const target = this.collisionResolution ?? resolution;
    if (
      !(originalPositions instanceof Float64Array) ||
      !(originalIndices instanceof Uint32Array) ||
      !localOrigin ||
      localOrigin.length !== 3 ||
      !Array.from(localOrigin).every(Number.isFinite) ||
      !Number.isInteger(resolution) ||
      resolution < 2 ||
      resolution % 2 !== 0 ||
      target > resolution ||
      resolution % target !== 0 ||
      originalPositions.length !== (resolution + 1) ** 2 * 3 ||
      originalIndices.length !== resolution ** 2 * 6
    ) {
      throw new RangeError(
        `Invalid terrain collision geometry for ${node.id}.`,
      );
    }
    const rendered = originalPositions.slice();
    stitchSphericalTerrainEdges(rendered, originalPositions, resolution, edges);
    const stride = resolution / target;
    const vertices = new Float64Array((target + 1) ** 2 * 3);
    for (let y = 0; y <= target; y++) {
      for (let x = 0; x <= target; x++) {
        const sourceIndex = (y * stride * (resolution + 1) + x * stride) * 3;
        const index = (y * (target + 1) + x) * 3;
        vertices.set(
          originalPositions.subarray(sourceIndex, sourceIndex + 3),
          index,
        );
      }
    }
    const stitched = vertices.slice();
    stitchSphericalTerrainEdges(stitched, vertices, target, edges);
    const indices = new Uint32Array(target * target * 6);
    let offset = 0;
    for (let y = 0; y < target; y++) {
      for (let x = 0; x < target; x++) {
        const a = y * (target + 1) + x;
        indices.set(
          [a, a + 1, a + target + 1, a + 1, a + target + 2, a + target + 1],
          offset,
        );
        offset += 6;
      }
    }
    stitchSphericalTerrainIndices(indices, indices.slice(), target, edges);
    const deviation =
      stride === 1
        ? 0
        : conservativeDeviation(rendered, stitched, resolution, target);
    if (deviation > this.maxDeviationMetres) {
      throw new RangeError(
        `Collision approximation for ${node.id} exceeds ${this.maxDeviationMetres} m (bound ${deviation} m).`,
      );
    }
    return {
      id: node.id,
      localOrigin: Float64Array.from(localOrigin),
      positions: Float32Array.from(stitched),
      indices,
      deviationBoundMetres: deviation,
      resolution: target,
    };
  }

  release(entries) {
    for (const { entity } of entries.values()) {
      this.physics.removeCollider(entity);
      this.world.destroyEntity(entity);
    }
    entries.clear();
  }

  /** Releases all collider entities. */
  dispose() {
    if (this.disposed) return;
    this.release(this.active);
    this.coverageDirection = null;
    this.disposed = true;
  }
}

function surfaceDistanceMetres(observer, normalizedDirection, radius) {
  const cosine = THREE.MathUtils.clamp(
    observer.dot(normalizedDirection) / observer.length(),
    -1,
    1,
  );
  return Math.acos(cosine) * radius;
}

/** Level of the leaf containing a planet-local direction, or 0 if none. */
function levelAt(leaves, direction) {
  const { face, u, v } = directionToCubeSphere(direction.toArray());
  const leaf = leaves.find((node) => {
    const divisions = 2 ** node.level;
    const index = (value) =>
      Math.min(divisions - 1, Math.floor(((value + 1) / 2) * divisions));
    return node.face === face && node.x === index(u) && node.y === index(v);
  });
  return leaf?.level ?? 0;
}

function intersectsRegion(node, direction, radius, regionRadius) {
  const divisions = 2 ** node.level;
  const center = cubeSphereDirection(
    node.face,
    -1 + (2 * (node.x + 0.5)) / divisions,
    -1 + (2 * (node.y + 0.5)) / divisions,
  );
  const angle = Math.acos(
    THREE.MathUtils.clamp(direction.dot(new THREE.Vector3(...center)), -1, 1),
  );
  return angle <= regionRadius / radius + (2 * Math.SQRT2) / divisions;
}

function conservativeDeviation(rendered, collision, resolution, target) {
  const stride = resolution / target;
  let maximum = 0;
  for (let y = 0; y < target; y++) {
    for (let x = 0; x < target; x++) {
      const corner = (y * (target + 1) + x) * 3;
      for (let row = y * stride; row <= (y + 1) * stride; row++) {
        for (let column = x * stride; column <= (x + 1) * stride; column++) {
          const index = (row * (resolution + 1) + column) * 3;
          maximum = Math.max(
            maximum,
            Math.hypot(
              rendered[index] - collision[corner],
              rendered[index + 1] - collision[corner + 1],
              rendered[index + 2] - collision[corner + 2],
            ),
          );
        }
      }
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const index = ((y + dy) * (target + 1) + x + dx) * 3;
        maximum = Math.max(
          maximum,
          Math.hypot(
            collision[index] - collision[corner],
            collision[index + 1] - collision[corner + 1],
            collision[index + 2] - collision[corner + 2],
          ),
        );
      }
    }
  }
  return maximum;
}
