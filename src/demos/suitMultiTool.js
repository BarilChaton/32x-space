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

    // Four body styles: compact, long, heavy, and wide.
    const shapes = [
      { width: 0.21, height: 0.14, length: 0.25 },
      { width: 0.18, height: 0.12, length: 0.38 },
      { width: 0.25, height: 0.18, length: 0.3 },
      { width: 0.29, height: 0.11, length: 0.27 },
    ];

    const shape = shapes[style];

    const bodyWidth = shape.width * range(0.9, 1.1);
    const bodyHeight = shape.height * range(0.9, 1.1);
    const bodyLength = shape.length * range(0.9, 1.1);

    // Every attachment overlaps the body or barrel slightly.
    const overlap = 0.012;

    addPart(
      new THREE.BoxGeometry(bodyWidth, bodyHeight, bodyLength),
      bodyMaterial,
      [0, 0, 0],
    );

    // Upper housing.
    const topHeight = range(0.035, 0.075);

    addPart(
      new THREE.BoxGeometry(
        bodyWidth * range(0.55, 0.8),
        topHeight,
        bodyLength * range(0.5, 0.8),
      ),
      darkMaterial,
      [0, bodyHeight / 2 + topHeight / 2 - overlap, 0],
    );

    // Grip, attached underneath the rear portion of the body.
    const gripHeight = range(0.16, 0.23);

    const grip = addPart(
      new THREE.BoxGeometry(
        bodyWidth * range(0.25, 0.38),
        gripHeight,
        bodyLength * 0.25,
      ),
      darkMaterial,
      [
        0,
        -bodyHeight / 2 - gripHeight / 2 + overlap,
        bodyLength * 0.25,
      ],
    );

    grip.rotation.x = -0.12;

    // Barrel, attached at the front of the body.
    const barrelLength = range(0.16, 0.31);
    const barrelWidth = bodyWidth * range(0.3, 0.5);
    const barrelHeight = bodyHeight * range(0.4, 0.65);

    const barrelCentreZ =
      -bodyLength / 2 - barrelLength / 2 + overlap;

    addPart(
      new THREE.BoxGeometry(
        barrelWidth,
        barrelHeight,
        barrelLength,
      ),
      barrelMaterial,
      [0, 0, barrelCentreZ],
    );

    const barrelFrontZ = barrelCentreZ - barrelLength / 2;

    // Muzzle overlaps the front of the barrel.
    const muzzleLength = 0.045;
    const muzzleCentreZ =
      barrelFrontZ - muzzleLength / 2 + overlap;

    addPart(
      new THREE.BoxGeometry(
        barrelWidth * 1.12,
        barrelHeight * 1.12,
        muzzleLength,
      ),
      darkMaterial,
      [0, 0, muzzleCentreZ],
    );

    // A display on the side facing the centre of the screen.
    addPart(
      new THREE.BoxGeometry(
        0.008,
        bodyHeight * 0.28,
        bodyLength * 0.3,
      ),
      displayMaterial,
      [
        -bodyWidth / 2 - 0.002,
        bodyHeight * 0.12,
        bodyLength * 0.08,
      ],
    );

    // Different attachments make the silhouettes more distinct.
    if (style === 0) {
      // Compact scanner block.
      addPart(
        new THREE.BoxGeometry(
          bodyWidth * 0.55,
          0.055,
          bodyLength * 0.35,
        ),
        barrelMaterial,
        [0, bodyHeight / 2 + 0.02, bodyLength * 0.2],
      );
    } else if (style === 1) {
      // Long side rails.
      for (const side of [-1, 1]) {
        addPart(
          new THREE.BoxGeometry(
            0.035,
            bodyHeight * 0.45,
            bodyLength * 0.75,
          ),
          darkMaterial,
          [
            side * (bodyWidth / 2 + 0.01),
            0,
            -bodyLength * 0.05,
          ],
        );
      }
    } else if (style === 2) {
      // Heavy side housings.
      for (const side of [-1, 1]) {
        addPart(
          new THREE.BoxGeometry(
            0.065,
            bodyHeight * 0.7,
            bodyLength * 0.55,
          ),
          barrelMaterial,
          [
            side * (bodyWidth / 2 + 0.025),
            -bodyHeight * 0.05,
            0,
          ],
        );
      }
    } else {
      // Wide sensor fins.
      for (const side of [-1, 1]) {
        addPart(
          new THREE.BoxGeometry(
            0.075,
            0.025,
            bodyLength * 0.65,
          ),
          darkMaterial,
          [
            side * (bodyWidth / 2 + 0.03),
            bodyHeight * 0.2,
            0,
          ],
        );
      }
    }

    // Beam starts at the front of the generated muzzle.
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