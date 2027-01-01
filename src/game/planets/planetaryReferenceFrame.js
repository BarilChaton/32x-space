import * as THREE from 'three';
import { TransformComponent } from '../../engine/ecs/components.js';
import { ReferenceFrameComponent } from '../../engine/coordinates/referenceFrameSystem.js';

/** Returns the generated body's orientation and angular velocity in stellar axes. */
export function planetaryRotation(body, timeSeconds) {
  const period = (body.rotationPeriodHours ?? 24) * 3600;
  if (
    !Number.isFinite(period) ||
    period <= 0 ||
    !Number.isFinite(body.axialTiltRad ?? 0) ||
    !Number.isFinite(timeSeconds)
  ) {
    throw new RangeError(
      'Planetary rotation requires a finite tilt and positive period.',
    );
  }
  const spin = body.synchronousSpin;
  const orientation = spin
    ? synchronousOrientation(spin)
    : new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        body.axialTiltRad ?? 0,
      );
  const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(orientation);
  const angularSpeed = (2 * Math.PI) / period;
  return {
    rotation: orientation.multiply(
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        ((spin?.phaseRad ?? 0) + timeSeconds * angularSpeed) % (2 * Math.PI),
      ),
    ),
    angularVelocity: axis.multiplyScalar(angularSpeed),
  };
}

/** Points local +X at the parent when the orbit's mean anomaly is zero. */
function synchronousOrientation({ periapsis, quarterOrbit }) {
  const x = new THREE.Vector3(...periapsis).negate();
  const z = new THREE.Vector3(...quarterOrbit);
  const y = z.clone().cross(x);
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(x, y, z),
  );
}

/** Converts world vectors to the body's local axes. */
export function toPlanetLocal(vector, body) {
  return vector
    .clone()
    .applyQuaternion(
      (body.rotation ?? new THREE.Quaternion()).clone().invert(),
    );
}

/** Converts a body-local point to world coordinates. */
export function toPlanetWorld(position, body) {
  return position
    .clone()
    .applyQuaternion(body.rotation ?? new THREE.Quaternion())
    .add(body.position);
}

/** Carries a ship in a moving body frame while preserving inertial velocity on transitions. */
export class PlanetaryReferenceFrame {
  constructor({
    world,
    frames,
    entity,
    dynamics,
    enterRadius = 8,
    exitRadius = 10,
  }) {
    if (
      !Number.isFinite(enterRadius) ||
      !Number.isFinite(exitRadius) ||
      !(enterRadius > 0) ||
      !(exitRadius > enterRadius)
    ) {
      throw new RangeError(
        'Planet frame exit radius must exceed its entry radius.',
      );
    }
    this.world = world;
    this.frames = frames;
    this.entity = entity;
    this.dynamics = dynamics;
    this.enterRadius = enterRadius;
    this.exitRadius = exitRadius;
    this.parent = null;
  }

  /** Applies a frame change at the current world pose without changing world velocity. */
  setParent(parent, frameVelocity, { initial = false } = {}) {
    if (parent === this.parent) return;
    if (parent !== null && this.parent !== null) {
      throw new Error('Detach from the current planet before changing frames.');
    }
    if (this.parent !== null) {
      this.frames.detach(this.entity);
      this.dynamics.frameDrift.add(frameVelocity);
      this.parent = null;
    }
    if (parent !== null) {
      const transform = this.world.getComponent(
        this.entity,
        TransformComponent,
      );
      const frameTransform = this.world.getComponent(
        parent,
        TransformComponent,
      );
      this.frames.attach(this.entity, parent);
      const local = this.world.getComponent(
        this.entity,
        ReferenceFrameComponent,
      );
      const inverse = frameTransform.previousRotation.clone().invert();
      local.previousPosition
        .copy(transform.previousPosition)
        .sub(frameTransform.previousPosition)
        .applyQuaternion(inverse);
      local.previousRotation.copy(inverse).multiply(transform.previousRotation);
      if (!initial) this.dynamics.frameDrift.sub(frameVelocity);
      this.parent = parent;
    }
  }

  /** Stores ship-relative movement performed after the parent was synchronized. */
  commit() {
    if (this.parent === null) return;
    const transform = this.world.getComponent(this.entity, TransformComponent);
    const parent = this.world.getComponent(this.parent, TransformComponent);
    const local = this.world.getComponent(this.entity, ReferenceFrameComponent);
    const inverse = parent.rotation.clone().invert();
    local.position
      .copy(transform.position)
      .sub(parent.position)
      .applyQuaternion(inverse);
    local.rotation.copy(inverse).multiply(transform.rotation).normalize();
  }
}
