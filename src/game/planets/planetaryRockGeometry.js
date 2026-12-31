import * as THREE from 'three';
import { SeededRandom } from '../../engine/procedural/index.js';

/** Shared low-poly silhouettes; equal vertices use equal displacement. */
export function createRockGeometry(index) {
  if (!Number.isInteger(index) || index < 0 || index >= 50)
    throw new RangeError('Invalid rock shape');

  const random = new SeededRandom(index + 9001);
  const coefficients = Array.from({ length: 9 }, () => random.float(-1, 1));

  // Five families, each with ten distinct irregular forms.
  const proportions = [
    [1, 0.65, 1],
    [0.65, 1, 0.65],
    [1, 0.8, 0.45],
    [0.5, 1, 0.9],
    [0.8, 0.9, 0.8],
  ][Math.floor(index / 10)];

  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const positions = geometry.getAttribute('position');

  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);

    const factor =
      0.72 +
      0.22 *
        Math.sin(
          x * 3 * coefficients[0] +
            y * 4 * coefficients[1] +
            z * 5 * coefficients[2] +
            coefficients[3],
        );

    positions.setXYZ(
      i,
      x * factor * proportions[0] * (0.65 + 0.35 * Math.abs(coefficients[4])),
      y * factor * proportions[1] * (0.65 + 0.35 * Math.abs(coefficients[5])),
      z * factor * proportions[2] * (0.65 + 0.35 * Math.abs(coefficients[6])),
    );
  }

  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
