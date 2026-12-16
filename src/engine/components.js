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
