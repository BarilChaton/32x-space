import * as THREE from 'three';

/** Frame-rate-independent cockpit/chase camera, with ship-independent look offsets. */
export class FlightCamera {
  constructor(
    camera,
    {
      chaseOffset = [0, 6, 36],
      cockpitOffset = [0, 1.8, -7],
      positionSmoothing = 5,
      rotationSmoothing = 8,
      cockpitSwayDistance = 0.06,
      cockpitSwayRoll = 0.02,
      cockpitSwayAngle = 0.006,
      cockpitSwaySmoothing = 6,
    } = {},
  ) {
    this.camera = camera;
    this.chaseOffset = new THREE.Vector3(...chaseOffset);
    this.cockpitOffset = new THREE.Vector3(...cockpitOffset);
    this.positionSmoothing = positionSmoothing;
    this.rotationSmoothing = rotationSmoothing;
    this.cockpitSwayDistance = cockpitSwayDistance;
    this.cockpitSwayRoll = cockpitSwayRoll;
    this.cockpitSwayAngle = cockpitSwayAngle;
    this.cockpitSwaySmoothing = cockpitSwaySmoothing;
    this.smoothedOffset = new THREE.Vector3();
    this.smoothedRotation = new THREE.Quaternion();
    this.smoothedLook = new THREE.Quaternion();
    /** Camera position before sway, and its orientation without free look. */
    this.eyePosition = new THREE.Vector3();
    this.bodyRotation = new THREE.Quaternion();
    this.sway = new THREE.Vector2();
    this.swayOffset = new THREE.Vector3();
    this.swayEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.swayRotation = new THREE.Quaternion();
    this.mode = 'chase';
    this.look = { yaw: 0, pitch: 0 };
    this.initialized = false;
  }

  /** Toggles cockpit/chase mode. */
  toggle() {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
    this.initialized = false;
  }

  /**
   * Follows a transform without mutating it. Look angles are in radians;
   * optional steering is a ship-local vector with pitch and yaw in x and y.
   * Optional local collision half-extents keep chase framing outside the ship.
   */
  update(delta, transform, cockpitPose, steering, halfExtents) {
    const offset =
      this.mode === 'chase'
        ? this.getChaseOffset(halfExtents)
        : (cockpitPose?.position ?? this.cockpitOffset);
    const targetOffset = offset.clone().applyQuaternion(transform.rotation);
    const look = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'),
    );
    const targetRotation = transform.rotation.clone();
    if (this.mode === 'cockpit' && cockpitPose)
      targetRotation.multiply(cockpitPose.rotation);
    targetRotation.multiply(look);
    if (!this.initialized) {
      this.smoothedOffset.copy(targetOffset);
      this.smoothedRotation.copy(targetRotation);
      this.smoothedLook.copy(look);
      this.sway.set(0, 0);
      this.initialized = true;
    } else {
      this.smoothedOffset.lerp(
        targetOffset,
        1 - Math.exp(-this.positionSmoothing * delta),
      );
      this.smoothedRotation.slerp(
        targetRotation,
        1 - Math.exp(-this.rotationSmoothing * delta),
      );
      this.smoothedLook.slerp(
        look,
        1 - Math.exp(-this.rotationSmoothing * delta),
      );
    }
    this.camera.position.copy(transform.position).add(this.smoothedOffset);
    this.camera.quaternion.copy(this.smoothedRotation);
    this.eyePosition.copy(this.camera.position);
    this.bodyRotation
      .copy(this.smoothedLook)
      .invert()
      .premultiply(this.smoothedRotation);
    if (this.mode === 'cockpit') {
      const pitch = THREE.MathUtils.clamp(steering?.x ?? 0, -1, 1);
      const yaw = THREE.MathUtils.clamp(steering?.y ?? 0, -1, 1);
      const blend = 1 - Math.exp(-this.cockpitSwaySmoothing * delta);
      this.sway.x += (yaw - this.sway.x) * blend;
      this.sway.y += (-pitch - this.sway.y) * blend;
      this.swayOffset
        .set(this.sway.x, this.sway.y, 0)
        .multiplyScalar(this.cockpitSwayDistance);
      if (cockpitPose) this.swayOffset.applyQuaternion(cockpitPose.rotation);
      this.camera.position.add(
        this.swayOffset.applyQuaternion(transform.rotation),
      );
      this.camera.quaternion.multiply(
        this.swayRotation.setFromEuler(
          this.swayEuler.set(
            this.sway.y * this.cockpitSwayAngle,
            -this.sway.x * this.cockpitSwayAngle,
            -this.sway.x * this.cockpitSwayRoll,
          ),
        ),
      );
    } else {
      this.sway.set(0, 0);
    }
  }

  getChaseOffset(halfExtents) {
    if (!halfExtents) return this.chaseOffset;
    if (
      ![halfExtents.x, halfExtents.y, halfExtents.z].every((value) =>
        Number.isFinite(value) && value > 0) ||
      !Number.isFinite(this.camera.fov) || this.camera.fov <= 0 || this.camera.fov >= 180 ||
      !Number.isFinite(this.camera.aspect) || this.camera.aspect <= 0 ||
      !Number.isFinite(this.chaseOffset.length()) || this.chaseOffset.length() === 0
    ) throw new TypeError('Chase framing requires positive bounds, a chase offset and a perspective camera.');
    const vertical = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
    const distance = Math.hypot(halfExtents.x, halfExtents.y, halfExtents.z) /
      Math.sin(Math.min(vertical, horizontal)) * 1.1;
    if (distance <= this.chaseOffset.length()) return this.chaseOffset;
    return this.chaseOffset.clone().setLength(distance);
  }
}
