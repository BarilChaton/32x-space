import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import {
  ChunkManager,
  CHUNK_STATES,
} from '../engine/streaming/chunkManager.js';
import { WorldStreamer } from '../engine/streaming/worldStreamer.js';
import { InstancedMeshManager } from '../engine/rendering/instancedMeshManager.js';

const SIZE = 32;
const LOAD_DISTANCE = 72;

/** Worker-generated flat technical terrain backed by the shared streamer and physics world. */
export class EnvironmentTerrain {
  constructor(engine, physics, observer) {
    this.engine = engine;
    this.world = engine.world;
    this.physics = physics;
    this.observer = observer;
    this.fixedRevision = 0;
    this.owner = Symbol('environment-terrain');
    this.material = new THREE.MeshStandardMaterial({
      color: 0x658a71,
      flatShading: true,
      roughness: 1,
    });
    engine.resourceManager.acquire(this.material, this.owner);
    this.rockGeometry = new THREE.DodecahedronGeometry(0.7, 0);
    this.rockMaterial = new THREE.MeshStandardMaterial({
      color: 0xb7a878,
      flatShading: true,
    });
    engine.resourceManager.acquire(this.rockGeometry, this.owner);
    engine.resourceManager.acquire(this.rockMaterial, this.owner);
    this.manager = new ChunkManager({
      workerPool: engine.workerPool,
      generateTaskType: 'terrain.generate',
      buildChunk: (data, chunk) => this.buildChunk(data, chunk),
      disposeChunk: (value) => this.disposeChunk(value),
      onStateChange: ({ chunk }) => {
        if (chunk.state !== CHUNK_STATES.FAILED) return;
        this.error = chunk.error;
        if (this.waiter) this.waiter.reject(chunk.error);
        else console.error(`Terrain chunk ${chunk.id} failed:`, chunk.error);
      },
      maxBuildsPerFrame: 4,
      buildTimeBudgetMs: 8,
      memoryBudgetBytes: 4 * 1024 * 1024,
    });
    this.streamer = new WorldStreamer({
      chunkManager: this.manager,
      observerProvider: observer,
      spatialAdapter: {
        getCandidates: (position, radius) => {
          const candidates = [];
          for (
            let x = Math.floor((position.x - radius) / SIZE);
            x <= Math.floor((position.x + radius) / SIZE);
            x++
          ) {
            for (
              let z = Math.floor((position.z - radius) / SIZE);
              z <= Math.floor((position.z + radius) / SIZE);
              z++
            ) {
              const center = new THREE.Vector3(
                (x + 0.5) * SIZE,
                0,
                (z + 0.5) * SIZE,
              );
              candidates.push({
                id: `${x},${z}`,
                x,
                z,
                center,
                payload: {
                  seed: 'environment-demo',
                  chunkX: x,
                  chunkZ: z,
                  size: SIZE,
                  segments: 8,
                  heightScale: 0,
                  decorationCount: 12,
                },
              });
            }
          }
          return candidates;
        },
        distance: (position, chunk) =>
          Math.hypot(position.x - chunk.center.x, position.z - chunk.center.z),
        cloneObserver: (position) => position.clone(),
      },
      loadDistance: LOAD_DISTANCE,
      unloadDistance: 104,
      maxNewChunksPerFrame: 12,
      maxResidentChunks: 40,
      memoryBudgetBytes: 4 * 1024 * 1024,
      estimateMemory: () => 32 * 1024,
    });
    this.system = {
      fixedUpdate: () => {
        this.fixedRevision++;
      },
      update: (delta) => this.update(delta),
    };
    this.world.addSystem(this.system);
  }

  buildChunk(data, chunk) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(data.positions, 3),
    );
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geometry.computeBoundingSphere();
    const owner = Symbol(`environment-chunk:${chunk.id}`);
    this.engine.resourceManager.acquire(geometry, owner);
    let entity;
    let decorations;
    try {
      entity = this.world.createEntity(`Environment terrain ${chunk.id}`);
      const position = new THREE.Vector3(
        chunk.descriptor.x * SIZE,
        0,
        chunk.descriptor.z * SIZE,
      );
      const transform = this.world.addComponent(
        entity,
        new TransformComponent({ position }),
      );
      const root = new THREE.Group();
      root.add(new THREE.Mesh(geometry, this.material));
      decorations = new InstancedMeshManager({
        geometry: this.rockGeometry,
        material: this.rockMaterial,
        parent: root,
        resourceManager: this.engine.resourceManager,
        capacity: data.decorations.length / 4,
      });
      for (let index = 0; index < data.decorations.length; index += 4) {
        const scale = data.decorations[index + 3];
        decorations.addInstance({
          position: new THREE.Vector3(
            data.decorations[index],
            scale * 0.4,
            data.decorations[index + 2],
          ),
          scale: new THREE.Vector3(scale, scale * 0.6, scale),
        });
      }
      this.world.addComponent(entity, new MeshRendererComponent(root));
      this.physics.createTrimesh(
        entity,
        data.positions.subarray(0, data.surfaceVertices * 3),
        data.surfaceIndices,
        transform,
      );
      return { entity, owner, decorations, createdAt: this.fixedRevision };
    } catch (error) {
      decorations?.dispose();
      if (entity !== undefined) this.world.destroyEntity(entity);
      this.engine.resourceManager.releaseOwner(owner);
      throw error;
    }
  }

  disposeChunk(value) {
    value.decorations.dispose();
    this.world.destroyEntity(value.entity);
    this.engine.resourceManager.releaseOwner(value.owner);
  }

  /** Waits for the observer's surrounding collision and render chunks. */
  waitUntilReady(signal) {
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.waiter = null;
        reject(
          new DOMException('Terrain preparation cancelled.', 'AbortError'),
        );
      };
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener('abort', abort, { once: true });
      this.waiter = {
        resolve: () => {
          signal.removeEventListener('abort', abort);
          this.waiter = null;
          resolve();
        },
        reject: (error) => {
          signal.removeEventListener('abort', abort);
          this.waiter = null;
          reject(error);
        },
      };
    });
  }

  update(delta) {
    this.streamer.update(delta);
    if (!this.waiter) return;
    if (this.isReady()) this.waiter.resolve();
  }

  isReady() {
    if (this.error) return false;
    const position = this.observer();
    const x = Math.floor(position.x / SIZE);
    const z = Math.floor(position.z / SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const chunk = this.manager.get(`${x + dx},${z + dz}`);
        if (
          chunk?.state !== CHUNK_STATES.ACTIVE ||
          !this.physics.colliders.has(chunk.value.entity) ||
          !this.engine.renderSystem.renderedObjects.has(chunk.value.entity) ||
          chunk.value.createdAt >= this.fixedRevision
        )
          return false;
      }
    }
    return true;
  }

  dispose() {
    this.world.removeSystem(this.system);
    this.streamer.dispose();
    this.engine.resourceManager.releaseOwner(this.owner);
  }
}
