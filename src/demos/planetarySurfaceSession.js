import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { TransformComponent } from '../engine/ecs/components.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../engine/coordinates/referenceFrameSystem.js';
import { FloatingOriginSystem } from '../engine/coordinates/floatingOriginSystem.js';
import { PhysicsSystem } from '../engine/physics/physicsSystem.js';
import { FirstPersonCamera } from '../engine/cameras/firstPersonCamera.js';
import {
  CHARACTER_BINDINGS,
  CharacterComponent,
  CharacterSystem,
} from '../engine/controllers/characterSystem.js';
import {
  ControllerOwnership,
  PlayerControllerComponent,
} from '../engine/controllers/controllerOwnership.js';
import { RadialGravityComponent } from '../engine/controllers/radialGravity.js';
import { PlanetaryTerrainColliderManager } from '../game/planets/planetaryTerrainColliderManager.js';
import { PlanetarySurfaceSpawner } from '../game/planets/planetarySurfaceSpawner.js';
import { PlanetarySurfaceMovementGuard } from '../game/planets/planetarySurfaceMovementGuard.js';
import { samplePlanetarySurface } from '../game/planets/planetaryTerrain.js';

const CONTEXT = 'demo.planetary-surface';

/** Temporary on-foot composition using the demo's existing player entity. */
export class PlanetarySurfaceSession {
  constructor(demo, player, direction) {
    this.demo = demo;
    this.engine = demo.engine;
    this.world = this.engine.world;
    this.player = player;
    this.direction = direction.clone().normalize();
    this.planetId = demo.descriptor.planetId;
    this.controller = new AbortController();
    this.active = false;
    this.disposed = false;
    this.error = null;
  }

  async prepare() {
    const descriptor = this.demo.descriptor;
    const sample = samplePlanetarySurface(descriptor, this.direction.toArray());
    const anchor = new THREE.Vector3(...sample.surfacePositionMetres);
    const physics = await PhysicsSystem.create();
    if (this.disposed) {
      physics.dispose();
      throw new DOMException('Surface preparation cancelled.', 'AbortError');
    }
    this.physics = physics;
    this.frames = this.world.addSystem(new ReferenceFrameSystem(this.world));
    this.planet = this.world.createEntity('Planetary surface frame');
    this.planetTransform = this.world.addComponent(
      this.planet,
      new TransformComponent({ position: anchor.clone().negate() }),
    );
    this.world.addComponent(
      this.planet,
      new RadialGravityComponent({
        radiusMetres: descriptor.radiusMetres,
        surfaceGravityMS2: descriptor.surfaceGravityMS2,
      }),
    );
    this.floating = this.world.addSystem(
      new FloatingOriginSystem(this.world, {
        threshold: 1000,
        gridSize: 500,
        getObserverPosition: () =>
          this.active
            ? this.world.getComponent(this.player, TransformComponent).position
            : null,
        frames: this.frames,
        physics,
      }),
    );
    this.world.addSystem(physics);
    this.manager = new PlanetaryTerrainColliderManager({
      world: this.world,
      physics,
      planetEntity: this.planet,
      radiusMetres: descriptor.radiusMetres,
      regionRadiusMetres: this.demo.config.collisionRegionRadiusMetres,
      collisionResolution: this.demo.config.collisionResolution,
    });
    const character = new CharacterComponent();
    const spawner = new PlanetarySurfaceSpawner({
      world: this.world,
      physics,
      planetEntity: this.planet,
      descriptor,
      colliders: this.manager,
      characterConfig: character.config,
      prepare: async ({ signal }) => {
        await this.waitForTerrain(signal);
        this.publishCover(anchor);
        this.frames.sync();
        physics.fixedUpdate(1 / 60);
        return this.manager.covers(
          anchor,
          character.config.radius + character.config.stepWidth,
        );
      },
    });
    const spawn = await spawner.findSpawn({
      planetId: descriptor.planetId,
      direction: this.direction,
      signal: this.controller.signal,
    });
    this.controller.signal.throwIfAborted();
    const transform = this.world.getComponent(this.player, TransformComponent);
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    if (!transform || !controller || controller.target !== null) {
      throw new Error('Surface entry requires an unowned existing player.');
    }
    this.previousContext = controller.characterContext;
    this.engine.input.registerContext(CONTEXT, CHARACTER_BINDINGS);
    controller.characterContext = CONTEXT;
    transform.teleport({ position: spawn.position, rotation: spawn.rotation });
    this.world.addComponent(this.player, character);
    this.character = character;
    this.frames.attach(this.player, this.planet);
    const guard = new PlanetarySurfaceMovementGuard({
      world: this.world,
      planetEntity: this.planet,
      colliders: this.manager,
    });
    this.characterSystem = this.world.addSystem(
      new CharacterSystem(physics, {
        filterMovement: (context) => guard.filterMovement(context),
      }),
    );
    this.unregisterRebase = this.floating.registerParticipant(
      this.characterSystem,
    );
    this.ownership = this.world.addSystem(
      new ControllerOwnership(this.world, this.engine.input, this.frames),
    );
    this.ownership.claimCharacter(this.player);
    this.camera = new FirstPersonCamera(this.engine.camera, { headBob: true });
    this.active = true;
    this.viewSystem = this.world.addSystem({
      update: (delta) => this.updateCamera(delta),
    });
    this.updateCamera(0);
  }

  async waitForTerrain(signal) {
    const deadline = performance.now() + 90_000;
    for (;;) {
      signal.throwIfAborted();
      if (
        this.demo.isDisposed ||
        this.demo.descriptor?.planetId !== this.planetId
      ) {
        throw new Error('Planet changed during surface preparation.');
      }
      const diagnostics = this.demo.getDiagnostics();
      if (
        this.demo.targetKey &&
        this.demo.targetKey === this.demo.pendingTargetKey &&
        diagnostics.maximumVertexSpacingMetres !== null &&
        diagnostics.maximumVertexSpacingMetres <=
          this.demo.config.targetVertexSpacingMetres * 1.5
      )
        return;
      const failed = this.demo.chunkManager
        .getStats()
        .chunks.find((chunk) => chunk.error);
      if (failed) throw failed.error;
      if (performance.now() > deadline)
        throw new Error(
          `Surface terrain preparation timed out at LOD ${diagnostics.nearestDepth ?? '--'} (requested ${diagnostics.requestedDepth ?? '--'}, spacing ${diagnostics.actualVertexSpacingMetres ?? '--'} m, ${diagnostics.publicationDependencies} local dependencies, ${diagnostics.pendingRefinementTasks} pending target tasks; intermediates ${this.demo.lastIntermediateRequests ?? 0}, regional ${JSON.stringify(this.demo.lastRegionalDiagnostics ?? {})}).`,
        );
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }

  publishCover(observer, canReplace = null, targetLeaves = null) {
    const leaves = targetLeaves ?? this.demo.currentVisibleLeaves;
    return this.manager.update(
      leaves,
      observer,
      (id) => this.demo.meshes.get(id),
      { canReplace },
    );
  }

  updateCamera(delta) {
    if (!this.active) return;
    const transform = this.world.getComponent(this.player, TransformComponent);
    this.camera.update(transform, delta, this.character);
    const inverse = this.planetTransform.rotation.clone().invert();
    this.engine.camera.position
      .sub(this.planetTransform.position)
      .applyQuaternion(inverse);
    this.engine.camera.quaternion.premultiply(inverse);
    this.engine.camera.updateMatrixWorld();
  }

  updateCoverage() {
    if (!this.active) return;
    const frame = this.world.getComponent(this.player, ReferenceFrameComponent);
    const prediction = this.character.velocity
      .clone()
      .multiplyScalar(0.5)
      .clampLength(0, this.manager.regionRadiusMetres * 0.25);
    this.coverageWaiting = !this.publishCover(
      frame.position.clone().add(prediction),
      (replacement) => this.isReplacementSafe(replacement),
    );
  }

  prepareRenderCover(leaves) {
    const frame = this.world.getComponent(this.player, ReferenceFrameComponent);
    this.coverageWaiting = !this.publishCover(
      frame.position,
      (replacement) => this.isReplacementSafe(replacement),
      leaves,
    );
    return !this.coverageWaiting;
  }

  isReplacementSafe(replacement) {
    return isSurfaceReplacementSafe({
      world: this.world,
      player: this.player,
      character: this.character,
      physics: this.physics,
      replacement,
      planetEntity: this.planet,
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.controller.abort();
    this.active = false;
    if (this.viewSystem) this.world.removeSystem(this.viewSystem);
    if (this.ownership) this.world.removeSystem(this.ownership);
    this.unregisterRebase?.();
    if (this.characterSystem) this.world.removeSystem(this.characterSystem);
    if (this.character && this.world.entities.has(this.player)) {
      if (this.world.getComponent(this.player, ReferenceFrameComponent))
        this.frames.detach(this.player);
      this.world.removeComponent(this.player, CharacterComponent);
      const controller = this.world.getComponent(
        this.player,
        PlayerControllerComponent,
      );
      controller.characterContext = this.previousContext;
      this.engine.input.unregisterContext(CONTEXT);
    }
    this.manager?.dispose();
    if (this.planet && this.world.entities.has(this.planet))
      this.world.destroyEntity(this.planet);
    if (this.floating) this.world.removeSystem(this.floating);
    if (this.physics && this.world.systems.includes(this.physics))
      this.world.removeSystem(this.physics);
    else this.physics?.dispose();
    if (this.frames) this.world.removeSystem(this.frames);
  }
}

/** Rejects collision cover handoffs that overlap or leave a character unsupported. */
export function isSurfaceReplacementSafe({
  world,
  player,
  character,
  physics,
  replacement,
  planetEntity,
}) {
  const transform = world.getComponent(player, TransformComponent);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(transform.rotation);
  const config = character.config;
  const halfHeight = character.crouched
    ? config.crouchingHalfHeight
    : config.standingHalfHeight;
  const capsule = new RAPIER.Capsule(halfHeight, config.radius);
  const ray = new RAPIER.Ray(transform.position, up.clone().negate());
  const nearbyDistance =
    halfHeight + config.radius + config.stepHeight + config.snapDistance + 0.5;
  const maxDistance = character.grounded
    ? nearbyDistance
    : Math.max(
        halfHeight + config.radius + 10,
        transform.position.distanceTo(
          world.getComponent(planetEntity, TransformComponent).position,
        ),
      );
  let supported = false;
  for (const { entity } of replacement.values()) {
    const collider = physics.requireCollider(entity);
    if (
      collider.intersectsShape(capsule, transform.position, transform.rotation)
    ) {
      return false;
    }
    const hit = collider.castRayAndGetNormal(ray, maxDistance, true);
    if (
      hit &&
      new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z).dot(up) >=
        Math.cos(config.slopeAngle)
    ) {
      supported = true;
    }
  }
  return supported;
}
