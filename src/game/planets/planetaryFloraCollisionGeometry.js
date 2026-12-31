import * as THREE from 'three';

/** Records a conservative oriented box in a source geometry's coordinates. */
export function floraCollisionBox(geometry, centre, rotation, halfExtents) {
  geometry.userData.floraCollisionParts = [
    {
      centre: centre.clone(),
      rotation: rotation.clone(),
      halfExtents: halfExtents.clone(),
    },
  ];
  return geometry;
}

/** Copies structural boxes before visual geometries are merged and disposed. */
export function mergeFloraCollisionParts(result, geometries) {
  result.userData.floraCollisionParts = geometries.flatMap((geometry) => {
    if (geometry.userData.floraCollisionParts)
      return geometry.userData.floraCollisionParts;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || box.isEmpty()) return [];
    return [
      {
        centre: box.getCenter(new THREE.Vector3()),
        rotation: new THREE.Quaternion(),
        halfExtents: box
          .getSize(new THREE.Vector3())
          .multiply(new THREE.Vector3(0.325, 0.5, 0.325)),
      },
    ];
  });
  return result;
}

/** Approximates a round hollow structure with separate tangent boxes. */
export function floraCollisionRing(
  geometry,
  centre,
  radius,
  thickness,
  vertical,
  height = 0,
) {
  const count = height ? 4 : 8;
  const points = Array.from({ length: count }, (_, i) => {
    const angle = (i * Math.PI * 2) / count;
    return vertical
      ? new THREE.Vector3(
          Math.cos(angle) * radius,
          Math.sin(angle) * radius,
          0,
        ).add(centre)
      : new THREE.Vector3(
          Math.cos(angle) * radius,
          0,
          Math.sin(angle) * radius,
        ).add(centre);
  });
  geometry.userData.floraCollisionParts = points.map((point, index) => {
    const next = points[(index + 1) % count];
    if (height) {
      const x = next.clone().sub(point).normalize();
      const y = new THREE.Vector3(0, 1, 0);
      const z = x.clone().cross(y);
      return {
        centre: point.clone().add(next).multiplyScalar(0.5),
        rotation: new THREE.Quaternion().setFromRotationMatrix(
          new THREE.Matrix4().makeBasis(x, y, z),
        ),
        halfExtents: new THREE.Vector3(
          point.distanceTo(next) / 2,
          height / 2,
          thickness,
        ),
      };
    }
    const direction = next.clone().sub(point);
    return {
      centre: point.clone().add(next).multiplyScalar(0.5),
      rotation: new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        direction.clone().normalize(),
      ),
      halfExtents: new THREE.Vector3(
        thickness,
        direction.length() / 2,
        thickness,
      ),
    };
  });
  return geometry;
}
