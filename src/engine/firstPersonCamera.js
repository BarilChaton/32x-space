import * as THREE from 'three';

/** Reusable first-person camera following any world-space character transform. */
export class FirstPersonCamera {
  constructor(camera, { eyeOffset = [0, 0, 0] } = {}) {
    this.camera = camera;
    this.eyeOffset = new THREE.Vector3(...eyeOffset);
    this.look = { yaw: 0, pitch: 0 };
  }

  /** Updates the camera without modifying the character's pose. */
  update(transform) {
    this.camera.position
      .copy(this.eyeOffset)
      .applyQuaternion(transform.rotation)
      .add(transform.position);
    const look = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'),
    );
    this.camera.quaternion.copy(transform.rotation).multiply(look);
  }
}
