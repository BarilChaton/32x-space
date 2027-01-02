import RAPIER from '@dimforge/rapier3d-compat';
import { TransformComponent } from '../ecs/components.js';

const CONTINUOUS_CONTACT_MARGIN_METRES = 0.05;

function formatFaultNumber(value) {
  return Number.isFinite(value) ? value : String(value);
}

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
   * @param {(error: Error, context: object) => void} [options.onStepError]
   *   Called before attempting recovery from a failed physics step.
   */
  constructor({ onStepError = null } = {}) {
    this.physics = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.colliders = new Map();
    this.colliderOwners = new Map();
    this.controllers = new Map();
    this.descriptors = new Map();
    this.continuous = new Set();
    this.onStepError = onStepError;
    this.lastStepError = null;
    this.firstStepFault = null;
    this.lastStepFault = null;
    this.stepFaultCount = 0;
    this.fatalStepError = null;
    this.lastStepMs = 0;
    this.successfulStepsSinceFault = 0;
    this.recentColliderChanges = [];
  }

  initialize(world) {
    this.world = world;
  }

  /** Adds one world-space box collider associated with an ECS entity. */
  createBox(entity, halfExtents, transform) {
    this.assertAvailable(entity);
    this.descriptors.set(entity, {
      kind: 'box',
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
    this.recordColliderChange('create', entity, 'box');
    return collider;
  }

  /**
   * Adds a convex-hull collider from packed local points and an ECS transform.
   * Continuous colliders are also shape-cast by resolveBoxMovement(), so small
   * obstacles cannot be skipped between sampled poses at high speed.
   */
  createConvexHull(entity, points, transform, { continuous = false } = {}) {
    this.assertAvailable(entity);
    if (!(points instanceof Float32Array) || points.length % 3 !== 0) {
      throw new TypeError('Convex hulls require packed float points.');
    }
    const description = RAPIER.ColliderDesc.convexHull(points);
    if (!description) throw new RangeError('Convex hull points are degenerate.');
    this.descriptors.set(entity, {
      kind: 'convexHull',
      create: (pose) =>
        this.createConvexHull(entity, points, pose, { continuous }),
    });
    const collider = this.physics.createCollider(
      description
        .setTranslation(
          transform.position.x,
          transform.position.y,
          transform.position.z,
        )
        .setRotation(transform.rotation),
    );
    this.colliders.set(entity, collider);
    this.colliderOwners.set(collider.handle, entity);
    this.recordColliderChange('create', entity, 'convexHull', {
      vertices: points.length / 3,
    });
    if (continuous) this.continuous.add(entity);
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
      kind: 'trimesh',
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
    this.recordColliderChange('create', entity, 'trimesh', {
      vertices: vertices.length / 3,
      triangles: indices.length / 3,
    });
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
      kind: 'character',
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
    this.recordColliderChange('create', entity, 'character');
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
    const travelled = start.distanceTo(position);
    if (this.continuous.size > 0 && travelled > 0) {
      // Direct shape tests avoid the broad phase, which only refreshes on
      // step() and would miss colliders streamed or moved since then.
      // Colliders that already overlap the start are ignored, so a box can
      // always move out of contact instead of sticking.
      const box = new RAPIER.Cuboid(halfExtents.x, halfExtents.y, halfExtents.z);
      // The obstacle moves opposite to the box, which is held at its start.
      const obstacleVelocity = {
        x: start.x - position.x,
        y: start.y - position.y,
        z: start.z - position.z,
      };
      const still = { x: 0, y: 0, z: 0 };
      let earliest = Infinity;
      for (const obstacle of this.continuous) {
        const collider = this.colliders.get(obstacle);
        if (!collider) continue;
        const hit = collider.castShape(
          obstacleVelocity,
          box,
          start,
          rotation,
          still,
          CONTINUOUS_CONTACT_MARGIN_METRES,
          1,
          false,
        );
        if (hit) earliest = Math.min(earliest, hit.time_of_impact);
      }
      if (earliest <= 1) {
        position.lerpVectors(start, position.clone(), Math.max(0, earliest));
        collided = true;
      }
    }
    return { position, collided };
  }

  /**
   * Returns penetrating contacts between a box and the given collider owners.
   * Each normal points from the obstacle towards the box; depth is positive.
   */
  boxContacts(position, rotation, halfExtents, entities) {
    const box = new RAPIER.Cuboid(halfExtents.x, halfExtents.y, halfExtents.z);
    const contacts = [];
    for (const entity of entities) {
      const collider = this.colliders.get(entity);
      if (!collider) continue;
      const contact = collider.contactShape(box, position, rotation, 0);
      if (contact && contact.distance < 0) {
        contacts.push({
          entity,
          depth: -contact.distance,
          normal: { ...contact.normal1 },
        });
      }
    }
    return contacts;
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
    if (this.fatalStepError) throw this.fatalStepError;
    const started = globalThis.performance?.now?.() ?? Date.now();
    let phase = 'syncColliderPoses';
    try {
      this.syncColliderPoses();
      this.physics.timestep = delta;
      phase = 'step';
      this.physics.step();
      if (this.stepFaultCount) this.successfulStepsSinceFault += 1;
    } catch (error) {
      this.lastStepError = error;
      this.stepFaultCount += 1;
      this.successfulStepsSinceFault = 0;
      const fault = this.describeStepFault(error, delta, phase);
      this.firstStepFault ??= fault;
      this.lastStepFault = fault;
      if (this.onStepError) this.onStepError(error, fault);
      else console.error('Physics step failed:', error, fault);
      if (this.stepFaultCount > 1) {
        fault.recovery = { status: 'not-attempted-repeated-fault' };
        this.fatalStepError = error;
        throw error;
      }
      const recoveryStarted = globalThis.performance?.now?.() ?? Date.now();
      fault.recovery = { status: 'rebuilding', warnings: [] };
      try {
        this.recoverFromStepError();
        fault.recovery.status = 'rebuilt-awaiting-step';
      } catch (recoveryError) {
        fault.recovery.status = 'failed';
        fault.recovery.message = String(recoveryError?.message ?? recoveryError);
        fault.recovery.stack = recoveryError?.stack ?? null;
        this.fatalStepError = recoveryError;
        throw recoveryError;
      } finally {
        fault.recovery.durationMs =
          (globalThis.performance?.now?.() ?? Date.now()) - recoveryStarted;
      }
    } finally {
      this.lastStepMs =
        (globalThis.performance?.now?.() ?? Date.now()) - started;
    }
  }

  describeStepFault(error, delta, phase) {
    const kinds = {};
    const samples = [];
    const invalidPoses = [];
    let largestPosition = null;
    for (const [entity, descriptor] of this.descriptors) {
      kinds[descriptor.kind] = (kinds[descriptor.kind] ?? 0) + 1;
      const transform = this.world?.getComponent(entity, TransformComponent);
      const position = transform?.position.toArray() ?? null;
      const rotation = transform?.rotation.toArray() ?? null;
      const sample = {
        entity,
        name: this.world?.getEntityName(entity) ?? null,
        kind: descriptor.kind,
        position: position?.map(formatFaultNumber) ?? null,
        rotation: rotation?.map(formatFaultNumber) ?? null,
      };
      if (samples.length < 8) samples.push(sample);
      if (
        !position ||
        !rotation ||
        ![...position, ...rotation].every(Number.isFinite)
      ) {
        if (invalidPoses.length < 8) invalidPoses.push(sample);
      } else {
        const magnitude = Math.max(...position.map(Math.abs));
        if (!largestPosition || magnitude > largestPosition.magnitude) {
          largestPosition = { magnitude, ...sample };
        }
      }
    }
    return {
      count: this.stepFaultCount,
      atMs: globalThis.performance?.now?.() ?? Date.now(),
      phase,
      delta,
      message: String(error?.message ?? error).slice(0, 1000),
      stack: typeof error?.stack === 'string' ? error.stack : null,
      colliderCount: this.colliders.size,
      controllerCount: this.controllers.size,
      kinds,
      samples,
      invalidPoses,
      largestPosition,
      recentColliderChanges: this.recentColliderChanges.slice(),
    };
  }

  /** Bounded mutation context; never retains mesh buffers or collider objects. */
  recordColliderChange(action, entity, kind, geometry = {}) {
    this.recentColliderChanges.push({
      atMs: globalThis.performance?.now?.() ?? Date.now(),
      action,
      entity,
      name: this.world?.getEntityName(entity) ?? null,
      kind,
      ...geometry,
    });
    if (this.recentColliderChanges.length > 8) this.recentColliderChanges.shift();
  }

  /** Line-segment vertices outlining every collider, for debug drawing. */
  getDebugLines() {
    return this.physics.debugRender().vertices;
  }

  /** Replaces the Rapier world after a failed step, preserving every collider. */
  recoverFromStepError() {
    const warnings = this.lastStepFault?.recovery?.warnings;
    const poses = new Map();
    for (const [entity, collider] of this.colliders) {
      const transform = this.world?.getComponent(entity, TransformComponent);
      let halfHeight = null;
      try {
        if (this.controllers.has(entity)) halfHeight = collider.halfHeight();
      } catch (error) {
        if (warnings && warnings.length < 8) {
          warnings.push({
            operation: 'readCapsuleHeight',
            entity,
            message: String(error?.message ?? error),
          });
        }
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
    } catch (error) {
      if (warnings && warnings.length < 8) {
        warnings.push({
          operation: 'freeTrappedWorld',
          message: String(error?.message ?? error),
        });
      }
      // The trapped world may be unusable; it is replaced below.
    }
    this.physics = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.colliders.clear();
    this.colliderOwners.clear();
    this.controllers.clear();
    this.descriptors.clear();
    this.continuous.clear();
    for (const [entity, descriptor] of descriptors) {
      const pose = poses.get(entity);
      if (!pose?.position) continue;
      descriptor.create(pose);
    }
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
    const kind = this.descriptors.get(entity)?.kind ?? null;
    this.descriptors.delete(entity);
    this.continuous.delete(entity);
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
      this.recordColliderChange('remove', entity, kind);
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
