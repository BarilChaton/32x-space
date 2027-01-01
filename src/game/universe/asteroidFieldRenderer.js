import * as THREE from 'three';
import { createRockGeometry } from '../planets/planetaryRockGeometry.js';
import {
  asteroidFields,
  asteroidRotation,
  closestFieldPoint,
  createAsteroidCellCache,
  fieldToWorld,
  nearbyAsteroids,
  worldToField,
  ASTEROID_STREAM_RADIUS_METRES,
} from './asteroidField.js';
import { asteroidFieldTransition } from './asteroidFieldAppearance.js';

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
    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute float instanceFade;\nvarying float vAsteroidFade;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvAsteroidFade = instanceFade;',
        );
      shader.fragmentShader =
        'varying float vAsteroidFade;\n' +
        shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          `#include <alphatest_fragment>
           float threshold = fract(sin(dot(floor(gl_FragCoord.xy),
             vec2(12.9898, 78.233))) * 43758.5453);
           if (threshold >= vAsteroidFade) discard;`,
        );
    };
    this.meshes = new Map();
    this.scratch = {
      groups: new Map(),
      relative: new THREE.Vector3(),
      matrix: new THREE.Matrix4(),
      position: new THREE.Vector3(),
      rotation: new THREE.Quaternion(),
      scale: new THREE.Vector3(),
      color: new THREE.Color(),
      offset: [0, 0, 0],
    };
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
          cache: createAsteroidCellCache(),
          tilt: new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(1, 0, 0),
            field.inclination,
          ),
          color: new THREE.Color(
            field.composition === 'icy' ? 0xb9c6c7 : 0x9e8d79,
          ),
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
    const scratch = this.scratch;
    const groups = scratch.groups;
    for (const instances of groups.values()) instances.length = 0;
    for (const entry of this.fields) {
      const { field } = entry;
      const center = centerForField(field);
      if (!center?.isVector3) {
        throw new TypeError(`Missing render centre for field ${field.id}.`);
      }
      const relative = scratch.relative.copy(observer).sub(center).toArray();
      if (
        closestFieldPoint(field, relative).distance >
        ASTEROID_STREAM_RADIUS_METRES + REFRESH_DISTANCE_METRES
      ) {
        entry.observer = null;
        entry.asteroids = [];
        entry.cache.cells.clear();
        continue;
      }
      const local = worldToField(field, relative);
      if (
        !entry.observer ||
        Math.hypot(
          local[0] - entry.observer[0],
          local[1] - entry.observer[1],
          local[2] - entry.observer[2],
        ) >= REFRESH_DISTANCE_METRES
      ) {
        entry.asteroids = nearbyAsteroids(field, local, { cache: entry.cache });
        entry.observer = local;
      }
      entry.local = local;
      for (const asteroid of entry.asteroids) {
        let instances = groups.get(asteroid.shape);
        if (!instances) groups.set(asteroid.shape, (instances = []));
        instances.push(asteroid, entry);
      }
    }
    for (const mesh of this.meshes.values()) mesh.count = 0;
    const { matrix, position, rotation, scale, color, offset } = scratch;
    for (const [shape, instances] of groups) {
      if (instances.length === 0) continue;
      const count = instances.length / 2;
      const mesh = this.ensureMesh(shape, count);
      const fade = mesh.geometry.getAttribute('instanceFade');
      mesh.count = count;
      for (let index = 0; index < count; index++) {
        const asteroid = instances[index * 2];
        const entry = instances[index * 2 + 1];
        const { local } = entry;
        offset[0] = asteroid.position[0] - local[0];
        offset[1] = asteroid.position[1] - local[1];
        offset[2] = asteroid.position[2] - local[2];
        fade.setX(
          index,
          1 - asteroidFieldTransition(Math.hypot(offset[0], offset[1], offset[2])),
        );
        position.fromArray(fieldToWorld(entry.field, offset));
        rotation.fromArray(asteroidRotation(asteroid, time)).premultiply(entry.tilt);
        scale.setScalar(asteroid.size);
        matrix.compose(position, rotation, scale);
        mesh.setMatrixAt(index, matrix);
        color.copy(entry.color).multiplyScalar(asteroid.color);
        mesh.setColorAt(index, color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      fade.needsUpdate = true;
    }
  }

  ensureMesh(shape, count) {
    let mesh = this.meshes.get(shape);
    if (mesh && mesh.instanceMatrix.count >= count) return mesh;
    const capacity = 2 ** Math.ceil(Math.log2(count));
    if (mesh) {
      this.group.remove(mesh);
      mesh.dispose();
      mesh.geometry.dispose();
    }
    const geometry = createRockGeometry(shape);
    mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    geometry.setAttribute(
      'instanceFade',
      new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1),
    );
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
    this.scratch.groups.clear();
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
