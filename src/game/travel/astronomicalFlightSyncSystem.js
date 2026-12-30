import * as THREE from 'three';
import {
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../../engine/coordinates/astronomicalCoordinates.js';
import { TransformComponent } from '../../engine/ecs/components.js';
import { SpaceshipFlightComponent } from '../../engine/controllers/flightSystem.js';

/** Bridges conventional render-space ship movement into authoritative coordinates. */
export class AstronomicalFlightSyncSystem {
  constructor({
    entity,
    coordinates,
    floatingOrigin = null,
    metresPerLocalUnit = 1,
    isCarried = () => false,
  }) {
    if (
      !Number.isInteger(entity) ||
      !coordinates ||
      !Number.isFinite(metresPerLocalUnit) ||
      metresPerLocalUnit <= 0
    ) {
      throw new TypeError(
        'Astronomical flight sync requires a ship and a positive scale.',
      );
    }
    this.entity = entity;
    this.coordinates = coordinates;
    this.floatingOrigin = floatingOrigin;
    this.metresPerLocalUnit = metresPerLocalUnit;
    // Externally driven ships still publish movement inherited from a frame.
    this.isCarried = isCarried;
    this.previousPosition = null;
    this.previousAstronomicalPosition = null;
    this.previousOrigin = new THREE.Vector3();
  }

  initialize(world) {
    this.world = world;
    this.previousPosition = world
      .getComponent(this.entity, TransformComponent)
      .position.clone();
    this.previousAstronomicalPosition = world
      .getComponent(this.entity, AstronomicalPositionComponent)
      .position.clone();
    this.previousOrigin.copy(
      this.floatingOrigin?.origin ?? new THREE.Vector3(),
    );
  }

  fixedUpdate() {
    if (!this.world?.entities.has(this.entity)) return;
    const transform = this.world.getComponent(this.entity, TransformComponent);
    const flight = this.world.getComponent(
      this.entity,
      SpaceshipFlightComponent,
    );
    const astronomical = this.world.getComponent(
      this.entity,
      AstronomicalPositionComponent,
    );
    if (!transform || !flight || !astronomical) return;
    const origin = this.floatingOrigin?.origin ?? new THREE.Vector3();
    if (flight.externalMovement && !this.isCarried()) {
      this.previousPosition.copy(transform.position);
      this.previousAstronomicalPosition.copy(astronomical.position);
      this.previousOrigin.copy(origin);
      return;
    }
    // A drive can finish within this step after already writing both positions.
    const worldDelta = transform.position
      .clone()
      .sub(this.previousPosition)
      .add(origin.clone().sub(this.previousOrigin))
      .multiplyScalar(this.metresPerLocalUnit)
      .sub(astronomical.position.relativeTo(this.previousAstronomicalPosition));
    if (worldDelta.lengthSq() > 0) {
      astronomical.position.addMeters(worldDelta);
    }
    this.previousPosition.copy(transform.position);
    this.previousAstronomicalPosition.copy(astronomical.position);
    this.previousOrigin.copy(origin);
  }

  synchronize(position) {
    if (!(position instanceof SegmentedPosition)) {
      throw new TypeError(
        'Astronomical synchronization requires a segmented position.',
      );
    }
    const component = this.world.getComponent(
      this.entity,
      AstronomicalPositionComponent,
    );
    component.position.copy(position);
    this.previousAstronomicalPosition.copy(position);
    this.previousPosition.copy(
      this.world.getComponent(this.entity, TransformComponent).position,
    );
    this.previousOrigin.copy(
      this.floatingOrigin?.origin ?? new THREE.Vector3(),
    );
  }

  dispose() {
    this.world = null;
    this.previousPosition = null;
    this.previousAstronomicalPosition = null;
  }
}
