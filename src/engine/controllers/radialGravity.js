import * as THREE from 'three';

/** Radial gravity field attached to a celestial body's local reference frame. */
export class RadialGravityComponent {
  constructor({
    radiusMetres,
    surfaceGravityMS2,
    center = new THREE.Vector3(),
  }) {
    if (
      !Number.isFinite(radiusMetres) ||
      radiusMetres <= 0 ||
      !Number.isFinite(surfaceGravityMS2) ||
      surfaceGravityMS2 < 0 ||
      !(center instanceof THREE.Vector3) ||
      !center.toArray().every(Number.isFinite)
    ) {
      throw new RangeError(
        'Radial gravity requires a positive radius and nonnegative surface gravity.',
      );
    }
    this.radiusMetres = radiusMetres;
    this.surfaceGravityMS2 = surfaceGravityMS2;
    this.center = center.clone();
  }

  /** Returns local-frame acceleration with inverse-square radial falloff. */
  getGravityAt(localPosition) {
    const up = this.getUpAt(localPosition);
    const distance = localPosition.distanceTo(this.center);
    const safeDistance = Math.max(distance, this.radiusMetres * 0.01);
    const magnitude =
      this.surfaceGravityMS2 * (this.radiusMetres / safeDistance) ** 2;
    return up.multiplyScalar(-magnitude);
  }

  /** Returns the outward direction in body-local coordinates. */
  getUpAt(localPosition) {
    if (
      !(localPosition instanceof THREE.Vector3) ||
      !localPosition.toArray().every(Number.isFinite)
    ) {
      throw new TypeError(
        'Radial gravity sampling requires a finite THREE.Vector3 position.',
      );
    }
    const offset = localPosition.clone().sub(this.center);
    return offset.lengthSq() === 0 ? offset.set(0, 1, 0) : offset.normalize();
  }
}
