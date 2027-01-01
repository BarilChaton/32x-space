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
  isJumpControlLocked,
} from './propulsionState.js';

const FORWARD = new THREE.Vector3(0, 0, -1);

const DEFAULT_CONFIG = Object.freeze({
  chargingSeconds: 1.5,
  departureCarrySeconds: 2,
  acceleration: 25_000,
  deceleration: 40_000,
  maximumSpeed: 250_000,
  initialSpeed: 0,
  proximityAccelerationFactor: 0,
  activationSafetySeconds: 1 / 60,
  minimumDepartureAltitude: 1_000,
  stationArrivalDistance: 100_000,
  arrivalSafetyDistance: 20_000,
  terrainClearanceMetres: 0,
  atmosphereClearanceMetres: 0,
  cooldownSeconds: 3,
  steeringDegreesPerSecond: 8,
  metresPerLocalUnit: 1,
  proximityEnabled: false,
  autoSteer: true,
  proximityMinimumSpeed: 10_000,
  proximityDistanceMetres: 1_000_000_000,
  proximityExponent: 1,
  aimAssistDegreesPerSecond: 0,
  aimAssistResponse: 3,
  aimAssistReleaseDegrees: 6,
});

/** Fixed-step interplanetary cruise using segmented astronomical positions. */
export class CruiseDriveSystem {
  constructor({
    coordinates,
    getDestination,
    getSafetyBodies = () => [],
    getDepartureSurface = () => null,
    onStationArrival = () => {},
    onExit = () => {},
    onTargetArrival = () => {},
    getDepartureVelocity = () => null,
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
    this.getSafetyBodies = getSafetyBodies;
    this.getDepartureSurface = getDepartureSurface;
    this.onStationArrival = onStationArrival;
    this.onExit = onExit;
    this.onTargetArrival = onTargetArrival;
    this.getDepartureVelocity = getDepartureVelocity;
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
    if (target?.kind === 'star') {
      drive.warning =
        'CRUISE UNAVAILABLE: STARS ARE NOT VALID CRUISE DESTINATIONS';
      return false;
    }
    if (target?.classification === 'gasGiant') {
      drive.warning =
        'CRUISE UNAVAILABLE: GAS GIANTS ARE NOT VALID CRUISE DESTINATIONS';
      return false;
    }
    if (direction && !direction.isVector3) {
      throw new TypeError('Cruise direction must be a Vector3.');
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
    const station = target?.kind === 'station';
    const surface = this.getDepartureSurface(entity);
    const forward = FORWARD.clone()
      .applyQuaternion(
        this.world.getComponent(entity, TransformComponent).rotation,
      )
      .normalize();
    if (surface && surface.altitude < this.config.minimumDepartureAltitude) {
      drive.warning = `CRUISE REQUIRES ${this.config.minimumDepartureAltitude} M SURFACE ALTITUDE`;
      return false;
    }
    const safetyBodies = this.resolveSafetyBodies(0, position);
    const surfaceBody = safetyBodies.find((body) => body.id === surface?.id);
    const departureBody =
      surfaceBody &&
      surfaceBody.position.distanceTo(position.position) <=
        surfaceBody.safetyRadiusMetres + this.getAdditionalClearance()
        ? surface.id
        : null;
    if (
      (departureBody || surface?.nearSurface) &&
      forward.dot(surface.up) <= 0
    ) {
      drive.warning = 'CRUISE REQUIRES A HEADING AWAY FROM THE SURFACE';
      return false;
    }
    if (
      safetyBodies.some((body) =>
        this.isWithinBrakingDistance(
          body,
          position.position,
          forward,
          this.getEntrySpeed(),
          this.config.activationSafetySeconds,
          null,
        ),
      )
    ) {
      drive.warning = 'CRUISE PATH TOO CLOSE TO OBSTRUCTION';
      return false;
    }
    if (
      station &&
      this.isStationPathObstructed(
        position,
        targetPosition,
        departureBody,
        safetyBodies,
        target.id,
      )
    ) {
      drive.warning = 'CRUISE PATH OBSTRUCTED';
      return false;
    }
    drive.state = PROPULSION_STATES.CRUISE_CHARGING;
    drive.progress = 0;
    drive.destinationId = target?.id ?? null;
    drive.destinationName = target?.name ?? null;
    drive.warning = null;
    drive.travelledMetres = 0;
    drive.cruiseInfluenceName = null;
    drive.cruiseLockName = null;
    this.elapsed.set(entity, 0);
    this.targets.set(entity, {
      destinationId: target?.id ?? null,
      direction: direction?.clone().normalize() ?? null,
      startingDistance: target
        ? position.position.distanceTo(targetPosition)
        : null,
      cancelling: false,
      aimLockId: null,
      departureBody,
      departing: false,
      carry: null,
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

  disengage(entity, warning = null, arrivalDestinationId = null) {
    const drive = this.getDrive(entity);
    if (drive.state === PROPULSION_STATES.CRUISE_CHARGING) {
      drive.state = PROPULSION_STATES.CONVENTIONAL;
      drive.progress = 0;
      drive.warning = warning ?? 'CRUISE CHARGE CANCELLED';
      drive.cruiseSpeed = 0;
      drive.cruiseInfluenceName = null;
      drive.cruiseLockName = null;
      this.elapsed.delete(entity);
      this.targets.delete(entity);
      this.setExternalMovement(entity, false);
      this.onExit(entity, null);
      return true;
    }
    if (!isCruising(drive.state)) return false;
    const target = this.targets.get(entity);
    if (target) {
      target.destinationId = null;
      target.direction = null;
      target.cancelling = true;
      target.aimLockId = null;
      target.arrivalDestinationId = arrivalDestinationId;
    }
    drive.cruiseLockName = null;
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
    drive.cruiseInfluenceName = null;
    drive.cruiseLockName = null;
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

  /** Locks cruise steering assistance to a currently aimed-at local body. */
  setAimLock(entity, destinationId) {
    const targetState = this.targets.get(entity);
    if (
      !targetState ||
      targetState.cancelling ||
      this.config.aimAssistDegreesPerSecond === 0
    ) {
      return false;
    }
    if (targetState.aimLockId === destinationId) return true;
    const destination = this.getDestination(destinationId);
    if (!destination) return false;
    targetState.aimLockId = destination.id;
    this.getDrive(entity).cruiseLockName = destination.name ?? destination.id;
    return true;
  }

  fixedUpdate(delta, input) {
    const controlled = this.getControlledEntity();
    if (
      controlled &&
      !isJumpControlLocked(this.getDrive(controlled).state) &&
      input?.getAction('cruiseDrive').pressed
    ) {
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
          const target = this.targets.get(entity);
          if (target) target.departing = true;
          drive.cruiseSpeed = this.getEntrySpeed();
          this.world.getComponent(entity, SpaceshipFlightComponent).speed =
            drive.cruiseSpeed;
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
    if (targetState?.departing) {
      targetState.departing = false;
      const velocity = this.getDepartureVelocity(entity);
      targetState.carry = velocity ? { velocity, elapsed: 0 } : null;
    }
    const carryStep = this.consumeCarry(targetState, delta);
    const target = targetState?.destinationId
      ? this.getDestination(targetState.destinationId)
      : null;
    if (targetState?.destinationId && !target) {
      this.disengage(entity, 'DESTINATION LOST; DRIVE DISENGAGED');
      return;
    }
    const safetyBodies = this.resolveSafetyBodies(delta, positionComponent);
    const station = target?.kind === 'station';
    const targetPosition = target
      ? this.destinationPosition(target, positionComponent.frameId)
      : null;
    const nextTarget = station ? this.getDestination(target.id, delta) : null;
    if (station && !nextTarget) {
      this.disengage(entity, 'DESTINATION LOST; DRIVE DISENGAGED');
      return;
    }
    const nextTargetPosition = nextTarget
      ? this.destinationPosition(nextTarget, positionComponent.frameId)
      : targetPosition;
    const targetVelocity =
      station && delta > 0
        ? nextTargetPosition
            .relativeTo(targetPosition)
            .multiplyScalar(1 / delta)
        : new THREE.Vector3();
    if (
      station &&
      !targetState.cancelling &&
      this.isStationPathObstructed(
        positionComponent,
        targetPosition,
        targetState.departureBody,
        safetyBodies,
        target.id,
      )
    ) {
      this.disengage(entity, 'CRUISE PATH OBSTRUCTED');
    }
    let speedLimit = this.config.maximumSpeed;
    if (this.config.proximityEnabled) {
      let nearest = null;
      for (const body of safetyBodies) {
        const altitude = Math.max(
          0,
          body.position.distanceTo(positionComponent.position) -
            body.radiusMetres,
        );
        if (!nearest || altitude < nearest.altitude) {
          nearest = { body, altitude };
        }
      }
      drive.cruiseInfluenceName = nearest?.body.name ?? null;
      if (nearest) {
        const ratio =
          nearest.altitude /
          (nearest.altitude + this.config.proximityDistanceMetres);
        speedLimit =
          this.config.proximityMinimumSpeed +
          (this.config.maximumSpeed - this.config.proximityMinimumSpeed) *
            ratio ** this.config.proximityExponent;
      }
    }
    let targetOffset = null;
    let safeDistance = 0;
    if (target) {
      targetOffset = targetPosition.relativeTo(positionComponent.position);
      safeDistance = station
        ? this.config.stationArrivalDistance
        : Math.max(0, target.radiusMetres ?? 0) + this.getAdditionalClearance();
      if (targetOffset.length() <= safeDistance) {
        if (!station && !this.config.proximityEnabled)
          this.pushOutsideSafetyBoundary(entity, targetOffset, safeDistance);
        if (!this.config.proximityEnabled) {
          this.finishArrival(entity, station ? targetVelocity : null);
          return;
        }
      }
      const brakingDistance =
        drive.cruiseSpeed ** 2 / (2 * this.config.deceleration);
      if (!targetState.cancelling && !this.config.proximityEnabled) {
        drive.state =
          targetOffset.length() <= safeDistance + brakingDistance
            ? PROPULSION_STATES.CRUISE_DECELERATION
            : drive.cruiseSpeed < this.config.maximumSpeed
              ? PROPULSION_STATES.CRUISE_ACCELERATION
              : PROPULSION_STATES.CRUISE_TRAVEL;
      }
      const targetDirection = targetOffset.clone().normalize();
      if (this.config.autoSteer) {
        steerToward(
          transform,
          targetDirection,
          THREE.MathUtils.degToRad(this.config.steeringDegreesPerSecond) *
            delta,
        );
      }
    } else if (targetState?.direction) {
      if (this.config.autoSteer) {
        steerToward(
          transform,
          targetState.direction,
          THREE.MathUtils.degToRad(this.config.steeringDegreesPerSecond) *
            delta,
        );
      }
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
    if (targetState?.aimLockId && !targetState.cancelling) {
      const lockedBody = this.getDestination(targetState.aimLockId);
      const offset = lockedBody
        ? this.destinationPosition(
            lockedBody,
            positionComponent.frameId,
          ).relativeTo(positionComponent.position)
        : null;
      const forward = FORWARD.clone().applyQuaternion(transform.rotation);
      const angle = offset?.lengthSq() ? forward.angleTo(offset) : Infinity;
      if (
        angle > THREE.MathUtils.degToRad(this.config.aimAssistReleaseDegrees)
      ) {
        targetState.aimLockId = null;
        drive.cruiseLockName = null;
      } else if (angle > 1e-8) {
        const turnAngle = Math.min(
          angle * (1 - Math.exp(-this.config.aimAssistResponse * delta)),
          THREE.MathUtils.degToRad(this.config.aimAssistDegreesPerSecond) *
            delta,
        );
        const correction = new THREE.Quaternion().setFromUnitVectors(
          forward,
          offset.normalize(),
        );
        transform.rotation
          .premultiply(
            new THREE.Quaternion().slerp(correction, turnAngle / angle),
          )
          .normalize();
      }
    }
    const forward = FORWARD.clone()
      .applyQuaternion(transform.rotation)
      .normalize();
    const departure = safetyBodies.find(
      (body) => body.id === targetState?.departureBody,
    );
    if (departure) {
      const outward = positionComponent.position.relativeTo(departure.position);
      if (
        outward.length() >
        departure.safetyRadiusMetres + this.getAdditionalClearance()
      ) {
        targetState.departureBody = null;
      } else if (outward.dot(forward) <= 0 && !targetState.cancelling) {
        this.disengage(
          entity,
          'CRUISE REQUIRES A HEADING AWAY FROM THE SURFACE',
        );
      }
    }
    const acceleration =
      this.config.proximityEnabled && this.config.proximityAccelerationFactor > 0
        ? Math.min(
            this.config.acceleration,
            Math.max(this.config.proximityMinimumSpeed, drive.cruiseSpeed) *
              this.config.proximityAccelerationFactor,
          )
        : this.config.acceleration;
    const predictedSpeed =
      targetState?.cancelling || !this.config.proximityEnabled
        ? drive.cruiseSpeed
        : Math.max(
            drive.cruiseSpeed,
            Math.min(speedLimit, drive.cruiseSpeed + acceleration * delta),
          );
    const approachingBody = safetyBodies.find(
      (body) =>
        body.id !== targetState?.departureBody &&
        (this.config.proximityEnabled ||
          body.id !== targetState?.destinationId) &&
        this.isWithinBrakingDistance(
          body,
          positionComponent.position,
          forward,
          predictedSpeed,
          delta,
          carryStep,
        ),
    );
    if (approachingBody && !targetState?.cancelling) {
      this.disengage(
        entity,
        'CRUISE AUTOMATIC EXIT: SAFETY APPROACH',
        approachingBody.id === targetState?.destinationId
          ? approachingBody.id
          : null,
      );
      if (approachingBody.kind === 'station') {
        targetState.exitStationVelocity = approachingBody.nextPosition
          .relativeTo(approachingBody.position)
          .multiplyScalar(1 / delta);
      }
    }
    if (this.config.proximityEnabled && !targetState?.cancelling) {
      drive.state =
        drive.cruiseSpeed > speedLimit
          ? PROPULSION_STATES.CRUISE_DECELERATION
          : drive.cruiseSpeed < speedLimit
            ? PROPULSION_STATES.CRUISE_ACCELERATION
            : PROPULSION_STATES.CRUISE_TRAVEL;
    }
    const previousSpeed = drive.cruiseSpeed;
    let desiredSpeed = targetState?.cancelling
      ? 0
      : this.config.proximityEnabled
        ? speedLimit
        : station
          ? this.config.maximumSpeed
          : drive.state === PROPULSION_STATES.CRUISE_DECELERATION
            ? 0
            : this.config.maximumSpeed;
    if (station && !targetState.cancelling) {
      const remaining = Math.max(0, targetOffset.length() - safeDistance);
      const radialSpeed = targetVelocity.dot(targetOffset.clone().normalize());
      const arrivalSpeed = Math.max(
        0,
        radialSpeed + Math.sqrt(2 * this.config.deceleration * remaining),
      );
      desiredSpeed = Math.min(desiredSpeed, arrivalSpeed);
      if (drive.cruiseSpeed > desiredSpeed)
        drive.state = PROPULSION_STATES.CRUISE_DECELERATION;
    }
    drive.cruiseSpeed =
      drive.cruiseSpeed > desiredSpeed
        ? Math.max(
            desiredSpeed,
            drive.cruiseSpeed - this.config.deceleration * delta,
          )
        : Math.min(
            desiredSpeed,
            drive.cruiseSpeed + acceleration * delta,
          );
    flight.speed = drive.cruiseSpeed;
    if (targetState?.cancelling && drive.cruiseSpeed === 0) {
      this.finishDisengage(entity);
      return;
    }
    const distance = ((previousSpeed + drive.cruiseSpeed) / 2) * delta;
    let boundedDistance =
      targetOffset && !station
        ? safeTravelDistance(targetOffset, forward, distance, safeDistance)
        : distance;
    let hitSafetyBoundary = false;
    let hitDestinationBoundary = false;
    let boundaryBody = null;
    let earliestFraction = 1;
    if (station) {
      const movement = nextTargetPosition
        .relativeTo(targetPosition)
        .addScaledVector(forward, -boundedDistance)
        .sub(carryStep);
      const fraction =
        targetOffset.length() <= safeDistance && targetOffset.dot(movement) > 0
          ? null
          : segmentSphereEntryFraction(targetOffset, movement, safeDistance);
      if (fraction !== null) {
        earliestFraction = fraction;
        hitDestinationBoundary = true;
      }
    }
    for (const body of safetyBodies) {
      const outward = positionComponent.position.relativeTo(body.position);
      const relativeShipMovement = forward
        .clone()
        .multiplyScalar(boundedDistance)
        .add(carryStep)
        .sub(body.nextPosition.relativeTo(body.position));
      if (
        outward.length() <= this.safetyRadius(body) &&
        outward.dot(relativeShipMovement) > 0
      ) {
        continue;
      }
      const relativeStart = body.position.relativeTo(
        positionComponent.position,
      );
      const bodyDisplacement = body.nextPosition.relativeTo(body.position);
      const relativeMovement = bodyDisplacement
        .addScaledVector(forward, -boundedDistance)
        .sub(carryStep);
      const entryFraction = segmentSphereEntryFraction(
        relativeStart,
        relativeMovement,
        this.safetyRadius(body),
      );
      if (entryFraction === null || entryFraction > earliestFraction) continue;
      earliestFraction = entryFraction;
      hitSafetyBoundary = true;
      hitDestinationBoundary = body.id === targetState?.destinationId;
      boundaryBody = body;
    }
    if (boundaryBody?.kind === 'station' && delta > 0) {
      targetState.exitStationVelocity = boundaryBody.nextPosition
        .relativeTo(boundaryBody.position)
        .multiplyScalar(1 / delta);
    }
    boundedDistance *= earliestFraction;
    if (boundedDistance <= 0) {
      if (hitDestinationBoundary) {
        this.finishArrival(entity, station ? targetVelocity : null);
      } else if (hitSafetyBoundary) {
        this.disengage(
          entity,
          drive.warning ??
            (this.config.proximityEnabled
              ? 'CRUISE AUTOMATIC EXIT: SAFETY APPROACH'
              : 'CELESTIAL SAFETY BOUNDARY APPROACH'),
          boundaryBody?.id === targetState?.arrivalDestinationId
            ? boundaryBody.id
            : null,
        );
        if (this.config.proximityEnabled) this.finishDisengage(entity);
      } else if (station) {
        return;
      } else {
        this.finishArrival(entity);
      }
      return;
    }
    const displacement = forward
      .multiplyScalar(boundedDistance)
      .addScaledVector(carryStep, earliestFraction);
    positionComponent.position.addMeters(displacement);
    transform.position.addScaledVector(
      displacement,
      1 / this.config.metresPerLocalUnit,
    );
    drive.travelledMetres += boundedDistance;
    if (hitDestinationBoundary && !hitSafetyBoundary) {
      this.finishArrival(entity, targetVelocity);
      return;
    }
    if (hitSafetyBoundary) {
      if (hitDestinationBoundary)
        this.finishArrival(entity, station ? targetVelocity : null);
      else {
        this.disengage(
          entity,
          drive.warning ??
            (this.config.proximityEnabled
              ? 'CRUISE AUTOMATIC EXIT: SAFETY APPROACH'
              : 'CELESTIAL SAFETY BOUNDARY APPROACH'),
          boundaryBody?.id === targetState?.arrivalDestinationId
            ? boundaryBody.id
            : null,
        );
        if (this.config.proximityEnabled) this.finishDisengage(entity);
      }
      if (drive.state === PROPULSION_STATES.COOLDOWN) return;
    }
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

  /**
   * True while the ship should still move with its departure frame: during
   * charging and until the first cruise movement step.
   */
  isHoldingDeparture(entity) {
    return (
      this.targets.get(entity)?.departing === true ||
      this.world.getComponent(entity, PropulsionStateComponent)?.state ===
        PROPULSION_STATES.CRUISE_CHARGING
    );
  }

  /** Returns this step's share of the linearly fading departure velocity. */
  consumeCarry(targetState, delta) {
    const carry = targetState?.carry;
    const seconds = this.config.departureCarrySeconds;
    if (!carry || carry.elapsed >= seconds) return new THREE.Vector3();
    const step = carry.velocity
      .clone()
      .multiplyScalar((1 - carry.elapsed / seconds) * delta);
    carry.elapsed += delta;
    return step;
  }

  finishDisengage(entity) {
    const drive = this.getDrive(entity);
    const stationVelocity = this.targets.get(entity)?.exitStationVelocity;
    const arrivalDestinationId =
      this.targets.get(entity)?.arrivalDestinationId ?? null;
    drive.cruiseSpeed = 0;
    drive.cruiseInfluenceName = null;
    drive.cruiseLockName = null;
    this.world.getComponent(entity, SpaceshipFlightComponent).speed = 0;
    drive.state = PROPULSION_STATES.COOLDOWN;
    drive.cooldownRemaining = this.config.cooldownSeconds;
    drive.progress = 0;
    this.elapsed.delete(entity);
    this.targets.delete(entity);
    this.setExternalMovement(entity, false);
    if (stationVelocity) this.onStationArrival(entity, stationVelocity);
    else this.onExit(entity, null);
    this.clearArrivedDestination(entity, arrivalDestinationId);
  }

  finishArrival(entity, stationVelocity = null) {
    const drive = this.getDrive(entity);
    if (this.config.proximityEnabled && !drive.warning) {
      drive.warning = 'CRUISE AUTOMATIC EXIT: SAFETY APPROACH';
    }
    drive.cruiseSpeed = 0;
    drive.cruiseInfluenceName = null;
    drive.cruiseLockName = null;
    this.world.getComponent(entity, SpaceshipFlightComponent).speed = 0;
    drive.state = PROPULSION_STATES.COOLDOWN;
    drive.cooldownRemaining = this.config.cooldownSeconds;
    drive.progress = 0;
    const targetState = this.targets.get(entity);
    const destinationId = targetState?.destinationId ?? null;
    const arrivalDestinationId = targetState?.cancelling
      ? targetState.arrivalDestinationId
      : destinationId;
    this.elapsed.delete(entity);
    this.targets.delete(entity);
    this.setExternalMovement(entity, false);
    if (stationVelocity) this.onStationArrival(entity, stationVelocity);
    else this.onExit(entity, destinationId);
    this.clearArrivedDestination(entity, arrivalDestinationId);
  }

  clearArrivedDestination(entity, destinationId) {
    const drive = this.getDrive(entity);
    if (!destinationId || drive.destinationId !== destinationId) return;
    drive.destinationId = null;
    drive.destinationName = null;
    this.onTargetArrival(entity, destinationId);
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
        (target.kind === 'station'
          ? this.config.stationArrivalDistance
          : (target.radiusMetres ?? 0) + this.getAdditionalClearance()),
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

  resolveSafetyBodies(delta, positionComponent) {
    const bodies = this.getSafetyBodies(delta);
    if (!Array.isArray(bodies)) {
      throw new TypeError('Cruise safety-body provider must return an array.');
    }

    return bodies.map((body) => {
      if (
        !body?.id ||
        !(body.position instanceof SegmentedPosition) ||
        !(body.nextPosition instanceof SegmentedPosition) ||
        !Number.isFinite(body.radiusMetres) ||
        body.radiusMetres < 0 ||
        (body.safetyRadiusMetres !== undefined &&
          (!Number.isFinite(body.safetyRadiusMetres) ||
            body.safetyRadiusMetres < body.radiusMetres))
      ) {
        throw new TypeError(
          'Cruise safety bodies require an ID, swept positions and radius.',
        );
      }
      return {
        id: body.id,
        name: body.name ?? body.id,
        kind: body.kind,
        radiusMetres: body.radiusMetres,
        safetyRadiusMetres: body.safetyRadiusMetres ?? body.radiusMetres,
        position: this.destinationPosition(
          { ...body, position: body.position },
          positionComponent.frameId,
        ),
        nextPosition: this.destinationPosition(
          { ...body, position: body.nextPosition },
          positionComponent.frameId,
        ),
      };
    });
  }

  safetyRadius(body) {
    return body.kind === 'station'
      ? this.config.stationArrivalDistance
      : body.safetyRadiusMetres + this.getAdditionalClearance();
  }

  isStationPathObstructed(
    position,
    destination,
    departureBody,
    bodies,
    destinationId,
  ) {
    const offset = destination.relativeTo(position.position);
    const distance = offset.length();
    if (distance <= this.config.stationArrivalDistance) return false;
    const path = offset.multiplyScalar(
      (distance - this.config.stationArrivalDistance) / distance,
    );
    return bodies.some((body) => {
      if (body.kind === 'station' && body.id === destinationId) return false;
      const relative = body.position.relativeTo(position.position);
      if (
        (body.id === departureBody || body.kind === 'station') &&
        relative.length() < this.safetyRadius(body) &&
        relative.dot(path) < 0
      )
        return false;
      return (
        segmentSphereEntryFraction(
          relative,
          path.clone().negate(),
          this.safetyRadius(body),
        ) !== null
      );
    });
  }

  isWithinBrakingDistance(body, shipPosition, forward, speed, delta, carryStep) {
    if (speed <= 0 || delta <= 0) return false;
    const bodyVelocity = body.nextPosition
      .relativeTo(body.position)
      .multiplyScalar(1 / delta);
    const relativePosition = body.position.relativeTo(shipPosition);
    const relativeVelocity = bodyVelocity.addScaledVector(forward, -speed);
    if (carryStep) relativeVelocity.addScaledVector(carryStep, -1 / delta);
    if (
      relativePosition.length() <= this.safetyRadius(body) &&
      relativePosition.dot(relativeVelocity) > 0
    ) {
      return false;
    }
    const contactTime = timeToSphereEntry(
      relativePosition,
      relativeVelocity,
      this.safetyRadius(body),
    );
    return (
      contactTime !== null &&
      contactTime <= speed / this.config.deceleration + delta
    );
  }

  getEntrySpeed() {
    return Math.max(
      this.config.initialSpeed,
      this.config.proximityEnabled ? this.config.proximityMinimumSpeed : 0,
    );
  }

  getAdditionalClearance() {
    return (
      this.config.arrivalSafetyDistance +
      this.config.terrainClearanceMetres +
      this.config.atmosphereClearanceMetres
    );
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
    if (enabled) flight.strafeVelocity.set(0, 0);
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

function segmentSphereEntryFraction(start, movement, radius) {
  const radiusSquared = radius ** 2;
  const c = start.lengthSq() - radiusSquared;
  if (c <= 0) return 0;
  const a = movement.lengthSq();
  if (a === 0) return null;
  const b = 2 * start.dot(movement);
  const discriminant = b ** 2 - 4 * a * c;
  if (discriminant < 0) return null;
  const fraction = (-b - Math.sqrt(discriminant)) / (2 * a);
  return fraction >= 0 && fraction <= 1 ? fraction : null;
}

function timeToSphereEntry(position, velocity, radius) {
  const c = position.lengthSq() - radius ** 2;
  if (c <= 0) return 0;
  const a = velocity.lengthSq();
  if (a === 0) return null;
  const b = 2 * position.dot(velocity);
  const discriminant = b ** 2 - 4 * a * c;
  if (discriminant < 0) return null;
  const time = (-b - Math.sqrt(discriminant)) / (2 * a);
  return time >= 0 ? time : null;
}

function validateConfig(config) {
  for (const [key, value] of Object.entries(config)) {
    if (key === 'proximityEnabled' || key === 'autoSteer') {
      if (typeof value !== 'boolean') {
        throw new TypeError(`Cruise configuration ${key} must be boolean.`);
      }
      continue;
    }
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`Cruise configuration ${key} must be nonnegative.`);
    }
  }
  if (
    config.chargingSeconds < 0 ||
    config.maximumSpeed <= 0 ||
    config.initialSpeed > config.maximumSpeed ||
    config.acceleration <= 0 ||
    config.deceleration <= 0 ||
    config.metresPerLocalUnit <= 0 ||
    config.proximityDistanceMetres <= 0 ||
    config.proximityExponent <= 0 ||
    config.aimAssistResponse <= 0 ||
    config.aimAssistReleaseDegrees <= 0 ||
    config.aimAssistReleaseDegrees > 180 ||
    (config.proximityEnabled &&
      config.proximityMinimumSpeed > config.maximumSpeed)
  ) {
    throw new RangeError(
      'Cruise speed, acceleration, and scales must be positive.',
    );
  }
  return Object.freeze(config);
}
