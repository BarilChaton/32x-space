import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import {
  CHARACTER_BINDINGS,
  CharacterComponent,
  CharacterSystem,
} from '../engine/controllers/characterSystem.js';
import {
  ChunkManager,
  CHUNK_STATES,
} from '../engine/streaming/chunkManager.js';
import { FirstPersonCamera } from '../engine/cameras/firstPersonCamera.js';
import { InstancedMeshManager } from '../engine/rendering/instancedMeshManager.js';
import { LODManager } from '../engine/streaming/lodManager.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PlayerControllerComponent,
} from '../engine/controllers/controllerOwnership.js';
import { PhysicsSystem } from '../engine/physics/physicsSystem.js';
import { ReferenceFrameSystem } from '../engine/coordinates/referenceFrameSystem.js';
import { WorldStreamer } from '../engine/streaming/worldStreamer.js';

const CHUNK_SIZE = 24;
const INITIAL_SEGMENTS = 12;
const LOD_SEGMENTS = [24, 12, 6];
const LOD_GENERATOR_ID = 'streaming.low-poly-terrain';
const STATE_COLORS = new Map([
  [CHUNK_STATES.QUEUED, 0xaaaaff],
  [CHUNK_STATES.GENERATING, 0xffc857],
  [CHUNK_STATES.READY, 0x71f6dc],
  [CHUNK_STATES.ACTIVE, 0x42c77a],
  [CHUNK_STATES.UNLOADING, 0xff7a64],
  [CHUNK_STATES.FAILED, 0xff355e],
  [CHUNK_STATES.UNLOADED, 0x607080],
]);
const TERRAIN_COLORS = [0x517e68, 0x638d6e, 0x778d78];

/** Separate first-person test lab for worker-backed terrain and chunk streaming. */
export class StreamingDemo {
  static async create(engine, controls) {
    const physics = await PhysicsSystem.create();
    try {
      return new StreamingDemo(engine, controls, physics);
    } catch (error) {
      physics.dispose();
      throw error;
    }
  }

  constructor(engine, controls, physics) {
    this.engine = engine;
    this.world = engine.world;
    this.controls = controls;
    this.physics = physics;
    this.disposed = false;
    this.statsElapsed = 0;
    this.chunks = new Map();
    this.materialOwner = Symbol('streaming-demo-lod-materials');
    this.decorationOwner = Symbol('streaming-demo-decorations');
    this.previousFov = engine.camera.fov;
    this.lodMaterials = TERRAIN_COLORS.map(
      (color) =>
        new THREE.MeshStandardMaterial({
          color,
          flatShading: true,
          roughness: 1,
          metalness: 0,
        }),
    );
    for (const material of this.lodMaterials) {
      engine.resourceManager.acquire(material, this.materialOwner);
    }
    this.decorationGeometry = new THREE.ConeGeometry(0.35, 1, 5, 1);
    this.decorationMaterial = new THREE.MeshStandardMaterial({
      color: 0xb7a878,
      flatShading: true,
      roughness: 1,
      metalness: 0,
    });
    engine.resourceManager.acquire(
      this.decorationGeometry,
      this.decorationOwner,
    );
    engine.resourceManager.acquire(
      this.decorationMaterial,
      this.decorationOwner,
    );

    this.registerTerrainGenerator();
    this.engine.input.registerContext('streaming.walk', CHARACTER_BINDINGS);
    this.frames = this.world.addSystem(new ReferenceFrameSystem(this.world));
    this.ownership = this.world.addSystem(
      new ControllerOwnership(this.world, engine.input, this.frames),
    );
    this.world.addSystem(physics);
    this.player = this.world.createEntity('Streaming demo explorer');
    this.playerTransform = this.world.addComponent(
      this.player,
      new TransformComponent({
        position: new THREE.Vector3(CHUNK_SIZE * 0.5, 2, CHUNK_SIZE * 0.5),
      }),
    );
    this.character = this.world.addComponent(
      this.player,
      new CharacterComponent({ gravity: new THREE.Vector3(0, -18, 0) }),
    );
    this.world.addComponent(
      this.player,
      new PlayerControllerComponent('streaming.walk'),
    );
    this.world.addComponent(this.player, new ControlTargetComponent());
    this.ownership.claimCharacter(this.player);
    this.characterSystem = this.world.addSystem(new CharacterSystem(physics));
    this.camera = new FirstPersonCamera(engine.camera, {
      fieldOfView: 72,
      headBob: true,
    });
    engine.camera.position.copy(this.playerTransform.position);
    engine.camera.quaternion.identity();

    this.lod = new LODManager({
      thresholds: [30, 55],
      hysteresis: 5,
      maxTransitionsPerFrame: 1,
      release: (level) => this.releaseLevel(level),
      onError: ({ id, error }) => {
        const chunk = this.chunks.get(id);
        if (chunk) chunk.error = error;
      },
    });
    this.chunkManager = new ChunkManager({
      workerPool: engine.workerPool,
      generate: (payload, options) => this.generateChunk(payload, options),
      buildChunk: (lease, chunk) => this.buildChunk(lease.asset, chunk),
      activateChunk: (_value, chunk) => this.updateChunkDebug(chunk),
      deactivateChunk: (_value, chunk) => this.updateChunkDebug(chunk),
      disposeChunk: (value, chunk) => this.disposeChunk(value, chunk),
      releaseGeneration: (lease) => lease.release(),
      maxBuildsPerFrame: 2,
      buildTimeBudgetMs: 5,
      memoryBudgetBytes: 2 * 1024 * 1024,
      onStateChange: ({ chunk }) => this.updateChunkDebug(chunk),
      runtime: {
        world: this.world,
        resourceManager: engine.resourceManager,
        assetManager: engine.assetManager,
        proceduralAssets: engine.proceduralAssets,
        physics,
      },
    });
    this.spatialAdapter = this.createSpatialAdapter();
    this.streamer = new WorldStreamer({
      chunkManager: this.chunkManager,
      spatialAdapter: this.spatialAdapter,
      observerProvider: () => this.playerTransform.position,
      loadDistance: 48,
      unloadDistance: 72,
      maxNewChunksPerFrame: 6,
      maxResidentChunks: 32,
      memoryBudgetBytes: 2 * 1024 * 1024,
      estimateMemory: () => 64 * 1024,
      importanceWeight: 1000,
      distanceWeight: 1,
      directionWeight: 2,
    });
    this.streamSystem = {
      update: (delta) => {
        this.camera.update(this.playerTransform, delta, this.character);
        this.streamer.update(delta);
        this.updateLods();
        this.lod.update();
        this.updateStats(delta);
      },
    };
    this.world.addSystem(this.streamSystem);
    this.updateStats(0.25);
  }

  registerTerrainGenerator() {
    const registry = this.engine.proceduralAssets;
    if (registry.generators.has(LOD_GENERATOR_ID)) return;
    registry.register(
      LOD_GENERATOR_ID,
      '1',
      ({ seed, parameters, signal, priority, onProgress, onStart }) =>
        this.engine.workerPool.submit(
          'terrain.generate',
          { seed, ...parameters },
          { signal, priority, onProgress, onStart },
        ).promise,
    );
  }

  generateChunk(payload, { signal, priority, onProgress, onStart }) {
    return this.engine.proceduralAssets
      .generate(LOD_GENERATOR_ID, '32x-streaming-demo', payload, {
        signal,
        priority,
        onProgress,
        onStart,
      })
      .then((lease) => lease);
  }

  createSpatialAdapter() {
    return {
      getCandidates: (position, radius) => {
        const minimumX = Math.floor((position.x - radius) / CHUNK_SIZE);
        const maximumX = Math.floor((position.x + radius) / CHUNK_SIZE);
        const minimumZ = Math.floor((position.z - radius) / CHUNK_SIZE);
        const maximumZ = Math.floor((position.z + radius) / CHUNK_SIZE);
        const candidates = [];
        for (let chunkX = minimumX; chunkX <= maximumX; chunkX += 1) {
          for (let chunkZ = minimumZ; chunkZ <= maximumZ; chunkZ += 1) {
            const center = new THREE.Vector3(
              (chunkX + 0.5) * CHUNK_SIZE,
              position.y,
              (chunkZ + 0.5) * CHUNK_SIZE,
            );
            candidates.push({
              id: `${chunkX},${chunkZ}`,
              chunkX,
              chunkZ,
              center,
              importance: 1,
              payload: {
                chunkX,
                chunkZ,
                size: CHUNK_SIZE,
                segments: INITIAL_SEGMENTS,
                heightScale: 0.7,
                decorationCount: 20,
              },
            });
          }
        }
        return candidates;
      },
      distance: (position, candidate) =>
        Math.hypot(
          position.x - candidate.center.x,
          position.z - candidate.center.z,
        ),
      cloneObserver: (position) => position.clone(),
      getMotion: (previous, current, delta) => {
        if (delta <= 0) return { speed: 0, direction: new THREE.Vector3() };
        const direction = current.clone().sub(previous);
        const speed = direction.length() / delta;
        if (direction.lengthSq()) direction.normalize();
        return { speed, direction };
      },
      directionalAlignment: (motion, candidate, observer) => {
        if (!motion?.speed || !motion.direction) return 0;
        const direction = candidate.center.clone().sub(observer);
        direction.y = 0;
        return direction.lengthSq() > 0
          ? motion.direction.dot(direction.normalize())
          : 0;
      },
    };
  }

  buildChunk(data, chunk) {
    const { chunkX, chunkZ } = chunk.descriptor;
    const root = new THREE.Group();
    root.position.set(chunkX * CHUNK_SIZE, 0, chunkZ * CHUNK_SIZE);
    let initialLevel = null;
    let entity = null;
    let decorations = null;
    let debugOwner = null;
    try {
      initialLevel = this.createLevel(data, 1, root);
      entity = this.world.createEntity(`Terrain chunk ${chunk.id}`);
      const transform = this.world.addComponent(
        entity,
        new TransformComponent({ position: root.position }),
      );
      this.world.addComponent(entity, new MeshRendererComponent(root));
      this.physics.createTrimesh(
        entity,
        data.positions.subarray(0, data.surfaceVertices * 3),
        data.surfaceIndices,
        transform,
      );
      decorations = new InstancedMeshManager({
        geometry: this.decorationGeometry,
        material: this.decorationMaterial,
        parent: root,
        resourceManager: this.engine.resourceManager,
        capacity: data.decorations.length / 4,
        name: `Chunk decorations ${chunk.id}`,
      });
      for (let index = 0; index < data.decorations.length / 4; index += 1) {
        const offset = index * 4;
        const scale = data.decorations[offset + 3];
        decorations.addInstance({
          position: new THREE.Vector3(
            data.decorations[offset],
            data.decorations[offset + 1] + scale * 0.45,
            data.decorations[offset + 2],
          ),
          scale: new THREE.Vector3(scale, scale, scale),
          color: index % 2 ? 0x9ca66a : 0xc3aa70,
        });
      }

      const boundsGeometry = new THREE.BoxGeometry(
        CHUNK_SIZE,
        0.16,
        CHUNK_SIZE,
      );
      const borderGeometry = new THREE.EdgesGeometry(boundsGeometry);
      boundsGeometry.dispose();
      const borderMaterial = new THREE.LineBasicMaterial({
        color: STATE_COLORS.get(CHUNK_STATES.GENERATING),
        transparent: true,
        opacity: 0.9,
      });
      const border = new THREE.LineSegments(borderGeometry, borderMaterial);
      border.position.set(CHUNK_SIZE / 2, 0, CHUNK_SIZE / 2);
      root.add(border);
      debugOwner = Symbol(`chunk-debug:${chunk.id}`);
      this.engine.resourceManager.acquire(borderGeometry, debugOwner);
      this.engine.resourceManager.acquire(borderMaterial, debugOwner);

      const value = {
        entity,
        root,
        transform,
        initialLevel,
        decorations,
        border,
        debugOwner,
        lodLevel: 1,
      };
      chunk.value = value;
      this.chunks.set(chunk.id, chunk);
      this.lod.adopt(chunk.id, 1, initialLevel);
      return value;
    } catch (error) {
      const cleanupErrors = [];
      for (const cleanup of [
        () => decorations?.dispose(),
        () =>
          debugOwner && this.engine.resourceManager.releaseOwner(debugOwner),
        () => entity !== null && this.world.destroyEntity(entity),
        () => initialLevel && this.releaseLevel(initialLevel),
      ]) {
        try {
          cleanup();
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      if (cleanupErrors.length) {
        throw new AggregateError(
          [error, ...cleanupErrors],
          `Terrain chunk ${chunk.id} failed to build and clean up.`,
        );
      }
      throw error;
    }
  }

  createLevel(data, level, parent = null) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(data.positions, 3),
    );
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geometry.computeBoundingSphere();
    const owner = Symbol(`terrain-lod-${level}`);
    const material = this.lodMaterials[level];
    this.engine.resourceManager.acquire(geometry, owner);
    try {
      this.engine.resourceManager.acquire(material, owner);
    } catch (error) {
      this.engine.resourceManager.release(geometry, owner);
      throw error;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `Terrain LOD ${level}`;
    mesh.userData.lodLevel = level;
    parent?.add(mesh);
    return { geometry, material, mesh, owner, level };
  }

  async createLod(chunk, level, signal) {
    const task = this.engine.workerPool.submit(
      'terrain.generate',
      {
        seed: '32x-streaming-demo',
        chunkX: chunk.descriptor.chunkX,
        chunkZ: chunk.descriptor.chunkZ,
        size: CHUNK_SIZE,
        segments: LOD_SEGMENTS[level],
        heightScale: 0.7,
        decorationCount: 0,
      },
      {
        priority: chunk.priority,
        signal,
      },
    );
    const data = await task.promise;
    return this.createLevel(data, level);
  }

  updateLods() {
    const observer = this.playerTransform.position;
    for (const [id, chunk] of this.chunks) {
      if (chunk.state !== CHUNK_STATES.ACTIVE) continue;
      const distance = this.spatialAdapter.distance(observer, chunk.descriptor);
      this.lod.request(id, distance, {
        create: (level, { signal }) => this.createLod(chunk, level, signal),
        replace: (replacement, previous) => {
          if (!this.world.entities.has(chunk.value.entity)) return;
          chunk.value.root.add(replacement.mesh);
          if (previous?.mesh) chunk.value.root.remove(previous.mesh);
          chunk.value.lodLevel = replacement.level;
          chunk.value.border.scale.y = 1 + replacement.level * 0.3;
          this.updateChunkDebug(chunk);
        },
        release: (level) => this.releaseLevel(level),
      });
    }
  }

  releaseLevel(level) {
    if (!level) return;
    level.mesh.parent?.remove(level.mesh);
    this.engine.resourceManager.releaseOwner(level.owner);
  }

  updateChunkDebug(chunk) {
    const value = chunk.value;
    if (!value?.border) return;
    const stateColor = STATE_COLORS.get(chunk.state) ?? 0xffffff;
    value.border.material.color.setHex(stateColor);
    value.border.userData.priority = chunk.priority;
    value.border.userData.lodLevel = value.lodLevel;
    value.root.userData.chunkState = chunk.state;
    value.root.userData.lodLevel = value.lodLevel;
  }

  disposeChunk(value, chunk) {
    const errors = [];
    for (const release of [
      () => this.lod.unload(chunk.id, (level) => this.releaseLevel(level)),
      () => value.decorations.dispose(),
      () => this.engine.resourceManager.releaseOwner(value.debugOwner),
      () => this.world.destroyEntity(value.entity),
    ]) {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    }
    this.chunks.delete(chunk.id);
    if (errors.length) {
      throw new AggregateError(
        errors,
        `Failed to dispose terrain chunk ${chunk.id}.`,
      );
    }
  }

  updateStats(delta) {
    this.statsElapsed += delta;
    if (this.statsElapsed < 0.25 && delta !== 0) return;
    this.statsElapsed = 0;
    const streaming = this.streamer.getStats();
    const worker = this.engine.workerPool.getStats();
    const cacheEntries =
      this.engine.assetManager.getStats().cachedAssets +
      this.engine.proceduralAssets.getStats().cachedAssets;
    const { resources } = this.engine.resourceManager.getStats();
    const renderer = this.engine.renderer.renderer;
    const lines = [
      `ACTIVE CHUNKS ${streaming.activeChunks}`,
      `QUEUED TASKS ${worker.queuedTasks} / ACTIVE WORKERS ${worker.activeWorkers}`,
      `AVG GENERATION ${streaming.averageGenerationMs.toFixed(1)} ms`,
      `CHUNK MEMORY ${(streaming.residentMemoryBytes / 1048576).toFixed(2)} / 2.00 MB`,
      `CACHED RESOURCES ${resources} / CACHE ENTRIES ${cacheEntries}`,
      `DRAW CALLS ${renderer.info.render.calls} / TRIANGLES ${renderer.info.render.triangles}`,
      this.engine.fpsCounter.fps === null
        ? 'FPS --'
        : `FPS ${this.engine.fpsCounter.fps}`,
      'CHUNK DEBUG: STATE / LOD / PRIORITY',
    ];
    for (const chunk of streaming.chunks) {
      if (
        chunk.state === CHUNK_STATES.UNLOADED ||
        chunk.state === CHUNK_STATES.UNLOADING
      ) {
        continue;
      }
      lines.push(
        `${chunk.id.padEnd(8)} ${chunk.state.padEnd(10)} L${chunk.value?.lodLevel ?? '-'} P${chunk.priority.toFixed(0)}`,
      );
    }
    this.controls.stats.textContent = lines.join('\n');
    this.controls.stats.dataset.failedChunks = String(
      streaming.states[CHUNK_STATES.FAILED],
    );
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.world.removeSystem(this.streamSystem);
    this.streamer.dispose();
    this.world.removeSystem(this.characterSystem);
    if (this.world.entities.has(this.player))
      this.world.destroyEntity(this.player);
    this.world.removeSystem(this.ownership);
    this.world.removeSystem(this.frames);
    this.world.removeSystem(this.physics);
    this.engine.input.unregisterContext('streaming.walk');
    this.lod.dispose((level) => this.releaseLevel(level));
    this.engine.resourceManager.releaseOwner(this.materialOwner);
    this.engine.resourceManager.releaseOwner(this.decorationOwner);
    this.engine.camera.fov = this.previousFov;
    this.engine.camera.updateProjectionMatrix();
    this.controls.stats.textContent = '';
  }
}
