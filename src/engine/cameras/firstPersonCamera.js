import * as THREE from 'three';

/** Reusable first-person camera following any world-space character transform. */
export class FirstPersonCamera {
  constructor(
    camera,
    {
      eyeOffset = [0, 0, 0],
      fieldOfView,
      headBob = false,
      crouchSmoothing = 12,
    } = {},
  ) {
    this.camera = camera;
    this.eyeOffset = new THREE.Vector3(...eyeOffset);
    this.look = { yaw: 0, pitch: 0 };
    this.headBob = headBob;
    this.crouchSmoothing = crouchSmoothing;
    this.eyeHeight = null;
    this.bobPhase = 0;
    if (fieldOfView !== undefined) {
      camera.fov = fieldOfView;
      camera.updateProjectionMatrix();
    }
  }

  /** Updates the camera without modifying the character's pose. */
  update(transform, delta = 0, character = null) {
    let height = 0;
    let maximumHeight = Infinity;
    if (character) {
      const { config } = character;
      const target = character.crouched
        ? config.crouchingHalfHeight
        : config.standingHalfHeight;
      maximumHeight = target + config.radius - config.offset;
      this.eyeHeight ??= target;
      this.eyeHeight +=
        (target - this.eyeHeight) *
        (1 - Math.exp(-this.crouchSmoothing * delta));
      this.bobPhase += delta * character.speed * 2;
      height =
        this.eyeHeight +
        (this.headBob && character.grounded
          ? Math.sin(this.bobPhase) * Math.min(character.speed * 0.008, 0.04)
          : 0);
      this.look.pitch = character.pitch;
    }
    this.camera.position
      .copy(this.eyeOffset)
      .setY(Math.min(this.eyeOffset.y + height, maximumHeight))
      .applyQuaternion(transform.rotation)
      .add(transform.position);
    const look = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'),
    );
    this.camera.quaternion.copy(transform.rotation).multiply(look);
  }
}
