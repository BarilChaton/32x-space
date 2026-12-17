import * as THREE from 'three';

/** Frame-rate-independent cockpit/chase camera, with ship-independent look offsets. */
export class FlightCamera {
  constructor(
    camera,
    {
      chaseOffset = [0, 3, 10],
      cockpitOffset = [0, 0.8, -1],
      positionSmoothing = 5,
      rotationSmoothing = 8,
    } = {},
  ) {
    this.camera = camera;
    this.chaseOffset = new THREE.Vector3(...chaseOffset);
    this.cockpitOffset = new THREE.Vector3(...cockpitOffset);
    this.positionSmoothing = positionSmoothing;
    this.rotationSmoothing = rotationSmoothing;
    this.mode = 'chase';
    this.look = { yaw: 0, pitch: 0 };
    this.initialized = false;
  }

  /** Toggles cockpit/chase mode. */
  toggle() {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
    this.initialized = false;
  }

  /** Follows a transform without mutating it. Look angles are in radians. */
  update(delta, transform, cockpitPose) {
    const offset =
      this.mode === 'chase'
        ? this.chaseOffset
        : (cockpitPose?.position ?? this.cockpitOffset);
    const targetPosition = offset
      .clone()
      .applyQuaternion(transform.rotation)
      .add(transform.position);
    const look = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'),
    );
    const targetRotation = transform.rotation.clone();
    if (this.mode === 'cockpit' && cockpitPose)
      targetRotation.multiply(cockpitPose.rotation);
    targetRotation.multiply(look);
    if (!this.initialized) {
      this.camera.position.copy(targetPosition);
      this.camera.quaternion.copy(targetRotation);
      this.initialized = true;
    } else {
      this.camera.position.lerp(
        targetPosition,
        1 - Math.exp(-this.positionSmoothing * delta),
      );
      this.camera.quaternion.slerp(
        targetRotation,
        1 - Math.exp(-this.rotationSmoothing * delta),
      );
    }
  }
}
