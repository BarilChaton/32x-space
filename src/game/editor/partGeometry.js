import * as THREE from 'three';
import { createRockGeometry } from '../planets/planetaryRockGeometry.js';

/** Builds owned low-poly geometry from an editor part's shape parameters. */
export function createPartGeometry(part) {
  let geometry;
  if (part.type === 'rock') geometry = createRockGeometry(0);
  else if (['bulb', 'cockpit'].includes(part.type))
    geometry = new THREE.IcosahedronGeometry(0.5, 0);
  else if (['engine', 'stem', 'branch'].includes(part.type))
    geometry = new THREE.CylinderGeometry(0.35, 0.5, 1, 6);
  else if (['shard', 'leaf', 'fin'].includes(part.type))
    geometry = new THREE.ConeGeometry(0.5, 1, 4);
  else geometry = new THREE.BoxGeometry(1, 1, 1);
  const positions = geometry.getAttribute('position');
  const { width, height, length, taper, angle } = part.shape;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const factor = 1 + (taper - 1) * (y + 0.5);
    positions.setXYZ(
      i,
      x * width * factor +
        y * height * Math.tan(THREE.MathUtils.degToRad(angle)),
      y * height,
      z * length * factor,
    );
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
