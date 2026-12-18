import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { TransformComponent } from '../../engine/ecs/components.js';
import { samplePlanetarySurface } from './planetaryTerrain.js';

/**
 * Prepares and validates an on-foot spawn without changing player ownership.
 * The supplied preparation callback must resolve only after local collision
 * resources are published and Rapier's scene queries are current.
 */
export class PlanetarySurfaceSpawner {
  constructor({
    world,
    physics,
    planetEntity,
    descriptor,
    prepare,
    colliders,
    characterConfig,
    maxSlopeRadians = Math.PI / 4,
    maxSurfaceDifferenceMetres = 2,
    clearanceMetres = 1,
  }) {
    if (
      !world ||
      !physics ||
      !world.getComponent(planetEntity, TransformComponent) ||
      !descriptor ||
      typeof prepare !== 'function' ||
      typeof colliders?.covers !== 'function' ||
      !(colliders.active instanceof Map) ||
      colliders.physics !== physics ||
      !characterConfig ||
      !Number.isFinite(characterConfig.radius) ||
      characterConfig.radius <= 0 ||
      !Number.isFinite(characterConfig.standingHalfHeight) ||
      characterConfig.standingHalfHeight <= 0 ||
      !Number.isFinite(characterConfig.offset) ||
      characterConfig.offset <= 0 ||
      !Number.isFinite(characterConfig.stepHeight) ||
      characterConfig.stepHeight <= 0 ||
      !Number.isFinite(characterConfig.stepWidth) ||
      characterConfig.stepWidth <= 0 ||
      !Number.isFinite(characterConfig.snapDistance) ||
      characterConfig.snapDistance < 0 ||
      !Number.isFinite(characterConfig.slopeAngle) ||
      characterConfig.slopeAngle < 0 ||
      characterConfig.slopeAngle >= Math.PI / 2 ||
      !Number.isFinite(maxSlopeRadians) ||
      maxSlopeRadians < 0 ||
      maxSlopeRadians >= Math.PI / 2 ||
      !Number.isFinite(maxSurfaceDifferenceMetres) ||
      maxSurfaceDifferenceMetres <= 0 ||
      !Number.isFinite(clearanceMetres) ||
      clearanceMetres <= 0
    ) {
      throw new RangeError('Invalid planetary surface spawn configuration.');
    }
    this.world = world;
    this.physics = physics;
    this.planetEntity = planetEntity;
    this.descriptor = descriptor;
    this.prepare = prepare;
    this.colliders = colliders;
    this.characterConfig = characterConfig;
    this.maxSlopeRadians = Math.min(
      maxSlopeRadians,
      characterConfig.slopeAngle,
    );
    this.maxSurfaceDifferenceMetres = maxSurfaceDifferenceMetres;
    this.clearanceMetres = clearanceMetres;
  }

  /**
   * Returns a clear, supported world pose and planet-relative position.
   * The caller remains responsible for transferring the existing player.
   */
  async findSpawn({ planetId, direction, signal } = {}) {
    if (planetId !== this.descriptor.planetId) {
      throw new RangeError(
        'Spawn planet does not match the terrain descriptor.',
      );
    }
    const vector = direction?.isVector3
      ? direction.clone()
      : Array.isArray(direction) && direction.length === 3
        ? new THREE.Vector3(...direction)
        : null;
    if (
      !vector ||
      !vector.toArray().every(Number.isFinite) ||
      vector.lengthSq() === 0
    ) {
      throw new TypeError('Spawn direction must be a nonzero finite vector.');
    }
    vector.normalize();
    const sample = samplePlanetarySurface(this.descriptor, vector.toArray());
    if (sample.slopeRadians > this.maxSlopeRadians) {
      throw new RangeError('The sampled terrain is too steep for spawning.');
    }
    signal?.throwIfAborted();
    const ready = await this.prepare({
      planetId,
      direction: vector.clone(),
      sample,
      signal,
    });
    signal?.throwIfAborted();
    if (ready !== true)
      throw new Error('Surface collision coverage is not ready.');
    if (
      !this.colliders.covers(
        vector,
        this.characterConfig.radius + this.characterConfig.stepWidth,
      )
    ) {
      throw new Error(
        'Surface collision coverage is insufficient for the capsule.',
      );
    }

    const planet = this.world.getComponent(
      this.planetEntity,
      TransformComponent,
    );
    if (!planet) throw new Error('Planet reference frame is unavailable.');
    const up = vector.clone().applyQuaternion(planet.rotation);
    const surface = new THREE.Vector3(...sample.surfacePositionMetres)
      .applyQuaternion(planet.rotation)
      .add(planet.position);
    const search = this.maxSurfaceDifferenceMetres;
    const origin = surface.clone().addScaledVector(up, search);
    const terrainEntities = new Set(
      [...this.colliders.active.values()].map(({ entity }) => entity),
    );
    const hit = this.physics.physics.castRayAndGetNormal(
      new RAPIER.Ray(origin, up.clone().negate()),
      search * 2,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) =>
        terrainEntities.has(this.physics.colliderOwners.get(collider.handle)),
    );
    if (!hit) throw new Error('No collision surface supports the spawn.');
    const difference = search - hit.timeOfImpact;
    if (Math.abs(difference) > search) {
      throw new Error(
        'Collision surface differs too much from sampled terrain.',
      );
    }
    const normal = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
    if (normal.dot(up) < Math.cos(this.maxSlopeRadians)) {
      throw new RangeError('The collision surface is too steep for spawning.');
    }

    const config = this.characterConfig;
    const rotation = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      up,
    );
    const contact = origin.addScaledVector(up, -hit.timeOfImpact);
    const position = contact
      .clone()
      .addScaledVector(
        up,
        config.radius + config.standingHalfHeight + this.clearanceMetres,
      );
    const probe = this.world.createEntity('Surface spawn capsule probe');
    try {
      if (
        !this.physics.capsuleClear(
          probe,
          position,
          rotation,
          config.standingHalfHeight,
          config.radius,
        )
      ) {
        throw new Error('Spawn capsule has insufficient clearance.');
      }
      this.physics.createCharacter(probe, {
        ...config,
        halfHeight: config.standingHalfHeight,
      });
      this.physics.setPose(probe, position, rotation);
      const result = this.physics.moveCharacter(
        probe,
        up.clone().multiplyScalar(-this.clearanceMetres - config.snapDistance),
        up,
      );
      if (!result.grounded || !terrainEntities.has(result.support)) {
        throw new Error('Spawn capsule has no stable terrain support.');
      }
      position.add(result.movement);
      if (
        !this.physics.capsuleClear(
          probe,
          position,
          rotation,
          config.standingHalfHeight,
          config.radius,
        )
      ) {
        throw new Error('Grounded spawn capsule has insufficient clearance.');
      }
      const localPosition = position
        .clone()
        .sub(planet.position)
        .applyQuaternion(planet.rotation.clone().invert());
      return { position, rotation, localPosition, sample };
    } finally {
      this.physics.removeCollider(probe);
      this.world.destroyEntity(probe);
    }
  }
}
