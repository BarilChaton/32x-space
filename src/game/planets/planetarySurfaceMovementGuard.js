import * as THREE from 'three';
import { TransformComponent } from '../../engine/ecs/components.js';

/** Limits character movement to an already-published planetary collider cover. */
export class PlanetarySurfaceMovementGuard {
  constructor({ world, planetEntity, colliders }) {
    if (
      !world ||
      !world.getComponent(planetEntity, TransformComponent) ||
      typeof colliders?.covers !== 'function'
    ) {
      throw new TypeError(
        'A planet frame and collision coverage are required.',
      );
    }
    this.world = world;
    this.planetEntity = planetEntity;
    this.colliders = colliders;
  }

  /** Compatible with CharacterSystem's optional fixed-step movement filter. */
  filterMovement({ character, transform, movement, up }) {
    const planet = this.world.getComponent(
      this.planetEntity,
      TransformComponent,
    );
    if (!planet) throw new Error('Planet reference frame is unavailable.');
    const inverse = planet.rotation.clone().invert();
    const local = transform.position
      .clone()
      .sub(planet.position)
      .applyQuaternion(inverse);
    const margin =
      character.config.radius +
      character.config.stepWidth +
      character.config.offset;
    if (!this.colliders.covers(local, margin)) {
      character.velocity.set(0, 0, 0);
      return new THREE.Vector3();
    }
    const destination = local
      .clone()
      .add(movement.clone().applyQuaternion(inverse));
    if (this.colliders.covers(destination, margin)) return movement;
    return up.clone().multiplyScalar(movement.dot(up));
  }
}
