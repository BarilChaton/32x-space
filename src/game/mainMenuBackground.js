import * as THREE from 'three';
import { SeededRandom } from '../engine/procedural/index.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
} from './planets/planetaryTerrain.js';
import {
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from './planets/planetaryClimate.js';

export class MainMenuBackground {
  constructor(canvas, seed) {
    this.canvas = canvas;
    this.seed = seed;
    this.disposed = false;

    const random = new SeededRandom(seed);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x030711);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 150);
    this.camera.position.set(0, 0, 3.6);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
    });

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(1);

    // This descriptor is generated only for the menu background.
    const body = {
      id: `menu-planet-${seed}`,
      seed,
      classification: 'rocky',
      radiusKm: random.float(3_500, 9_000),
      estimatedTemperatureK: random.float(180, 330),
      atmosphericPresence: random.boolean(0.65),
      surfaceWaterPotential: random.boolean(0.5),
    };

    const terrain = createPlanetTerrainDescriptor(body);
    const sampleHeight = createPlanetaryHeightSampler(terrain);

    const climate = createPlanetaryClimateDescriptor(body);
    const sampleClimate = createPlanetaryClimateSampler(climate);

    const geometry = new THREE.SphereGeometry(1, 96, 48);
    const positions = geometry.getAttribute('position');
    const colours = [];

    const direction = new THREE.Vector3();

    for (let index = 0; index < positions.count; index += 1) {
      direction.fromBufferAttribute(positions, index).normalize();

      const unit = direction.toArray();
      const elevation = sampleHeight(unit);
      const climateSample = sampleClimate(unit, elevation);

      // Exaggerated only for the menu so the terrain is visible from orbit.
      const relief = (elevation / terrain.radiusMetres) * 3;
      const radius = 1.55 * Math.max(0.9, 1 + relief);

      positions.setXYZ(
        index,
        direction.x * radius,
        direction.y * radius,
        direction.z * radius,
      );

      colours.push(...climateSample.color);
    }

    positions.needsUpdate = true;

    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(colours, 3),
    );

    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 1,
    });

    this.planet = new THREE.Mesh(geometry, material);
    this.planet.position.x = 2.4;
    this.planet.rotation.z = random.float(-0.3, 0.3);

    this.scene.add(this.planet);

    this.scene.add(
      new THREE.HemisphereLight(0xb9e8ff, 0x18202d, 1.2),
    );

    const sunlight = new THREE.DirectionalLight(0xffffff, 2.4);
    sunlight.position.set(-4, 3, 5);
    this.scene.add(sunlight);

    const starPositions = [];

    for (let index = 0; index < 600; index += 1) {
      starPositions.push(...random.sphereSurface(45));
    }

    const starGeometry = new THREE.BufferGeometry();

    starGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(starPositions, 3),
    );

    const starMaterial = new THREE.PointsMaterial({
      color: 0xa9bbc8,
      size: 2,
      sizeAttenuation: false,
    });

    this.stars = new THREE.Points(starGeometry, starMaterial);
    this.scene.add(this.stars);

    this.previousTime = null;
    this.frame = requestAnimationFrame((time) => this.render(time));
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();

    if (bounds.width <= 0 || bounds.height <= 0) return;

    // Render below display resolution for the game's retro look.
    const width = Math.max(1, Math.floor(bounds.width * 0.6));
    const height = Math.max(1, Math.floor(bounds.height * 0.6));

    if (
      this.canvas.width !== width ||
      this.canvas.height !== height
    ) {
      this.renderer.setSize(width, height, false);
      this.camera.aspect = bounds.width / bounds.height;
      this.camera.updateProjectionMatrix();
    }
  }

  render(time) {
    if (this.disposed) return;

    const delta = this.previousTime === null
      ? 0
      : Math.min((time - this.previousTime) / 1_000, 0.1);

    this.previousTime = time;

    this.resize();
    this.planet.rotation.y += delta * 0.06;

    this.renderer.render(this.scene, this.camera);

    this.frame = requestAnimationFrame((nextTime) =>
      this.render(nextTime),
    );
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    cancelAnimationFrame(this.frame);

    this.planet.geometry.dispose();
    this.planet.material.dispose();

    this.stars.geometry.dispose();
    this.stars.material.dispose();

    this.renderer.dispose();
  }
}