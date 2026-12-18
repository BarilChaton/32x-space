import * as THREE from 'three';
import {
  ChunkManager,
  CHUNK_STATES,
} from '../engine/streaming/chunkManager.js';
import {
  createSphericalQuadtree,
  selectSphericalQuadtree,
} from '../engine/streaming/sphericalQuadtree.js';
import { UniverseGenerator } from '../game/universe/universeGenerator.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
  samplePlanetarySurface,
  supportsSolidTerrain,
} from '../game/planets/planetaryTerrain.js';
import { cubeSphereDirection } from '../engine/procedural/cubeSphere.js';

const TERRAIN_INPUT_CONTEXT = 'demo.planetary-terrain';
const ROOTS = 6;
const FACE_COLORS = {
  'positive-x': 0xff5555,
  'negative-x': 0xffaa33,
  'positive-y': 0x55dd55,
  'negative-y': 0x55dddd,
  'positive-z': 0x5588ff,
  'negative-z': 0xee55dd,
};
export const DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG = Object.freeze({
  maxSubdivisionDepth: 18,
  chunkResolution: 16,
  screenSpaceErrorPixels: 2,
  maxActiveChunks: 80,
  maxQueuedGenerationTasks: 96,
  maxBuildsPerFrame: 2,
  buildTimeBudgetMs: 3,
  memoryBudgetBytes: 96 * 1024 * 1024,
  lodHysteresis: 0.2,
});

const TERRAIN_BINDINGS = {
  zoom: [
    { type: 'key', code: 'KeyW' },
    { type: 'key', code: 'KeyS', scale: -1 },
    { type: 'axis', index: 1, scale: -1 },
  ],
  orbitX: [
    { type: 'key', code: 'ArrowRight' },
    { type: 'key', code: 'ArrowLeft', scale: -1 },
    { type: 'axis', index: 0 },
  ],
  orbitY: [
    { type: 'key', code: 'ArrowDown' },
    { type: 'key', code: 'ArrowUp', scale: -1 },
    { type: 'axis', index: 1 },
  ],
};

/** Technical orbital-to-surface inspection view using shared worker/chunk APIs. */
export class PlanetaryTerrainDemo {
  constructor(engine, elements, { seed = 'terrain-demo', config = {} } = {}) {
    if (!engine || !elements?.systemSelect || !elements?.bodySelect) {
      throw new TypeError(
        'Planetary terrain demo requires an engine and selection controls.',
      );
    }
    this.engine = engine;
    this.elements = elements;
    this.generator = new UniverseGenerator();
    this.config = {
      ...DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG,
      ...config,
    };
    validateDemoConfig(this.config);
    this.seed = seed;
    this.universe = this.generator.generate(seed);
    this.solarSystem = null;
    this.descriptor = null;
    this.roots = [];
    this.chunkManager = null;
    this.meshes = new Map();
    this.currentVisibleIds = new Set();
    this.targetNodes = [];
    this.targetKey = '';
    this.pendingTargetKey = '';
    this.selectionElapsed = 0;
    this.distance = 1;
    this.yaw = 0;
    this.pitch = 0.2;
    this.isDisposed = false;
    this.group = new THREE.Group();
    this.terrainGroup = new THREE.Group();
    this.group.add(this.terrainGroup);
    const ambient = new THREE.HemisphereLight(0xc9e7ff, 0x554838, 1.8);
    const light = new THREE.DirectionalLight(0xffedc4, 2.2);
    light.position.set(-1, 2, 1);
    this.group.add(ambient, light);
    engine.scene.add(this.group);
    this.previousCamera = {
      near: engine.camera.near,
      far: engine.camera.far,
      position: engine.camera.position.clone(),
      quaternion: engine.camera.quaternion.clone(),
    };
    engine.input.registerContext(TERRAIN_INPUT_CONTEXT, TERRAIN_BINDINGS);
    engine.input.activateContext(TERRAIN_INPUT_CONTEXT);
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 1,
      metalness: 0,
    });
    this.materialOwner = {};
    engine.resourceManager.acquire(this.material, this.materialOwner);
    this.diagnosticMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
    });
    engine.resourceManager.acquire(this.diagnosticMaterial, this.materialOwner);
    this.bound = {
      systemChange: () => this.selectSystem(this.elements.systemSelect.value),
      bodyChange: () => this.selectBody(this.elements.bodySelect.value),
      baselineChange: () => this.selectBody(this.elements.bodySelect.value),
      seedSubmit: (event) => {
        event.preventDefault();
        this.regenerate(this.elements.seedInput.value);
      },
    };
    this.elements.systemSelect.addEventListener(
      'change',
      this.bound.systemChange,
    );
    this.elements.bodySelect.addEventListener('change', this.bound.bodyChange);
    this.elements.baseline?.addEventListener(
      'change',
      this.bound.baselineChange,
    );
    this.elements.seedForm.addEventListener('submit', this.bound.seedSubmit);
    this.elements.seedInput.value = String(seed);
    this.populateSystems();
    this.selectFirstSystemWithTerrain();
    this.updateCamera(0);
    this.updateStats();
  }

  populateSystems() {
    this.elements.systemSelect.replaceChildren(
      ...this.universe.systems.map((system, index) => {
        const option = document.createElement('option');
        option.value = system.id;
        option.textContent = `${String(index + 1).padStart(3, '0')} / ${system.name}`;
        return option;
      }),
    );
  }

  regenerate(seed) {
    if (typeof seed !== 'string' || seed.length === 0) {
      throw new TypeError('Universe seed must be a non-empty string.');
    }
    this.universe = this.generator.generate(seed);
    this.seed = seed;
    this.populateSystems();
    this.selectFirstSystemWithTerrain();
  }

  selectFirstSystemWithTerrain() {
    for (const system of this.universe.systems) {
      const solarSystem = this.generator.generateSolarSystem(
        this.universe,
        system.id,
      );
      if (this.getSolidBodies(solarSystem).length) {
        this.installSolarSystem(system.id, solarSystem);
        return;
      }
    }
    throw new Error(
      'Generated universe contains no solid-surface planets or moons.',
    );
  }

  selectSystem(systemId) {
    const system = this.universe.query.findByIdentifier(systemId);
    if (!system) throw new RangeError(`Unknown star system: ${systemId}`);
    const solarSystem = this.generator.generateSolarSystem(
      this.universe,
      systemId,
    );
    this.installSolarSystem(systemId, solarSystem);
  }

  installSolarSystem(systemId, solarSystem) {
    this.clearBody();
    this.solarSystem = solarSystem;
    this.elements.systemSelect.value = systemId;
    const bodies = this.getSolidBodies(solarSystem);
    this.bodyById = new Map(bodies.map(({ body }) => [body.id, body]));
    this.elements.bodySelect.replaceChildren(
      ...bodies.map(({ body, isMoon }) => {
        const option = document.createElement('option');
        option.value = body.id;
        option.textContent = `${isMoon ? 'MOON' : body.classification.toUpperCase()} / ${body.name}`;
        return option;
      }),
    );
    if (!bodies.length) {
      this.elements.stats.textContent = `${systemId}\nNO SOLID-SURFACE BODIES IN THIS SYSTEM`;
      return;
    }
    this.selectBody(bodies[0].body.id);
  }

  getSolidBodies(solarSystem) {
    const planets = solarSystem.planets
      .filter(supportsSolidTerrain)
      .map((body) => ({ body, isMoon: false }));
    const moons = solarSystem.moons
      .filter(supportsSolidTerrain)
      .map((body) => ({ body, isMoon: true }));
    return [...planets, ...moons];
  }

  selectBody(bodyId) {
    const body = this.bodyById?.get(bodyId);
    if (!body) throw new RangeError(`Unknown solid-surface body: ${bodyId}`);
    const isMoon = Boolean(body.parentPlanetId);
    this.clearBody();
    this.descriptor = createPlanetTerrainDescriptor(body, { isMoon });
    this.heightSampler = createPlanetaryHeightSampler(this.descriptor);
    this.roots = createSphericalQuadtree(body.id);
    this.terrainReliefMetres = terrainReliefBound(this.descriptor);
    this.distance = this.descriptor.radiusMetres * 3;
    this.yaw = 0;
    this.pitch = 0.2;
    this.engine.camera.near = 0.01;
    this.engine.camera.far = Math.max(
      this.previousCamera.far,
      this.descriptor.radiusMetres * 8,
    );
    this.engine.camera.updateProjectionMatrix();
    this.chunkManager = new ChunkManager({
      workerPool: this.engine.workerPool,
      generateTaskType: 'terrain.spherical.generate',
      maxBuildsPerFrame: this.config.maxBuildsPerFrame,
      buildTimeBudgetMs: this.config.buildTimeBudgetMs,
      memoryBudgetBytes: this.config.memoryBudgetBytes,
      buildChunk: (result, chunk) => this.buildChunk(result, chunk),
      activateChunk: (value) => {
        value.mesh.visible = false;
      },
      disposeChunk: (value) => this.disposeChunk(value),
      onStateChange: () => this.updateStats(),
      runtime: { engine: this.engine, descriptor: this.descriptor },
    });
    this.currentVisibleIds.clear();
    this.targetNodes = [];
    this.targetKey = '';
    this.pendingTargetKey = '';
    this.selectionElapsed = 1;
  }

  buildChunk(result, chunk) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(Float32Array.from(result.positions), 3),
    );
    geometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(result.normals, 3),
    );
    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(result.colors, 3),
    );
    geometry.setIndex(new THREE.BufferAttribute(result.indices, 1));
    geometry.computeBoundingSphere();
    const baseline = this.elements.baseline?.checked;
    if (baseline) {
      const color = new THREE.Color(FACE_COLORS[chunk.payload.face]);
      const colors = geometry.getAttribute('color');
      for (let index = 0; index < colors.count; index += 1) {
        colors.setXYZ(index, color.r, color.g, color.b);
      }
    }
    const mesh = new THREE.Mesh(
      geometry,
      baseline ? this.diagnosticMaterial : this.material,
    );
    mesh.position.fromArray(result.localOrigin);
    mesh.visible = false;
    mesh.frustumCulled = true;
    const owner = {};
    this.engine.resourceManager.acquire(geometry, owner);
    const value = {
      mesh,
      owner,
      triangles: result.triangleCount,
      id: chunk.id,
    };
    this.terrainGroup.add(mesh);
    this.meshes.set(chunk.id, value);
    return value;
  }

  disposeChunk(value) {
    value.mesh.removeFromParent();
    this.meshes.delete(value.id);
    this.engine.resourceManager.releaseOwner(value.owner);
  }

  update(delta) {
    if (this.isDisposed || !this.descriptor) return;
    this.updateCamera(delta);
    this.selectionElapsed += delta;
    if (this.selectionElapsed >= 0.2) {
      this.selectionElapsed = 0;
      this.updateSelection();
    }
    this.chunkManager?.processFrame();
    this.publishReadyTarget();
    this.applyVisibility();
    this.updateStats();
  }

  updateCamera(delta) {
    const input = this.engine.input;
    const mouse = input.getMouseDelta();
    const action = (name) => input.getAction(name).value;
    this.yaw -= mouse.x * 0.002 + action('orbitX') * delta * 1.5;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch - mouse.y * 0.002 - action('orbitY') * delta * 1.5,
      -1.45,
      1.45,
    );
    const wheel = input.getWheelDelta();
    const zoom =
      action('zoom') - Math.sign(wheel) * Math.min(Math.abs(wheel) * 0.001, 4);
    this.distance *= Math.exp(-zoom * delta * 1.5);
    const horizontalDirection = Math.cos(this.pitch);
    const cameraDirection = [
      Math.sin(this.yaw) * horizontalDirection,
      Math.sin(this.pitch),
      Math.cos(this.yaw) * horizontalDirection,
    ];
    const surfaceRadius =
      this.descriptor.radiusMetres +
      (this.elements.baseline?.checked
        ? 0
        : this.heightSampler(cameraDirection));
    this.distance = THREE.MathUtils.clamp(
      this.distance,
      surfaceRadius + 2,
      this.descriptor.radiusMetres * 8,
    );
    const horizontal = Math.cos(this.pitch) * this.distance;
    this.engine.camera.position.set(
      Math.sin(this.yaw) * horizontal,
      Math.sin(this.pitch) * this.distance,
      Math.cos(this.yaw) * horizontal,
    );
    this.engine.camera.lookAt(0, 0, 0);
    this.engine.camera.updateMatrixWorld();
  }

  updateSelection() {
    const radius = this.descriptor.radiusMetres;
    const cameraPosition = this.engine.camera.position;
    const baseline = this.elements.baseline?.checked;
    const selected = baseline
      ? this.roots
      : selectSphericalQuadtree({
          roots: this.roots,
          bodyRadiusMetres: radius,
          observerPosition: cameraPosition.toArray(),
          fieldOfViewRadians: THREE.MathUtils.degToRad(this.engine.camera.fov),
          viewportHeight: Math.max(1, this.engine.input.canvas.clientHeight),
          pixelError: this.config.screenSpaceErrorPixels,
          maxDepth: this.config.maxSubdivisionDepth,
          maxChunks: Math.min(
            this.config.maxActiveChunks - ROOTS,
            this.config.maxQueuedGenerationTasks - ROOTS,
          ),
          hysteresis: this.config.lodHysteresis,
          movementDirection: cameraPosition
            .clone()
            .negate()
            .normalize()
            .toArray(),
          movementSpeed: 1,
          previousLeaves: new Set(this.currentVisibleIds),
        });
    const target = selected.length ? selected : this.roots;
    const nextKey = target
      .map((node) => node.id)
      .sort()
      .join('|');
    this.targetNodes = target;
    if (nextKey === this.pendingTargetKey) return;
    if (nextKey === this.targetKey) {
      this.pendingTargetKey = nextKey;
      return;
    }
    this.pendingTargetKey = nextKey;
    const desired = new Set(target.map((node) => node.id));
    for (const root of this.roots) desired.add(root.id);
    const profile = baseline
      ? {
          ...this.descriptor.profile,
          continentalAmplitudeMetres: 0,
          regionalAmplitudeMetres: 0,
          mountainAmplitudeMetres: 0,
          localAmplitudeMetres: 0,
          craters: [],
        }
      : this.descriptor.profile;
    for (const node of target) {
      this.chunkManager.request(
        node.id,
        {
          face: node.face,
          level: node.level,
          x: node.x,
          y: node.y,
          radiusMetres: radius,
          profile,
          resolution: this.config.chunkResolution,
          skirtDepthMetres: baseline ? 0 : this.terrainReliefMetres * 2 + 10,
        },
        {
          priority: 10_000 / ((node.distance ?? 0) + 1) + (node.priority ?? 0),
        },
      );
    }
    for (const root of this.roots) {
      if (!target.some((node) => node.id === root.id)) {
        this.chunkManager.request(
          root.id,
          {
            face: root.face,
            level: 0,
            x: 0,
            y: 0,
            radiusMetres: radius,
            profile: this.descriptor.profile,
            resolution: 8,
            skirtDepthMetres: this.terrainReliefMetres * 2 + 10,
          },
          { priority: 1_000 },
        );
      }
    }
    for (const chunk of this.chunkManager.getStats().chunks) {
      if (!desired.has(chunk.id) && this.currentVisibleIds.has(chunk.id))
        continue;
      if (!desired.has(chunk.id) && chunk.state !== CHUNK_STATES.UNLOADED) {
        this.chunkManager.setWanted(chunk.id, false);
        if (this.chunkManager.get(chunk.id)?.state === CHUNK_STATES.UNLOADED) {
          this.chunkManager.forget(chunk.id);
        }
      }
    }
    this.publishReadyTarget();
  }

  isNodeVisible(node, radius, cameraPosition) {
    const divisions = 2 ** node.level;
    const u = -1 + (2 * (node.x + 0.5)) / divisions;
    const v = -1 + (2 * (node.y + 0.5)) / divisions;
    const direction = cubeSphereDirection(node.face, u, v);
    const cameraLength = cameraPosition.length();
    const minResolution = Math.min(8, this.config.chunkResolution);
    const innerRadius =
      (radius - this.terrainReliefMetres) *
      Math.cos(Math.min(Math.PI / 2, (2 * Math.SQRT2) / minResolution));
    const outerRadius = radius + this.terrainReliefMetres;
    if (
      this.elements.horizon?.checked &&
      innerRadius > 0 &&
      cameraLength > innerRadius
    ) {
      const cameraDirection = cameraPosition.clone().normalize();
      const separation = Math.acos(
        THREE.MathUtils.clamp(
          cameraDirection.dot(new THREE.Vector3(...direction)),
          -1,
          1,
        ),
      );
      const horizonAngle =
        Math.acos(innerRadius / cameraLength) +
        Math.acos(innerRadius / outerRadius);
      if (separation > horizonAngle + (2 * Math.SQRT2) / divisions)
        return false;
    }
    if (!this.elements.frustum?.checked) return true;
    const center = new THREE.Vector3(...direction).multiplyScalar(radius);
    const angularRadius =
      (2 * Math.SQRT2 * outerRadius) / divisions + this.terrainReliefMetres;
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(
        this.engine.camera.projectionMatrix,
        this.engine.camera.matrixWorldInverse,
      ),
    );
    return frustum.intersectsSphere(new THREE.Sphere(center, angularRadius));
  }

  publishReadyTarget() {
    if (!this.chunkManager || !this.targetNodes.length) return;
    const ready = this.targetNodes.every(
      (node) => this.chunkManager.get(node.id)?.state === CHUNK_STATES.ACTIVE,
    );
    if (!ready) {
      if (this.currentVisibleIds.size) return;
      const activeRoots = this.roots.filter(
        (root) => this.chunkManager.get(root.id)?.state === CHUNK_STATES.ACTIVE,
      );
      if (activeRoots.length !== ROOTS) return;
      this.setVisible(activeRoots.map((root) => root.id));
      return;
    }
    const ids = this.targetNodes.map((node) => node.id);
    this.setVisible(ids);
    this.targetKey = this.pendingTargetKey;
    const retained = new Set([...ids, ...this.roots.map((root) => root.id)]);
    for (const chunk of this.chunkManager.getStats().chunks) {
      if (retained.has(chunk.id)) continue;
      if (chunk.state !== CHUNK_STATES.UNLOADED) {
        this.chunkManager.setWanted(chunk.id, false);
      }
      if (this.chunkManager.get(chunk.id)?.state === CHUNK_STATES.UNLOADED) {
        this.chunkManager.forget(chunk.id);
      }
    }
  }

  setVisible(ids) {
    this.currentVisibleIds = new Set(ids);
    this.applyVisibility();
  }

  applyVisibility() {
    if (!this.chunkManager || !this.descriptor) return;
    for (const [id, value] of this.meshes) {
      const chunk = this.chunkManager.get(id);
      const baseline = this.elements.baseline?.checked;
      value.mesh.frustumCulled =
        !baseline && Boolean(this.elements.frustum?.checked);
      value.mesh.visible =
        this.currentVisibleIds.has(id) &&
        (baseline ||
          this.isNodeVisible(
            chunk.payload,
            this.descriptor.radiusMetres,
            this.engine.camera.position,
          ));
    }
  }

  updateStats() {
    if (!this.descriptor || !this.elements.stats) return;
    const sample = samplePlanetarySurface(
      this.descriptor,
      this.engine.camera.position.toArray(),
    );
    const elevation = this.elements.baseline?.checked
      ? 0
      : sample.elevationMetres;
    const altitude =
      this.engine.camera.position.length() -
      this.descriptor.radiusMetres -
      elevation;
    const chunks = this.chunkManager?.getStats();
    const visible = [...this.currentVisibleIds]
      .map((id) => this.meshes.get(id))
      .filter((mesh) => mesh?.mesh.visible);
    const workers = this.engine.workerPool.getStats();
    this.elements.stats.textContent = [
      `${this.descriptor.planetName} / SEED ${this.descriptor.seed}`,
      `RADIUS ${(this.descriptor.radiusMetres / 1000).toFixed(2)} km`,
      `ALTITUDE ${altitude.toFixed(1)} m / ELEVATION ${elevation.toFixed(1)} m`,
      `GRAVITY ${this.descriptor.surfaceGravityMS2.toFixed(2)} m/s^2`,
      `SURFACE ${sample.surfaceCoordinates.face} ${sample.surfaceCoordinates.u.toFixed(4)} ${sample.surfaceCoordinates.v.toFixed(4)}`,
      `MAX LOD ${Math.max(0, ...visible.map((mesh) => Number(mesh.id.split('/').at(-3))))} / VISIBLE ${visible.length}`,
      `ACTIVE TASKS ${workers.activeTasks} / WORKERS ${workers.workerCount} / QUEUED ${workers.queuedTasks}`,
      `AVERAGE GENERATION ${(chunks?.averageGenerationMs ?? 0).toFixed(1)} ms`,
      `TRIANGLES ${visible.reduce((sum, mesh) => sum + mesh.triangles, 0).toLocaleString()}`,
      `RESIDENT ${((chunks?.residentMemoryBytes ?? 0) / 1024 / 1024).toFixed(1)} MB`,
      `DRAW CALLS ${this.engine.renderer.renderer.info.render.calls}`,
    ].join('\n');
  }

  clearBody() {
    if (this.chunkManager) {
      this.chunkManager.dispose();
      this.chunkManager = null;
    }
    this.meshes.clear();
    this.terrainGroup.clear();
    this.currentVisibleIds.clear();
    this.targetNodes = [];
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.elements.systemSelect.removeEventListener(
      'change',
      this.bound.systemChange,
    );
    this.elements.bodySelect.removeEventListener(
      'change',
      this.bound.bodyChange,
    );
    this.elements.baseline?.removeEventListener(
      'change',
      this.bound.baselineChange,
    );
    this.elements.seedForm.removeEventListener('submit', this.bound.seedSubmit);
    this.clearBody();
    this.engine.resourceManager.releaseOwner(this.materialOwner);
    this.engine.input.unregisterContext(TERRAIN_INPUT_CONTEXT);
    this.engine.scene.remove(this.group);
    this.engine.camera.near = this.previousCamera.near;
    this.engine.camera.far = this.previousCamera.far;
    this.engine.camera.position.copy(this.previousCamera.position);
    this.engine.camera.quaternion.copy(this.previousCamera.quaternion);
    this.engine.camera.updateProjectionMatrix();
  }
}

function validateDemoConfig(config) {
  if (
    !Number.isInteger(config.maxSubdivisionDepth) ||
    config.maxSubdivisionDepth < 0 ||
    config.maxSubdivisionDepth > 30 ||
    !Number.isInteger(config.chunkResolution) ||
    config.chunkResolution < 2 ||
    !Number.isFinite(config.screenSpaceErrorPixels) ||
    config.screenSpaceErrorPixels <= 0 ||
    !Number.isInteger(config.maxActiveChunks) ||
    config.maxActiveChunks < ROOTS * 2 ||
    !Number.isInteger(config.maxQueuedGenerationTasks) ||
    config.maxQueuedGenerationTasks < ROOTS * 2 ||
    !Number.isInteger(config.maxBuildsPerFrame) ||
    config.maxBuildsPerFrame < 1 ||
    !Number.isFinite(config.buildTimeBudgetMs) ||
    config.buildTimeBudgetMs <= 0 ||
    !Number.isFinite(config.memoryBudgetBytes) ||
    config.memoryBudgetBytes <= 0 ||
    !Number.isFinite(config.lodHysteresis) ||
    config.lodHysteresis < 0 ||
    config.lodHysteresis >= 1
  ) {
    throw new RangeError('Invalid planetary terrain demo configuration.');
  }
}

function terrainReliefBound(descriptor) {
  const { profile } = descriptor;
  const regional =
    profile.regionalAmplitudeMetres * (1 + 0.48 + 0.48 ** 2 + 0.48 ** 3);
  const mountains =
    profile.mountainAmplitudeMetres * (1 + 0.52 + 0.52 ** 2 + 0.52 ** 3);
  const local = profile.localAmplitudeMetres * 1.6;
  const crater = profile.craters.reduce((total, { depth }) => total + depth, 0);
  return (
    profile.continentalAmplitudeMetres + regional + mountains + local + crater
  );
}
