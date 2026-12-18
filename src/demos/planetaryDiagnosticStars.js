import * as THREE from 'three';

/** Fixed magenta test stars behind the body, with off-limb visibility controls. */
export class PlanetaryDiagnosticStars {
  constructor(resourceManager) {
    this.resourceManager = resourceManager;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(new Float32Array(81 * 3), 3),
    );
    this.material = new THREE.PointsMaterial({
      color: 0xff00ff,
      size: 5,
      sizeAttenuation: false,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    resourceManager.acquire(this.geometry, this);
    resourceManager.acquire(this.material, this);
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = 'Diagnostic background stars';
    this.points.frustumCulled = false;
  }

  update(camera, radiusMetres) {
    const distance = radiusMetres * 12;
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const center = camera.position.clone().addScaledVector(forward, distance);
    const positions = this.geometry.getAttribute('position');
    let index = 0;
    for (let y = -4; y <= 4; y += 1) {
      for (let x = -4; x <= 4; x += 1) {
        const point = center
          .clone()
          .addScaledVector(right, x * distance * 0.1)
          .addScaledVector(up, y * distance * 0.1);
        positions.setXYZ(index++, point.x, point.y, point.z);
      }
    }
    positions.needsUpdate = true;
  }

  dispose() {
    this.points.removeFromParent();
    this.resourceManager.releaseOwner(this);
  }
}
