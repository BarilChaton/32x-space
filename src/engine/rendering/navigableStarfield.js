import * as THREE from 'three';
import { SeededRandom } from '../procedural/index.js';

/** Renders distant sector stars as a camera-centered, non-parallax point field. */
export class NavigableStarfield {
  constructor({
    scene,
    universe,
    directionForSystem,
    decorativeStarCount = 700,
    seed = '32x-decorative-stars',
    radius = 900,
    pointSize = 2.2,
  }) {
    if (
      !scene?.isScene ||
      !universe?.systems ||
      typeof directionForSystem !== 'function'
    ) {
      throw new TypeError(
        'NavigableStarfield requires a scene and generated sector.',
      );
    }
    this.scene = scene;
    this.universe = universe;
    this.directionForSystem = directionForSystem;
    this.radius = radius;
    this.decorativeStarCount = decorativeStarCount;
    this.seed = seed;
    this.group = new THREE.Group();
    this.group.name = 'Navigable starfield';
    this.geometry = new THREE.BufferGeometry();
    this.material = new THREE.PointsMaterial({
      size: pointSize,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.group.add(this.points);
    this.decoration = createDecorativeStars(decorativeStarCount, seed, radius);
    this.group.add(this.decoration);
    this.scene.add(this.group);
    this.currentSystemId = null;
    this.systemIds = [];
  }

  /** Rebuilds the 249 destination directions when the current system changes. */
  setCurrentSystem(systemId) {
    const current = this.universe.query.findByIdentifier(systemId);
    if (!current) throw new RangeError(`Unknown star system: ${systemId}`);
    if (systemId === this.currentSystemId) return;
    this.currentSystemId = systemId;
    const systems = this.universe.systems.filter(
      (system) => system.id !== systemId,
    );
    const positions = new Float32Array(systems.length * 3);
    const colors = new Float32Array(systems.length * 3);
    this.systemIds = systems.map((system) => system.id);

    systems.forEach((system, index) => {
      const direction = this.directionForSystem(systemId, system.id);
      positions.set(direction.multiplyScalar(this.radius).toArray(), index * 3);
      const star = system.stars[0];
      const color = new THREE.Color(star.color);
      const luminosity = Math.max(0, Math.log10(1 + star.luminositySolar));
      const brightness = 0.68 + Math.min(0.52, luminosity * 0.11);
      color.multiplyScalar(brightness);
      colors.set(color.toArray(), index * 3);
    });

    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(positions, 3),
    );
    this.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.geometry.computeBoundingSphere();
  }

  setRadius(radius) {
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new RangeError('Navigable starfield radius must be positive.');
    }
    if (radius === this.radius) return;
    this.radius = radius;
    const currentSystemId = this.currentSystemId;
    this.currentSystemId = null;
    if (currentSystemId) this.setCurrentSystem(currentSystemId);
    this.group.remove(this.decoration);
    this.decoration.geometry.dispose();
    this.decoration.material.dispose();
    this.decoration = createDecorativeStars(
      this.decorativeStarCount,
      this.seed,
      radius,
    );
    this.group.add(this.decoration);
  }

  /** Centers the field on the render camera; a floating-origin shift changes no direction. */
  update(cameraPosition) {
    this.group.position.copy(cameraPosition);
  }

  dispose() {
    this.scene.remove(this.group);
    this.geometry.dispose();
    this.material.dispose();
    this.decoration.geometry.dispose();
    this.decoration.material.dispose();
  }
}

function createDecorativeStars(count, seed, radius) {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(
      'Decorative star count must be a nonnegative integer.',
    );
  }
  const random = new SeededRandom(seed);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    const direction = random.sphereSurface(radius);
    positions.set(direction, index * 3);
    const brightness = random.float(0.14, 0.38);
    colors.set([brightness * 0.75, brightness * 0.9, brightness], index * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({
    size: 1.2,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.userData.selectable = false;
  return points;
}
