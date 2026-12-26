import RAPIER from '@dimforge/rapier3d-compat';
import { TransformComponent } from '../ecs/components.js';

/**
 * Collision world owned by the ECS. Call create() before registering the system;
 * Rapier's WebAssembly initialization is asynchronous.
 */
export class PhysicsSystem {
  static async create(options) {
    await RAPIER.init();
    return new PhysicsSystem(options);
  }

  /**
   * @param {object} [options]
   * @param {(error: Error) => void} [options.onStepError] Called after a failed
   *   Rapier step has been recovered by rebuilding the collision world.
   */
  constructor({ onStepError = null } = {}) {
    this.physics = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.colliders = new Map();
    this.colliderOwners = new Map();
    this.controllers = new Map();
    this.descriptors = new Map();
    this.onStepError = onStepError;
    this.lastStepError = null;
    this.lastStepMs = 0;
  }

  initialize(world) {
    this.world = world;
  }

  /** Adds one world-space box collider associated with an ECS entity. */
  createBox(entity, halfExtents, transform) {
    this.assertAvailable(entity);
    this.descriptors.set(entity, {
      create: (pose) => this.createBox(entity, halfExtents.clone(), pose),
    });
    const collider = this.physics.createCollider(
      RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
        .setTranslation(
          transform.position.x,
          transform.position.y,
          transform.position.z,
        )
        .setRotation(transform.rotation),
    );
    this.colliders.set(entity, collider);
    this.colliderOwners.set(collider.handle, entity);
    return collider;
  }

  /** Adds a triangle-mesh collider using local vertices and an ECS transform. */
  createTrimesh(entity, vertices, indices, transform) {
    this.assertAvailable(entity);
    if (
      !(vertices instanceof Float32Array) ||
      !(indices instanceof Uint32Array) ||
      vertices.length % 3 !== 0 ||
      indices.length % 3 !== 0
    ) {
      throw new TypeError(
        'Triangle meshes require packed float vertices and uint32 indices.',
      );
    }
    this.descriptors.set(entity, {
      create: (pose) => this.createTrimesh(entity, vertices, indices, pose),
    });
    const collider = this.physics.createCollider(
      RAPIER.ColliderDesc.trimesh(vertices, indices)
        .setTranslation(
          transform.position.x,
          transform.position.y,
          transform.position.z,
        )
        .setRotation(transform.rotation),
    );
    this.colliders.set(entity, collider);
    this.colliderOwners.set(collider.handle, entity);
    return collider;
  }

  /** Adds a Y-aligned capsule and a Rapier kinematic character controller. */
  createCharacter(
    entity,
    {
      radius,
      halfHeight,
      offset,
      stepHeight,
      stepWidth,
      slopeAngle,
      snapDistance,
    },
  ) {
    this.assertAvailable(entity);
    const options = {
      radius,
      halfHeight,
      offset,
      stepHeight,
      stepWidth,
      slopeAngle,
      snapDistance,
    };
    this.descriptors.set(entity, {
      create: (pose) => {
        this.createCharacter(entity, {
          ...options,
          halfHeight: pose.halfHeight ?? halfHeight,
        });
        this.setPose(entity, pose.position, pose.rotation);
      },
    });
    const collider = this.physics.createCollider(
      RAPIER.ColliderDesc.capsule(halfHeight, radius),
    );
    const controller = this.physics.createCharacterController(offset);
    controller.enableAutostep(stepHeight, stepWidth, false);
    controller.setMaxSlopeClimbAngle(slopeAngle);
    controller.setMinSlopeSlideAngle(slopeAngle);
    controller.enableSnapToGround(snapDistance);
    this.colliders.set(entity, collider);
    this.colliderOwners.set(collider.handle, entity);
    this.controllers.set(entity, controller);
  }

  assertAvailable(entity) {
    if (!this.physics) throw new Error('Physics system is disposed.');
    if (this.colliders.has(entity))
      throw new Error('Entity already has a collider.');
  }

  /** Updates a collider's world pose. */
  setPose(entity, position, rotation) {
    const collider = this.requireCollider(entity);
    collider.setTranslation(position);
    collider.setRotation(rotation);
  }

  /** Resolves a requested translation and returns collision and ground results. */
  moveCharacter(entity, movement, up, excludedEntities = new Set()) {
    const collider = this.requireCollider(entity);
    const controller = this.controllers.get(entity);
    if (!controller) throw new Error('Entity has no character controller.');
    controller.setUp(up);
    controller.computeColliderMovement(
      collider,
      movement,
      undefined,
      undefined,
      (candidate) =>
        !excludedEntities.has(this.colliderOwners.get(candidate.handle)),
    );
    let support = null;
    for (let i = 0; i < controller.numComputedCollisions(); i++) {
      const collision = controller.computedCollision(i);
      if (
        collision?.collider &&
        collision.normal1.x * up.x +
          collision.normal1.y * up.y +
          collision.normal1.z * up.z >
          0.5
      ) {
        support = this.colliderOwners.get(collision.collider.handle) ?? null;
        break;
      }
    }
    return {
      movement: controller.computedMovement(),
      grounded: controller.computedGrounded(),
      collisions: controller.numComputedCollisions(),
      support,
    };
  }

  /** Tests whether a capsule can occupy the given world pose, excluding itself. */
  capsuleClear(
    entity,
    position,
    rotation,
    halfHeight,
    radius,
    excludedEntities = new Set(),
  ) {
    let clear = true;
    this.physics.intersectionsWithShape(
      position,
      rotation,
      new RAPIER.Capsule(halfHeight, radius),
      () => {
        clear = false;
        return false;
      },
      undefined,
      undefined,
      this.colliders.get(entity),
      undefined,
      (candidate) =>
        !excludedEntities.has(this.colliderOwners.get(candidate.handle)),
    );
    return clear;
  }

  /** Tests a vehicle-sized box against the current collision world. */
  boxClear(
    entity,
    position,
    rotation,
    halfExtents,
    excludedEntities = new Set(),
  ) {
    let clear = true;
    this.physics.intersectionsWithShape(
      position,
      rotation,
      new RAPIER.Cuboid(halfExtents.x, halfExtents.y, halfExtents.z),
      () => {
        clear = false;
        return false;
      },
      undefined,
      undefined,
      this.colliders.get(entity),
      undefined,
      (candidate) =>
        !excludedEntities.has(this.colliderOwners.get(candidate.handle)),
    );
    return clear;
  }

  /** Sweeps a box along a requested translation, stopping at its last clear pose. */
  resolveBoxMovement(
    entity,
    start,
    end,
    rotation,
    halfExtents,
    maxStep = 0.25,
  ) {
    const distance = start.distanceTo(end);
    const steps = Math.max(1, Math.ceil(distance / maxStep));
    const position = start.clone();
    let collided = false;
    for (let index = 1; index <= steps; index++) {
      const candidate = start.clone().lerp(end, index / steps);
      if (!this.boxClear(entity, candidate, rotation, halfExtents)) {
        collided = true;
        break;
      }
      position.copy(candidate);
    }
    return { position, collided };
  }

  /** Changes an existing capsule's straight half-height. */
  resizeCapsule(entity, halfHeight) {
    this.requireCollider(entity).setHalfHeight(halfHeight);
  }

  requireCollider(entity) {
    const collider = this.colliders.get(entity);
    if (!collider) throw new Error('Entity has no collider.');
    return collider;
  }

  fixedUpdate(delta) {
    const started = globalThis.performance?.now?.() ?? Date.now();
    try {
      this.syncColliderPoses();
      this.physics.timestep = delta;
      this.physics.step();
    } catch (error) {
      // A trapped Rapier step would otherwise stop the engine loop permanently.
      this.recoverFromStepError(error);
    } finally {
      this.lastStepMs =
        (globalThis.performance?.now?.() ?? Date.now()) - started;
    }
  }

  /** Replaces the Rapier world after a failed step, preserving every collider. */
  recoverFromStepError(error) {
    const poses = new Map();
    for (const [entity, collider] of this.colliders) {
      const transform = this.world?.getComponent(entity, TransformComponent);
      let halfHeight = null;
      try {
        if (this.controllers.has(entity)) halfHeight = collider.halfHeight();
      } catch {
        halfHeight = null;
      }
      poses.set(entity, {
        position: transform?.position.clone(),
        rotation: transform?.rotation.clone(),
        halfHeight,
      });
    }
    const descriptors = new Map(this.descriptors);
    try {
      this.physics.free();
    } catch {
      // The trapped world may be unusable; it is replaced below.
    }
    this.physics = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.colliders.clear();
    this.colliderOwners.clear();
    this.controllers.clear();
    this.descriptors.clear();
    for (const [entity, descriptor] of descriptors) {
      const pose = poses.get(entity);
      if (!pose?.position) continue;
      descriptor.create(pose);
    }
    this.lastStepError = error;
    this.onStepError?.(error);
  }

  /** Synchronizes all colliders from current ECS transforms after an origin shift. */
  syncColliderPoses() {
    for (const [entity, collider] of this.colliders) {
      const transform = this.world.getComponent(entity, TransformComponent);
      if (transform) {
        collider.setTranslation(transform.position);
        collider.setRotation(transform.rotation);
      }
    }
  }

  /** Removes the collider and any associated character controller. */
  removeCollider(entity) {
    this.descriptors.delete(entity);
    const controller = this.controllers.get(entity);
    if (controller) {
      this.physics.removeCharacterController(controller);
      this.controllers.delete(entity);
    }
    const collider = this.colliders.get(entity);
    if (collider) {
      this.colliderOwners.delete(collider.handle);
      this.physics.removeCollider(collider, true);
      this.colliders.delete(entity);
    }
  }

  onEntityDestroyed(entity) {
    this.removeCollider(entity);
  }

  onComponentRemoved(entity, type) {
    if (type === TransformComponent) this.removeCollider(entity);
  }

  dispose() {
    if (!this.physics) return;
    const errors = [];
    for (const entity of this.colliders.keys()) {
      try {
        this.removeCollider(entity);
      } catch (error) {
        errors.push(error);
      }
    }
    try {
      this.physics.free();
    } catch (error) {
      errors.push(error);
    }
    this.physics = null;
    this.colliders.clear();
    this.colliderOwners.clear();
    this.controllers.clear();
    this.descriptors.clear();
    this.world = null;
    if (errors.length) {
      throw new AggregateError(
        errors,
        'Physics system failed to dispose cleanly.',
      );
    }
  }
}
