import * as THREE from 'three';
import { TransformComponent } from '../ecs/components.js';

/** Clears device-independent pilot commands without changing flight velocity. */
export function clearFlightControls(controls) {
  Object.assign(controls, {
    pitch: 0,
    yaw: 0,
    roll: 0,
    strafeX: 0,
    strafeY: 0,
    thrust: 0,
    brake: 0,
    boost: false,
  });
}

/** Basic vehicle lifecycle states used by the flight and landing loop. */
export class SpaceshipStateComponent {
  static LANDED = 'Landed';
  static TAKING_OFF = 'Taking off';
  static IN_FLIGHT = 'In flight';
  static LANDING = 'Landing';

  constructor({
    state = SpaceshipStateComponent.LANDED,
    liftoffSpeed = 4,
    landingSpeed = 1,
    landingPosition = null,
    landingRadius = 3,
  } = {}) {
    this.state = state;
    this.liftoffSpeed = liftoffSpeed;
    this.landingSpeed = landingSpeed;
    this.landingPosition = landingPosition?.clone() ?? null;
    this.landingRadius = landingRadius;
  }
}

/** Collision bounds for the temporary vehicle physics integration. */
export class VehicleCollisionComponent {
  constructor({
    halfExtents = new THREE.Vector3(2.4, 0.55, 2.1),
    maxSweepStep = 0.25,
  } = {}) {
    if (
      halfExtents
        .toArray()
        .some((extent) => !Number.isFinite(extent) || extent <= 0) ||
      !Number.isFinite(maxSweepStep) ||
      maxSweepStep <= 0
    ) {
      throw new RangeError(
        'Vehicle collision bounds must be positive and finite.',
      );
    }
    this.halfExtents = halfExtents.clone();
    this.maxSweepStep = maxSweepStep;
  }
}

/** Arcade flight parameters and device-independent pilot commands, in ship-local axes. */
export class SpaceshipFlightComponent {
  constructor(options = {}) {
    this.config = {
      maxSpeed: 20,
      boostSpeed: 90,
      acceleration: 18,
      deceleration: 5,
      braking: 35,
      strafeSpeed: 40,
      strafeAcceleration: 80,
      maneuverability: 1.5,
      steeringSmoothing: 6,
      steeringLimit: 1,
      steeringCurve: 1,
      autoBank: 0.35,
      ...options,
    };
    this.speed = 0;
    this.strafeVelocity = new THREE.Vector2();
    this.controls = {
      pitch: 0,
      yaw: 0,
      roll: 0,
      strafeX: 0,
      strafeY: 0,
      thrust: 0,
      brake: 0,
      boost: false,
    };
    this.steering = new THREE.Vector3();
    this.bank = 0;
    this.landingRequested = false;
    this.externalMovement = false;
    this.motionLocked = false;
    this.strafeLocked = false;
  }
}

/** Integrates arcade flight at the world's fixed timestep; forward is local -Z. */
export class FlightSystem {
  constructor(physics = null) {
    this.physics = physics;
  }

  initialize(world) {
    this.world = world;
  }

  fixedUpdate(delta) {
    for (const id of this.world.query(
      TransformComponent,
      SpaceshipFlightComponent,
    )) {
      const transform = this.world.getComponent(id, TransformComponent);
      const flight = this.world.getComponent(id, SpaceshipFlightComponent);
      const state = this.world.getComponent(id, SpaceshipStateComponent);
      const collision = this.world.getComponent(id, VehicleCollisionComponent);
      const { config, controls } = flight;
      if (flight.motionLocked) {
        flight.strafeVelocity.set(0, 0);
        this.physics?.setPose(id, transform.position, transform.rotation);
        continue;
      }
      const clamp = THREE.MathUtils.clamp;
      const thrust = clamp(controls.thrust, 0, 1);
      const brake = clamp(controls.brake, 0, 1);
      if (state?.state === SpaceshipStateComponent.LANDED) {
        if (thrust > 0 && brake === 0)
          state.state = SpaceshipStateComponent.TAKING_OFF;
        else {
          flight.speed = 0;
          flight.strafeVelocity.set(0, 0);
          this.physics?.setPose(id, transform.position, transform.rotation);
          continue;
        }
      }
      if (
        state &&
        state.state !== SpaceshipStateComponent.LANDING &&
        flight.landingRequested
      ) {
        state.state = SpaceshipStateComponent.LANDING;
      }
      flight.landingRequested = false;
      if (!flight.externalMovement) {
        const target =
          state?.state === SpaceshipStateComponent.LANDING
            ? 0
            : thrust * (controls.boost ? config.boostSpeed : config.maxSpeed);
        const rate =
          state?.state === SpaceshipStateComponent.LANDING
            ? config.braking
            : brake > 0
              ? config.braking * brake
              : target > flight.speed
                ? config.acceleration
                : config.deceleration;
        flight.speed = THREE.MathUtils.lerp(
          flight.speed,
          brake > 0 ? 0 : target,
          1 - Math.exp((-rate * delta) / Math.max(1, config.maxSpeed)),
        );
        const strafe = new THREE.Vector2(
          clamp(controls.strafeX, -1, 1),
          clamp(controls.strafeY, -1, 1),
        ).clampLength(0, 1);
        if (
          state?.state === SpaceshipStateComponent.LANDING ||
          flight.strafeLocked
        )
          strafe.set(0, 0);
        strafe.multiplyScalar(config.strafeSpeed);
        flight.strafeVelocity.lerp(
          strafe,
          1 -
            Math.exp(
              (-config.strafeAcceleration * delta) /
                Math.max(1, config.strafeSpeed),
            ),
        );
        if (flight.strafeLocked) flight.strafeVelocity.set(0, 0);
      } else {
        flight.strafeVelocity.set(0, 0);
      }
      const shape = (value) => {
        const limited = clamp(
          value,
          -(flight.steeringLimitOverride ?? config.steeringLimit),
          flight.steeringLimitOverride ?? config.steeringLimit,
        );
        return Math.sign(limited) * Math.abs(limited) ** config.steeringCurve;
      };
      const desired = new THREE.Vector3(
        shape(controls.pitch),
        shape(controls.yaw),
        shape(controls.roll),
      );
      const smoothing = 1 - Math.exp(-config.steeringSmoothing * delta);
      flight.steering.lerp(desired, smoothing);
      const rollAxis = new THREE.Vector3(0, 0, 1);
      transform.rotation.multiply(
        new THREE.Quaternion().setFromAxisAngle(rollAxis, -flight.bank),
      );
      flight.bank = THREE.MathUtils.lerp(
        flight.bank,
        -shape(controls.yaw) * config.autoBank,
        smoothing,
      );
      const angular = flight.steering
        .clone()
        .multiplyScalar(config.maneuverability * delta);
      const angle = angular.length();
      if (angle > 0)
        transform.rotation
          .multiply(
            new THREE.Quaternion().setFromAxisAngle(angular.normalize(), angle),
          )
          .normalize();
      transform.rotation
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(rollAxis, flight.bank),
        )
        .normalize();
      if (flight.externalMovement) {
        this.physics?.setPose(id, transform.position, transform.rotation);
        continue;
      }
      const velocity = new THREE.Vector3(
        flight.strafeVelocity.x,
        flight.strafeVelocity.y,
        -flight.speed,
      ).applyQuaternion(transform.rotation);
      const requested = transform.position
        .clone()
        .addScaledVector(velocity, delta);
      if (collision && this.physics) {
        const result = this.physics.resolveBoxMovement(
          id,
          transform.position,
          requested,
          transform.rotation,
          collision.halfExtents,
          collision.maxSweepStep,
        );
        transform.position.copy(result.position);
        if (result.collided) {
          flight.speed = 0;
          flight.strafeVelocity.set(0, 0);
        }
      } else {
        transform.position.copy(requested);
      }
      this.physics?.setPose(id, transform.position, transform.rotation);
      if (
        state?.state === SpaceshipStateComponent.TAKING_OFF &&
        flight.speed >= state.liftoffSpeed
      ) {
        state.state = SpaceshipStateComponent.IN_FLIGHT;
      }
      if (
        state?.state === SpaceshipStateComponent.LANDING &&
        state.landingPosition &&
        Math.hypot(flight.speed, flight.strafeVelocity.length()) <=
          state.landingSpeed &&
        transform.position.distanceTo(state.landingPosition) <=
          state.landingRadius
      ) {
        const safe =
          !collision ||
          !this.physics ||
          this.physics.boxClear(
            id,
            state.landingPosition,
            transform.rotation,
            collision.halfExtents,
          );
        if (safe) {
          transform.teleport({ position: state.landingPosition });
          flight.speed = 0;
          flight.strafeVelocity.set(0, 0);
          state.state = SpaceshipStateComponent.LANDED;
          this.physics?.setPose(id, transform.position, transform.rotation);
        }
      }
    }
  }

  dispose() {
    this.world = null;
  }
}
