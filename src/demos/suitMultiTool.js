import * as THREE from 'three';

export class SuitMultiTool {
  constructor(scene, camera, seed, renderer) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;

    this.toolScene = new THREE.Scene();
    this.renderer.toolScene = this.toolScene;

    this.tool = new THREE.Group();
    this.tool.visible = false;

    // Turn the saved universe seed into a repeatable sequence for this tool.
    const seedText = `${seed ?? 'default'}:player-multitool-v1`;

    let seedValue = 2166136261;

    for (let index = 0; index < seedText.length; index += 1) {
      seedValue ^= seedText.charCodeAt(index);
      seedValue = Math.imul(seedValue, 16777619);
    }

    let randomState = seedValue >>> 0;

    const random = () => {
      randomState = (randomState + 0x6d2b79f5) >>> 0;

      let value = randomState;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };

    const range = (minimum, maximum) =>
      minimum + random() * (maximum - minimum);

    const choose = (items) =>
      items[Math.floor(random() * items.length)];

    const palettes = [
      {
        body: 0x42666c,
        dark: 0x203b43,
        barrel: 0x748e8e,
        display: 0x66f5db,
      },
      {
        body: 0x795044,
        dark: 0x382d30,
        barrel: 0xa5846a,
        display: 0xffc36b,
      },
      {
        body: 0x4c566f,
        dark: 0x252b40,
        barrel: 0x8c9aae,
        display: 0x8ee4ff,
      },
      {
        body: 0x747767,
        dark: 0x363e38,
        barrel: 0xa8ad94,
        display: 0xbaff8c,
      },
      {
        body: 0x66506b,
        dark: 0x352c40,
        barrel: 0xa58da5,
        display: 0xf2a4ff,
      },
    ];

    const palette = choose(palettes);
    const style = Math.floor(random() * 4);

    const makeMaterial = (color) =>
      new THREE.MeshBasicMaterial({
        color,
        depthTest: true,
        depthWrite: true,
      });

    const bodyMaterial = makeMaterial(palette.body);
    const darkMaterial = makeMaterial(palette.dark);
    const barrelMaterial = makeMaterial(palette.barrel);
    const displayMaterial = makeMaterial(palette.display);

    const addPart = (geometry, material, position) => {
      const part = new THREE.Mesh(geometry, material);
      part.position.set(...position);
      this.tool.add(part);
      return part;
    };

    // Dimensions vary slightly within each recognizable profile.
    const variation = range(0.92, 1.08);

    const profiles = [
      { width: 0.19, height: 0.13, length: 0.22 }, // Compact pistol
      { width: 0.15, height: 0.11, length: 0.36 }, // Long drill
      { width: 0.24, height: 0.18, length: 0.28 }, // Heavy extractor
      { width: 0.29, height: 0.10, length: 0.24 }, // Wide scanner
    ];

    const profile = profiles[style];

    const width = profile.width * variation;
    const height = profile.height * variation;
    const length = profile.length * variation;

    // Parts overlap slightly so they remain visibly connected.
    const overlap = 0.012;

    const box = (size, material, position) =>
      addPart(
        new THREE.BoxGeometry(...size),
        material,
        position,
      );

    // A low-sided cylinder whose length runs along the tool's Z axis.
    const cylinder = (
      radiusFront,
      radiusBack,
      cylinderLength,
      material,
      position,
    ) => {
      const part = addPart(
        new THREE.CylinderGeometry(
          radiusFront,
          radiusBack,
          cylinderLength,
          6,
        ),
        material,
        position,
      );

      part.rotation.x = Math.PI / 2;
      return part;
    };

    // Main housing, shared by every profile.
    box(
      [width, height, length],
      bodyMaterial,
      [0, 0, 0],
    );

    // Grip: its top overlaps the underside of the housing.
    const gripHeight = style === 0 ? 0.21 : 0.18;

    const grip = box(
      [width * 0.34, gripHeight, length * 0.28],
      darkMaterial,
      [
        0,
        -height / 2 - gripHeight / 2 + overlap,
        length * 0.22,
      ],
    );

    grip.rotation.x = -0.1;

    // The barrel starts inside the front of the housing.
    const barrelLength = [
      0.14, // Compact pistol
      0.30, // Long drill
      0.18, // Heavy extractor
      0.16, // Wide scanner
    ][style] * variation;

    const barrelCentreZ =
      -length / 2 - barrelLength / 2 + overlap;

    const barrelFrontZ = barrelCentreZ - barrelLength / 2;

    if (style === 0) {
      // COMPACT PISTOL
      // Short round barrel, raised rear sight, and an underslung cell.

      cylinder(
        0.045,
        0.05,
        barrelLength,
        barrelMaterial,
        [0, 0, barrelCentreZ],
      );

      box(
        [width * 0.55, 0.055, length * 0.45],
        darkMaterial,
        [0, height / 2 + 0.015, length * 0.12],
      );

      box(
        [width * 0.7, 0.055, length * 0.38],
        barrelMaterial,
        [0, -height / 2 - 0.015, -length * 0.16],
      );
    } else if (style === 1) {
      // LONG INDUSTRIAL DRILL
      // A narrow body, extended hexagonal barrel, and bracing rails.

      cylinder(
        0.038,
        0.055,
        barrelLength,
        barrelMaterial,
        [0, 0, barrelCentreZ],
      );

      // Raised spine overlaps the top of the body.
      box(
        [width * 0.65, 0.055, length * 0.8],
        darkMaterial,
        [0, height / 2 + 0.015, 0],
      );

      // Rails extend from the body over the rear of the barrel.
      for (const side of [-1, 1]) {
        box(
          [0.035, 0.045, length * 0.75],
          darkMaterial,
          [
            side * (width / 2 + 0.008),
            0,
            -length * 0.12,
          ],
        );
      }
    } else if (style === 2) {
      // HEAVY EXTRACTOR
      // Broad barrel and substantial side housings.

      cylinder(
        0.072,
        0.075,
        barrelLength,
        barrelMaterial,
        [0, 0, barrelCentreZ],
      );

      box(
        [width * 0.65, 0.075, length * 0.65],
        darkMaterial,
        [0, height / 2 + 0.025, 0],
      );

      for (const side of [-1, 1]) {
        box(
          [0.075, height * 0.75, length * 0.75],
          barrelMaterial,
          [
            side * (width / 2 + 0.027),
            0,
            0,
          ],
        );
      }
    } else {
      // WIDE SCANNER
      // A flat body with broad sensor wings and a central emitter.

      cylinder(
        0.047,
        0.055,
        barrelLength,
        barrelMaterial,
        [0, 0, barrelCentreZ],
      );

      box(
        [width * 0.6, 0.06, length * 0.55],
        darkMaterial,
        [0, height / 2 + 0.018, length * 0.05],
      );

      for (const side of [-1, 1]) {
        // Each wing overlaps the side of the main housing.
        box(
          [0.12, 0.035, length * 0.8],
          barrelMaterial,
          [
            side * (width / 2 + 0.05),
            0,
            -length * 0.03,
          ],
        );

        // Raised sensor pod overlaps its wing.
        box(
          [0.07, 0.05, length * 0.42],
          darkMaterial,
          [
            side * (width / 2 + 0.055),
            0.035,
            0,
          ],
        );
      }
    }

    // Muzzle ring overlaps the barrel on every profile.
    const muzzleLength = 0.045;
    const muzzleCentreZ =
      barrelFrontZ - muzzleLength / 2 + overlap;

    cylinder(
      0.045,
      0.045,
      muzzleLength,
      darkMaterial,
      [0, 0, muzzleCentreZ],
    );

    // Display overlaps the side of the main housing.
    box(
      [0.008, height * 0.28, length * 0.3],
      displayMaterial,
      [
        -width / 2 - 0.002,
        height * 0.12,
        length * 0.08,
      ],
    );

    // The beam begins at the front of the generated muzzle.
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(
      0,
      0,
      muzzleCentreZ - muzzleLength / 2,
    );

    this.tool.add(this.muzzle);
    this.toolScene.add(this.tool);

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

    this.previousCameraRotation = new THREE.Quaternion();
    this.hasPreviousCameraRotation = false;

    this.swayX = 0;
    this.swayY = 0;
    this.walkAmount = 0;
    this.walkPhase = 0;

    this.motionOffset = new THREE.Vector3();
    this.motionRotation = new THREE.Quaternion();
    this.rotationDelta = new THREE.Quaternion();
    this.rotationEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  update({
    visible,
    mining,
    target,
    delta = 0,
    walkingSpeed = 0,
    grounded = false,
  }) {
    this.tool.visible = Boolean(visible);

    if (!visible) {
      this.beam.visible = false;
      this.hasPreviousCameraRotation = false;
      this.swayX = 0;
      this.swayY = 0;
      this.walkAmount = 0;
      return;
    }

    this.camera.updateWorldMatrix(true, false);
    this.camera.getWorldPosition(this.cameraPosition);
    this.camera.getWorldQuaternion(this.cameraRotation);

    const dt = Math.min(Math.max(delta, 0), 0.05);

    if (!this.hasPreviousCameraRotation) {
      this.previousCameraRotation.copy(this.cameraRotation);
      this.hasPreviousCameraRotation = true;
    }

    // Measure the camera's rotation since the previous frame.
    this.rotationDelta
      .copy(this.previousCameraRotation)
      .invert()
      .multiply(this.cameraRotation);

    this.rotationEuler.setFromQuaternion(
      this.rotationDelta,
      'YXZ',
    );

    this.previousCameraRotation.copy(this.cameraRotation);

    const safeDelta = Math.max(dt, 0.001);

    // Counter-movement gives the tool a small sense of inertia.
    const targetSwayX = THREE.MathUtils.clamp(
      -this.rotationEuler.y / safeDelta * 0.018,
      -0.045,
      0.045,
    );

    const targetSwayY = THREE.MathUtils.clamp(
      -this.rotationEuler.x / safeDelta * 0.018,
      -0.035,
      0.035,
    );

    const smoothing = 1 - Math.exp(-9 * dt);

    this.swayX = THREE.MathUtils.lerp(
      this.swayX,
      targetSwayX,
      smoothing,
    );

    this.swayY = THREE.MathUtils.lerp(
      this.swayY,
      targetSwayY,
      smoothing,
    );

    const targetWalkAmount =
      grounded && Number.isFinite(walkingSpeed)
        ? THREE.MathUtils.clamp(walkingSpeed / 4, 0, 1)
        : 0;

    this.walkAmount = THREE.MathUtils.lerp(
      this.walkAmount,
      targetWalkAmount,
      1 - Math.exp(-10 * dt),
    );

    this.walkPhase += dt * (7 + targetWalkAmount * 3);

    const walkX =
      Math.sin(this.walkPhase) * 0.012 * this.walkAmount;

    const walkY =
      Math.abs(Math.cos(this.walkPhase)) *
      0.016 *
      this.walkAmount;

    this.motionOffset
      .copy(this.cameraOffset)
      .add(
        new THREE.Vector3(
          this.swayX + walkX,
          this.swayY + walkY,
          0,
        ),
      );

    this.tool.position
      .copy(this.motionOffset)
      .applyQuaternion(this.cameraRotation)
      .add(this.cameraPosition);

    this.motionRotation.setFromEuler(
      new THREE.Euler(
        this.swayY * 0.5,
        -this.swayX * 0.5,
        -this.swayX * 0.5 +
        Math.sin(this.walkPhase) * 0.015 * this.walkAmount,
        'YXZ',
      ),
    );

    this.tool.quaternion
      .copy(this.cameraRotation)
      .multiply(this.motionRotation);

    this.tool.updateWorldMatrix(true, true); pplanetaryShipSurface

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
    this.toolScene.remove(this.tool);

    if (this.renderer.toolScene === this.toolScene) {
      this.renderer.toolScene = null;
    }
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