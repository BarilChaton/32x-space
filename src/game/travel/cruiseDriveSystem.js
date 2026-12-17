import * as THREE from 'three';
import {
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../../engine/coordinates/astronomicalCoordinates.js';
import { TransformComponent } from '../../engine/ecs/components.js';
import { SpaceshipFlightComponent } from '../../engine/controllers/flightSystem.js';
import {
  PropulsionStateComponent,
  PROPULSION_STATES,
} from './propulsionState.js';

const FORWARD = new THREE.Vector3(0, 0, -1);

const DEFAULT_CONFIG = Object.freeze({
  chargingSeconds: 1.5,
  acceleration: 25_000,
  deceleration: 40_000,
  maximumSpeed: 250_000,
  minimumEngagementDistance: 50_000,
  arrivalSafetyDistance: 20_000,
  cooldownSeconds: 3,
  steeringDegreesPerSecond: 8,
  metresPerLocalUnit: 1,
});

/** Fixed-step interplanetary cruise using segmented astronomical positions. */
export class CruiseDriveSystem {
  constructor({
    coordinates,
    getDestination,
    getControlledEntity = () => null,
    config = {},
  } = {}) {
    if (!coordinates || typeof getDestination !== 'function') {
      throw new TypeError(
        'CruiseDriveSystem requires coordinates and a destination provider.',
      );
    }
    this.config = validateConfig({ ...DEFAULT_CONFIG, ...config });
    this.coordinates = coordinates;
    this.getDestination = getDestination;
    this.getControlledEntity = getControlledEntity;
    this.elapsed = new Map();
  }

  initialize(world) {
    this.world = world;
  }

  /** Selects a moving local body without engaging the drive. */
  setDestination(entity, destinationId) {
    const drive = this.getDrive(entity);
    const destination = this.getDestination(destinationId);
    if (!destination) {
      drive.warning = 'CRUISE DESTINATION UNAVAILABLE';
      return false;
    }
    if (
      ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
        drive.state,
      )
    ) {
      return false;
    }
    drive.destinationId = destination.id;
    drive.destinationName = destination.name;
    drive.warning = null;
    return true;
  }

  /** Begins charging toward a stable celestial ID or in a supplied direction. */
  engage(entity, { destinationId = null, direction = null } = {}) {
    const drive = this.getDrive(entity);
    if (
      ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
        drive.state,
      )
    ) {
      drive.warning = 'ANOTHER PROPULSION MODE IS ACTIVE';
      return false;
    }
    if (drive.state === PROPULSION_STATES.COOLDOWN) {
      drive.warning = 'DRIVE COOLDOWN ACTIVE';
      return false;
    }
    const target = destinationId ? this.getDestination(destinationId) : null;
    if (destinationId && !target) {
      drive.warning = 'CRUISE DESTINATION UNAVAILABLE';
      return false;
    }
    if (direction && !direction.isVector3) {
      throw new TypeError('Cruise direction must be a Vector3.');
    }
    if (!target && (!direction || direction.lengthSq() === 0)) {
      drive.warning = 'SELECT A DESTINATION OR DIRECTION';
      return false;
    }
    const position = this.getPosition(entity);
    if (!(position.position instanceof SegmentedPosition)) {
      throw new TypeError(
        'Cruise ships require an authoritative segmented position.',
      );
    }
    const targetPosition = target
      ? this.destinationPosition(target, position.frameId)
      : null;
    if (
      target &&
      position.position.distanceTo(targetPosition) <
        this.config.minimumEngagementDistance
    ) {
      drive.warning = 'TOO CLOSE TO ENGAGE CRUISE';
      return false;
    }
    drive.state = PROPULSION_STATES.CRUISE_CHARGING;
    drive.progress = 0;
    drive.destinationId = target?.id ?? null;
    drive.destinationName = target?.name ?? null;
    drive.warning = null;
    drive.travelledMetres = 0;
    this.elapsed.set(entity, 0);
    this.targets.set(entity, {
      destinationId: target?.id ?? null,
      direction: direction?.clone().normalize() ?? null,
      startingDistance: target
        ? position.position.distanceTo(targetPosition)
        : null,
      cancelling: false,
    });
    const flight = this.world.getComponent(entity, SpaceshipFlightComponent);
    this.previousSteeringLimit.set(
      entity,
      flight.steeringLimitOverride ?? null,
    );
    flight.steeringLimitOverride = THREE.MathUtils.clamp(
      THREE.MathUtils.degToRad(this.config.steeringDegreesPerSecond) /
        Math.max(0.001, flight.config.maneuverability),
      0,
      flight.config.steeringLimit,
    );
    this.setExternalMovement(entity, true);
    return true;
  }

  disengage(entity, warning = null) {
    const drive = this.getDrive(entity);
    if (drive.state === PROPULSION_STATES.CRUISE_CHARGING) {
      drive.state = PROPULSION_STATES.CONVENTIONAL;
      drive.progress = 0;
      drive.warning = warning ?? 'CRUISE CHARGE CANCELLED';
      drive.destinationId = null;
      drive.destinationName = null;
      drive.cruiseSpeed = 0;
      this.elapsed.delete(entity);
      this.targets.delete(entity);
      this.setExternalMovement(entity, false);
      return true;
    }
    if (!isCruising(drive.state)) return false;
    const target = this.targets.get(entity);
    if (target) {
      target.destinationId = null;
      target.direction = null;
      target.cancelling = true;
    }
    drive.state = PROPULSION_STATES.CRUISE_DECELERATION;
    drive.warning = warning;
    return true;
  }

  /** Stops transient cruise movement before restoring committed save data. */
  recover(entity, warning = 'CRUISE RESTORED TO CONVENTIONAL FLIGHT') {
    const drive = this.getDrive(entity);
    if (
      !this.targets.has(entity) &&
      drive.state !== PROPULSION_STATES.CRUISE_CHARGING
    ) {
      return false;
    }
    drive.state = PROPULSION_STATES.CONVENTIONAL;
    drive.progress = 0;
    drive.cruiseSpeed = 0;
    drive.destinationId = null;
    drive.destinationName = null;
    drive.warning = warning;
    this.elapsed.delete(entity);
    this.targets.delete(entity);
    const flight = this.world.getComponent(entity, SpaceshipFlightComponent);
    flight.speed = 0;
    this.setExternalMovement(entity, false);
    return true;
  }

  fixedUpdate(delta, input) {
    const controlled = this.getControlledEntity();
    if (controlled && input?.getAction('cruiseDrive').pressed) {
      const state = this.getDrive(controlled);
      if (state.state.startsWith('Cruise')) this.disengage(controlled);
      else this.engage(controlled, { destinationId: state.destinationId });
    }
    if (controlled && input?.getAction('cancelDrive').pressed) {
      this.disengage(controlled, 'CRUISE CANCELLED');
    }
    for (const entity of this.world.query(
      TransformComponent,
      AstronomicalPositionComponent,
      SpaceshipFlightComponent,
      PropulsionStateComponent,
    )) {
      const drive = this.getDrive(entity);
      if (drive.state === PROPULSION_STATES.COOLDOWN) {
        drive.cooldownRemaining = Math.max(0, drive.cooldownRemaining - delta);
        drive.progress =
          this.config.cooldownSeconds === 0
            ? 1
            : 1 - drive.cooldownRemaining / this.config.cooldownSeconds;
        if (drive.cooldownRemaining === 0) {
          drive.state = PROPULSION_STATES.CONVENTIONAL;
          drive.progress = 0;
        }
      } else if (drive.state === PROPULSION_STATES.CRUISE_CHARGING) {
        const elapsed = (this.elapsed.get(entity) ?? 0) + delta;
        this.elapsed.set(entity, elapsed);
        drive.progress =
          this.config.chargingSeconds === 0
            ? 1
            : Math.min(1, elapsed / this.config.chargingSeconds);
        if (drive.progress >= 1) {
          drive.state = PROPULSION_STATES.CRUISE_ACCELERATION;
          drive.progress = 0;
        }
      } else if (isCruising(drive.state)) {
        this.advanceCruise(entity, delta);
      }
    }
  }

  advanceCruise(entity, delta) {
    const transform = this.world.getComponent(entity, TransformComponent);
    const flight = this.world.getComponent(entity, SpaceshipFlightComponent);
    const drive = this.getDrive(entity);
    const positionComponent = this.world.getComponent(
      entity,
      AstronomicalPositionComponent,
    );
    const targetState = this.targets.get(entity);
    const target = targetState?.destinationId
      ? this.getDestination(targetState.destinationId)
      : null;
    if (targetState?.destinationId && !target) {
      this.disengage(entity, 'DESTINATION LOST; DRIVE DISENGAGED');
      return;
    }
    let targetOffset = null;
    let safeDistance = 0;
    if (target) {
      targetOffset = this.destinationPosition(
        target,
        positionComponent.frameId,
      ).relativeTo(positionComponent.position);
      safeDistance =
        Math.max(0, target.radiusMetres ?? 0) +
        this.config.arrivalSafetyDistance;
      if (targetOffset.length() <= safeDistance) {
        this.pushOutsideSafetyBoundary(entity, targetOffset, safeDistance);
        this.finishArrival(entity);
        return;
      }
      const brakingDistance =
        drive.cruiseSpeed ** 2 / (2 * this.config.deceleration);
      if (!targetState.cancelling) {
        drive.state =
          targetOffset.length() <= safeDistance + brakingDistance
            ? PROPULSION_STATES.CRUISE_DECELERATION
            : drive.cruiseSpeed < this.config.maximumSpeed
              ? PROPULSION_STATES.CRUISE_ACCELERATION
              : PROPULSION_STATES.CRUISE_TRAVEL;
      }
      const targetDirection = targetOffset.clone().normalize();
      steerToward(
        transform,
        targetDirection,
        THREE.MathUtils.degToRad(this.config.steeringDegreesPerSecond) * delta,
      );
    } else if (targetState?.direction) {
      steerToward(
        transform,
        targetState.direction,
        THREE.MathUtils.degToRad(this.config.steeringDegreesPerSecond) * delta,
      );
      drive.state =
        drive.cruiseSpeed < this.config.maximumSpeed
          ? PROPULSION_STATES.CRUISE_ACCELERATION
          : PROPULSION_STATES.CRUISE_TRAVEL;
    } else if (targetState?.cancelling) {
      drive.state = PROPULSION_STATES.CRUISE_DECELERATION;
    } else {
      drive.state =
        drive.cruiseSpeed < this.config.maximumSpeed
          ? PROPULSION_STATES.CRUISE_ACCELERATION
          : PROPULSION_STATES.CRUISE_TRAVEL;
    }
    const previousSpeed = drive.cruiseSpeed;
    const acceleration =
      drive.state === PROPULSION_STATES.CRUISE_DECELERATION
        ? -this.config.deceleration
        : this.config.acceleration;
    drive.cruiseSpeed = THREE.MathUtils.clamp(
      drive.cruiseSpeed + acceleration * delta,
      0,
      this.config.maximumSpeed,
    );
    flight.speed = drive.cruiseSpeed;
    const forward = FORWARD.clone()
      .applyQuaternion(transform.rotation)
      .normalize();
    if (targetState?.cancelling && drive.cruiseSpeed === 0) {
      this.finishDisengage(entity);
      return;
    }
    const distance = ((previousSpeed + drive.cruiseSpeed) / 2) * delta;
    const boundedDistance = targetOffset
      ? safeTravelDistance(targetOffset, forward, distance, safeDistance)
      : distance;
    if (boundedDistance <= 0) {
      this.finishArrival(entity);
      return;
    }
    const displacement = forward.multiplyScalar(boundedDistance);
    positionComponent.position.addMeters(displacement);
    transform.position.addScaledVector(
      displacement,
      1 / this.config.metresPerLocalUnit,
    );
    drive.travelledMetres += boundedDistance;
    if (target && targetState.startingDistance > 0) {
      drive.progress = THREE.MathUtils.clamp(
        1 -
          this.getPosition(entity).position.distanceTo(
            this.destinationPosition(target, positionComponent.frameId),
          ) /
            targetState.startingDistance,
        0,
        1,
      );
    }
  }

  finishDisengage(entity) {
    const drive = this.getDrive(entity);
    drive.cruiseSpeed = 0;
    this.world.getComponent(entity, SpaceshipFlightComponent).speed = 0;
    drive.state = PROPULSION_STATES.COOLDOWN;
    drive.cooldownRemaining = this.config.cooldownSeconds;
    drive.progress = 0;
    this.elapsed.delete(entity);
    this.targets.delete(entity);
    this.setExternalMovement(entity, false);
  }

  finishArrival(entity) {
    const drive = this.getDrive(entity);
    drive.cruiseSpeed = 0;
    this.world.getComponent(entity, SpaceshipFlightComponent).speed = 0;
    drive.state = PROPULSION_STATES.COOLDOWN;
    drive.cooldownRemaining = this.config.cooldownSeconds;
    drive.progress = 0;
    this.elapsed.delete(entity);
    this.targets.delete(entity);
    this.setExternalMovement(entity, false);
  }

  pushOutsideSafetyBoundary(entity, targetOffset, safeDistance) {
    const distance = targetOffset.length();
    if (distance >= safeDistance || distance === 0) return;
    const displacement = targetOffset
      .normalize()
      .multiplyScalar(-(safeDistance - distance));
    const astronomical = this.getPosition(entity).position;
    astronomical.addMeters(displacement);
    this.world
      .getComponent(entity, TransformComponent)
      .position.addScaledVector(
        displacement,
        1 / this.config.metresPerLocalUnit,
      );
  }

  getEstimatedArrivalSeconds(entity) {
    const drive = this.getDrive(entity);
    const targetState = this.targets.get(entity);
    if (!targetState?.destinationId) return null;
    const target = this.getDestination(targetState.destinationId);
    if (!target) return null;
    const position = this.getPosition(entity).position;
    const distance = Math.max(
      0,
      position.distanceTo(
        this.destinationPosition(target, this.getPosition(entity).frameId),
      ) -
        (target.radiusMetres ?? 0) -
        this.config.arrivalSafetyDistance,
    );
    const speed = Math.max(0, drive.cruiseSpeed);
    const acceleration = this.config.acceleration;
    const deceleration = this.config.deceleration;
    const peakSpeedSquared =
      (2 * distance + speed ** 2 / acceleration) /
      (1 / acceleration + 1 / deceleration);
    const peakSpeed = Math.min(
      this.config.maximumSpeed,
      Math.sqrt(Math.max(0, peakSpeedSquared)),
    );
    const accelerationTime = Math.max(0, (peakSpeed - speed) / acceleration);
    const decelerationTime = peakSpeed / deceleration;
    const accelerationDistance =
      speed * accelerationTime + 0.5 * acceleration * accelerationTime ** 2;
    const cruiseDistance = Math.max(
      0,
      distance - accelerationDistance - peakSpeed ** 2 / (2 * deceleration),
    );
    return (
      accelerationTime +
      cruiseDistance / Math.max(peakSpeed, 1) +
      decelerationTime +
      this.config.chargingSeconds *
        (drive.state === PROPULSION_STATES.CRUISE_CHARGING
          ? 1 - drive.progress
          : 0)
    );
  }

  getPosition(entity) {
    const component = this.world.getComponent(
      entity,
      AstronomicalPositionComponent,
    );
    if (!component) {
      throw new Error(`Entity ${entity} has no astronomical position.`);
    }
    return component;
  }

  destinationPosition(destination, frameId) {
    if (!(destination.position instanceof SegmentedPosition)) {
      throw new TypeError('Cruise destinations require a segmented position.');
    }
    if (destination.frameId && destination.frameId !== frameId) {
      return this.coordinates.convert(
        destination.position,
        destination.frameId,
        frameId,
      );
    }
    return destination.position;
  }

  getDrive(entity) {
    const drive = this.world.getComponent(entity, PropulsionStateComponent);
    if (!drive) throw new Error(`Entity ${entity} has no propulsion state.`);
    return drive;
  }

  setExternalMovement(entity, enabled) {
    if (!this.world?.entities.has(entity)) return;
    const flight = this.world?.getComponent(entity, SpaceshipFlightComponent);
    if (!flight) return;
    flight.externalMovement = enabled;
    if (!enabled && this.previousSteeringLimit.has(entity)) {
      const previous = this.previousSteeringLimit.get(entity);
      if (previous === null) delete flight.steeringLimitOverride;
      else flight.steeringLimitOverride = previous;
      this.previousSteeringLimit.delete(entity);
    }
  }

  dispose() {
    for (const entity of this.targets.keys()) {
      this.setExternalMovement(entity, false);
    }
    this.targets.clear();
    this.elapsed.clear();
    this.previousSteeringLimit.clear();
    this.world = null;
  }

  targets = new Map();
  previousSteeringLimit = new Map();
}

function isCruising(state) {
  return [
    PROPULSION_STATES.CRUISE_ACCELERATION,
    PROPULSION_STATES.CRUISE_TRAVEL,
    PROPULSION_STATES.CRUISE_DECELERATION,
  ].includes(state);
}

function steerToward(transform, direction, maximumAngle) {
  if (maximumAngle <= 0) return;
  const forward = FORWARD.clone()
    .applyQuaternion(transform.rotation)
    .normalize();
  const angle = forward.angleTo(direction);
  if (angle <= 1e-8) return;
  const targetRotation = new THREE.Quaternion().setFromUnitVectors(
    FORWARD,
    direction,
  );
  transform.rotation.slerp(targetRotation, Math.min(1, maximumAngle / angle));
}

function safeTravelDistance(targetOffset, forward, distance, safeDistance) {
  const projection = targetOffset.dot(forward);
  const perpendicularSquared = Math.max(
    0,
    targetOffset.lengthSq() - projection ** 2,
  );
  const radiusSquared = safeDistance ** 2;
  if (perpendicularSquared >= radiusSquared || projection <= 0) {
    return distance;
  }
  const entryDistance =
    projection - Math.sqrt(radiusSquared - perpendicularSquared);
  return Math.min(distance, Math.max(0, entryDistance));
}

function validateConfig(config) {
  for (const [key, value] of Object.entries(config)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`Cruise configuration ${key} must be nonnegative.`);
    }
  }
  if (
    config.chargingSeconds < 0 ||
    config.maximumSpeed <= 0 ||
    config.acceleration <= 0 ||
    config.deceleration <= 0 ||
    config.metresPerLocalUnit <= 0
  ) {
    throw new RangeError(
      'Cruise speed, acceleration, and scales must be positive.',
    );
  }
  return Object.freeze(config);
}
