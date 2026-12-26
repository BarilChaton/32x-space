import * as THREE from 'three';

const SHIP_FORWARD = new THREE.Vector3(0, 0, -1);

/** Targets local stars, planets and moons from the ship's world orientation. */
export class LocalCelestialTargetingSystem {
  constructor(
    solarSystem,
    { toleranceDegrees = 2, hysteresisDegrees = 0.8, positionForBody },
  ) {
    if (
      !solarSystem ||
      typeof positionForBody !== 'function' ||
      !Number.isFinite(toleranceDegrees) ||
      toleranceDegrees <= 0 ||
      !Number.isFinite(hysteresisDegrees) ||
      hysteresisDegrees < 0
    ) {
      throw new TypeError(
        'Local targeting requires a system and valid targeting options.',
      );
    }
    this.solarSystem = solarSystem;
    this.positionForBody = positionForBody;
    this.toleranceRadians = THREE.MathUtils.degToRad(toleranceDegrees);
    this.hysteresisRadians = THREE.MathUtils.degToRad(hysteresisDegrees);
    this.bodies = [
      ...solarSystem.stars,
      ...solarSystem.planets,
      ...solarSystem.moons,
    ];
    this.candidate = null;
    this.candidateAngle = Infinity;
  }

  update(shipPosition, shipRotation, simulationTimeSeconds) {
    if (
      !shipPosition?.isVector3 ||
      !shipRotation?.isQuaternion ||
      !Number.isFinite(simulationTimeSeconds)
    ) {
      throw new TypeError(
        'Local targeting requires ship pose and simulation time.',
      );
    }
    const forward = SHIP_FORWARD.clone()
      .applyQuaternion(shipRotation)
      .normalize();
    const currentAngle = this.candidate
      ? this.getAngle(
          this.candidate,
          shipPosition,
          forward,
          simulationTimeSeconds,
        )
      : Infinity;
    if (
      this.candidate &&
      currentAngle <= this.toleranceRadians + this.hysteresisRadians
    ) {
      this.candidateAngle = currentAngle;
      return this.candidate;
    }
    this.candidate = null;
    this.candidateAngle = Infinity;
    for (const body of this.bodies) {
      const direction = this.getDirection(
        body,
        shipPosition,
        simulationTimeSeconds,
      );
      if (!direction) continue;
      const angle = angleBetween(forward, direction);
      if (angle < this.toleranceRadians && angle < this.candidateAngle) {
        this.candidate = body;
        this.candidateAngle = angle;
      }
    }
    return this.candidate;
  }

  getDirection(body, shipPosition, simulationTimeSeconds) {
    const position = this.positionForBody(body, simulationTimeSeconds);
    if (!position?.isVector3) {
      throw new TypeError(
        'Local body position providers must return Vector3 values.',
      );
    }

    const direction = position.sub(shipPosition);
    return direction.lengthSq() > 1e-12 ? direction.normalize() : null;
  }

  /** Returns stable, camera-relative navigation targets at their physical positions. */
  getTargets(observerPosition, simulationTimeSeconds) {
    return this.bodies.map((body) => {
      const position = this.positionForBody(body, simulationTimeSeconds);
      if (!position?.isVector3) {
        throw new TypeError(
          'Local body position providers must return Vector3 values.',
        );
      }
      const offset = position.sub(observerPosition);
      return {
        id: body.id,
        name: body.name ?? body.id,
        primary: body.id === this.solarSystem.stars[0]?.id,
        kind: this.solarSystem.stars.includes(body)
          ? 'STAR'
          : body.parentPlanetId
            ? 'MOON'
            : 'PLANET',
        distanceMetres: offset.length(),
        direction: offset.normalize(),
      };
    });
  }

  getAngle(body, shipPosition, forward, simulationTimeSeconds) {
    const direction = this.getDirection(
      body,
      shipPosition,
      simulationTimeSeconds,
    );
    return direction ? angleBetween(forward, direction) : Infinity;
  }
}

function angleBetween(left, right) {
  return Math.acos(THREE.MathUtils.clamp(left.dot(right), -1, 1));
}
