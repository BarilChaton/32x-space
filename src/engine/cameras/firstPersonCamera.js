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
    this.walkingMotion = false;
    this.walkMotionPhase = 0;
    this.walkMotionAmount = 0;
    this.hasBeenGrounded = false;
    this.wasGrounded = false;
    this.airborneTime = 0;

    this.landingTime = 0;
    this.landingDuration = 0.32;
    this.landingStrength = 0;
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

    if (this.walkingMotion) {
      const dt = Math.min(Math.max(delta, 0), 0.05);

      const grounded = Boolean(character?.grounded);

      if (grounded) {
        if (
          this.hasBeenGrounded &&
          !this.wasGrounded &&
          this.airborneTime > 0.1
        ) {
          // A longer fall produces a slightly stronger landing dip.
          this.landingStrength = THREE.MathUtils.clamp(
            this.airborneTime / 0.8,
            0.35,
            1,
          );

          this.landingTime = this.landingDuration;
        }

        this.hasBeenGrounded = true;
        this.airborneTime = 0;
      } else if (this.hasBeenGrounded) {
        this.airborneTime += dt;
      }

      this.wasGrounded = grounded;

      const walking =
        character?.grounded &&
          Number.isFinite(character.speed)
          ? THREE.MathUtils.clamp(character.speed / 4, 0, 1)
          : 0;

      // Smoothly fade movement in and out.
      this.walkMotionAmount = THREE.MathUtils.lerp(
        this.walkMotionAmount,
        walking,
        1 - Math.exp(-10 * dt),
      );

      this.walkMotionPhase += dt * (7 + walking * 3);

      const amount = this.walkMotionAmount;
      const phase = this.walkMotionPhase;

      // Small movements in camera-local space.
      const offset = new THREE.Vector3(
        Math.sin(phase) * 0.008 * amount,
        Math.abs(Math.cos(phase)) * 0.012 * amount,
        0,
      );

      this.camera.position.add(
        offset.applyQuaternion(this.camera.quaternion),
      );

      const rotation = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          Math.sin(phase * 2) * 0.0025 * amount,
          0,
          Math.sin(phase) * 0.004 * amount,
          'YXZ',
        ),
      );

      this.camera.quaternion.multiply(rotation);

      if (this.landingTime > 0) {
        this.landingTime = Math.max(0, this.landingTime - dt);

        const progress =
          1 - this.landingTime / this.landingDuration;

        // Starts at zero, dips, then returns smoothly to zero.
        const impact =
          Math.sin(progress * Math.PI) * this.landingStrength;

        const landingOffset = new THREE.Vector3(
          0,
          -0.035 * impact,
          0,
        );

        this.camera.position.add(
          landingOffset.applyQuaternion(this.camera.quaternion),
        );

        const landingRotation = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            -0.012 * impact,
            0,
            0,
            'YXZ',
          ),
        );

        this.camera.quaternion.multiply(landingRotation);
      }
    }
  }
}
