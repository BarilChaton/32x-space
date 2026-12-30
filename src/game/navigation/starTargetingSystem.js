import * as THREE from 'three';
import { SegmentedPosition } from '../../engine/coordinates/astronomicalCoordinates.js';

const SHIP_FORWARD = new THREE.Vector3(0, 0, -1);

/** Converts generated sector coordinates through the engine's astronomical frames. */
export function calculateStarDirection(
  coordinates,
  universe,
  fromSystemId,
  toSystemId,
) {
  const from = universe.query.findByIdentifier(fromSystemId);
  const to = universe.query.findByIdentifier(toSystemId);
  if (!from || !to)
    throw new RangeError('Unknown star system direction endpoint.');

  const fromPosition = coordinates.toUniverse(
    SegmentedPosition.from(from.positionLy, 'lightYears', {
      segmentSize: coordinates.segmentSize,
    }),
    'sector',
  );
  const toPosition = coordinates.toUniverse(
    SegmentedPosition.from(to.positionLy, 'lightYears', {
      segmentSize: coordinates.segmentSize,
    }),
    'sector',
  );
  const direction = toPosition.relativeTo(fromPosition);
  if (direction.lengthSq() > 0) direction.normalize();
  return direction;
}

/** Selects navigable systems by angular alignment with the ship, not the camera. */
export class StarTargetingSystem {
  constructor(
    universe,
    coordinates,
    navigation,
    { toleranceDegrees = 2, hysteresisDegrees = 0.8 } = {},
  ) {
    if (!universe?.systems || !coordinates || !navigation) {
      throw new TypeError(
        'StarTargetingSystem requires universe navigation data.',
      );
    }
    if (
      !Number.isFinite(toleranceDegrees) ||
      toleranceDegrees <= 0 ||
      !Number.isFinite(hysteresisDegrees) ||
      hysteresisDegrees < 0
    ) {
      throw new RangeError('Targeting angles must be positive finite degrees.');
    }
    this.universe = universe;
    this.coordinates = coordinates;
    this.navigation = navigation;
    this.toleranceRadians = THREE.MathUtils.degToRad(toleranceDegrees);
    this.hysteresisRadians = THREE.MathUtils.degToRad(hysteresisDegrees);
    this.directions = new Map();
    this.refresh();
  }

  refresh() {
    this.directions.clear();
    for (const system of this.universe.systems) {
      if (system.id === this.navigation.currentSystemId) continue;
      if (!this.navigation.isWithinJumpRange(system.id)) continue;
      this.directions.set(
        system.id,
        calculateStarDirection(
          this.coordinates,
          this.universe,
          this.navigation.currentSystemId,
          system.id,
        ),
      );
    }
  }

  update(shipRotation) {
    if (!shipRotation?.isQuaternion) {
      throw new TypeError('Star targeting requires the ship world rotation.');
    }
    const forward = SHIP_FORWARD.clone()
      .applyQuaternion(shipRotation)
      .normalize();
    const current = this.navigation.candidateId;
    if (current && this.directions.has(current)) {
      const direction = this.directions.get(current);
      if (
        angularSeparation(forward, direction) <=
        this.toleranceRadians + this.hysteresisRadians
      ) {
        return this.navigation.setCandidate(current);
      }
    }

    let bestId = null;
    let bestAngle = this.toleranceRadians;
    for (const [systemId, direction] of this.directions) {
      const angle = angularSeparation(forward, direction);
      if (angle < bestAngle) {
        bestId = systemId;
        bestAngle = angle;
      }
    }
    this.navigation.setCandidate(bestId);
    return this.navigation.candidate;
  }

  getAngle(systemId, shipRotation) {
    const direction =
      this.directions.get(systemId) ??
      (systemId !== this.navigation.currentSystemId &&
      this.navigation.systemsById.has(systemId)
        ? calculateStarDirection(
            this.coordinates,
            this.universe,
            this.navigation.currentSystemId,
            systemId,
          )
        : null);
    if (!direction) return Infinity;
    const forward = SHIP_FORWARD.clone()
      .applyQuaternion(shipRotation)
      .normalize();
    return angularSeparation(forward, direction);
  }
}

export function angularSeparation(left, right) {
  const leftDirection = left.clone().normalize();
  const rightDirection = right.clone().normalize();
  return Math.acos(
    THREE.MathUtils.clamp(leftDirection.dot(rightDirection), -1, 1),
  );
}
