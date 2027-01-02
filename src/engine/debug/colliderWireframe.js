import * as THREE from 'three';

/** Draws line-segment vertices, such as a physics world's collider outlines. */
export class ColliderWireframe {
  constructor(scene, { color = 0x8ef4de } = {}) {
    this.material = new THREE.LineBasicMaterial({ color, fog: false });
    this.lines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      this.material,
    );
    this.lines.frustumCulled = false;
    this.capacity = 0;
    scene.add(this.lines);
  }

  /** `offset` moves simulation-time vertices to their rendered position. */
  update(vertices, offset) {
    if (vertices.length > this.capacity) {
      // Disposal frees the outgrown GPU buffer.
      this.lines.geometry.dispose();
      this.lines.geometry = new THREE.BufferGeometry();
      this.capacity = vertices.length * 2;
      this.lines.geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(
          new Float32Array(this.capacity),
          3,
        ).setUsage(THREE.DynamicDrawUsage),
      );
    }
    const position = this.lines.geometry.getAttribute('position');
    if (position) {
      position.array.set(vertices);
      position.needsUpdate = true;
    }
    this.lines.geometry.setDrawRange(0, vertices.length / 3);
    if (offset) this.lines.position.copy(offset);
    else this.lines.position.set(0, 0, 0);
  }

  dispose() {
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    this.material.dispose();
  }
}
