import * as THREE from 'three';

/** Position, quaternion rotation and scale for an entity. */
export class TransformComponent {
  constructor({
    position = new THREE.Vector3(),
    rotation = new THREE.Quaternion(),
    scale = new THREE.Vector3(1, 1, 1),
  } = {}) {
    this.position = position.clone();
    this.rotation = rotation.clone();
    this.scale = scale.clone();
    this.previousPosition = this.position.clone();
    this.previousRotation = this.rotation.clone();
    this.previousScale = this.scale.clone();
  }

  /** Resets render history after an intentional discontinuous pose change. */
  teleport({ position, rotation, scale } = {}) {
    if (position) this.position.copy(position);
    if (rotation) this.rotation.copy(rotation);
    if (scale) this.scale.copy(scale);
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
    this.previousScale.copy(this.scale);
  }

  /** Marks the current pose as the start of the next render interpolation. */
  capturePreviousPose() {
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
    this.previousScale.copy(this.scale);
  }
}

/** Three.js object displayed for an entity. */
export class MeshRendererComponent {
  constructor(object) {
    if (!object?.isObject3D) {
      throw new TypeError(
        'MeshRendererComponent requires a Three.js Object3D.',
      );
    }
    this.object = object;
  }
}

/** Linear velocity applied to an entity's transform. */
export class VelocityComponent {
  constructor(velocity = new THREE.Vector3()) {
    this.velocity = velocity.clone();
  }
}

/** Persistent identity independent of the world's runtime entity number. */
export class PersistentEntityComponent {
  constructor(id) {
    if (typeof id !== 'string' || !id.trim()) {
      throw new TypeError('Persistent entity IDs must be non-empty strings.');
    }
    this.id = id;
  }
}

/** Application-owned angular velocity in radians per second. */
export class AngularVelocityComponent {
  constructor(velocity = new THREE.Vector3()) {
    this.velocity = velocity.clone();
  }
}
