import * as THREE from 'three';
import { createRockGeometry } from '../planets/planetaryRockGeometry.js';
import {
  asteroidFields,
  asteroidRotation,
  closestFieldPoint,
  fieldToWorld,
  nearbyAsteroids,
  worldToField,
  ASTEROID_STREAM_RADIUS_METRES,
} from './asteroidField.js';

const REFRESH_DISTANCE_METRES = 200;

/** Renders a bounded, observer-relative neighbourhood without owning simulation state. */
export class AsteroidFieldRenderer {
  constructor(scene, floatingOrigin) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Streamed asteroid fields';
    this.scene.add(this.group);
    this.releaseOrigin = floatingOrigin.registerObject(this.group);
    this.material = new THREE.MeshLambertMaterial({ flatShading: true });
    this.meshes = new Map();
    this.fields = [];
    this.system = null;
    this.disposed = false;
  }

  setSystem(system) {
    if (system === this.system) return;
    this.clearMeshes();
    this.system = system;
    this.fields = system
      ? asteroidFields(system).map((field) => ({
          field,
          observer: null,
          asteroids: [],
        }))
      : [];
  }

  /**
   * Centres use render-space stellar axes. Planetary rings translate with their
   * parent, but do not inherit its spin, matching the decorative ring mesh.
   */
  update(observer, time, centerForField) {
    if (this.disposed) return;
    if (!observer?.isVector3 || !Number.isFinite(time)) {
      throw new TypeError('Asteroid rendering requires an observer and time.');
    }
    this.group.position.copy(observer);
    const groups = new Map();
    for (const entry of this.fields) {
      const { field } = entry;
      const center = centerForField(field);
      if (!center?.isVector3) {
        throw new TypeError(`Missing render centre for field ${field.id}.`);
      }
      const relative = observer.clone().sub(center);
      if (
        closestFieldPoint(field, relative.toArray()).distance >
        ASTEROID_STREAM_RADIUS_METRES + REFRESH_DISTANCE_METRES
      ) {
        entry.observer = null;
        entry.asteroids = [];
        continue;
      }
      const local = worldToField(field, relative.toArray());
      if (
        !entry.observer ||
        Math.hypot(...local.map((value, i) => value - entry.observer[i])) >=
          REFRESH_DISTANCE_METRES
      ) {
        entry.asteroids = nearbyAsteroids(field, local);
        entry.observer = local;
      }
      for (const asteroid of entry.asteroids) {
        const instances = groups.get(asteroid.shape) ?? [];
        instances.push({ asteroid, field, local });
        groups.set(asteroid.shape, instances);
      }
    }
    for (const mesh of this.meshes.values()) mesh.count = 0;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const tilt = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();
    for (const [shape, instances] of groups) {
      const mesh = this.ensureMesh(shape, instances.length);
      mesh.count = instances.length;
      instances.forEach(({ asteroid, field, local }, index) => {
        const offset = asteroid.position.map(
          (value, axis) => value - local[axis],
        );
        position.fromArray(fieldToWorld(field, offset));
        tilt.setFromAxisAngle(new THREE.Vector3(1, 0, 0), field.inclination);
        rotation.fromArray(asteroidRotation(asteroid, time)).premultiply(tilt);
        scale.setScalar(asteroid.size);
        matrix.compose(position, rotation, scale);
        mesh.setMatrixAt(index, matrix);
        color.set(field.composition === 'icy' ? 0xb9c6c7 : 0x9e8d79);
        color.multiplyScalar(asteroid.color);
        mesh.setColorAt(index, color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }

  ensureMesh(shape, count) {
    let mesh = this.meshes.get(shape);
    if (mesh && mesh.instanceMatrix.count >= count) return mesh;
    const capacity = 2 ** Math.ceil(Math.log2(count));
    const geometry = mesh?.geometry ?? createRockGeometry(shape);
    if (mesh) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.meshes.set(shape, mesh);
    return mesh;
  }

  clearMeshes() {
    for (const mesh of this.meshes.values()) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.meshes.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseOrigin();
    this.scene.remove(this.group);
    this.clearMeshes();
    this.material.dispose();
    this.fields = [];
    this.system = null;
  }
}
