import * as THREE from 'three';
import { TransformComponent } from '../../engine/ecs/components.js';
import { ReferenceFrameComponent } from '../../engine/coordinates/referenceFrameSystem.js';

const MIN_PLANT_SIZE = 2;
const MAX_SHAPES_PER_PLANT = 4;
const COLLISION_DISTANCE = 60;
const MAX_COLLIDERS = 96;
const MAX_ADDITIONS = 8;
const MAX_PLANTS_PER_UPDATE = 512;
const UPDATE_INTERVAL = 0.2;
const PATCH_ROUTE_CLEARANCE = 1.5;
const PATCH_LANDING_CLEARANCE = 16;

function selectParts(geometry) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const parts = geometry.userData.floraCollisionParts;
  if (!Array.isArray(parts) || !parts.length)
    throw new Error('Flora geometry is missing collision structure.');
  if (
    parts.some(
      (part) =>
        !part.centre?.isVector3 ||
        !part.rotation?.isQuaternion ||
        !part.halfExtents?.isVector3 ||
        !part.centre.toArray().every(Number.isFinite) ||
        !part.rotation.toArray().every(Number.isFinite) ||
        part.rotation.lengthSq() === 0 ||
        !part.halfExtents
          .toArray()
          .every((value) => Number.isFinite(value) && value > 0),
    )
  )
    throw new Error('Flora collision structure contains an invalid part.');
  const remaining = [...parts];
  const selected = [];
  const diagonal =
    geometry.boundingBox.getSize(new THREE.Vector3()).length() || 1;
  const maxParts =
    geometry.userData.floraCollisionMaxParts ?? MAX_SHAPES_PER_PLANT;
  if (!Number.isInteger(maxParts) || maxParts < 1 || maxParts > 8)
    throw new Error('Invalid flora collision part limit.');
  while (remaining.length && selected.length < maxParts) {
    let best = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const part = remaining[i];
      const distance = selected.length
        ? Math.min(
            ...selected.map((other) => part.centre.distanceTo(other.centre)),
          ) / diagonal
        : 1;
      const score = Math.max(...part.halfExtents.toArray()) * (0.25 + distance);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
    selected.push(remaining.splice(best, 1)[0]);
  }
  selected.sort((a, b) => a.centre.y - b.centre.y);
  return selected;
}

function projectedShapes(region, mesh, index, parts) {
  const matrix = new THREE.Matrix4();
  const base = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  mesh.getMatrixAt(index, matrix);
  matrix.decompose(base, rotation, scale);
  const size = mesh.geometry.boundingBox
    .getSize(new THREE.Vector3())
    .multiply(scale);
  if (Math.max(size.x, size.y, size.z) < MIN_PLANT_SIZE) return [];
  return parts.map((part) => {
    const axes = [
      new THREE.Vector3(part.halfExtents.x, 0, 0),
      new THREE.Vector3(0, part.halfExtents.y, 0),
      new THREE.Vector3(0, 0, part.halfExtents.z),
    ].map((axis) => axis.applyQuaternion(part.rotation).multiply(scale));
    const y = axes[1].clone().normalize();
    const x = axes[0].clone().projectOnPlane(y).normalize();
    const z = x.clone().cross(y).normalize();
    const halfExtents = new THREE.Vector3(
      axes.reduce((sum, axis) => sum + Math.abs(axis.dot(x)), 0),
      axes.reduce((sum, axis) => sum + Math.abs(axis.dot(y)), 0),
      axes.reduce((sum, axis) => sum + Math.abs(axis.dot(z)), 0),
    );
    const localRotation = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(x, y, z),
    );
    const position = part.centre
      .clone()
      .multiply(scale)
      .applyQuaternion(rotation)
      .add(base)
      .add(region.group.position);
    return {
      position,
      rotation: rotation.clone().multiply(localRotation),
      halfExtents,
      radius: halfExtents.length(),
    };
  });
}

function overlaps(shape, point, radius) {
  const local = point
    .clone()
    .sub(shape.position)
    .applyQuaternion(shape.rotation.clone().invert());
  const dx = Math.max(0, Math.abs(local.x) - shape.halfExtents.x);
  const dy = Math.max(0, Math.abs(local.y) - shape.halfExtents.y);
  const dz = Math.max(0, Math.abs(local.z) - shape.halfExtents.z);
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}

function horizontalRadius(shape) {
  const up = shape.position.clone().normalize();
  return [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
  ].reduce((sum, axis, index) => {
    axis.applyQuaternion(shape.rotation);
    return (
      sum +
      shape.halfExtents.getComponent(index) *
        Math.sqrt(Math.max(0, 1 - axis.dot(up) ** 2))
    );
  }, 0);
}

/** Streams bounded, conservative shapes derived from rendered flora geometry. */
export class PlanetaryFloraColliders {
  constructor({ world, physics, planetEntity, stream, patch = null }) {
    this.world = world;
    this.physics = physics;
    this.planetEntity = planetEntity;
    this.stream = stream;
    this.patch = patch;
    this.active = new Map();
    this.profiles = new WeakMap();
    this.scan = null;
    this.elapsed = UPDATE_INTERVAL;
  }

  parts(geometry) {
    let parts = this.profiles.get(geometry);
    if (!parts) {
      parts = selectParts(geometry);
      this.profiles.set(geometry, parts);
    }
    return parts;
  }

  update(delta, player, ship, playerRadius, shipRadius) {
    const regions = this.stream.regions;
    const planet = this.world.getComponent(
      this.planetEntity,
      TransformComponent,
    );
    const inverse = planet.rotation.clone().invert();
    const toLocal = (position) =>
      position.clone().sub(planet.position).applyQuaternion(inverse);
    const playerLocal = toLocal(player.position);
    const shipLocal = toLocal(ship.position);
    for (const [key, active] of this.active) {
      if (
        regions.get(active.regionKey) !== active.region ||
        !active.region.group.visible
      ) {
        this.remove(key);
        continue;
      }
      if (
        active.position.distanceTo(playerLocal) >
        COLLISION_DISTANCE + active.radius + 16
      ) {
        this.remove(key);
        continue;
      }
      if (active.mesh.instanceMatrix.version === active.version) continue;
      const projected = projectedShapes(
        active.region,
        active.mesh,
        active.index,
        this.parts(active.mesh.geometry),
      )[active.partIndex];
      if (!projected) {
        this.remove(key);
        continue;
      }
      const unchanged =
        active.position.distanceToSquared(projected.position) < 1e-8 &&
        active.rotation.angleTo(projected.rotation) < 1e-4 &&
        active.halfExtents.distanceToSquared(projected.halfExtents) < 1e-8;
      if (!unchanged) {
        if (
          overlaps(projected, playerLocal, playerRadius) ||
          overlaps(projected, shipLocal, shipRadius)
        )
          continue;
        if (
          active.halfExtents.distanceToSquared(projected.halfExtents) >= 1e-8
        ) {
          this.remove(key);
          continue;
        }
        const frame = this.world.getComponent(
          active.entity,
          ReferenceFrameComponent,
        );
        frame.position.copy(projected.position);
        frame.rotation.copy(projected.rotation);
        frame.capturePreviousPose();
        const transform = this.world.getComponent(
          active.entity,
          TransformComponent,
        );
        transform.teleport({
          position: projected.position
            .clone()
            .applyQuaternion(planet.rotation)
            .add(planet.position),
          rotation: planet.rotation.clone().multiply(projected.rotation),
        });
        this.physics.setPose(
          active.entity,
          transform.position,
          transform.rotation,
        );
        Object.assign(active, projected);
      }
      active.version = active.mesh.instanceMatrix.version;
    }
    this.elapsed += Math.max(0, delta);
    if (this.elapsed < UPDATE_INTERVAL) return;
    this.elapsed = 0;
    if (!this.scan) {
      const reach =
        COLLISION_DISTANCE +
        (2 * Math.SQRT2 * this.stream.radius) / 2 ** this.stream.level;
      this.scan = {
        regions: [...regions.entries()]
          .filter(
            ([, region]) =>
              region.group.visible &&
              region.chunk &&
              region.anchor.distanceTo(playerLocal) <= reach,
          )
          .sort(
            (a, b) =>
              a[1].anchor.distanceToSquared(playerLocal) -
              b[1].anchor.distanceToSquared(playerLocal),
          ),
        regionIndex: 0,
        batchIndex: 0,
        itemIndex: 0,
        candidates: [],
      };
    }
    const scan = this.scan;
    let processed = 0;
    const matrix = new THREE.Matrix4();
    const plantBase = new THREE.Vector3();
    while (
      scan.regionIndex < scan.regions.length &&
      processed < MAX_PLANTS_PER_UPDATE
    ) {
      const [regionKey, region] = scan.regions[scan.regionIndex];
      if (
        regions.get(regionKey) !== region ||
        !region.group.visible ||
        !region.chunk
      ) {
        scan.regionIndex++;
        scan.batchIndex = 0;
        scan.itemIndex = 0;
        continue;
      }
      if (scan.batchIndex >= region.chunk.batches.length) {
        scan.regionIndex++;
        scan.batchIndex = 0;
        scan.itemIndex = 0;
        continue;
      }
      const { mesh, items } = region.chunk.batches[scan.batchIndex];
      if (scan.itemIndex >= items.length) {
        scan.batchIndex++;
        scan.itemIndex = 0;
        continue;
      }
      const index = scan.itemIndex++;
      const plant = items[index];
      processed++;
      const parts = this.parts(mesh.geometry);
      mesh.getMatrixAt(index, matrix);
      plantBase.setFromMatrixPosition(matrix).add(region.group.position);
      const bounds = mesh.geometry.boundingSphere;
      const reach =
        COLLISION_DISTANCE +
        (bounds.radius + bounds.center.length()) * matrix.getMaxScaleOnAxis();
      if (plantBase.distanceToSquared(playerLocal) > reach * reach) continue;
      const shapes = projectedShapes(region, mesh, index, parts);
      for (let partIndex = 0; partIndex < shapes.length; partIndex++) {
        const shape = shapes[partIndex];
        const distance = shape.position.distanceTo(playerLocal);
        if (
          distance > COLLISION_DISTANCE + shape.radius ||
          this.isInStartingPatch(shape.position, horizontalRadius(shape))
        )
          continue;
        const plantKey = `${regionKey}/${plant.id}`;
        scan.candidates.push({
          key: partIndex ? `${plantKey}#${partIndex}` : plantKey,
          plantKey,
          form: plant.form,
          regionKey,
          region,
          mesh,
          index,
          partIndex,
          version: mesh.instanceMatrix.version,
          ...shape,
          distance,
        });
      }
    }
    scan.candidates = scan.candidates
      .filter(
        (candidate) =>
          regions.get(candidate.regionKey) === candidate.region &&
          candidate.region.group.visible &&
          candidate.version === candidate.mesh.instanceMatrix.version &&
          candidate.position.distanceTo(playerLocal) <=
            COLLISION_DISTANCE + candidate.radius &&
          (this.active.has(candidate.key) ||
            (!overlaps(candidate, playerLocal, playerRadius) &&
              !overlaps(candidate, shipLocal, shipRadius))),
      )
      .map((candidate) => ({
        ...candidate,
        distance: candidate.position.distanceTo(playerLocal),
      }))
      .sort((a, b) => a.distance - b.distance || a.key.localeCompare(b.key))
      .slice(0, MAX_COLLIDERS);
    if (scan.regionIndex >= scan.regions.length) {
      const desired = new Set(scan.candidates.map(({ key }) => key));
      for (const [key, active] of this.active) {
        if (
          !desired.has(key) &&
          !overlaps(active, playerLocal, playerRadius) &&
          !overlaps(active, shipLocal, shipRadius)
        )
          this.remove(key);
      }
      this.scan = null;
    }
    let additions = 0;
    for (const candidate of scan.candidates) {
      if (this.active.size >= MAX_COLLIDERS || additions >= MAX_ADDITIONS)
        break;
      if (this.active.has(candidate.key)) continue;
      const entity = this.world.createEntity(
        `Flora structure ${candidate.key}`,
      );
      const worldPosition = candidate.position
        .clone()
        .applyQuaternion(planet.rotation)
        .add(planet.position);
      const worldRotation = planet.rotation
        .clone()
        .multiply(candidate.rotation);
      const transform = this.world.addComponent(
        entity,
        new TransformComponent({
          position: worldPosition,
          rotation: worldRotation,
        }),
      );
      this.world.addComponent(
        entity,
        new ReferenceFrameComponent(
          this.planetEntity,
          candidate.position,
          candidate.rotation,
        ),
      );
      try {
        this.physics.createBox(entity, candidate.halfExtents, transform);
      } catch (error) {
        this.world.destroyEntity(entity);
        throw error;
      }
      this.active.set(candidate.key, { ...candidate, entity });
      additions++;
    }
  }

  isInStartingPatch(position, radius) {
    if (!this.patch) return false;
    const surface = position
      .clone()
      .normalize()
      .multiplyScalar(this.stream.radius);
    const start = new THREE.Vector3()
      .fromArray(this.patch.direction)
      .multiplyScalar(this.stream.radius);
    const end = new THREE.Vector3()
      .fromArray(this.patch.landingDirection)
      .multiplyScalar(this.stream.radius);
    const closest = new THREE.Line3(start, end).closestPointToPoint(
      surface,
      true,
      new THREE.Vector3(),
    );
    return (
      surface.distanceTo(closest) <= PATCH_ROUTE_CLEARANCE + radius ||
      surface.distanceTo(end) <= PATCH_LANDING_CLEARANCE + radius
    );
  }

  remove(key) {
    const entry = this.active.get(key);
    this.physics.removeCollider(entry.entity);
    this.world.destroyEntity(entry.entity);
    this.active.delete(key);
  }

  dispose() {
    for (const key of this.active.keys()) this.remove(key);
    this.scan = null;
  }
}
