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
      !(center instanceof THREE.Vector3)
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
    if (!(localPosition instanceof THREE.Vector3)) {
      throw new TypeError(
        'Radial gravity sampling requires a THREE.Vector3 position.',
      );
    }
    const offset = localPosition.clone().sub(this.center);
    const distance = offset.length();
    if (distance === 0) offset.set(0, 1, 0);
    else offset.divideScalar(distance);
    const safeDistance = Math.max(distance, this.radiusMetres * 0.01);
    const magnitude =
      this.surfaceGravityMS2 * (this.radiusMetres / safeDistance) ** 2;
    return offset.multiplyScalar(-magnitude);
  }
}
