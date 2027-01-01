import * as THREE from 'three';
import { hashSeed } from '../../engine/procedural/index.js';
import { PlayerControllerComponent } from '../../engine/controllers/controllerOwnership.js';
import {
  createCockpitDesignMeshes,
  disposeCockpitDesignMeshes,
  validateCockpitDesign,
} from './cockpitDesign.js';
import { createDisplayScreen } from './cockpitDisplays.js';

function cockpitVisible(world, flight) {
  const controller = world.getComponent(
    flight.player,
    PlayerControllerComponent,
  );
  return Boolean(
    controller?.seat === flight.entity &&
    controller.target === flight.entity &&
    flight.camera.mode === 'cockpit',
  );
}

/**
 * Authored interior fixed around the pilot's smoothed head frame: ship turning
 * never slides it across the view, while free look and the camera's bounded
 * sway move the camera relative to it.
 */
export class AuthoredCockpit {
  constructor({
    renderer,
    world,
    flight,
    document,
    getStatus = () => null,
    getAltitude = () => null,
    setVisible = () => {},
    createCanvas,
    preserveAuthoredColors = true,
  }) {
    if (renderer.cockpitScene)
      throw new Error('A cockpit scene is already active.');
    validateCockpitDesign(document);
    if (!flight.cockpitAnchor || !flight.cockpitPose)
      throw new Error(
        'The authored cockpit camera pose must be configured first.',
      );
    this.renderer = renderer;
    this.world = world;
    this.flight = flight;
    this.setVisible = setVisible;
    this.getStatus = getStatus;
    this.getAltitude = getAltitude;
    this.inverseViewpoint = new THREE.Quaternion();
    this.scene = new THREE.Scene();
    this.root = createCockpitDesignMeshes(
      document,
      preserveAuthoredColors ? null : cockpitPalette(flight.shipDesign.family),
    );
    this.root.visible = false;
    this.screens = [];
    try {
      for (const part of document.parts) {
        if (!part.instrument) continue;
        const screen = createDisplayScreen(part, createCanvas);
        this.screens.push(screen);
        this.root.getObjectByName(part.id).add(screen.mesh);
      }
    } catch (error) {
      this.disposeMeshes();
      throw error;
    }
    this.scene.add(this.root);
    renderer.cockpitScene = this.scene;
  }

  disposeMeshes() {
    this.screens.forEach((screen) => screen.dispose());
    this.screens = [];
    disposeCockpitDesignMeshes(this.root);
  }

  update() {
    const visible = cockpitVisible(this.world, this.flight);
    if (this.root.visible !== visible) {
      this.root.visible = visible;
      this.setVisible(visible);
    }
    if (!visible) return;
    const { eyePosition, bodyRotation } = this.flight.camera;
    const { cockpitAnchor, cockpitPose } = this.flight;
    this.root.quaternion
      .copy(bodyRotation)
      .multiply(this.inverseViewpoint.copy(cockpitPose.rotation).invert());
    this.root.position
      .copy(cockpitAnchor)
      .sub(cockpitPose.position)
      .applyQuaternion(this.root.quaternion)
      .add(eyePosition);
    if (!this.screens.length) return;
    const readouts = cockpitReadouts(this.getStatus(), this.getAltitude());
    this.screens.forEach((screen) => screen.draw(readouts));
  }

  dispose() {
    if (this.root.visible) this.setVisible(false);
    if (this.renderer.cockpitScene === this.scene)
      this.renderer.cockpitScene = null;
    this.disposeMeshes();
    this.scene.clear();
  }
}

const PALETTES = [
  { body: 0x39435e, trim: 0x824c42, edge: 0x68728a },
  { body: 0x384e52, trim: 0x87674b, edge: 0x708b87 },
  { body: 0x484255, trim: 0x78504f, edge: 0x8c8390 },
  { body: 0x414958, trim: 0x796c48, edge: 0x858d99 },
];

const SHELL_DEPTH = 2.3;
const SHELL_THICKNESS = 0.12;
const FRAME_DEPTH = 2.05;

/** A ship family's cockpit colors do not depend on its generated design seed. */
export function cockpitPalette(family) {
  if (typeof family !== 'string' || !family) {
    throw new TypeError('A ship family is required for cockpit colors.');
  }
  return PALETTES[hashSeed(`cockpit:${family}`) % PALETTES.length];
}

function distance(value) {
  if (!Number.isFinite(value)) return '--';
  const magnitude = Math.abs(value);
  if (magnitude >= 1e9) return `${(value / 1e9).toFixed(1)} GM`;
  if (magnitude >= 1e3) return `${(value / 1e3).toFixed(1)} KM`;
  return `${Math.round(value)} M`;
}

function speed(value) {
  if (!Number.isFinite(value)) return '--';
  const magnitude = Math.abs(value);
  if (magnitude >= 1e9) return `${(value / 1e9).toFixed(1)} GM/S`;
  if (magnitude >= 1e6) return `${(value / 1e6).toFixed(1)} MM/S`;
  if (magnitude >= 1e3) return `${(value / 1e3).toFixed(1)} KM/S`;
  return `${Math.round(value)} M/S`;
}

/** Formats only measured values; absent telemetry remains explicitly unknown. */
export function cockpitReadouts(status, altitudeMetres) {
  const velocity = speed(status?.velocity);
  const throttle = Number.isFinite(status?.throttle)
    ? `${Math.round(THREE.MathUtils.clamp(status.throttle, 0, 1) * 100)}%`
    : '--';
  const local = status?.localDestination;
  const target = local?.name ?? status?.destinationName ?? '--';
  const targetLabel = String(target).toUpperCase();
  const targetDistance = local
    ? distance(status?.distanceMetres)
    : Number.isFinite(status?.destinationDistanceLy)
      ? `${status.destinationDistanceLy.toFixed(2)} LY`
      : '--';
  return {
    left: [
      ['SPEED', velocity],
      ['THROTTLE', throttle],
      ['ALT / R', distance(altitudeMetres)],
    ],
    right: [
      ['TARGET', ''],
      [
        targetLabel.length > 17 ? `${targetLabel.slice(0, 16)}~` : targetLabel,
        '',
      ],
      ['DIST', targetDistance],
    ],
  };
}

/**
 * Camera-aligned presentation only: no entity, physics, or persistent state.
 * The separate scene is drawn after the world at the same internal resolution.
 */
export class Cockpit {
  constructor({
    renderer,
    camera,
    world,
    flight,
    getStatus,
    getAltitude,
    setVisible = () => {},
    createCanvas = () => document.createElement('canvas'),
  }) {
    if (renderer.cockpitScene)
      throw new Error('A cockpit scene is already active.');
    this.renderer = renderer;
    this.camera = camera;
    this.world = world;
    this.flight = flight;
    this.getStatus = getStatus;
    this.getAltitude = getAltitude;
    this.setVisible = setVisible;
    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.root.visible = false;
    this.root.scale.set(0.8, 0.8, 1);
    this.scene.add(this.root);
    this.geometry = new THREE.BoxGeometry(1, 1, 1);
    this.screenGeometry = new THREE.PlaneGeometry(1, 1);
    this.materials = [];
    this.textures = [];
    this.screens = [];
    const palette = cockpitPalette(flight.shipDesign.family);
    const material = (color) => {
      const result = new THREE.MeshBasicMaterial({ color, toneMapped: false });
      this.materials.push(result);
      return result;
    };
    const body = material(palette.body);
    const trim = material(palette.trim);
    const edge = material(palette.edge);
    const dark = material(0x171c2a);
    const light = material(0x49e6d3);
    const button = material(0xc15b4e);
    this.shell = new THREE.Mesh(new THREE.BufferGeometry(), [body, dark]);
    this.shell.name = 'cockpit-interior-shell';
    this.root.add(this.shell);
    this.shellProjection = null;
    const box = (position, scale, surface, rotation = 0) => {
      const mesh = new THREE.Mesh(this.geometry, surface);
      mesh.position.set(...position);
      mesh.scale.set(...scale);
      mesh.rotation.z = rotation;
      this.root.add(mesh);
      return mesh;
    };
    const beam = (from, to, width, surface) => {
      const a = new THREE.Vector3(...from);
      const b = new THREE.Vector3(...to);
      const mesh = box(
        a.clone().add(b).multiplyScalar(0.5).toArray(),
        [width, a.distanceTo(b), width],
        surface,
      );
      mesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        b.sub(a).normalize(),
      );
    };

    for (const side of [-1, 1]) {
      beam([side * 1.88, 1.49, -2.05], [side * 2.59, -0.9, -2.05], 0.11, body);
      beam([side * 1.96, 1.48, -2.05], [side * 2.67, -0.9, -2.05], 0.045, trim);
      box([side * 2.05, -1.23, -2.02], [0.72, 0.36, 0.25], body, side * 0.18);
      box([side * 2.05, -1.14, -1.86], [0.62, 0.045, 0.08], trim, side * 0.18);
      for (let i = 0; i < 3; i++) {
        box(
          [side * (1.86 + i * 0.12), -1.28, -1.84],
          [0.08, 0.07, 0.06],
          i === 1 ? button : light,
        );
      }
    }
    box([0, 1.49, -2.05], [3.9, 0.09, 0.22], body);
    box([0, -1.52, -2.1], [4.1, 0.28, 0.35], dark);
    box([0, -1.3, -2.04], [3.75, 0.1, 0.3], trim);
    box([0, -1.4, -1.8], [0.45, 0.3, 0.24], body);
    for (let i = -1; i <= 1; i++) {
      box([i * 0.12, -1.32, -1.66], [0.08, 0.08, 0.05], i === 0 ? edge : light);
    }
    for (const [index, x] of [-1, 1].entries()) {
      box([x, -1.18, -2.0], [1.38, 0.72, 0.25], body);
      box([x, -1.18, -1.86], [1.25, 0.57, 0.04], dark);
      const canvas = createCanvas();
      canvas.width = 256;
      canvas.height = 96;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Cockpit screen canvas is unavailable.');
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.NearestFilter;
      texture.magFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
      this.textures.push(texture);
      const screenMaterial = new THREE.MeshBasicMaterial({
        map: texture,
        toneMapped: false,
      });
      this.materials.push(screenMaterial);
      const screen = new THREE.Mesh(this.screenGeometry, screenMaterial);
      screen.position.set(x, -1.18, -1.83);
      screen.scale.set(1.18, 0.51, 1);
      this.root.add(screen);
      this.screens[index] = {
        canvas,
        context,
        texture,
        mesh: screen,
        previous: null,
      };
    }
    renderer.cockpitScene = this.scene;
  }

  update() {
    const visible = cockpitVisible(this.world, this.flight);
    if (this.root.visible !== visible) {
      this.root.visible = visible;
      this.setVisible(visible);
    }
    if (!visible) return;
    this.root.position.copy(this.camera.position);
    this.root.quaternion.copy(this.camera.quaternion);
    this.updateShell();
    const readouts = cockpitReadouts(this.getStatus(), this.getAltitude());
    this.drawScreen(this.screens[0], readouts.left);
    this.drawScreen(this.screens[1], readouts.right);
  }

  updateShell() {
    if (this.shellProjection?.equals(this.camera.projectionMatrix)) return;
    this.shellProjection = this.camera.projectionMatrix.clone();
    const corners = [
      new THREE.Vector3(-1, -1, 0.5),
      new THREE.Vector3(1, 1, 0.5),
    ].map((point) => {
      point.applyMatrix4(this.camera.projectionMatrixInverse);
      return point.multiplyScalar(-SHELL_DEPTH / point.z);
    });
    // Keep both instrument housings in view on narrow projections.
    const screenDepthRatio = 1.83 / SHELL_DEPTH;
    this.root.scale.set(
      Math.min(
        0.8,
        (Math.min(-corners[0].x, corners[1].x) * screenDepthRatio) / 1.72,
      ),
      Math.min(0.8, (-corners[0].y * screenDepthRatio) / 1.56),
      1,
    );
    const ratio = SHELL_DEPTH / FRAME_DEPTH;
    const topX = 1.78 * ratio;
    const topY = 1.43 * ratio;
    const bottomX = 2.49 * ratio;
    const bottomY = -0.88 * ratio;
    const left = Math.min(corners[0].x / this.root.scale.x, -4.4 * ratio) - 1;
    const right = Math.max(corners[1].x / this.root.scale.x, 4.4 * ratio) + 1;
    const bottom = Math.min(corners[0].y / this.root.scale.y, bottomY) - 1;
    const top = Math.max(corners[1].y / this.root.scale.y, 2.7 * ratio) + 1;
    const shape = new THREE.Shape();
    shape.moveTo(left, bottom);
    shape.lineTo(right, bottom);
    shape.lineTo(right, top);
    shape.lineTo(left, top);
    shape.closePath();
    const windshield = new THREE.Path();
    windshield.moveTo(-topX, topY);
    windshield.lineTo(topX, topY);
    windshield.lineTo(bottomX, bottomY);
    windshield.lineTo(-bottomX, bottomY);
    windshield.closePath();
    shape.holes.push(windshield);
    for (const points of [
      [
        [-1.93, 1.56],
        [1.93, 1.56],
        [2.6, 2.7],
        [-2.6, 2.7],
      ],
      [
        [-4.4, 2.7],
        [-3.4, 2.7],
        [-2.02, 1.53],
        [-2.74, -0.9],
        [-4.4, -1.0],
      ],
      [
        [4.4, 2.7],
        [3.4, 2.7],
        [2.02, 1.53],
        [2.74, -0.9],
        [4.4, -1.0],
      ],
    ]) {
      const window = new THREE.Path();
      points.forEach(([x, y], index) => {
        if (index === 0) window.moveTo(x * ratio, y * ratio);
        else window.lineTo(x * ratio, y * ratio);
      });
      window.closePath();
      shape.holes.push(window);
    }
    const previous = this.shell.geometry;
    this.shell.geometry = new THREE.ExtrudeGeometry(shape, {
      depth: SHELL_THICKNESS,
      bevelEnabled: false,
    });
    this.shell.position.z = -SHELL_DEPTH - SHELL_THICKNESS;
    previous.dispose();
  }

  drawScreen(screen, rows) {
    const next = JSON.stringify(rows);
    if (screen.previous === next) return;
    screen.previous = next;
    const { context, canvas, texture } = screen;
    context.fillStyle = '#070e18';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#55f4dc';
    context.font = 'bold 24px monospace';
    context.textBaseline = 'middle';
    for (const [index, [label, value]] of rows.entries()) {
      const y = 18 + index * 30;
      context.textAlign = 'left';
      context.fillText(label, 10, y, value ? 132 : 236);
      if (value) {
        context.textAlign = 'right';
        context.fillText(value, 246, y, 108);
      }
    }
    texture.needsUpdate = true;
  }

  dispose() {
    if (this.root.visible) this.setVisible(false);
    if (this.renderer.cockpitScene === this.scene)
      this.renderer.cockpitScene = null;
    this.geometry.dispose();
    this.screenGeometry.dispose();
    this.shell.geometry.dispose();
    this.materials.forEach((material) => material.dispose());
    this.textures.forEach((texture) => texture.dispose());
    this.scene.clear();
  }
}
