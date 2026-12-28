import * as THREE from 'three';

export class SuitMultiTool {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;

    this.tool = new THREE.Group();
    this.tool.visible = false;

    const bodyMaterial = new THREE.MeshBasicMaterial({
      color: 0x42666c,
      depthTest: false,
      depthWrite: false,
    });

    const darkMaterial = new THREE.MeshBasicMaterial({
      color: 0x203b43,
      depthTest: false,
      depthWrite: false,
    });

    const barrelMaterial = new THREE.MeshBasicMaterial({
      color: 0x748e8e,
      depthTest: false,
      depthWrite: false,
    });

    const displayMaterial = new THREE.MeshBasicMaterial({
      color: 0x66f5db,
      depthTest: false,
      depthWrite: false,
    });

    const addPart = (geometry, material, position) => {
      // Draw the tool after the transparent starfield.
      // Full opacity keeps the material visually solid.
      material.transparent = true;
      material.opacity = 1;

      const part = new THREE.Mesh(geometry, material);
      part.position.set(...position);
      part.renderOrder = 1000;
      this.tool.add(part);
      return part;
    };

    // Main tool body.
    addPart(
      new THREE.BoxGeometry(0.23, 0.13, 0.32),
      bodyMaterial,
      [0, 0, 0],
    );

    // Upper housing.
    addPart(
      new THREE.BoxGeometry(0.16, 0.05, 0.2),
      darkMaterial,
      [0, 0.085, -0.015],
    );

    // Grip.
    const grip = addPart(
      new THREE.BoxGeometry(0.075, 0.2, 0.085),
      darkMaterial,
      [0, -0.15, 0.09],
    );
    grip.rotation.x = -0.2;

    // Barrel points forward, along the camera's negative Z axis.
    addPart(
      new THREE.BoxGeometry(0.09, 0.075, 0.25),
      barrelMaterial,
      [0, 0.015, -0.25],
    );

    // Dark muzzle.
    addPart(
      new THREE.BoxGeometry(0.1, 0.085, 0.035),
      darkMaterial,
      [0, 0.015, -0.39],
    );

    // Small illuminated display on the side.
    addPart(
      new THREE.BoxGeometry(0.006, 0.035, 0.1),
      displayMaterial,
      [-0.119, 0.025, 0.02],
    );

    // A point at the end of the barrel for the beam to start from.
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.015, -0.415);
    this.tool.add(this.muzzle);

    this.scene.add(this.tool);

    const beamGeometry = new THREE.BufferGeometry();
    beamGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(6), 3),
    );

    const beamMaterial = new THREE.LineBasicMaterial({
      color: 0x85ffec,
      depthTest: false,
      depthWrite: false,
    });

    this.beam = new THREE.Line(beamGeometry, beamMaterial);
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 999;
    this.beam.visible = false;

    this.scene.add(this.beam);

    this.cameraPosition = new THREE.Vector3();
    this.cameraRotation = new THREE.Quaternion();
    this.muzzlePosition = new THREE.Vector3();

    // Position relative to the camera. We can adjust this after testing.
    this.cameraOffset = new THREE.Vector3(0.31, -0.25, -0.7);
  }

  update({ visible, mining, target }) {
    this.tool.visible = Boolean(visible);

    if (!visible) {
      this.beam.visible = false;
      return;
    }

    this.camera.updateWorldMatrix(true, false);
    this.camera.getWorldPosition(this.cameraPosition);
    this.camera.getWorldQuaternion(this.cameraRotation);

    this.tool.position
      .copy(this.cameraOffset)
      .applyQuaternion(this.cameraRotation)
      .add(this.cameraPosition);

    this.tool.quaternion.copy(this.cameraRotation);
    this.tool.updateWorldMatrix(true, true);

    this.beam.visible = Boolean(mining && target);

    if (!this.beam.visible) return;

    this.muzzle.getWorldPosition(this.muzzlePosition);

    if (!this.beamDebugged) {
      this.beamDebugged = true;
    }

    const positions = this.beam.geometry.getAttribute('position');

    // Keep the vertex coordinates small for accuracy on large planets.
    // The line object itself is positioned at the muzzle.
    this.beam.position.copy(this.muzzlePosition);

    positions.setXYZ(0, 0, 0, 0);

    positions.setXYZ(
      1,
      target.x - this.muzzlePosition.x,
      target.y - this.muzzlePosition.y,
      target.z - this.muzzlePosition.z,
    );

    positions.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.tool);
    this.scene.remove(this.beam);

    const geometries = new Set();
    const materials = new Set();

    this.tool.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);

      if (Array.isArray(object.material)) {
        for (const material of object.material) {
          materials.add(material);
        }
      } else if (object.material) {
        materials.add(object.material);
      }
    });

    geometries.add(this.beam.geometry);
    materials.add(this.beam.material);

    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }
}