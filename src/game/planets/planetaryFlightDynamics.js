import * as THREE from 'three';
import { TransformComponent } from '../../engine/ecs/components.js';
import {
  SpaceshipFlightComponent,
  VehicleCollisionComponent,
} from '../../engine/controllers/flightSystem.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../travel/propulsionState.js';
import { toPlanetLocal } from './planetaryReferenceFrame.js';

/** Returns ship velocity relative to its current planetary frame. */
export function surfaceVelocity(
  transform,
  flight,
  gravityVelocity,
  frameDrift = new THREE.Vector3(),
) {
  return new THREE.Vector3(
    flight.strafeVelocity.x,
    flight.strafeVelocity.y,
    -flight.speed,
  )
    .applyQuaternion(transform.rotation)
    .add(gravityVelocity)
    .add(frameDrift);
}

/** Applies configurable arcade assistance and radial terrain clearance. */
export class PlanetaryFlightDynamicsSystem {
  constructor({
    entity,
    physics,
    getBody,
    clearanceMetres = 20,
    assistAltitudeMetres = 250_000,
    surfaceMaxSpeed = 120,
    surfaceBoostSpeed = 240,
    surfaceAcceleration = 100,
    surfaceDeceleration = 180,
    surfaceBraking = 400,
    surfaceManeuverability = 2,
    surfaceSteeringSmoothing = 8,
    gravityScale = 0.2,
    gravityDamping = 1.5,
    surfaceSweepStep = 2,
    surfaceDriftRelease = 80,
  }) {
    if (
      !Number.isInteger(entity) ||
      !physics ||
      typeof getBody !== 'function' ||
      !Number.isFinite(clearanceMetres) ||
      clearanceMetres <= 0 ||
      [
        assistAltitudeMetres,
        surfaceMaxSpeed,
        surfaceBoostSpeed,
        surfaceAcceleration,
        surfaceDeceleration,
        surfaceBraking,
        surfaceManeuverability,
        surfaceSteeringSmoothing,
        gravityDamping,
        surfaceSweepStep,
        surfaceDriftRelease,
      ].some((value) => !Number.isFinite(value) || value <= 0) ||
      !Number.isFinite(gravityScale) ||
      gravityScale < 0
    ) {
      throw new TypeError(
        'Planetary flight dynamics require a ship, physics, and body provider.',
      );
    }
    this.entity = entity;
    this.physics = physics;
    this.getBody = getBody;
    this.clearanceMetres = clearanceMetres;
    this.assistAltitudeMetres = assistAltitudeMetres;
    this.surfaceConfig = {
      maxSpeed: surfaceMaxSpeed,
      boostSpeed: surfaceBoostSpeed,
      acceleration: surfaceAcceleration,
      deceleration: surfaceDeceleration,
      braking: surfaceBraking,
      maneuverability: surfaceManeuverability,
      steeringSmoothing: surfaceSteeringSmoothing,
    };
    this.gravityScale = gravityScale;
    this.gravityDamping = gravityDamping;
    this.surfaceSweepStep = surfaceSweepStep;
    this.gravityVelocity = new THREE.Vector3();
    this.frameDrift = new THREE.Vector3();
    this.brakeReference = null;
    this.bodyId = null;
    this.surfaceDriftRelease = surfaceDriftRelease;
    this.surfaceBlend = 0;
    /** Set while another system, such as station assist, owns frameDrift. */
    this.holdDrift = false;
  }

  initialize(world) {
    this.world = world;
  }

  /** Called before flight integration to blend only this demo's ship settings. */
  prepareFlight() {
    const flight = this.world.getComponent(
      this.entity,
      SpaceshipFlightComponent,
    );
    const transform = this.world.getComponent(this.entity, TransformComponent);
    if (!flight || !transform) return;
    const collision = this.world.getComponent(
      this.entity,
      VehicleCollisionComponent,
    );
    if (!this.spaceConfig) {
      this.spaceConfig = Object.fromEntries(
        Object.keys(this.surfaceConfig).map((key) => [key, flight.config[key]]),
      );
      this.spaceSweepStep = collision?.maxSweepStep;
    }
    const body = this.getBody();
    let blend = 0;
    if (body && !flight.externalMovement) {
      const local = transform.position.clone().sub(body.position);
      const distance = local.length();
      if (distance > 0) {
        const height = body.heightSampler(
          toPlanetLocal(local.multiplyScalar(1 / distance), body).toArray(),
        );
        const altitude = distance - body.descriptor.radiusMetres - height;
        blend =
          1 -
          THREE.MathUtils.smoothstep(altitude, 0, this.assistAltitudeMetres);
      }
    }
    this.surfaceBlend = blend;
    for (const key of Object.keys(this.surfaceConfig)) {
      flight.config[key] = THREE.MathUtils.lerp(
        this.spaceConfig[key],
        this.surfaceConfig[key],
        blend,
      );
    }
    if (collision && this.spaceSweepStep !== undefined) {
      collision.maxSweepStep = THREE.MathUtils.lerp(
        this.spaceSweepStep,
        this.surfaceSweepStep,
        blend,
      );
    }
  }

  fixedUpdate(delta) {
    const body = this.getBody();
    const transform = this.world.getComponent(this.entity, TransformComponent);
    const flight = this.world.getComponent(
      this.entity,
      SpaceshipFlightComponent,
    );
    const propulsion = this.world.getComponent(
      this.entity,
      PropulsionStateComponent,
    );
    if (
      !transform ||
      !flight ||
      flight.motionLocked ||
      flight.externalMovement ||
      (propulsion &&
        ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
          propulsion.state,
        ))
    ) {
      this.gravityVelocity.set(0, 0, 0);
      this.frameDrift.set(0, 0, 0);
      if (!body) this.bodyId = null;
      return;
    }
    const brake = THREE.MathUtils.clamp(flight.controls.brake, 0, 1);
    if (brake > 0) {
      const damping = Math.exp(
        (-flight.config.braking * brake * delta) /
          Math.max(1, flight.config.maxSpeed),
      );
      if (this.brakeReference) {
        this.frameDrift
          .sub(this.brakeReference)
          .multiplyScalar(damping)
          .add(this.brakeReference);
      } else {
        this.frameDrift.multiplyScalar(damping);
      }
    }
    if (!body) {
      this.moveDrift(transform, delta);
      this.gravityVelocity.set(0, 0, 0);
      this.bodyId = null;
      return;
    }
    if (this.bodyId !== body.id) {
      this.bodyId = body.id;
      this.gravityVelocity.set(0, 0, 0);
    }
    if (!this.holdDrift) this.releaseDrift(delta);

    const bodyRelativePosition = transform.position.clone().sub(body.position);
    const distance = bodyRelativePosition.length();
    if (distance > body.descriptor.radiusMetres * 20) {
      this.gravityVelocity.multiplyScalar(Math.exp(-4 * delta));
      this.moveDrift(transform, delta);
      return;
    }
    const acceleration = body.gravity
      .getGravityAt(bodyRelativePosition)
      .multiplyScalar(this.gravityScale);
    this.gravityVelocity.multiplyScalar(Math.exp(-this.gravityDamping * delta));
    const movement = this.gravityVelocity
      .clone()
      .add(this.frameDrift)
      .multiplyScalar(delta)
      .addScaledVector(acceleration, 0.5 * delta * delta);
    this.gravityVelocity.addScaledVector(acceleration, delta);

    const collision = this.world.getComponent(
      this.entity,
      VehicleCollisionComponent,
    );
    const next = transform.position.clone().add(movement);
    const result = collision
      ? this.physics.resolveBoxMovement(
          this.entity,
          transform.position,
          next,
          transform.rotation,
          collision.halfExtents,
          collision.maxSweepStep,
        )
      : { position: next, collided: false };
    transform.position.copy(result.position);
    if (result.collided) {
      this.gravityVelocity.set(0, 0, 0);
      this.frameDrift.set(0, 0, 0);
    }

    const localPosition = transform.position.clone().sub(body.position);
    const localDistance = localPosition.length();
    const direction =
      localDistance > 0
        ? localPosition.multiplyScalar(1 / localDistance)
        : new THREE.Vector3(0, 1, 0);
    const surface =
      body.descriptor.radiusMetres +
      body.heightSampler(toPlanetLocal(direction, body).toArray());
    const minimumDistance = surface + this.clearanceMetres;
    if (localDistance < minimumDistance) {
      const safePosition = body.position
        .clone()
        .addScaledVector(direction, minimumDistance);
      if (collision) {
        const correction = this.physics.resolveBoxMovement(
          this.entity,
          transform.position,
          safePosition,
          transform.rotation,
          collision.halfExtents,
          collision.maxSweepStep,
        );
        transform.position.copy(correction.position);
        if (correction.collided) {
          flight.speed = 0;
          flight.strafeVelocity.set(0, 0);
        }
      } else {
        transform.position.copy(safePosition);
      }
      const inwardSpeed = this.gravityVelocity.dot(direction);
      if (inwardSpeed < 0) {
        this.gravityVelocity.addScaledVector(direction, -inwardSpeed);
      }
      const inwardDrift = this.frameDrift.dot(direction);
      if (inwardDrift < 0) {
        this.frameDrift.addScaledVector(direction, -inwardDrift);
      }
    }
    this.physics.setPose(this.entity, transform.position, transform.rotation);
  }

  /**
   * Bleeds momentum inherited from another reference frame, so that forward
   * flight becomes surface-relative as the ship nears the ground.
   */
  releaseDrift(delta) {
    const change = this.surfaceDriftRelease * this.surfaceBlend * delta;
    const speed = this.frameDrift.length();
    if (change > 0 && speed > 0) {
      this.frameDrift.multiplyScalar(Math.max(0, 1 - change / speed));
    }
  }

  moveDrift(transform, delta) {
    if (this.frameDrift.lengthSq() === 0) return;
    const collision = this.world.getComponent(
      this.entity,
      VehicleCollisionComponent,
    );
    const next = transform.position
      .clone()
      .addScaledVector(this.frameDrift, delta);
    const result = collision
      ? this.physics.resolveBoxMovement(
          this.entity,
          transform.position,
          next,
          transform.rotation,
          collision.halfExtents,
          collision.maxSweepStep,
        )
      : { position: next, collided: false };
    transform.position.copy(result.position);
    if (result.collided) this.frameDrift.set(0, 0, 0);
    this.physics.setPose(this.entity, transform.position, transform.rotation);
  }

  dispose() {
    this.world = null;
  }
}
