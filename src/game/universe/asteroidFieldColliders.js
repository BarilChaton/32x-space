import * as THREE from 'three';
import { TransformComponent } from '../../engine/ecs/components.js';
import { createRockGeometry } from '../planets/planetaryRockGeometry.js';
import {
  asteroidFields,
  asteroidRotation,
  closestFieldPoint,
  createAsteroidCellCache,
  fieldToWorld,
  nearbyAsteroids,
  worldToField,
  ASTEROID_STREAM_RADIUS_METRES,
} from './asteroidField.js';

export const ASTEROID_COLLIDER_LIMIT = 64;
export const ASTEROID_COLLIDER_RADIUS_METRES = 600;
/** Fixed steps of travel covered by the query, beyond the base radius. */
const LOOKAHEAD_STEPS = 3;
const SEPARATION_MARGIN_METRES = 0.1;
const MAX_SEPARATION_PER_STEP_METRES = 10;

const unitHulls = new Map();

/** Unique vertices of the shared render silhouette; a convex hull encloses it. */
export function asteroidHullPoints(shape) {
  let hull = unitHulls.get(shape);
  if (hull) return hull;
  const geometry = createRockGeometry(shape);
  const source = geometry.getAttribute('position');
  const seen = new Set();
  const points = [];
  let radius = 0;
  for (let index = 0; index < source.count; index++) {
    const x = source.getX(index);
    const y = source.getY(index);
    const z = source.getZ(index);
    const key = `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    points.push(x, y, z);
    radius = Math.max(radius, Math.hypot(x, y, z));
  }
  geometry.dispose();
  hull = { points: new Float32Array(points), radius };
  unitHulls.set(shape, hull);
  return hull;
}

/**
 * Streams solid convex hulls for the stellar-belt rocks nearest a ship.
 * Poses use the same field transform and absolute simulation time as
 * AsteroidFieldRenderer, so each collider matches its visible rock.
 *
 * Planetary-ring rocks stay visual-only: they translate with their parent but
 * ships near a planet fly in its rotating frame, where ring rocks would sweep
 * past at orbital-scale speeds.
 */
export class AsteroidFieldColliders {
  constructor({ world, physics, limit = ASTEROID_COLLIDER_LIMIT }) {
    this.world = world;
    this.physics = physics;
    this.limit = limit;
    this.colliders = new Map();
    this.fields = [];
    this.system = null;
    this.stats = { active: 0, suppressed: 0, separations: 0 };
  }

  setSystem(system) {
    if (system === this.system) return;
    this.clear();
    this.system = system;
    this.fields = system
      ? asteroidFields(system)
          .filter((field) => field.kind === 'belt')
          .map((field) => ({
            field,
            cache: createAsteroidCellCache(1024),
            tilt: new THREE.Quaternion().setFromAxisAngle(
              new THREE.Vector3(1, 0, 0),
              field.inclination,
            ),
          }))
      : [];
  }

  /**
   * @param {object} state
   * @param {number} state.entity Ship entity owning a box collider.
   * @param {THREE.Vector3} state.halfExtents Ship collision half extents.
   * @param {number} state.time Absolute system simulation time in seconds.
   * @param {number} state.speed Ship speed in metres per second.
   * @param {number} state.delta Fixed-step duration in seconds.
   * @param {(field: object) => THREE.Vector3} state.centerForField Field centre
   *   in the current floating-origin space.
   * @returns {THREE.Vector3} Separation applied to the ship this step.
   */
  update({ entity, halfExtents, time, speed, delta, centerForField }) {
    const separation = new THREE.Vector3();
    const ship = this.world.getComponent(entity, TransformComponent);
    if (!ship || this.fields.length === 0) {
      this.clear();
      return separation;
    }
    const radius = Math.min(
      ASTEROID_STREAM_RADIUS_METRES,
      ASTEROID_COLLIDER_RADIUS_METRES +
        Math.max(0, speed) * Math.max(0, delta) * LOOKAHEAD_STEPS,
    );
    const candidates = [];
    const relative = new THREE.Vector3();
    for (const entry of this.fields) {
      const center = centerForField(entry.field);
      relative.copy(ship.position).sub(center);
      const relativeArray = relative.toArray();
      if (closestFieldPoint(entry.field, relativeArray).distance > radius) {
        entry.cache.cells.clear();
        continue;
      }
      const local = worldToField(entry.field, relativeArray);
      for (const asteroid of nearbyAsteroids(entry.field, local, {
        radius,
        cache: entry.cache,
      })) {
        const offset = [
          asteroid.position[0] - local[0],
          asteroid.position[1] - local[1],
          asteroid.position[2] - local[2],
        ];
        candidates.push({
          asteroid,
          entry,
          offset,
          distance: Math.hypot(...offset),
        });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    const selected = candidates.slice(0, this.limit);
    const wanted = new Set(selected.map(({ asteroid }) => asteroid.id));
    for (const [id, collider] of this.colliders) {
      if (!wanted.has(id)) this.remove(id, collider);
    }

    const shipRadius = halfExtents.length();
    let suppressed = 0;
    for (const { asteroid, entry, offset, distance } of selected) {
      const position = ship.position
        .clone()
        .add(relative.fromArray(fieldToWorld(entry.field, offset)));
      const rotation = new THREE.Quaternion()
        .fromArray(asteroidRotation(asteroid, time))
        .premultiply(entry.tilt);
      const existing = this.colliders.get(asteroid.id);
      if (existing) {
        existing.transform.position.copy(position);
        existing.transform.rotation.copy(rotation);
        this.physics.setPose(existing.entity, position, rotation);
        continue;
      }
      const hull = asteroidHullPoints(asteroid.shape);
      const created = this.create(asteroid, hull, position, rotation);
      // A rock that appears around the ship (after cruise, a teleport or a
      // spawn) stays visual-only until the ship is clear of it.
      if (
        distance < hull.radius * asteroid.size + shipRadius &&
        this.physics.boxContacts(ship.position, ship.rotation, halfExtents, [
          created.entity,
        ]).length > 0
      ) {
        this.remove(asteroid.id, created);
        suppressed++;
      }
    }
    this.stats.suppressed = suppressed;
    this.stats.active = this.colliders.size;

    // Rotating rocks may sweep into a slow ship; push it gently clear
    // instead of leaving it embedded and unable to move.
    const entities = [...this.colliders.values()].map(({ entity: id }) => id);
    const position = ship.position.clone();
    for (let iteration = 0; iteration < 3; iteration++) {
      const contacts = this.physics.boxContacts(
        position,
        ship.rotation,
        halfExtents,
        entities,
      );
      if (contacts.length === 0) break;
      for (const { depth, normal } of contacts) {
        separation.addScaledVector(
          relative.set(normal.x, normal.y, normal.z),
          depth + SEPARATION_MARGIN_METRES,
        );
      }
      separation.clampLength(0, MAX_SEPARATION_PER_STEP_METRES);
      position.copy(ship.position).add(separation);
    }
    if (separation.lengthSq() > 0) {
      ship.position.add(separation);
      this.physics.setPose(entity, ship.position, ship.rotation);
      this.stats.separations++;
    }
    return separation;
  }

  create(asteroid, hull, position, rotation) {
    const entity = this.world.createEntity(`Asteroid collider ${asteroid.id}`);
    const transform = this.world.addComponent(
      entity,
      new TransformComponent({ position, rotation }),
    );
    const points = new Float32Array(hull.points.length);
    for (let index = 0; index < points.length; index++) {
      points[index] = hull.points[index] * asteroid.size;
    }
    try {
      this.physics.createConvexHull(entity, points, transform, {
        continuous: true,
      });
    } catch (error) {
      this.world.destroyEntity(entity);
      throw error;
    }
    const collider = { entity, transform };
    this.colliders.set(asteroid.id, collider);
    return collider;
  }

  remove(id, { entity }) {
    this.physics.removeCollider(entity);
    this.world.destroyEntity(entity);
    this.colliders.delete(id);
  }

  /** Removes every streamed collider, e.g. in cruise or on system exit. */
  clear() {
    for (const [id, collider] of this.colliders) this.remove(id, collider);
    for (const entry of this.fields) entry.cache.cells.clear();
    this.stats.active = 0;
    this.stats.suppressed = 0;
  }

  /** Rock ids with active colliders, for diagnostics and tests. */
  get activeIds() {
    return [...this.colliders.keys()];
  }

  dispose() {
    this.clear();
    this.fields = [];
    this.system = null;
  }
}
