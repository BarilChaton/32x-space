import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { World } from '../engine/ecs/world.js';
import { TransformComponent } from '../engine/ecs/components.js';
import { ReferenceFrameSystem } from '../engine/coordinates/referenceFrameSystem.js';
import { PhysicsSystem } from '../engine/physics/physicsSystem.js';
import { deriveSeed, SeededRandom } from '../engine/procedural/index.js';
import {
  ChunkManager,
  CHUNK_STATES,
} from '../engine/streaming/chunkManager.js';
import {
  createSphericalQuadtree,
  getSphericalCoverBalanceViolations,
  getSphericalCoarserEdges,
  measureSphericalNode,
  selectSphericalQuadtreeIncrementally,
  subdivideSphericalNode,
} from '../engine/streaming/sphericalQuadtree.js';
import {
  stitchSphericalTerrainEdges,
  stitchSphericalTerrainIndices,
} from '../engine/streaming/sphericalTerrainStitching.js';
import { UniverseGenerator } from '../game/universe/universeGenerator.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
  samplePlanetarySurface,
  supportsSolidTerrain,
  terrainReliefBound,
  typicalTerrainElevation,
  highestTerrainElevation,
} from '../game/planets/planetaryTerrain.js';
import { createPlanetaryOreSampler } from '../game/planets/planetaryOreDeposits.js';
import {
  isSurfaceRockRegion,
  surfaceRockLayout,
  surfaceRockLevel,
  surfaceRockShape,
  surfaceRockVisual,
} from '../game/planets/planetarySurfaceRocks.js';
import {
  createPlanetaryFloraGenerator,
  FLORA_APPEARANCE_VERSION,
  isFloraEligible,
} from '../game/planets/planetaryFlora.js';
import { createRockGeometry } from '../game/planets/planetaryRockGeometry.js';
import { createCatalogueRockGeometry } from '../game/planets/planetaryCatalogueRocks.js';
import { selectCatalogueAsset } from '../game/assets/assetCatalogue.js';
import { PlanetaryFloraRenderer } from '../game/planets/planetaryFloraRenderer.js';
import { PlanetaryFloraStream } from '../game/planets/planetaryFloraStream.js';
import {
  colorPlanetaryTerrainChunk,
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from '../game/planets/planetaryClimate.js';
import { cubeSphereDirection, directionToCubeSphere } from '../engine/procedural/cubeSphere.js';
import { NavigableStarfield } from '../engine/rendering/navigableStarfield.js';
import { PlanetaryDiagnosticStars } from './planetaryDiagnosticStars.js';
import { PlanetaryTerrainColliderManager } from '../game/planets/planetaryTerrainColliderManager.js';
import { PlanetarySurfaceSession } from './planetarySurfaceSession.js';
import { PlanetaryPerformanceOverlay } from './planetaryPerformanceOverlay.js';
import {
  AtmosphereRenderer,
  calculateAtmosphericOpticalDepth,
  calculateLocalStellarElevation,
  classifyAtmosphericDayPhase,
  configureAtmosphericTerrainMaterial,
  createAtmosphereUniforms,
  createStellarDirectionAtLocalElevation,
} from '../engine/rendering/atmosphereRenderer.js';
import { calculateDominantStellarIllumination } from '../game/universe/stellarIllumination.js';
import { calculateStarDirection } from '../game/navigation/starTargetingSystem.js';
import { atmosphericDensityAtAltitude } from '../game/planets/planetaryAtmosphere.js';
import { createPlanetaryCloudDescriptor } from '../game/planets/planetaryClouds.js';
import { PlanetaryCloudRenderer } from '../engine/rendering/planetaryCloudRenderer.js';
import {
  createCompositionCalibratedAtmosphereProfile,
  createPlanetaryAtmospherePreset,
} from './planetaryAtmospherePresets.js';
import { ReferenceFrameComponent } from '../engine/coordinates/referenceFrameSystem.js';
import {
  configureCameraRelativeMaterial,
  updateCameraRelativeGeometry,
} from '../engine/rendering/cameraRelativeMaterial.js';

const TERRAIN_INPUT_CONTEXT = 'demo.planetary-terrain';
const ROCK_APPEARANCE = {
  stone: [0x88847b, 1],
  iron: [0x9b5b40, 1.15],
  copper_ore: [0xc28b46, 1],
  silicon: [0x686ca8, 1],
  crystal: [0x4ca99d, 1.3],
};
const REGIONAL_PLANNING_INTERVAL_MS = 100;
const MAX_REGIONAL_REPLACEMENTS_PER_PUBLICATION = 2;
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
  maxSubdivisionDepth: 22,
  chunkResolution: 16,
  collisionResolution: 16,
  targetVertexSpacingMetres: 2,
  surfaceDetailDistanceMetres: 64,
  screenSpaceErrorPixels: 2,
  maxActiveChunks: 1024,
  maxQueuedGenerationTasks: 512,
  maxBuildsPerFrame: 2,
  maxStitchesPerFrame: 32,
  buildTimeBudgetMs: 3,
  selectionTimeBudgetMs: 1.5,
  predictionLookaheadSeconds: 1.5,
  workerCount: 3,
  memoryBudgetBytes: 96 * 1024 * 1024,
  lodHysteresis: 0.2,
  collisionRegionRadiusMetres: 100,
});

export const PLANETARY_TERRAIN_QUALITY_PRESETS = Object.freeze({
  Low: Object.freeze({
    screenSpaceErrorPixels: 4,
    maxBuildsPerFrame: 1,
    buildTimeBudgetMs: 1.5,
    workerCount: 1,
    maxActiveChunks: 384,
    maxQueuedGenerationTasks: 192,
    chunkResolution: 8,
    collisionResolution: 8,
    surfaceDetailDistanceMetres: 32,
    collisionRegionRadiusMetres: 100,
    memoryBudgetBytes: 32 * 1024 * 1024,
  }),
  Medium: Object.freeze({
    screenSpaceErrorPixels: 3,
    maxBuildsPerFrame: 2,
    buildTimeBudgetMs: 2,
    workerCount: 2,
    maxActiveChunks: 768,
    maxQueuedGenerationTasks: 384,
    chunkResolution: 12,
    collisionResolution: 12,
    surfaceDetailDistanceMetres: 48,
    collisionRegionRadiusMetres: 100,
    memoryBudgetBytes: 64 * 1024 * 1024,
  }),
  High: Object.freeze({
    screenSpaceErrorPixels: 2,
    maxBuildsPerFrame: 2,
    buildTimeBudgetMs: 3,
    workerCount: 3,
    maxActiveChunks: 1024,
    maxQueuedGenerationTasks: 512,
    chunkResolution: 16,
    collisionResolution: 16,
    surfaceDetailDistanceMetres: 64,
    collisionRegionRadiusMetres: 100,
    memoryBudgetBytes: 96 * 1024 * 1024,
  }),
  Ultra: Object.freeze({
    screenSpaceErrorPixels: 1.5,
    maxBuildsPerFrame: 3,
    buildTimeBudgetMs: 4,
    workerCount: 4,
    maxActiveChunks: 1292,
    maxQueuedGenerationTasks: 646,
    chunkResolution: 16,
    collisionResolution: 16,
    surfaceDetailDistanceMetres: 128,
    collisionRegionRadiusMetres: 128,
    memoryBudgetBytes: 128 * 1024 * 1024,
  }),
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
  constructor(
    engine,
    elements,
    {
      seed = 'terrain-demo',
      config = {},
      player = null,
      cloudBaseline = false,
      universe = null,
      exploration = null,
      floraAppearanceVersion = FLORA_APPEARANCE_VERSION,
    } = {},
  ) {
    if (!engine || !elements?.systemSelect || !elements?.bodySelect) {
      throw new TypeError(
        'Planetary terrain demo requires an engine and selection controls.',
      );
    }
    this.engine = engine;
    this.elements = elements;
    this.player = player;
    this.exploration = exploration;
    this.floraAppearanceVersion = floraAppearanceVersion;
    this.surfaceSession = null;
    this.surfaceStatus = 'ORBIT';
    this.generator = new UniverseGenerator();
    this.config = {
      ...DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG,
      ...config,
    };
    validateDemoConfig(this.config);
    engine.workerPool?.setWorkerCount?.(this.config.workerCount);
    this.seed = seed;
    this.universe = universe ?? this.generator.generate(seed);
    this.solarSystem = null;
    this.backgroundStarfield = null;
    this.descriptor = null;
    this.roots = [];
    this.chunkManager = null;
    this.meshes = new Map();
    this.currentVisibleIds = new Set();
    this.currentVisibleLeaves = [];
    this.targetNodes = [];
    this.targetKey = '';
    this.pendingTargetKey = '';
    this.stitchState = null;
    this.regionalTraversal = null;
    this.balancePrerequisiteIds = new Set();
    this.regionalPlanDirty = true;
    this.lastRegionalPlanAt = -Infinity;
    this.selectionObserverPosition = null;
    this.selectionPredictedPosition = null;
    this.selectionBaseline = null;
    this.selectionViewportHeight = null;
    this.selectionFieldOfViewRadians = null;
    this.selectionTraversal = null;
    this.selectionElapsed = 0;
    this.motionSample = null;
    this.observerVelocity = new THREE.Vector3();
    this.lastSelectionMs = 0;
    this.distance = 1;
    this.yaw = 0;
    this.pitch = 0.2;
    this.isDisposed = false;
    this.framesPerSecond = 0;
    this.diagnosticsElapsed = 0;
    this.collisionDebug = null;
    this.collisionDebugRevision = 0;
    this.collisionDebugError = null;
    this.group = new THREE.Group();
    this.terrainGroup = new THREE.Group();
    this.terrainGroup.visible = !exploration;
    this.group.add(this.terrainGroup);
    this.diagnosticStars = new PlanetaryDiagnosticStars(engine.resourceManager);
    this.group.add(this.diagnosticStars.points);
    this.ambientLight = new THREE.HemisphereLight(0xc9e7ff, 0x554838, 0.8);
    this.stellarLight = new THREE.DirectionalLight(0xffedc4, 2.2);
    this.stellarDirection = new THREE.Vector3();
    this.baseStellarDirection = new THREE.Vector3();
    this.stellarAxis = new THREE.Vector3(0, 1, 0);
    this.stellarTiltAxis = new THREE.Vector3(1, 0, 0);
    this.localRadialUp = new THREE.Vector3();
    this.cameraTangent = new THREE.Vector3();
    this.cameraUpVector = new THREE.Vector3();
    this.localStellarElevation = 0;
    this.stellarIntensity = 1;
    this.atmosphereTimeSeconds = 0;
    this.atmosphereTimeOfDayHours = 12;
    this.atmosphereLightElapsed = 1;
    this.atmosphereUpdateMs = 0;
    this.atmosphereRenderer = null;
    this.cloudRenderer = null;
    this.cloudTimeSeconds = 0;
    this.cloudUpdateMs = 0;
    this.atmosphereUniforms = createAtmosphereUniforms();
    this.group.add(this.ambientLight, this.stellarLight);
    engine.scene.add(this.group);
    this.releaseExplorationOrigin =
      exploration && engine.floatingOrigin
        ? engine.floatingOrigin.registerObject(this.group)
        : null;
    this.updateSystem = {
      fixedUpdate: (delta) => {
        this.cloudTimeSeconds += delta;
        this.updateSurfaceCoverage();
      },
      update: (delta, _input, alpha) => this.update(delta, alpha),
    };
    engine.world.addSystem(this.updateSystem);
    this.previousCamera = {
      near: engine.camera.near,
      far: engine.camera.far,
      position: engine.camera.position.clone(),
      quaternion: engine.camera.quaternion.clone(),
      up: engine.camera.up.clone(),
    };
    if (!exploration) {
      engine.input.registerContext(TERRAIN_INPUT_CONTEXT, TERRAIN_BINDINGS);
      engine.input.activateContext(TERRAIN_INPUT_CONTEXT);
    }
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
    const cameraWorldPosition = new THREE.Vector3();
    const bodyWorldPosition = new THREE.Vector3();
    const cameraPosition = () => {
      if (!this.exploration) return engine.camera.position;
      return engine.camera
        .getWorldPosition(cameraWorldPosition)
        .sub(this.group.getWorldPosition(bodyWorldPosition))
        .applyQuaternion(this.group.quaternion.clone().invert());
    };
    configureCameraRelativeMaterial(this.material, engine.camera, {
      getCameraPosition: cameraPosition,
    });
    configureCameraRelativeMaterial(this.diagnosticMaterial, engine.camera, {
      getCameraPosition: cameraPosition,
    });
    configureAtmosphericTerrainMaterial(this.material, this.atmosphereUniforms);
    configureAtmosphericTerrainMaterial(
      this.diagnosticMaterial,
      this.atmosphereUniforms,
    );
    engine.resourceManager.acquire(this.diagnosticMaterial, this.materialOwner);
    this.performanceOverlay =
      elements.performanceToggle && elements.performancePanel
        ? new PlanetaryPerformanceOverlay({
          engine,
          demo: this,
          toggle: elements.performanceToggle,
          panel: elements.performancePanel,
          graph: elements.performanceGraph,
        })
        : null;
    this.bound = {
      systemChange: () => this.selectSystem(this.elements.systemSelect.value),
      bodyChange: () => this.selectBody(this.elements.bodySelect.value),
      baselineChange: () => this.selectBody(this.elements.bodySelect.value),
      altitudeChange: () => {
        this.setObservationAltitudeMetres(Number(this.elements.altitude.value));
      },
      seedSubmit: (event) => {
        event.preventDefault();
        this.regenerate(this.elements.seedInput.value);
      },
      colliderChange: () => {
        this.setCollisionDebug(Boolean(this.elements.colliders.checked)).catch(
          (error) => {
            this.collisionDebugError = error.message;
            console.error('Planetary collision diagnostic failed:', error);
          },
        );
      },
      spawn: () => {
        this.spawnOnSurface().catch((error) => {
          if (error.name === 'AbortError') return;
          this.surfaceStatus = `ERROR: ${error.message}`;
          console.error('Planetary surface entry failed:', error);
          this.updateStats();
        });
      },
      orbit: () => this.returnToOrbit(),
      qualityChange: () => {
        this.handleQualityChange(this.elements.qualityPreset.value);
      },
      qualityControlChange: () => {
        this.handleQualityChange('Custom');
      },
      atmosphereChange: () => this.updateAtmosphereOptions(),
      atmosphereProfileChange: () => this.updateAtmosphereProfile(),
      cloudChange: () => this.updateCloudOptions(),
      timeOfDayChange: () => {
        this.atmosphereTimeOfDayHours = Number(
          this.elements.atmosphereTimeOfDay?.value ?? 12,
        );
        this.updateStellarIllumination();
      },
      stellarElevationOverrideChange: () => {
        if (this.elements.atmosphereStellarElevation) {
          this.elements.atmosphereStellarElevation.disabled =
            !this.elements.atmosphereStellarElevationOverride?.checked;
        }
        this.updateStellarIllumination();
      },
      stellarElevationChange: () => this.updateStellarIllumination(),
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
    this.elements.altitude?.addEventListener(
      'change',
      this.bound.altitudeChange,
    );
    this.elements.seedForm.addEventListener('submit', this.bound.seedSubmit);
    this.elements.colliders?.addEventListener(
      'change',
      this.bound.colliderChange,
    );
    this.elements.spawn?.addEventListener('click', this.bound.spawn);
    this.elements.orbit?.addEventListener('click', this.bound.orbit);
    this.elements.qualityPreset?.addEventListener(
      'change',
      this.bound.qualityChange,
    );
    for (const control of this.qualityControls()) {
      control.addEventListener('change', this.bound.qualityControlChange);
    }
    for (const control of this.atmosphereControls()) {
      control.addEventListener('input', this.bound.atmosphereChange);
      control.addEventListener('change', this.bound.atmosphereChange);
    }
    for (const control of this.cloudControls()) {
      control.addEventListener('input', this.bound.cloudChange);
      control.addEventListener('change', this.bound.cloudChange);
    }
    this.elements.atmospherePreset?.addEventListener(
      'change',
      this.bound.atmosphereProfileChange,
    );
    this.elements.atmosphereTimeOfDay?.addEventListener(
      'input',
      this.bound.timeOfDayChange,
    );
    this.elements.atmosphereTimeOfDay?.addEventListener(
      'change',
      this.bound.timeOfDayChange,
    );
    this.elements.atmosphereStellarElevationOverride?.addEventListener(
      'change',
      this.bound.stellarElevationOverrideChange,
    );
    this.elements.atmosphereStellarElevation?.addEventListener(
      'input',
      this.bound.stellarElevationChange,
    );
    this.elements.atmosphereStellarElevation?.addEventListener(
      'change',
      this.bound.stellarElevationChange,
    );
    this.elements.seedInput.value = String(seed);
    this.updateQualityControls(this.matchingQualityPreset() ?? 'Custom');
    this.populateSystems();
    if (exploration) {
      this.selectSystem(exploration.getSystemId());
    } else if (cloudBaseline) {
      if (seed !== 'terrain-demo') {
        throw new RangeError(
          'The cloud baseline requires the terrain-demo seed.',
        );
      }
      const system = this.universe.systems[245];
      const solarSystem = this.generator.generateSolarSystem(
        this.universe,
        system.id,
      );
      this.cloudBaselineBodyId = solarSystem.planets[3].id;
      this.installSolarSystem(system.id, solarSystem, this.cloudBaselineBodyId);
    } else {
      this.selectFirstSystemWithTerrain();
    }
    if (!this.exploration) this.updateCamera(0);
    if (this.exploration) {
      if (this.elements.spawn) this.elements.spawn.hidden = true;
      if (this.elements.orbit) this.elements.orbit.hidden = true;
      this.explorationControls = [
        this.elements.seedInput,
        this.elements.seedForm,
        this.elements.systemSelect,
        this.elements.bodySelect,
        this.elements.baseline,
        this.elements.altitude,
        ...this.cloudControls(),
      ].filter(Boolean);
      for (const control of this.explorationControls) {
        control.disabled = true;
      }
    }
    if (!exploration && this.elements.colliders?.checked) {
      this.bound.colliderChange();
    }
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

  installSolarSystem(systemId, solarSystem, initialBodyId = null) {
    this.clearBody();
    this.solarSystem = solarSystem;
    if (
      !this.exploration &&
      this.backgroundStarfield?.universe !== this.universe
    ) {
      this.backgroundStarfield?.dispose();
      const firstSolidBody = this.getSolidBodies(solarSystem)[0]?.body;
      this.backgroundStarfield = new NavigableStarfield({
        scene: this.engine.scene,
        universe: this.universe,
        directionForSystem: (fromId, toId) =>
          calculateStarDirection(
            this.engine.coordinates,
            this.universe,
            fromId,
            toId,
          ),
        radius: Math.max(900, (firstSolidBody?.radiusKm ?? 0) * 12_000),
        seed: `${this.seed}:planetary-background-stars`,
      });
    }
    this.backgroundStarfield?.setCurrentSystem(systemId);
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
    this.selectBody(initialBodyId ?? bodies[0].body.id);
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

  qualityControls() {
    return [
      this.elements.screenError,
      this.elements.buildsPerFrame,
      this.elements.buildBudget,
      this.elements.workerCount,
      this.elements.maxChunks,
      this.elements.meshResolution,
      this.elements.detailRadius,
      this.elements.collisionRadius,
      this.elements.collisionResolution,
      this.elements.cacheLimit,
    ].filter(Boolean);
  }

  atmosphereControls() {
    return [
      this.elements.atmosphereEnabled,
      this.elements.atmosphereDensity,
      this.elements.atmosphereThickness,
      this.elements.atmosphereRayleigh,
      this.elements.atmosphereMie,
      this.elements.atmosphereLightAngle,
      this.elements.atmosphereQuality,
      this.elements.atmosphereExposure,
      this.elements.atmosphereHaze,
    ].filter(Boolean);
  }

  cloudControls() {
    return [
      this.elements.cloudEnabled,
      this.elements.cloudPreset,
      this.elements.cloudCoverage,
      this.elements.cloudDensity,
      this.elements.cloudAltitude,
      this.elements.cloudThickness,
      this.elements.cloudSpeed,
      this.elements.cloudDirection,
      this.elements.cloudQuality,
    ].filter(Boolean);
  }

  updateCloudOptions() {
    if (!this.cloudRenderer) return;
    const layer = this.cloudRenderer.layer;
    if (this.exploration) {
      this.cloudRenderer.setOptions();
      return;
    }
    const preset = this.elements.cloudPreset?.value ?? 'generated';
    const coverage = {
      clear: 0,
      sparse: 0.18,
      scattered: 0.42,
      dense: 0.7,
      overcast: 0.98,
      alien: 0.65,
    }[preset];
    this.cloudRenderer.setOptions({
      enabled: this.elements.cloudEnabled?.checked ?? false,
      coverage:
        coverage ??
        (this.elements.cloudCoverage
          ? Number(this.elements.cloudCoverage.value)
          : layer.coverage),
      density: this.elements.cloudDensity
        ? Number(this.elements.cloudDensity.value)
        : layer.density,
      altitudeMetres:
        layer.altitudeMetres * Number(this.elements.cloudAltitude?.value ?? 1),
      thickness: Number(this.elements.cloudThickness?.value ?? 1),
      speed:
        layer.movementRadiansPerSecond *
        Number(this.elements.cloudSpeed?.value ?? 1),
      direction: Number(this.elements.cloudDirection?.value ?? layer.direction),
      quality: Number(this.elements.cloudQuality?.value ?? 2),
      formationScale:
        preset === 'alien' ? layer.formationScale * 2 : layer.formationScale,
    });
  }

  updateAtmosphereOptions() {
    if (!this.atmosphereRenderer) {
      this.atmosphereUniforms.scatteringEnabled.value = 0;
      return;
    }
    if (this.exploration) {
      this.atmosphereRenderer.setOptions({
        stellarIntensity: this.stellarIntensity,
      });
      this.atmosphereLightElapsed = 1;
      return;
    }
    this.atmosphereRenderer.setOptions({
      enabled: this.elements.atmosphereEnabled?.checked ?? true,
      density: Number(this.elements.atmosphereDensity?.value ?? 1),
      thickness: Number(this.elements.atmosphereThickness?.value ?? 1),
      rayleigh: Number(this.elements.atmosphereRayleigh?.value ?? 1),
      mie: Number(this.elements.atmosphereMie?.value ?? 1),
      exposure: Number(this.elements.atmosphereExposure?.value ?? 1),
      haze: Number(this.elements.atmosphereHaze?.value ?? 1),
      stellarIntensity: this.stellarIntensity,
      samples: Number(this.elements.atmosphereQuality?.value ?? 8),
    });
    this.atmosphereLightElapsed = 1;
  }

  updateAtmosphereProfile() {
    const preset = this.exploration
      ? 'generated'
      : (this.elements.atmospherePreset?.value ?? 'generated');
    const profile =
      preset === 'generated'
        ? createCompositionCalibratedAtmosphereProfile(
          this.selectedBody.atmosphere,
        )
        : createPlanetaryAtmospherePreset(this.selectedBody, preset);
    this.currentAtmosphereProfile = profile;
    if (!profile.present) {
      this.atmosphereRenderer?.dispose();
      this.atmosphereRenderer = null;
      this.cloudRenderer?.dispose();
      this.cloudRenderer = null;
      this.atmosphereUniforms.scatteringEnabled.value = 0;
      return;
    }
    const cloudDescriptor = createPlanetaryCloudDescriptor(
      this.selectedBody.atmosphere,
      {
        terrain: {
          typicalElevationMetres: typicalTerrainElevation(this.descriptor),
          highestElevationMetres: highestTerrainElevation(this.descriptor),
        },
      },
    );
    if (!this.cloudRenderer && cloudDescriptor) {
      this.cloudRenderer = new PlanetaryCloudRenderer({
        parent: this.group,
        descriptor: cloudDescriptor,
      });
    }
    this.updateCloudOptions();
    const surfaceElevationMetres = typicalTerrainElevation(this.descriptor);
    if (this.atmosphereRenderer) {
      this.atmosphereRenderer.setProfile(profile, { surfaceElevationMetres });
    } else {
      this.atmosphereRenderer = new AtmosphereRenderer({
        parent: this.group,
        profile,
        uniforms: this.atmosphereUniforms,
        surface: this.terrainGroup,
        surfaceElevationMetres,
      });
    }
    this.updateAtmosphereOptions();
  }

  updateStellarIllumination() {
    const illumination = calculateDominantStellarIllumination(
      this.solarSystem,
      this.selectedBody,
      this.atmosphereTimeSeconds,
    );
    this.dominantStarId = illumination.starId;
    this.baseStellarDirection.fromArray(illumination.direction);
    this.stellarAxis
      .set(0, 1, 0)
      .applyAxisAngle(
        this.stellarTiltAxis,
        this.selectedBody?.axialTiltRad ?? 0,
      );
    const rotationPeriodHours = Math.max(
      0.5,
      this.selectedBody?.rotationPeriodHours ?? 24,
    );
    const dayPhase = this.exploration
      ? 0
      : ((this.atmosphereTimeOfDayHours - rotationPeriodHours / 2) /
          rotationPeriodHours) *
        Math.PI *
        2;
    this.stellarDirection
      .copy(this.baseStellarDirection)
      .applyAxisAngle(this.stellarAxis, dayPhase)
      .applyAxisAngle(
        this.stellarAxis,
        THREE.MathUtils.degToRad(
          this.exploration
            ? 0
            : Number(this.elements.atmosphereLightAngle?.value ?? 0),
        ),
      );
    if (
      !this.exploration &&
      this.elements.atmosphereStellarElevationOverride?.checked
    ) {
      const localUp = this.localRadialUp
        .copy(this.getObserverPosition())
        .applyQuaternion(this.group.quaternion)
        .normalize();
      this.stellarDirection.copy(
        createStellarDirectionAtLocalElevation(
          this.stellarDirection,
          localUp,
          THREE.MathUtils.degToRad(
            Number(this.elements.atmosphereStellarElevation?.value ?? 0),
          ),
        ),
      );
    }
    this.stellarIntensity = THREE.MathUtils.clamp(
      Math.sqrt(illumination.relativeFlux),
      0.05,
      5,
    );
    this.stellarLight.intensity = 2.2 * this.stellarIntensity;
    if (this.atmosphereRenderer) {
      this.atmosphereRenderer.setOptions({
        ...this.atmosphereRenderer.options,
        stellarIntensity: this.stellarIntensity,
      });
    }
    this.stellarLight.position
      .copy(this.stellarDirection)
      .applyQuaternion(this.group.quaternion.clone().invert())
      .multiplyScalar(this.descriptor.radiusMetres);
  }

  matchingQualityPreset() {
    for (const [name, preset] of Object.entries(
      PLANETARY_TERRAIN_QUALITY_PRESETS,
    )) {
      if (
        Object.entries(preset).every(
          ([key, value]) => this.config[key] === value,
        )
      ) {
        return name;
      }
    }
    return null;
  }

  updateQualityControls(presetName) {
    if (this.elements.qualityPreset) {
      this.elements.qualityPreset.value = presetName;
    }
    const values = {
      screenError: this.config.screenSpaceErrorPixels,
      buildsPerFrame: this.config.maxBuildsPerFrame,
      buildBudget: this.config.buildTimeBudgetMs,
      workerCount: this.config.workerCount,
      maxChunks: this.config.maxActiveChunks,
      meshResolution: this.config.chunkResolution,
      detailRadius: this.config.surfaceDetailDistanceMetres,
      collisionRadius: this.config.collisionRegionRadiusMetres,
      collisionResolution: this.config.collisionResolution,
      cacheLimit: this.config.memoryBudgetBytes / (1024 * 1024),
    };
    for (const [name, value] of Object.entries(values)) {
      if (this.elements[name]) this.elements[name].value = String(value);
    }
  }

  selectQualityPreset(name) {
    if (this.surfaceSession?.active) {
      throw new Error('Planetary quality cannot change during surface travel.');
    }
    if (name === 'Custom') {
      this.applyQualityConfig({
        screenSpaceErrorPixels: Number(this.elements.screenError.value),
        maxBuildsPerFrame: Number(this.elements.buildsPerFrame.value),
        buildTimeBudgetMs: Number(this.elements.buildBudget.value),
        workerCount: Number(this.elements.workerCount.value),
        maxActiveChunks: Number(this.elements.maxChunks.value),
        chunkResolution: Number(this.elements.meshResolution.value),
        surfaceDetailDistanceMetres: Number(this.elements.detailRadius.value),
        collisionRegionRadiusMetres: Number(
          this.elements.collisionRadius.value,
        ),
        collisionResolution: Number(this.elements.collisionResolution.value),
        memoryBudgetBytes: Number(this.elements.cacheLimit.value) * 1024 * 1024,
      });
      return;
    }
    const preset = PLANETARY_TERRAIN_QUALITY_PRESETS[name];
    if (!preset)
      throw new RangeError(`Unknown planetary quality preset: ${name}`);
    this.applyQualityConfig({
      ...preset,
    });
    this.updateQualityControls(name);
  }

  handleQualityChange(name) {
    try {
      this.selectQualityPreset(name);
    } catch (error) {
      this.updateQualityControls(this.matchingQualityPreset() ?? 'Custom');
      if (this.elements.stats) {
        this.elements.stats.textContent = `QUALITY SETTINGS ERROR: ${error.message}`;
      }
      console.error('Unable to apply planetary quality settings:', error);
    }
  }

  applyQualityConfig(changes) {
    const next = { ...this.config, ...changes };
    if (changes.chunkResolution !== undefined) {
      next.collisionResolution = changes.chunkResolution;
      if (this.elements.collisionResolution) {
        this.elements.collisionResolution.value = String(
          changes.chunkResolution,
        );
      }
    }
    if (changes.collisionResolution !== undefined) {
      next.chunkResolution = changes.collisionResolution;
      if (this.elements.meshResolution) {
        this.elements.meshResolution.value = String(
          changes.collisionResolution,
        );
      }
    }
    if (
      changes.maxActiveChunks !== undefined &&
      changes.maxQueuedGenerationTasks === undefined
    ) {
      next.maxQueuedGenerationTasks = Math.max(
        ROOTS * 2,
        Math.floor(changes.maxActiveChunks / 2),
      );
    }
    validateDemoConfig(next);
    this.engine.workerPool?.setWorkerCount?.(next.workerCount);
    this.config = next;
    if (this.descriptor) this.selectBody(this.elements.bodySelect.value);
    this.updateQualityControls('Custom');
  }

  selectBody(bodyId) {
    const body = this.bodyById?.get(bodyId);
    if (!body) throw new RangeError(`Unknown solid-surface body: ${bodyId}`);
    const isMoon = Boolean(body.parentPlanetId);
    this.clearBody();
    this.descriptor = createPlanetTerrainDescriptor(body, {
      isMoon,
      version: this.universe.generatorVersions?.planetaryTerrain,
    });
    const climate = createPlanetaryClimateDescriptor(body);
    this.climateSampler = createPlanetaryClimateSampler(climate);
    this.backgroundStarfield?.setRadius(
      Math.max(900, this.descriptor.radiusMetres * 12),
    );
    this.selectedBody = body;
    this.elements.bodySelect.value = body.id;
    this.atmosphereTimeSeconds = this.exploration?.getSimulationTime?.() ?? 0;
    const rotationPeriodHours = Math.max(0.5, body.rotationPeriodHours ?? 24);
    const cloudBaseline = body.id === this.cloudBaselineBodyId;
    this.atmosphereTimeOfDayHours = cloudBaseline
      ? rotationPeriodHours / 90
      : rotationPeriodHours / 2;
    this.atmosphereLightElapsed = 1;
    if (this.elements.atmospherePreset) {
      this.elements.atmospherePreset.value = cloudBaseline
        ? 'earth-like'
        : 'generated';
    }
    if (this.elements.atmosphereTimeOfDay) {
      this.elements.atmosphereTimeOfDay.max = String(rotationPeriodHours);
      this.elements.atmosphereTimeOfDay.value = String(
        this.atmosphereTimeOfDayHours,
      );
    }
    this.updateStellarIllumination();
    this.updateAtmosphereProfile();
    if (this.cloudRenderer) {
      if (this.elements.cloudCoverage)
        this.elements.cloudCoverage.value = String(
          this.cloudRenderer.layer.coverage,
        );
      if (this.elements.cloudDensity)
        this.elements.cloudDensity.value = String(
          this.cloudRenderer.layer.density,
        );
      if (this.elements.cloudDirection)
        this.elements.cloudDirection.value = String(
          this.cloudRenderer.layer.direction,
        );
      if (this.elements.cloudPreset)
        this.elements.cloudPreset.value = 'generated';
      this.updateCloudOptions();
    }
    this.terrainProfileIdentity = stableSerialize(this.descriptor.profile);
    this.heightSampler = createPlanetaryHeightSampler(this.descriptor);
    this.floraGenerator = createPlanetaryFloraGenerator({
      seed: body.seed,
      radiusMetres: this.descriptor.radiusMetres,
      climate,
      sampleClimate: this.climateSampler,
      sampleHeight: this.heightSampler,
      placementVersion: this.universe.generatorVersions?.surfacePlacement ?? '1',
      appearanceVersion: this.floraAppearanceVersion,
      assetCatalogue: this.universe.assetCatalogue ?? [],
    });
    if (isFloraEligible(climate)) {
      this.floraRenderer = new PlanetaryFloraRenderer(
        this.universe.assetCatalogue ?? [],
      );
      if (this.exploration) {
        this.floraStream = new PlanetaryFloraStream({
          radiusMetres: this.descriptor.radiusMetres,
          sampleHeight: this.heightSampler,
          generate: this.floraGenerator,
          renderer: this.floraRenderer,
          parent: this.terrainGroup,
        });
      }
    }
    this.roots = createSphericalQuadtree(body.id);
    this.terrainReliefMetres = terrainReliefBound(this.descriptor);
    this.distance = this.descriptor.radiusMetres * 3;
    this.yaw = 0;
    this.pitch = 0.2;
    this.engine.camera.near = 0.01;
    if (!this.exploration) {
      this.engine.camera.far = Math.max(
        this.previousCamera.far,
        this.descriptor.radiusMetres * 32,
      );
    }
    this.engine.camera.updateProjectionMatrix();
    if (this.exploration) this.updateBodyPosition();
    this.chunkManager = new ChunkManager({
      workerPool: this.engine.workerPool,
      generateTaskType: 'terrain.spherical.generate',
      maxBuildsPerFrame: this.config.maxBuildsPerFrame,
      buildTimeBudgetMs: this.config.buildTimeBudgetMs,
      memoryBudgetBytes: this.config.memoryBudgetBytes,
      maxCachedChunks: this.config.maxQueuedGenerationTasks,
      estimateMemory: (result) =>
        result.surfaceVertexCount * 84 + result.indices.byteLength * 2 + 24,
      buildChunk: (result, chunk) => this.buildChunk(result, chunk),
      activateChunk: (value) => {
        value.mesh.visible = false;
      },
      disposeChunk: (value) => this.disposeChunk(value),
      onStateChange: ({ state, chunk }) => {
        if (
          state === CHUNK_STATES.READY ||
          state === CHUNK_STATES.ACTIVE ||
          state === CHUNK_STATES.UNLOADED
        ) {
          this.regionalPlanDirty = true;
        }
        if (state === CHUNK_STATES.FAILED) {
          console.error(`Terrain chunk "${chunk.id}" failed:`, chunk.error);
        }
      },
      runtime: { engine: this.engine, descriptor: this.descriptor },
    });
    this.currentVisibleIds.clear();
    this.targetNodes = [];
    this.targetKey = '';
    this.pendingTargetKey = '';
    this.stitchState = null;
    this.regionalTraversal = null;
    this.balancePrerequisiteIds.clear();
    this.regionalPlanDirty = true;
    this.lastRegionalPlanAt = -Infinity;
    this.selectionObserverPosition = null;
    this.selectionPredictedPosition = null;
    this.selectionBaseline = null;
    this.selectionViewportHeight = null;
    this.selectionFieldOfViewRadians = null;
    this.selectionTraversal = null;
    this.motionSample = null;
    this.observerVelocity.set(0, 0, 0);
    this.selectionElapsed = 1;
  }

  buildChunk(result, chunk) {
    const colourStarted = performance.now();
    const baseline = this.elements.baseline?.checked;
    if (!baseline) {
      colorPlanetaryTerrainChunk(
        result,
        this.descriptor.radiusMetres,
        this.climateSampler,
      );
    }
    this.performanceOverlay?.recordWork(
      'terrainColour', colourStarted, { chunkId: chunk.id },
    );
    const geometryStarted = performance.now();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(Float32Array.from(result.positions), 3),
    );
    geometry.setAttribute(
      'normal',
      new THREE.BufferAttribute(result.normals, 3),
    );
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(result.colors, 3),
    );
    geometry.setIndex(new THREE.BufferAttribute(result.indices, 1));
    updateCameraRelativeGeometry(
      geometry,
      result.positions,
      result.localOrigin,
    );
    geometry.computeBoundingSphere();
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
    this.performanceOverlay?.recordWork(
      'terrainGeometry', geometryStarted, {
        chunkId: chunk.id,
        allocatedBytes: result.positions.length * 12,
      },
    );
    const value = {
      mesh,
      owner,
      triangles: result.triangleCount,
      id: chunk.id,
      originalPositions: result.positions,
      originalIndices: result.indices.slice(),
      localOrigin: result.localOrigin,
      resolution: chunk.payload.resolution,
      minimumElevationMetres: result.minimumElevationMetres,
      maximumElevationMetres: result.maximumElevationMetres,
      minimumVertexSpacingMetres: result.minimumVertexSpacingMetres,
      maximumVertexSpacingMetres: result.maximumVertexSpacingMetres,
    };
    if (this.floraRenderer && !this.exploration && !baseline) {
      try {
        const plants = this.floraGenerator({
          ...chunk.payload,
          maximumVertexSpacingMetres: result.maximumVertexSpacingMetres,
        });
        value.flora = this.floraRenderer.createChunk(
          mesh,
          plants,
          result.positions,
          result.indices,
          chunk.payload.resolution,
        );
      } catch (error) {
        this.engine.resourceManager.releaseOwner(owner);
        throw error;
      }
    }
    this.terrainGroup.add(mesh);
    this.meshes.set(chunk.id, value);
    return value;
  }

  disposeChunk(value) {
    if (value.flora) this.floraRenderer.disposeChunk(value.flora);
    value.mesh.removeFromParent();
    this.meshes.delete(value.id);
    this.engine.resourceManager.releaseOwner(value.owner);
  }

  update(delta, interpolationAlpha = 1) {
    if (this.isDisposed || !this.descriptor) return;
    const updateStarted = performance.now();
    if (delta > 0)
      this.framesPerSecond +=
        (1 / delta - this.framesPerSecond) * Math.min(1, delta * 3);
    this.material.wireframe = Boolean(this.elements.wireframe?.checked);
    this.diagnosticMaterial.wireframe = this.material.wireframe;
    if (this.exploration) this.updateBodyPosition(interpolationAlpha);
    else if (!this.surfaceSession) this.updateCamera(delta);
    this.backgroundStarfield?.update(
      this.engine.camera.getWorldPosition(new THREE.Vector3()),
    );
    const atmosphereStarted = performance.now();
    this.atmosphereTimeSeconds =
      this.exploration?.getSimulationTime?.() ??
      this.atmosphereTimeSeconds + delta;
    this.atmosphereLightElapsed += delta;
    if (this.atmosphereLightElapsed >= 1) {
      this.updateStellarIllumination();
      this.atmosphereLightElapsed = 0;
    }
    this.stellarLight.position
      .copy(this.stellarDirection)
      .applyQuaternion(this.group.quaternion.clone().invert())
      .multiplyScalar(this.descriptor.radiusMetres);
    const observerPosition = this.getObserverPosition();
    this.updateRockStream(observerPosition, delta);
    this.localRadialUp
      .copy(observerPosition)
      .applyQuaternion(this.group.quaternion)
      .normalize();
    this.localStellarElevation = calculateLocalStellarElevation(
      this.stellarDirection,
      this.localRadialUp,
    );
    this.ambientLight.intensity = THREE.MathUtils.lerp(
      0.025,
      0.8,
      THREE.MathUtils.smoothstep(this.localStellarElevation, -0.15, 0.2),
    );
    this.atmosphereRenderer?.update(this.engine.camera, this.stellarDirection);
    const cloudStarted = performance.now();
    this.cloudRenderer?.update(
      this.engine.camera,
      this.stellarDirection,
      this.exploration?.getSimulationTime?.() ?? this.cloudTimeSeconds,
      this.atmosphereUniforms,
    );
    this.cloudUpdateMs = performance.now() - cloudStarted;
    this.atmosphereUpdateMs = performance.now() - atmosphereStarted;
    if (delta > 0) {
      const position = observerPosition;
      if (this.motionSample) {
        this.observerVelocity
          .copy(position)
          .sub(this.motionSample)
          .divideScalar(delta);
      }
      this.motionSample = position.clone();
    }
    this.diagnosticStars.points.visible = Boolean(this.elements.stars?.checked);
    this.diagnosticStars.update(
      this.engine.camera,
      this.descriptor.radiusMetres,
    );
    this.selectionElapsed += delta;
    if (this.selectionTraversal || this.selectionElapsed >= 0.2) {
      const selectionStarted = performance.now();
      this.updateSelection();
      this.lastSelectionMs = performance.now() - selectionStarted;
    }
    this.scheduleIntermediateTerrain();
    this.chunkManager?.processFrame();
    this.publishReadyTarget();
    this.applyVisibility();
    if (this.elements.baseline?.checked) this.floraStream?.clear();
    else this.floraStream?.update(observerPosition, delta, this.currentVisibleLeaves, this.meshes);
    this.updateCollisionDebug();
    this.diagnosticsElapsed += delta;
    if (this.diagnosticsElapsed >= 0.25) {
      this.diagnosticsElapsed = 0;
      this.updateStats();
    }
    this.performanceOverlay?.update(performance.now() - updateStarted);
  }

  updateSurfaceCoverage() {
    if (!this.surfaceSession?.active) return;
    try {
      this.surfaceSession.updateCoverage();
      this.surfaceSession.error = null;
    } catch (error) {
      if (this.surfaceSession.error !== error.message) {
        console.error('Surface collision coverage failed:', error);
      }
      this.surfaceSession.error = error.message;
    }
  }

  /** Sets an exact sampled-surface altitude for repeatable technical inspection. */
  setObservationAltitudeMetres(altitudeMetres) {
    if (!Number.isFinite(altitudeMetres) || altitudeMetres < 2) {
      throw new RangeError(
        'Inspection altitude must be at least two finite metres.',
      );
    }
    const direction = [
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    ];
    this.distance =
      this.descriptor.radiusMetres +
      (this.elements.baseline?.checked ? 0 : this.heightSampler(direction)) +
      altitudeMetres;
    this.updateCamera(0);
    this.motionSample = null;
    this.observerVelocity.set(0, 0, 0);
    this.selectionElapsed = 1;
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
    this.distance =
      surfaceRadius +
      Math.max(2, this.distance - surfaceRadius) *
      Math.exp(-zoom * delta * 1.5);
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
    const altitude = this.distance - surfaceRadius;
    const tilt = this.elements.oblique?.checked
      ? THREE.MathUtils.degToRad(78) *
      (1 - THREE.MathUtils.smoothstep(altitude, 100, 100_000))
      : 0;
    const up = this.localRadialUp.fromArray(cameraDirection);
    this.cameraTangent.set(
      Math.abs(up.y) > 0.95 ? 1 : 0,
      Math.abs(up.y) > 0.95 ? 0 : 1,
      0,
    );
    const tangent = this.cameraTangent
      .addScaledVector(up, -this.cameraTangent.dot(up))
      .normalize();
    const lookDirection = up
      .clone()
      .multiplyScalar(-Math.cos(tilt))
      .addScaledVector(tangent, Math.sin(tilt));
    this.cameraUpVector.copy(up).addScaledVector(lookDirection, Math.cos(tilt));
    if (this.cameraUpVector.lengthSq() < 1e-8) {
      this.cameraUpVector.copy(tangent);
    } else {
      this.cameraUpVector.normalize();
    }
    this.engine.camera.up.copy(this.cameraUpVector);
    this.engine.camera.lookAt(
      this.engine.camera.position.clone().add(lookDirection),
    );
    this.engine.camera.updateMatrixWorld();
  }

  updateSelection() {
    const radius = this.descriptor.radiusMetres;
    const cameraPosition = this.getObserverPosition();
    // Screen-space error is measured before nearest-neighbor CSS upscaling.
    const viewportHeight = Math.max(1, this.engine.input.canvas.height);
    const fieldOfViewRadians = THREE.MathUtils.degToRad(this.engine.camera.fov);
    if (
      this.selectionTraversal &&
      (this.selectionViewportHeight !== viewportHeight ||
        this.selectionFieldOfViewRadians !== fieldOfViewRadians)
    ) {
      this.selectionTraversal = null;
    }
    if (!this.selectionTraversal) {
      this.selectionElapsed = 0;
      const baseline = Boolean(this.elements.baseline?.checked);
      const altitude = Math.max(2, cameraPosition.length() - radius);
      const movementThreshold = Math.max(0.5, Math.min(20, altitude * 0.01));
      // Ground can lie below the body radius; predict and measure against it.
      const surfaceRadius =
        radius + this.heightSampler(cameraPosition.toArray());
      const predictedPosition = new THREE.Vector3().fromArray(
        predictTerrainObserverPosition(
          cameraPosition.toArray(),
          this.observerVelocity?.toArray() ?? [0, 0, 0],
          baseline ? radius : surfaceRadius,
          this.config.predictionLookaheadSeconds,
          this.config.surfaceDetailDistanceMetres,
        ),
      );
      if (
        this.selectionObserverPosition &&
        this.selectionPredictedPosition &&
        this.selectionBaseline === baseline &&
        this.selectionViewportHeight === viewportHeight &&
        this.selectionFieldOfViewRadians === fieldOfViewRadians &&
        this.selectionObserverPosition.distanceToSquared(cameraPosition) <=
        movementThreshold ** 2 &&
        this.selectionPredictedPosition.distanceToSquared(predictedPosition) <=
        movementThreshold ** 2
      ) {
        return;
      }
      this.selectionObserverPosition = cameraPosition.clone();
      this.selectionPredictedPosition = predictedPosition;
      this.selectionBaseline = baseline;
      this.selectionViewportHeight = viewportHeight;
      this.selectionFieldOfViewRadians = fieldOfViewRadians;
      if (baseline) {
        this.applySelection(this.roots, radius, baseline);
        return;
      }
      this.selectionTraversal = selectSphericalQuadtreeIncrementally({
        roots: this.roots,
        bodyRadiusMetres: surfaceRadius,
        observerPosition: predictedPosition.toArray(),
        fieldOfViewRadians,
        viewportHeight,
        pixelError: this.config.screenSpaceErrorPixels,
        maxDepth: this.config.maxSubdivisionDepth,
        chunkResolution: this.config.chunkResolution,
        targetVertexSpacingMetres: this.config.targetVertexSpacingMetres,
        surfaceDetailDistanceMetres: this.config.surfaceDetailDistanceMetres,
        maxChunks: Math.min(
          this.config.maxActiveChunks - ROOTS,
          this.config.maxQueuedGenerationTasks - ROOTS,
        ),
        hysteresis: this.config.lodHysteresis,
        previousLeaves: new Set(this.currentVisibleIds),
        movementDirection: this.surfaceSession?.active
          ? this.surfaceSession.character.velocity
            .clone()
            .applyQuaternion(
              this.surfaceSession.planetTransform.rotation.clone().invert(),
            )
            .toArray()
          : [0, 0, 0],
        movementSpeed: this.surfaceSession?.active
          ? this.surfaceSession.character.speed
          : 0,
      });
    }
    const started = performance.now();
    let step;
    do {
      step = this.selectionTraversal.next();
    } while (
      !step.done &&
      performance.now() - started < this.config.selectionTimeBudgetMs
    );
    if (!step.done) return;
    this.selectionTraversal = null;
    this.applySelection(step.value, radius, this.selectionBaseline);
  }

  applySelection(selected, radius, baseline) {
    const target = selected.length ? selected : this.roots;
    const nextKey = target
      .map((node) => node.id)
      .sort()
      .join('|');
    this.targetNodes = target;
    if (nextKey === this.pendingTargetKey) return;
    this.pendingTargetKey = nextKey;
    this.regionalPlanDirty = true;
    const desired = new Set(target.map((node) => node.id));
    for (const root of this.roots) desired.add(root.id);
    const profile = baseline
      ? {
        ...this.descriptor.profile,
        continentalAmplitudeMetres: 0,
        regionalAmplitudeMetres: 0,
        mountainAmplitudeMetres: 0,
        localAmplitudeMetres: 0,
        landforms: undefined,
        erosion: undefined,
        surfaceBands: [],
        craters: [],
      }
      : this.descriptor.profile;
    const nearestActiveDepth = Math.max(
      0,
      ...this.currentVisibleLeaves.map((node) => node.level),
    );
    for (const node of target) {
      const payload = {
        face: node.face,
        level: node.level,
        x: node.x,
        y: node.y,
        parentId: node.parentId,
        radiusMetres: radius,
        profile,
        resolution: this.config.chunkResolution,
        skirtDepthMetres: 0,
      };
      this.chunkManager.request(node.id, payload, {
        priority:
          (node.level <= nearestActiveDepth + 2 ? 50_000 : 0) +
          10_000 / ((node.distance ?? 0) + 1) +
          (node.priority ?? 0),
        identity: this.chunkIdentity(payload, baseline),
      });
    }
    for (const root of this.roots) {
      if (!target.some((node) => node.id === root.id)) {
        const payload = {
          face: root.face,
          level: 0,
          x: 0,
          y: 0,
          parentId: null,
          radiusMetres: radius,
          profile: this.descriptor.profile,
          resolution: this.config.chunkResolution,
          skirtDepthMetres: 0,
        };
        this.chunkManager.request(root.id, payload, {
          priority: 1_000,
          identity: this.chunkIdentity(payload, false),
        });
      }
    }
    for (const chunk of this.chunkManager.getStats().chunks) {
      if (!desired.has(chunk.id) && this.currentVisibleIds.has(chunk.id))
        continue;
      if (!desired.has(chunk.id) && chunk.state !== CHUNK_STATES.UNLOADED)
        this.chunkManager.retain(chunk.id);
    }
    this.targetKey = nextKey;
  }

  chunkIdentity(payload, baseline = Boolean(this.elements.baseline?.checked)) {
    return terrainChunkIdentity(
      this.descriptor,
      payload,
      baseline,
      this.terrainProfileIdentity,
    );
  }

  scheduleIntermediateTerrain() {
    if (!this.chunkManager || !this.currentVisibleLeaves.length) return;
    if (this.elements.baseline?.checked) return;
    const candidates = [];
    let futureBranch = null;
    for (const source of this.currentVisibleLeaves) {
      const descendants = this.targetNodes.filter(
        (node) =>
          node.level > source.level + 1 && isSphericalDescendant(node, source),
      );
      if (!descendants.length && !this.balancePrerequisiteIds.has(source.id))
        continue;
      const priority =
        Math.max(0, ...descendants.map((node) => node.priority ?? 0)) +
        (this.balancePrerequisiteIds.has(source.id) ? 1e15 : 1_000_000);
      for (const child of subdivideSphericalNode(source)) {
        const existing = this.chunkManager.get(child.id);
        const deeper = descendants.filter(
          (node) =>
            node.level > child.level && isSphericalDescendant(node, child),
        );
        if (
          deeper.length &&
          existing &&
          existing.state !== CHUNK_STATES.UNLOADED &&
          existing.state !== CHUNK_STATES.FAILED
        ) {
          const futurePriority = Math.max(
            ...deeper.map((node) => node.priority ?? 0),
          );
          if (!futureBranch || futurePriority > futureBranch.priority) {
            futureBranch = { node: child, priority: futurePriority };
          }
        }
        if (
          existing &&
          existing.state !== CHUNK_STATES.UNLOADED &&
          existing.state !== CHUNK_STATES.FAILED
        ) {
          if (
            existing.state === CHUNK_STATES.QUEUED &&
            existing.priority < priority
          ) {
            this.chunkManager.request(child.id, existing.payload, {
              priority,
              identity: existing.identity,
            });
          }
          continue;
        }
        candidates.push({ node: child, priority });
      }
    }
    if (futureBranch && this.meshes.size + 4 <= this.config.maxActiveChunks) {
      for (const node of subdivideSphericalNode(futureBranch.node)) {
        const existing = this.chunkManager.get(node.id);
        if (
          existing &&
          existing.state !== CHUNK_STATES.UNLOADED &&
          existing.state !== CHUNK_STATES.FAILED
        ) {
          continue;
        }
        candidates.push({
          node,
          priority: 900_000 + futureBranch.priority,
        });
      }
    }
    candidates.sort((left, right) => right.priority - left.priority);
    const scheduled = candidates.slice(
      0,
      Math.max(4, this.config.workerCount * 2),
    );
    this.lastIntermediateRequests = scheduled.length;
    for (const { node, priority } of scheduled) {
      const payload = {
        face: node.face,
        level: node.level,
        x: node.x,
        y: node.y,
        parentId: node.parentId,
        radiusMetres: this.descriptor.radiusMetres,
        profile: this.descriptor.profile,
        resolution: this.config.chunkResolution,
        skirtDepthMetres: 0,
      };
      this.chunkManager.request(node.id, payload, {
        priority,
        identity: this.chunkIdentity(payload, false),
      });
    }
  }

  isNodeVisible(node, radius, cameraPosition) {
    const divisions = 2 ** node.level;
    const u = -1 + (2 * (node.x + 0.5)) / divisions;
    const v = -1 + (2 * (node.y + 0.5)) / divisions;
    const direction = cubeSphereDirection(node.face, u, v);
    const cameraLength = cameraPosition.length();
    const minResolution = this.config.chunkResolution;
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
    if (this.exploration)
      center.applyQuaternion(this.group.quaternion).add(this.group.position);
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
    if (!this.currentVisibleIds.size) {
      const activeRoots = this.roots.filter(
        (root) => this.chunkManager.get(root.id)?.state === CHUNK_STATES.ACTIVE,
      );
      if (activeRoots.length === ROOTS)
        this.setVisible(activeRoots.map((root) => root.id));
    }
    if (!this.currentVisibleIds.size) return;
    if (!this.stitchState) {
      if (!this.regionalTraversal) {
        if (!this.regionalPlanDirty) return;
        const now = performance.now();
        if (now - this.lastRegionalPlanAt < REGIONAL_PLANNING_INTERVAL_MS)
          return;
        this.lastRegionalPlanAt = now;
        this.regionalPlanDirty = false;
        this.regionalTraversal = this.createRegionalReplacement();
      }
      const step = this.advanceRegionalPlanning();
      if (!step.done) return;
      this.regionalTraversal = null;
      this.stitchState = step.value;
    }
    const stitchState = this.stitchState;
    if (!stitchState) return;
    if (
      stitchState.candidate.some(
        (node) => !this.chunkManager.get(node.id)?.value,
      )
    ) {
      this.stitchState = null;
      this.regionalPlanDirty = true;
      return;
    }
    const started = performance.now();
    let completed = 0;
    while (
      stitchState.index < stitchState.affectedIds.length &&
      completed < this.config.maxStitchesPerFrame &&
      performance.now() - started < this.config.buildTimeBudgetMs
    ) {
      const id = stitchState.affectedIds[stitchState.index];
      const value = this.meshes.get(id);
      if (!value) {
        this.stitchState = null;
        return;
      }
      const stitched = value.originalPositions.slice();
      stitchSphericalTerrainEdges(
        stitched,
        value.originalPositions,
        value.resolution,
        stitchState.coarserEdges.get(id) ?? [],
      );
      const indices = value.originalIndices.slice();
      stitchSphericalTerrainIndices(
        indices,
        value.originalIndices,
        value.resolution,
        stitchState.coarserEdges.get(id) ?? [],
      );
      stitchState.stitched.set(id, { positions: stitched, indices });
      stitchState.index += 1;
      completed += 1;
    }
    if (stitchState.index < stitchState.affectedIds.length) return;
    if (this.surfaceSession?.active) {
      try {
        if (!this.surfaceSession.prepareRenderCover(stitchState.candidate))
          return;
        this.surfaceSession.error = null;
      } catch (error) {
        if (this.surfaceSession.error !== error.message) {
          console.error('Surface collision handoff failed:', error);
        }
        this.surfaceSession.error = error.message;
        return;
      }
    }
    if (this.exploration?.prepareRenderCover) {
      try {
        if (!this.exploration.prepareRenderCover(stitchState.candidate)) return;
      } catch (error) {
        console.error('Exploration collision handoff failed:', error);
        return;
      }
    }
    for (const [id, geometry] of stitchState.stitched) {
      const value = this.meshes.get(id);
      const position = value.mesh.geometry.getAttribute('position');
      position.array.set(geometry.positions);
      value.mesh.geometry.index.array.set(geometry.indices);
      updateCameraRelativeGeometry(
        value.mesh.geometry,
        geometry.positions,
        value.localOrigin,
      );
      position.needsUpdate = true;
      value.mesh.geometry.index.needsUpdate = true;
      value.mesh.geometry.computeBoundingSphere();
      if (value.flora) {
        this.floraRenderer.updateChunk(
          value.flora,
          geometry.positions,
          geometry.indices,
        );
      }
    }
    for (const node of stitchState.replacementNodes) {
      const chunk = this.chunkManager.get(node.id);
      if (!chunk?.value) continue;
      this.chunkManager.request(node.id, chunk.payload, {
        priority: chunk.priority,
        identity: chunk.identity,
      });
    }
    this.setVisible(stitchState.candidate.map(({ id }) => id));
    this.stitchState = null;
  }

  advanceRegionalPlanning() {
    const started = performance.now();
    let step;
    do {
      step = this.regionalTraversal.next();
    } while (
      !step.done &&
      performance.now() - started < this.config.selectionTimeBudgetMs
    );
    return step;
  }

  *createRegionalReplacement() {
    const current = this.currentVisibleLeaves;
    const targetNodes = this.targetNodes;
    if (!current.length) return null;
    const chunks = this.chunkManager.getStats().chunks;
    const byAddress = new Map();
    const descendantAddresses = new Set();
    const maxLevel = this.config.maxSubdivisionDepth;
    for (const chunk of chunks) {
      yield;
      if (
        chunk.identity !== this.chunkIdentity(chunk.payload, false) ||
        !chunk.value ||
        ![CHUNK_STATES.ACTIVE, CHUNK_STATES.READY].includes(chunk.state)
      ) {
        continue;
      }
      const node = {
        ...chunk.payload,
        id: chunk.id,
        planetId: this.descriptor.planetId,
      };
      byAddress.set(nodeAddress(node), node);
      let x = node.x;
      let y = node.y;
      for (let level = node.level - 1; level >= 0; level -= 1) {
        x = Math.floor(x / 2);
        y = Math.floor(y / 2);
        descendantAddresses.add(nodeAddress({ face: node.face, level, x, y }));
      }
    }
    const memo = new Map();
    const findCover = (node) => {
      const address = nodeAddress(node);
      if (memo.has(address)) return memo.get(address);
      const own = byAddress.get(address);
      if (node.level >= maxLevel || !descendantAddresses.has(address)) {
        const result = own ? [own] : null;
        memo.set(address, result);
        return result;
      }
      const children = subdivideSphericalNode(node);
      const childCovers = children.map((child) =>
        byAddress.get(nodeAddress(child)),
      );
      const result = childCovers.every(Boolean)
        ? childCovers
        : own
          ? [own]
          : null;
      memo.set(address, result);
      return result;
    };
    const operations = [];
    let refinementCandidates = 0;
    let balanceRejected = 0;
    for (const source of current) {
      yield;
      const desiredDescendants = targetNodes.filter(
        (node) =>
          node.level > source.level && isSphericalDescendant(node, source),
      );
      if (
        !desiredDescendants.length &&
        !this.balancePrerequisiteIds.has(source.id)
      ) {
        continue;
      }
      const replacement = findCover(source);
      if (
        !replacement ||
        (replacement.length === 1 && replacement[0].id === source.id)
      ) {
        continue;
      }
      refinementCandidates += 1;
      const desiredPriority = Math.max(
        0,
        ...desiredDescendants.map((node) => node.priority ?? 0),
      );
      operations.push({
        removeIds: [source.id],
        replacement,
        priority: desiredPriority,
      });
    }
    for (const target of targetNodes) {
      yield;
      const descendants = current.filter(
        (node) =>
          node.level > target.level && isSphericalDescendant(node, target),
      );
      if (descendants.length < 2) continue;
      const parent = byAddress.get(nodeAddress(target));
      if (!parent) continue;
      operations.push({
        removeIds: descendants.map(({ id }) => id),
        replacement: [parent],
        priority: -1,
      });
    }
    operations.sort((left, right) => right.priority - left.priority);
    let candidate = current.slice();
    const replacements = [];
    let firstFailedCandidate = null;
    let firstFailedViolations = null;
    let madeProgress = true;
    while (
      madeProgress &&
      replacements.length < MAX_REGIONAL_REPLACEMENTS_PER_PUBLICATION
    ) {
      madeProgress = false;
      for (let index = 0; index < operations.length; index += 1) {
        yield;
        const operation = operations[index];
        if (
          !operation.removeIds.every((id) =>
            candidate.some((node) => node.id === id),
          )
        ) {
          operations.splice(index, 1);
          index -= 1;
          continue;
        }
        const next = candidate
          .filter((node) => !operation.removeIds.includes(node.id))
          .concat(operation.replacement);
        // The current cover is balanced; only replacement edges can change it.
        const violations = getSphericalCoverBalanceViolations(
          next,
          operation.replacement,
        );
        if (violations.length) {
          balanceRejected += 1;
          const byId = new Map(next.map((node) => [node.id, node]));
          firstFailedViolations ??= violations.slice(0, 4).map((violation) => ({
            ...violation,
            nodeLevel: byId.get(violation.nodeId)?.level,
            neighborLevel: byId.get(violation.neighborId)?.level,
          }));
          for (const { nodeId, neighborId } of violations) {
            const node = byId.get(nodeId);
            const neighbor = neighborId ? byId.get(neighborId) : null;
            if (!node || !neighbor || node.level === neighbor.level) continue;
            const coarser = node.level < neighbor.level ? node : neighbor;
            const coarseSource = current.find(({ id }) => id === coarser.id);
            if (
              coarseSource &&
              !this.balancePrerequisiteIds.has(coarseSource.id)
            ) {
              this.balancePrerequisiteIds.add(coarseSource.id);
              this.regionalPlanDirty = true;
            }
          }
          firstFailedCandidate ??= {
            removeIds: operation.removeIds,
            replacement: operation.replacement.map((node) => ({
              face: node.face,
              level: node.level,
              x: node.x,
              y: node.y,
            })),
          };
          continue;
        }
        candidate = next;
        replacements.push(operation);
        for (const id of operation.removeIds)
          this.balancePrerequisiteIds.delete(id);
        operations.splice(index, 1);
        index -= 1;
        madeProgress = true;
        if (replacements.length >= MAX_REGIONAL_REPLACEMENTS_PER_PUBLICATION)
          break;
      }
    }
    this.lastRegionalDiagnostics = {
      currentLeaves: current.length,
      targetLeaves: targetNodes.length,
      refinementCandidates,
      balanceRejected,
      balancedCandidates: replacements.length,
      firstRejectedSource: operations[0]?.removeIds ?? null,
      firstFailedCandidate,
      firstFailedViolations,
      currentLevelCounts: Object.fromEntries(
        [...new Set(current.map((node) => node.level))].map((level) => [
          level,
          current.filter((node) => node.level === level).length,
        ]),
      ),
      balancePrerequisites: this.balancePrerequisiteIds.size,
      prerequisiteChildren: current
        .filter((node) => this.balancePrerequisiteIds.has(node.id))
        .map((node) => ({
          node: nodeAddress(node),
          childStates: subdivideSphericalNode(node).map(
            (child) => this.chunkManager.get(child.id)?.state ?? 'missing',
          ),
        })),
    };
    if (!replacements.length) return null;
    const beforeEdges = getSphericalCoarserEdges(current);
    const afterEdges = getSphericalCoarserEdges(candidate);
    const replacementNodes = replacements.flatMap(
      ({ replacement }) => replacement,
    );
    const affectedIds = new Set(replacementNodes.map(({ id }) => id));
    for (const node of candidate) {
      const before = beforeEdges.get(node.id) ?? [];
      const after = afterEdges.get(node.id) ?? [];
      if (
        before.length !== after.length ||
        before.some((edge, index) => edge !== after[index])
      ) {
        affectedIds.add(node.id);
      }
    }
    return {
      candidate,
      replacementNodes,
      affectedIds: [...affectedIds],
      coarserEdges: afterEdges,
      stitched: new Map(),
      index: 0,
    };
  }

  setVisible(ids) {
    this.currentVisibleIds = new Set(ids);
    this.regionalPlanDirty = true;
    this.currentVisibleLeaves = ids.map((id) => {
      const chunk = this.chunkManager.get(id);
      return { ...chunk.payload, id, planetId: this.descriptor.planetId };
    });
    this.applyVisibility();
  }

  applyVisibility() {
    if (!this.chunkManager || !this.descriptor) return;
    const observerPosition = this.getObserverPosition();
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
            observerPosition,
          ));
    }
  }

  updateStats() {
    if (!this.descriptor || !this.elements.stats) return;
    const diagnostics = this.getDiagnostics();
    const observerPosition = this.getObserverPosition();
    const sample = samplePlanetarySurface(
      this.descriptor,
      observerPosition.toArray(),
    );
    const elevation = this.elements.baseline?.checked
      ? 0
      : sample.elevationMetres;
    const referenceAltitude =
      observerPosition.length() - this.descriptor.radiusMetres;
    const altitude = referenceAltitude - elevation;
    const atmosphereProfile = this.currentAtmosphereProfile;
    const atmosphereDensityMultiplier = Number(
      this.elements.atmosphereDensity?.value ?? 1,
    );
    const atmosphereRayleighMultiplier = Number(
      this.elements.atmosphereRayleigh?.value ?? 1,
    );
    const atmosphereMieMultiplier = Number(
      this.elements.atmosphereMie?.value ?? 1,
    );
    const atmosphericDensity =
      atmosphericDensityAtAltitude(atmosphereProfile, referenceAltitude) *
      atmosphereDensityMultiplier;
    const opticalDepth = calculateAtmosphericOpticalDepth(
      atmosphereProfile,
      referenceAltitude,
      {
        densityMultiplier: atmosphereDensityMultiplier,
        rayleighMultiplier: atmosphereRayleighMultiplier,
        mieMultiplier: atmosphereMieMultiplier,
      },
    );
    const elevationDegrees = THREE.MathUtils.radToDeg(
      this.localStellarElevation,
    );
    const cloud = this.cloudRenderer;
    const cloudHalfThickness = cloud
      ? (cloud.layer.thicknessMetres * cloud.options.thickness) / 2
      : 0;
    const cloudBottom = cloud
      ? Math.max(0, cloud.options.altitudeMetres - cloudHalfThickness)
      : 0;
    const cloudTop = cloud
      ? cloud.options.altitudeMetres + cloudHalfThickness
      : 0;
    const cloudPosition = !cloud
      ? 'NO LAYER'
      : referenceAltitude < cloudBottom
        ? 'BELOW'
        : referenceAltitude > cloudTop
          ? 'ABOVE'
          : 'INSIDE';
    const chunks = this.chunkManager?.getStats();
    const visible = [...this.currentVisibleIds]
      .map((id) => this.meshes.get(id))
      .filter((mesh) => mesh?.mesh.visible);
    const workers = this.engine.workerPool.getStats();
    this.elements.stats.textContent = [
      `${this.descriptor.planetName} / SEED ${this.descriptor.seed}`,
      `RADIUS ${(this.descriptor.radiusMetres / 1000).toFixed(2)} km`,
      `ALTITUDE ${altitude.toFixed(1)} m / ELEVATION ${elevation.toFixed(1)} m`,
      `BIOME ${diagnostics.climate.biome.toUpperCase()} / TEMPERATURE ${diagnostics.climate.temperatureK.toFixed(1)} K / MOISTURE ${(diagnostics.climate.moisture * 100).toFixed(0)}%`,
      `ATMOSPHERE ${atmosphereProfile.present ? 'PRESENT' : 'AIRLESS'} / SEED ${atmosphereProfile.seed ?? '--'} / PRESET ${this.elements.atmospherePreset?.value ?? 'GENERATED'}`,
      `ATMOSPHERE THICKNESS ${((atmosphereProfile.physical?.thicknessMetres ?? 0) * Number(this.elements.atmosphereThickness?.value ?? 1)).toFixed(0)} m / DENSITY ${atmosphericDensity.toExponential(2)} kg/m^3`,
      `VERTICAL OPTICAL DEPTH ${opticalDepth.toFixed(3)} / HAZE ${Number(this.elements.atmosphereHaze?.value ?? 1).toFixed(2)}`,
      `LOCAL TIME ${this.atmosphereTimeOfDayHours.toFixed(1)} h / ${classifyAtmosphericDayPhase(
        this.localStellarElevation,
        this.atmosphereTimeOfDayHours,
        this.selectedBody.rotationPeriodHours ?? 24,
      )} / STELLAR ELEVATION ${elevationDegrees.toFixed(2)} deg`,
      `DOMINANT STAR ${this.dominantStarId} / DIRECTION ${this.stellarDirection
        .toArray()
        .map((value) => value.toFixed(3))
        .join(', ')}`,
      `ATMOSPHERE QUALITY ${this.atmosphereRenderer?.uniforms.samples.value ?? '--'} SAMPLES / EXPOSURE ${Number(this.elements.atmosphereExposure?.value ?? 1).toFixed(2)}`,
      `ATMOSPHERE CPU UPDATE ${this.atmosphereUpdateMs.toFixed(3)} ms (GPU COST IN OFFSCREEN PROFILE)`,
      `CLOUD SEED ${this.cloudRenderer?.descriptor.seed ?? '--'} / COVERAGE ${this.cloudRenderer?.options.coverage.toFixed(2) ?? '--'} / DENSITY ${this.cloudRenderer?.options.density.toFixed(2) ?? '--'}`,
      `CLOUDS ${cloud?.mesh.visible ? 'ON' : 'OFF'} / ALTITUDE ${cloud ? `${cloudBottom.toFixed(0)} .. ${cloudTop.toFixed(0)} m` : '--'} / CAMERA ${cloudPosition}`,
      `CLOUD LAYERS ${cloud?.mesh.visible ? 1 : 0} / QUALITY ${cloud?.options.quality ?? '--'} / SIMULATION ${this.cloudTimeSeconds.toFixed(1)} s`,
      `CLOUD CPU UPDATE ${this.cloudUpdateMs.toFixed(3)} ms (NOT GPU TIME)`,
      `GRAVITY ${this.descriptor.surfaceGravityMS2.toFixed(2)} m/s^2`,
      `SURFACE MODE ${this.surfaceStatus}`,
      ...(this.surfaceSession?.active ? this.surfaceDiagnostics() : []),
      `DEBUG COLLIDERS ${this.collisionDebug?.manager?.active.size ?? 0} / PROBE ${this.collisionDebugError ?? this.collisionDebug?.probe ?? 'OFF'}`,
      `SURFACE ${sample.surfaceCoordinates.face} ${sample.surfaceCoordinates.u.toFixed(4)} ${sample.surfaceCoordinates.v.toFixed(4)}`,
      `MAX LOD ${Math.max(0, ...visible.map((mesh) => Number(mesh.id.split('/').at(-3))))} / VISIBLE ${visible.length}`,
      `PERMITTED DEPTH ${this.config.maxSubdivisionDepth} / ACTIVE DEPTH ${diagnostics.maximumActiveDepth}`,
      `NEAREST DEPTH ${diagnostics.nearestDepth ?? '--'} / WIDTH ${(diagnostics.nearestWidthMetres ?? 0).toFixed(2)} m`,
      `VERTEX SPACING ${(diagnostics.minimumVertexSpacingMetres ?? 0).toFixed(3)} .. ${(diagnostics.maximumVertexSpacingMetres ?? 0).toFixed(3)} m / TARGET ${this.config.targetVertexSpacingMetres} m`,
      `ELEVATION RANGE ${diagnostics.minimumElevationMetres.toFixed(2)} .. ${diagnostics.maximumElevationMetres.toFixed(2)} m`,
      `PENDING REFINEMENT ${diagnostics.pendingRefinementTasks} / STOP ${diagnostics.refinementStopped}`,
      `ACTIVE TASKS ${workers.activeTasks} / WORKERS ${workers.workerCount} / QUEUED ${workers.queuedTasks}`,
      `AVERAGE GENERATION ${(chunks?.averageGenerationMs ?? 0).toFixed(1)} ms`,
      `TASKS COMPLETE ${diagnostics.completedWorkerTasks} / CANCELLED ${diagnostics.cancelledWorkerTasks} / CACHE ${diagnostics.cachedCompletedChunks}`,
      `PUBLISHED ${diagnostics.publishedTerrainChunks} / LOCAL PUBLICATION DEPENDENCIES ${diagnostics.publicationDependencies} / OLDEST TASK ${diagnostics.oldestPendingTaskAgeMs.toFixed(0)} ms`,
      `TRIANGLES ${visible.reduce((sum, mesh) => sum + mesh.triangles, 0).toLocaleString()}`,
      `RESIDENT ${((chunks?.residentMemoryBytes ?? 0) / 1024 / 1024).toFixed(1)} MB`,
      `CPU MESH ${(diagnostics.cpuMeshBytes / 1024 / 1024).toFixed(2)} MB / GPU BUFFERS ${(diagnostics.gpuBufferBytes / 1024 / 1024).toFixed(2)} MB (ESTIMATES)`,
      `GPU GEOMETRIES ${diagnostics.gpuGeometries} / TEXTURES ${diagnostics.gpuTextures} / FPS ${this.framesPerSecond.toFixed(1)}`,
      `DRAW CALLS ${this.engine.renderer.renderer.info.render.calls}`,
    ].join('\n');
  }

  /** Returns measured resident mesh spacing and refinement/resource diagnostics. */
  getDiagnostics() {
    const cameraPosition = this.getObserverPosition().toArray();
    const sample = samplePlanetarySurface(this.descriptor, cameraPosition);
    const coordinates = sample.surfaceCoordinates;
    const containsObserver = (node) => {
      const count = 2 ** node.level;
      return (
        node.face === coordinates.face &&
        node.x ===
        Math.min(count - 1, Math.floor(((coordinates.u + 1) * count) / 2)) &&
        node.y ===
        Math.min(count - 1, Math.floor(((coordinates.v + 1) * count) / 2))
      );
    };
    const chunks = this.chunkManager?.getStats();
    const cover = (chunks?.chunks ?? []).filter((chunk) =>
      this.currentVisibleIds.has(chunk.id),
    );
    const nearest = cover.find((chunk) => containsObserver(chunk.payload));
    const target = this.targetNodes.find(containsObserver);
    const nearestNode = nearest
      ? {
        ...nearest.payload,
        id: nearest.id,
        planetId: this.descriptor.planetId,
      }
      : null;
    const regionalTargets = nearestNode
      ? this.targetNodes.filter((node) =>
        isSphericalDescendant(node, nearestNode),
      )
      : [];
    const publicationDependencies = regionalTargets.filter((node) => {
      const state = this.chunkManager.get(node.id)?.state;
      return state !== CHUNK_STATES.ACTIVE && state !== CHUNK_STATES.READY;
    }).length;
    const metrics = nearest
      ? measureSphericalNode(
        { ...nearest.payload, planetId: this.descriptor.planetId },
        this.descriptor.radiusMetres,
        this.config.chunkResolution,
      )
      : null;
    let cpuMeshBytes = 0;
    let gpuBufferBytes = 0;
    for (const value of this.meshes.values()) {
      const geometry = value.mesh.geometry;
      const buffers = [...Object.values(geometry.attributes), geometry.index];
      const bytes = buffers.reduce(
        (sum, attribute) => sum + attribute.array.byteLength,
        0,
      );
      gpuBufferBytes += bytes;
      cpuMeshBytes +=
        bytes +
        value.originalPositions.byteLength +
        value.originalIndices.byteLength;
    }
    const values = cover.map((chunk) => chunk.value).filter(Boolean);
    const info = this.engine.renderer.renderer.info;
    return {
      climate: this.climateSampler(cameraPosition, sample.elevationMetres),
      altitudeMetres:
        Math.hypot(...cameraPosition) -
        this.descriptor.radiusMetres -
        sample.elevationMetres,
      maximumPermittedDepth: this.config.maxSubdivisionDepth,
      maximumActiveDepth: Math.max(
        0,
        ...cover.map((chunk) => chunk.payload.level),
      ),
      requestedDepth: target?.level ?? null,
      nearestDepth: nearest?.payload.level ?? null,
      actualVertexSpacingMetres:
        nearest?.value?.maximumVertexSpacingMetres ?? null,
      nearestWidthMetres: metrics?.widthMetres ?? null,
      minimumVertexSpacingMetres:
        nearest?.value?.minimumVertexSpacingMetres ?? null,
      maximumVertexSpacingMetres:
        nearest?.value?.maximumVertexSpacingMetres ?? null,
      minimumElevationMetres: Math.min(
        0,
        ...values.map((value) => value.minimumElevationMetres),
      ),
      maximumElevationMetres: Math.max(
        0,
        ...values.map((value) => value.maximumElevationMetres),
      ),
      pendingRefinementTasks: this.targetNodes.filter(
        (node) => this.chunkManager.get(node.id)?.state !== CHUNK_STATES.ACTIVE,
      ).length,
      completedWorkerTasks: chunks?.completedGenerationTasks ?? 0,
      cancelledWorkerTasks: chunks?.cancelledGenerationTasks ?? 0,
      cachedCompletedChunks: chunks?.cachedChunks ?? 0,
      publishedTerrainChunks: this.currentVisibleIds.size,
      publicationDependencies,
      oldestPendingTaskAgeMs: chunks?.oldestPendingTaskAgeMs ?? 0,
      refinementStopped:
        this.targetKey !== this.pendingTargetKey
          ? 'waiting for replacement geometry'
          : (target?.refinementStopped ?? 'fixed sphere'),
      cpuMeshBytes,
      gpuBufferBytes,
      gpuGeometries: info.memory.geometries,
      gpuTextures: info.memory.textures,
      residentChunks: chunks?.totalChunks ?? 0,
      coverChunks: cover.length,
      framesPerSecond: this.framesPerSecond,
    };
  }

  updateRockStream(observerPosition, delta) {
    if (
      !this.exploration ||
      !this.descriptor ||
      !this.heightSampler
    ) {
      return;
    }

    const radius = this.descriptor.radiusMetres;
    const up = observerPosition.clone().normalize();
    const surfaceHeight = this.heightSampler(up.toArray());
    const altitude = observerPosition.length() - radius - surfaceHeight;

    // Release surface rocks when the player is well above the terrain.
    if (altitude > 500 || altitude < -50) {
      this.clearRockStream();
      return;
    }

    if (!this.rockStream) {
      this.rockStream = {
        regions: new Map(),
        geometry: new THREE.IcosahedronGeometry(1, 0),
        geometries: new Map(),
        material: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          flatShading: true,
          roughness: 1,
        }),
        elapsed: 0.25,
      };
    }

    const stream = this.rockStream;
    stream.elapsed += Math.max(0, delta);

    // Check nearby regions four times per second.
    if (stream.elapsed < 0.25) return;
    stream.elapsed = 0;

    const level = surfaceRockLevel(radius);

    const cellsPerFace = 2 ** level;

    const reference =
      Math.abs(up.y) < 0.9
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);

    const east = new THREE.Vector3()
      .crossVectors(reference, up)
      .normalize();

    const north = new THREE.Vector3()
      .crossVectors(up, east)
      .normalize();

    const desired = new Map();

    // Approximate surface distance in metres.
    const rockViewDistance = 1_000;

    const offsets = [];

    // Keep the existing denser sampling close to the player.
    for (let x = -5; x <= 5; x += 1) {
      for (let y = -5; y <= 5; y += 1) {
        offsets.push({ x, y, distanceSquared: x * x + y * y });
      }
    }

    // Sample distant regions more sparsely.
    // The existing code converts each offset unit to 40 metres.
    const distantStepMetres = 80;
    const steps = Math.ceil(rockViewDistance / distantStepMetres);

    for (let x = -steps; x <= steps; x += 1) {
      for (let y = -steps; y <= steps; y += 1) {
        const sampleX = x * 2;
        const sampleY = y * 2;
        const distanceSquared = sampleX * sampleX + sampleY * sampleY;

        // Nearby samples were already added above.
        if (Math.abs(sampleX) <= 5 && Math.abs(sampleY) <= 5) continue;

        // Keep the distant search approximately circular.
        if (
          distanceSquared * 40 * 40 >
          rockViewDistance * rockViewDistance
        ) {
          continue;
        }

        offsets.push({
          x: sampleX,
          y: sampleY,
          distanceSquared,
        });
      }
    }

    offsets.sort((a, b) => a.distanceSquared - b.distanceSquared);

    for (const { x, y } of offsets) {
      const direction = up
        .clone()
        .addScaledVector(east, (x * 40) / radius)
        .addScaledVector(north, (y * 40) / radius)
        .normalize();

      const mapped = directionToCubeSphere(direction.toArray());

      const cellX = THREE.MathUtils.clamp(
        Math.floor(((mapped.u + 1) / 2) * cellsPerFace),
        0,
        cellsPerFace - 1,
      );

      const cellY = THREE.MathUtils.clamp(
        Math.floor(((mapped.v + 1) / 2) * cellsPerFace),
        0,
        cellsPerFace - 1,
      );

      const key = `${mapped.face}/${level}/${cellX}/${cellY}`;

      if (
        !isSurfaceRockRegion(
          this.descriptor.seed,
          mapped.face,
          level,
          cellX,
          cellY,
          this.universe?.generatorVersions?.surfacePlacement ?? '1',
        )
      ) {
        continue;
      }

      if (!desired.has(key)) {
        desired.set(key, {
          face: mapped.face,
          level,
          x: cellX,
          y: cellY,
          cellsPerFace,
        });
      }
    }

    const surfacePosition = up
      .clone()
      .multiplyScalar(radius + surfaceHeight);

    // Retain already-loaded regions beyond the creation area. This
    // prevents small movements from immediately removing them.
    const unloadDistance = rockViewDistance + 320;

    for (const [key, rocks] of stream.regions) {
      if (rocks.position.distanceTo(surfacePosition) <= unloadDistance) {
        continue;
      }

      this.terrainGroup.remove(rocks);
      rocks.dispose();
      stream.regions.delete(key);
    }

    // Create a few regions per update instead of all of them at once.
    let created = 0;

    for (const [key, region] of desired) {
      if (stream.regions.has(key)) continue;
      if (created >= 16) break;

      const rocks = this.createRockRegion(region, stream);

      this.terrainGroup.add(rocks);
      stream.regions.set(key, rocks);
      created += 1;
    }
  }

  createRockRegion(region, stream) {
    const { face, level, x, y, cellsPerFace } = region;
    const radius = this.descriptor.radiusMetres;

    const layout = surfaceRockLayout(
      this.descriptor.seed,
      face,
      level,
      x,
      y,
      {
        version: this.universe?.generatorVersions?.surfacePlacement ?? '1',
        radiusMetres: radius,
        sampleHeight: this.heightSampler,
      },
    );

    const cellWidth = 2 / cellsPerFace;
    const minimumU = -1 + x * cellWidth;
    const minimumV = -1 + y * cellWidth;

    const centreDirection = new THREE.Vector3().fromArray(
      cubeSphereDirection(
        face,
        minimumU + cellWidth / 2,
        minimumV + cellWidth / 2,
      ),
    );

    const centreHeight = this.heightSampler(centreDirection.toArray());

    const anchor = centreDirection
      .clone()
      .multiplyScalar(radius + centreHeight);

    const rockCount = layout.length;
    const expanded = ['4', '5'].includes(this.exploration?.startingSystemVersion);
    const shape = surfaceRockShape(this.descriptor.seed, face, level, x, y);
    const catalogue = this.universe?.assetCatalogue ?? [];
    const hasCatalogueRocks = catalogue.some(
      (asset) => asset.category === 'rocks' && asset.procedural,
    );
    const asset = hasCatalogueRocks
      ? selectCatalogueAsset(
          catalogue,
          'rocks',
          this.descriptor.seed,
          `${face}/${level}/${x}/${y}`,
          {
            surfaceRockVersion: catalogue.some(
              (item) => item.procedural && item.compatibility.usage === 'surface-rock-v2',
            ) ? '2' : '1',
          },
        )
      : null;
    const geometryKey = asset ? `catalogue:${asset.id}@${asset.version}` : shape;
    if ((asset || expanded) && !stream.geometries.has(geometryKey)) {
      stream.geometries.set(
        geometryKey,
        asset ? createCatalogueRockGeometry(asset) : createRockGeometry(shape),
      );
    }
    if (asset?.compatibility.usage === 'surface-rock-v2' && !stream.multipartMaterial) {
      stream.multipartMaterial = stream.material.clone();
      stream.multipartMaterial.vertexColors = true;
    }
    const rocks = new THREE.InstancedMesh(
      asset || expanded ? stream.geometries.get(geometryKey) : stream.geometry,
      asset?.compatibility.usage === 'surface-rock-v2'
        ? stream.multipartMaterial
        : stream.material,
      rockCount,
    );

    rocks.position.copy(anchor);
    rocks.frustumCulled = true;
    rocks.userData.rockResources = [];

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const localUp = new THREE.Vector3(0, 1, 0);

    const sampleOre = createPlanetaryOreSampler(this.descriptor.seed, radius);

    for (let index = 0; index < rockCount; index += 1) {
      const { u, v, ...roll } = layout[index];

      const direction = new THREE.Vector3().fromArray(
        cubeSphereDirection(face, u, v),
      );

      const height = this.heightSampler(direction.toArray());

      // Use a separate seed so resource selection doesn't change the
      // random sequence used for the rocks' positions.
      const resourceRandom = new SeededRandom(
        deriveSeed(
          this.descriptor.seed,
          'surface-rock-resource',
          `${face}/${level}/${x}/${y}/${index}`,
        ),
      );

      resourceRandom.float(); // Preserve the existing shape and yield sequence.
      const resource = sampleOre(direction.toArray());
      const [colour, sizeMultiplier] = ROCK_APPEARANCE[resource];

      const visual = expanded ? surfaceRockVisual(this.descriptor.seed, face, level, x, y, index) : { giant: false, multiplier: 1 };
      // Giant rocks reach at least five stories even for short source dimensions.
      const multiplier = visual.giant ? Math.max(visual.multiplier, 40 / (roll.height * sizeMultiplier)) : visual.multiplier;
      const width = visual.giant ? Math.min(12, roll.width * sizeMultiplier * multiplier) : roll.width * sizeMultiplier * multiplier;

      const rockHeight = roll.height * sizeMultiplier * multiplier;

      const shapeVariation = resourceRandom.float(0.75, 1.25);
      const colourVariation = resourceRandom.float(0.8, 1.15);

      const rockId = JSON.stringify([
        this.selectedBody.id,
        face,
        level,
        x,
        y,
        index,
      ]);

      rocks.userData.rockResources[index] = {
        id: rockId,
        resource,
        estimatedUnits: resourceRandom.integer(1, 8),
        harvestable: !visual.giant,
      };

      rocks.setColorAt(
        index,
        asset?.compatibility.preserveAuthoredColors === true
          ? new THREE.Color(0xffffff)
          : new THREE.Color(colour).multiplyScalar(colourVariation),
      );

      const surfacePosition = direction
        .clone()
        .multiplyScalar(radius + height + rockHeight * 0.25);

      position.copy(surfacePosition).sub(anchor);
      rotation.setFromUnitVectors(localUp, direction);
      scale.set(
        width,
        rockHeight,
        width * roll.depth * shapeVariation,
      );

      const depleted =
        this.exploration?.suitInventory?.isRockDepleted(rockId) ?? false;

      if (depleted) {
        scale.set(0, 0, 0);
      }

      matrix.compose(position, rotation, scale);
      rocks.setMatrixAt(index, matrix);
    }

    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) {
      rocks.instanceColor.needsUpdate = true;
    }
    rocks.computeBoundingSphere();

    return rocks;
  }

  clearRockStream() {
    if (!this.rockStream) return;

    for (const rocks of this.rockStream.regions.values()) {
      this.terrainGroup.remove(rocks);
      rocks.dispose();
    }

    this.rockStream.geometry.dispose();
    for (const geometry of this.rockStream.geometries.values()) geometry.dispose();
    this.rockStream.multipartMaterial?.dispose();
    this.rockStream.material.dispose();
    this.rockStream = null;
  }

  clearBody() {
    this.clearRockStream();
    this.floraStream?.clear();
    this.floraStream = null;
    this.returnToOrbit();
    this.atmosphereRenderer?.dispose();
    this.atmosphereRenderer = null;
    this.cloudRenderer?.dispose();
    this.cloudRenderer = null;
    this.selectedBody = null;
    this.descriptor = null;
    if (this.collisionDebug) {
      this.collisionDebug.manager?.dispose();
      this.collisionDebug.manager = null;
      this.clearCollisionMeshes();
    }
    if (this.chunkManager) {
      this.chunkManager.dispose();
      this.chunkManager = null;
    }
    this.floraRenderer?.dispose();
    this.floraRenderer = null;
    this.floraGenerator = null;
    this.meshes.clear();
    this.terrainGroup.clear();
    this.currentVisibleIds.clear();
    this.currentVisibleLeaves = [];
    this.targetNodes = [];
    this.stitchState = null;
    this.regionalTraversal = null;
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
    this.elements.altitude?.removeEventListener(
      'change',
      this.bound.altitudeChange,
    );
    this.elements.seedForm.removeEventListener('submit', this.bound.seedSubmit);
    this.elements.colliders?.removeEventListener(
      'change',
      this.bound.colliderChange,
    );
    this.elements.spawn?.removeEventListener('click', this.bound.spawn);
    this.elements.orbit?.removeEventListener('click', this.bound.orbit);
    this.elements.qualityPreset?.removeEventListener(
      'change',
      this.bound.qualityChange,
    );
    for (const control of this.qualityControls()) {
      control.removeEventListener('change', this.bound.qualityControlChange);
    }
    for (const control of this.atmosphereControls()) {
      control.removeEventListener('input', this.bound.atmosphereChange);
      control.removeEventListener('change', this.bound.atmosphereChange);
    }
    for (const control of this.cloudControls()) {
      control.removeEventListener('input', this.bound.cloudChange);
      control.removeEventListener('change', this.bound.cloudChange);
    }
    this.elements.atmospherePreset?.removeEventListener(
      'change',
      this.bound.atmosphereProfileChange,
    );
    this.elements.atmosphereTimeOfDay?.removeEventListener(
      'input',
      this.bound.timeOfDayChange,
    );
    this.elements.atmosphereTimeOfDay?.removeEventListener(
      'change',
      this.bound.timeOfDayChange,
    );
    this.elements.atmosphereStellarElevationOverride?.removeEventListener(
      'change',
      this.bound.stellarElevationOverrideChange,
    );
    this.elements.atmosphereStellarElevation?.removeEventListener(
      'input',
      this.bound.stellarElevationChange,
    );
    this.elements.atmosphereStellarElevation?.removeEventListener(
      'change',
      this.bound.stellarElevationChange,
    );
    this.disableCollisionDebug();
    this.clearBody();
    this.backgroundStarfield?.dispose();
    this.backgroundStarfield = null;
    this.diagnosticStars.dispose();
    this.performanceOverlay?.dispose();
    if (this.engine.world.systems.includes(this.updateSystem)) {
      this.engine.world.removeSystem(this.updateSystem);
    }
    this.engine.resourceManager.releaseOwner(this.materialOwner);
    if (!this.exploration) {
      this.engine.input.unregisterContext(TERRAIN_INPUT_CONTEXT);
    }
    this.engine.scene.remove(this.group);
    this.releaseExplorationOrigin?.();
    this.releaseExplorationOrigin = null;
    if (this.exploration) {
      if (this.elements.spawn) this.elements.spawn.hidden = false;
      if (this.elements.orbit) this.elements.orbit.hidden = false;
      for (const control of this.explorationControls) {
        control.disabled = false;
      }
    }
    this.engine.camera.near = this.previousCamera.near;
    this.engine.camera.far = this.previousCamera.far;
    this.engine.camera.position.copy(this.previousCamera.position);
    this.engine.camera.quaternion.copy(this.previousCamera.quaternion);
    this.engine.camera.up.copy(this.previousCamera.up);
    this.engine.camera.updateProjectionMatrix();
  }

  /** Prepares detailed terrain before assigning the existing player to the surface. */
  async spawnOnSurface() {
    if (this.surfaceSession)
      throw new Error('Surface entry is already active.');
    if (this.player === null || !this.engine.world.entities.has(this.player)) {
      throw new Error('Surface entry requires the existing player entity.');
    }
    if (this.elements.baseline?.checked) {
      throw new Error(
        'Disable the fixed-sphere diagnostic before surface entry.',
      );
    }
    this.setObservationAltitudeMetres(2);
    const direction = this.engine.camera.position.clone().normalize();
    const session = new PlanetarySurfaceSession(this, this.player, direction);
    this.surfaceSession = session;
    this.surfaceStatus = 'PREPARING TERRAIN';
    this.setSurfaceControls(true);
    try {
      await session.prepare();
      this.surfaceStatus = 'ON SURFACE';
    } catch (error) {
      if (this.surfaceSession === session) {
        session.dispose();
        this.surfaceSession = null;
        this.setSurfaceControls(false);
        this.engine.input.activateContext(TERRAIN_INPUT_CONTEXT);
      }
      throw error;
    }
  }

  /** Stops the surface session without destroying the player. */
  returnToOrbit() {
    const session = this.surfaceSession;
    if (!session) return;
    session.dispose();
    this.surfaceSession = null;
    this.surfaceStatus = 'ORBIT';
    this.setSurfaceControls(false);
    this.engine.input.activateContext(TERRAIN_INPUT_CONTEXT);
    const position = this.engine.camera.position;
    this.distance = position.length();
    this.yaw = Math.atan2(position.x, position.z);
    this.pitch = Math.asin(
      THREE.MathUtils.clamp(position.y / this.distance, -1, 1),
    );
    this.selectionElapsed = 1;
  }

  setSurfaceControls(active) {
    if (this.elements.spawn) this.elements.spawn.disabled = active;
    if (this.elements.orbit) this.elements.orbit.disabled = !active;
    for (const control of [
      this.elements.systemSelect,
      this.elements.bodySelect,
      this.elements.baseline,
      this.elements.altitude,
      this.elements.seedInput,
      this.elements.qualityPreset,
      ...this.qualityControls(),
    ]) {
      if (control) control.disabled = active;
    }
  }

  surfaceDiagnostics() {
    const session = this.surfaceSession;
    const frame = this.engine.world.getComponent(
      this.player,
      ReferenceFrameComponent,
    );
    const position = frame.position;
    const up = position.clone().normalize();
    const altitude =
      position.length() -
      this.descriptor.radiusMetres -
      this.heightSampler(position.toArray());
    const covered = session.manager.covers(
      position,
      session.character.config.radius +
      session.character.config.stepWidth +
      session.character.config.offset,
    );
    return [
      `GROUNDED ${session.character.grounded ? 'YES' : 'NO'} / ALTITUDE ${altitude.toFixed(2)} m`,
      `POSITION ${position
        .toArray()
        .map((value) => value.toFixed(2))
        .join(', ')} m`,
      `GRAVITY DIRECTION ${up
        .negate()
        .toArray()
        .map((value) => value.toFixed(4))
        .join(', ')}`,
      `COVERAGE ${covered ? (session.coverageWaiting ? 'WAITING' : 'READY') : 'BLOCKED'} / COLLIDERS ${session.manager.active.size} / PENDING ${this.getDiagnostics().pendingRefinementTasks}`,
      ...(session.error ? [`COLLISION ERROR ${session.error}`] : []),
    ];
  }

  getObserverPosition() {
    if (this.exploration) {
      const position = this.exploration.getObserverPosition(
        this.selectedBody?.id,
      );
      if (!position?.isVector3 || !position.toArray().every(Number.isFinite)) {
        throw new TypeError(
          'Planetary exploration observer must return a finite Vector3.',
        );
      }
      return position;
    }
    return this.engine.camera.position;
  }

  updateBodyPosition(interpolationAlpha = 1) {
    const position = this.exploration?.getBodyPosition(
      this.selectedBody?.id,
      interpolationAlpha,
    );
    if (!position?.isVector3 || !position.toArray().every(Number.isFinite)) {
      return false;
    }
    this.group.position.copy(position);
    const rotation = this.exploration?.getBodyRotation?.(
      this.selectedBody?.id,
      interpolationAlpha,
    );
    if (rotation) this.group.quaternion.copy(rotation);
    this.group.updateWorldMatrix(true, true);
    return true;
  }

  /** Enables an isolated, local Rapier diagnostic world for the current cover. */
  async setCollisionDebug(enabled) {
    if (!enabled) {
      this.disableCollisionDebug();
      return;
    }
    if (this.collisionDebug) return;
    const revision = ++this.collisionDebugRevision;
    const physics = await PhysicsSystem.create();
    if (this.isDisposed || revision !== this.collisionDebugRevision) {
      physics.dispose();
      return;
    }
    const world = new World();
    const frames = world.addSystem(new ReferenceFrameSystem(world));
    world.addSystem(physics);
    const planet = world.createEntity('Diagnostic planet frame');
    const transform = world.addComponent(planet, new TransformComponent());
    world.initialize();
    const group = new THREE.Group();
    this.group.add(group);
    const material = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      wireframe: true,
      depthTest: false,
    });
    configureCameraRelativeMaterial(material, this.engine.camera, {
      getCameraPosition: () => this.getObserverPosition(),
    });
    this.collisionDebug = {
      world,
      frames,
      physics,
      planet,
      transform,
      group,
      material,
      manager: null,
      displayed: null,
      probe: 'WAITING',
    };
    this.collisionDebugError = null;
  }

  disableCollisionDebug() {
    this.collisionDebugRevision++;
    const debug = this.collisionDebug;
    if (!debug) return;
    debug.manager?.dispose();
    this.clearCollisionMeshes();
    debug.group.removeFromParent();
    debug.material.dispose();
    debug.world.dispose();
    this.collisionDebug = null;
    this.collisionDebugError = null;
  }

  clearCollisionMeshes() {
    const debug = this.collisionDebug;
    if (!debug) return;
    while (debug.group.children.length) {
      const mesh = debug.group.children[0];
      mesh.geometry.dispose();
      debug.group.remove(mesh);
    }
    debug.displayed = null;
  }

  updateCollisionDebug() {
    const debug = this.collisionDebug;
    if (!debug || !this.descriptor || !this.currentVisibleIds.size) return;
    if (!debug.manager) {
      debug.manager = new PlanetaryTerrainColliderManager({
        world: debug.world,
        physics: debug.physics,
        planetEntity: debug.planet,
        radiusMetres: this.descriptor.radiusMetres,
        regionRadiusMetres: this.config.collisionRegionRadiusMetres,
        collisionResolution: this.config.collisionResolution,
      });
    }
    const direction = this.engine.camera.position.clone().normalize();
    const surfaceRadius =
      this.descriptor.radiusMetres +
      (this.elements.baseline?.checked
        ? 0
        : this.heightSampler(direction.toArray()));
    const anchor = direction.clone().multiplyScalar(surfaceRadius);
    debug.transform.position.copy(anchor).negate();
    debug.frames.sync();
    const leaves = [...this.currentVisibleIds].map((id) => ({
      ...this.chunkManager.get(id).payload,
      id,
      planetId: this.descriptor.planetId,
    }));
    try {
      debug.manager.update(leaves, anchor, (id) => this.meshes.get(id));
      this.collisionDebugError = null;
    } catch (error) {
      if (this.collisionDebugError !== error.message) {
        console.error('Planetary collider cover failed:', error);
      }
      this.collisionDebugError = error.message;
    }
    debug.frames.sync();
    debug.physics.fixedUpdate(1 / 60);
    const ray = new RAPIER.Ray(
      direction.clone().multiplyScalar(50),
      direction.clone().negate(),
    );
    const hit = debug.physics.physics.castRay(ray, 100, true);
    debug.probe = hit
      ? `HIT ${(50 - hit.timeOfImpact).toFixed(2)} m`
      : 'NO HIT';
    if (debug.displayed !== debug.manager.active) {
      this.clearCollisionMeshes();
      for (const value of debug.manager.active.values()) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          'position',
          new THREE.BufferAttribute(value.positions.slice(), 3),
        );
        geometry.setIndex(new THREE.BufferAttribute(value.indices.slice(), 1));
        updateCameraRelativeGeometry(
          geometry,
          value.positions,
          value.localOrigin,
        );
        const mesh = new THREE.Mesh(geometry, debug.material);
        mesh.position.fromArray(value.localOrigin);
        mesh.frustumCulled = false;
        debug.group.add(mesh);
      }
      debug.displayed = debug.manager.active;
    }
  }
}

/** Predicts a bounded, above-surface observer position for terrain selection. */
export function predictTerrainObserverPosition(
  position,
  velocity,
  radius,
  lookaheadSeconds,
  minimumDistanceMetres,
) {
  if (
    ![position, velocity].every(
      (vector) =>
        Array.isArray(vector) &&
        vector.length === 3 &&
        vector.every(Number.isFinite),
    ) ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    !Number.isFinite(lookaheadSeconds) ||
    lookaheadSeconds < 0 ||
    !Number.isFinite(minimumDistanceMetres) ||
    minimumDistanceMetres <= 0
  ) {
    throw new RangeError('Invalid terrain observer prediction.');
  }
  const altitude = Math.max(0, Math.hypot(...position) - radius);
  const displacement = velocity.map(
    (component) => component * lookaheadSeconds,
  );
  const distance = Math.hypot(...displacement);
  const limit = Math.max(minimumDistanceMetres, altitude * 0.75);
  const scale = distance > limit ? limit / distance : 1;
  const predicted = position.map(
    (component, axis) => component + displacement[axis] * scale,
  );
  const predictedRadius = Math.hypot(...predicted);
  const minimumRadius = radius + Math.min(2, altitude * 0.25);
  if (predictedRadius < minimumRadius) {
    const direction =
      predictedRadius > 0
        ? predicted
        : Math.hypot(...position) > 0
          ? position
          : [0, 0, 1];
    const length = Math.hypot(...direction);
    return direction.map((component) => (component * minimumRadius) / length);
  }
  return predicted;
}

function terrainChunkIdentity(
  descriptor,
  payload,
  baseline,
  profileIdentity = stableSerialize(descriptor.profile),
) {
  return JSON.stringify([
    'planetary-terrain',
    descriptor.version,
    descriptor.seed,
    descriptor.planetId,
    descriptor.radiusMetres,
    descriptor.profile.version,
    profileIdentity,
    baseline ? 'baseline' : 'relief',
    payload.face,
    payload.level,
    payload.x,
    payload.y,
    payload.resolution,
    payload.skirtDepthMetres,
  ]);
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function nodeAddress(node) {
  return `${node.face}/${node.level}/${node.x}/${node.y}`;
}

function isSphericalDescendant(node, ancestor) {
  if (
    node.face !== ancestor.face ||
    node.level < ancestor.level ||
    (node.planetId !== undefined &&
      ancestor.planetId !== undefined &&
      node.planetId !== ancestor.planetId)
  ) {
    return false;
  }
  const scale = 2 ** (node.level - ancestor.level);
  return (
    Math.floor(node.x / scale) === ancestor.x &&
    Math.floor(node.y / scale) === ancestor.y
  );
}

function validateDemoConfig(config) {
  if (
    !Number.isInteger(config.maxSubdivisionDepth) ||
    config.maxSubdivisionDepth < 0 ||
    config.maxSubdivisionDepth > 30 ||
    !Number.isInteger(config.chunkResolution) ||
    config.chunkResolution < 2 ||
    config.chunkResolution % 2 !== 0 ||
    !Number.isInteger(config.collisionResolution) ||
    config.collisionResolution !== config.chunkResolution ||
    !Number.isInteger(config.workerCount) ||
    config.workerCount < 1 ||
    config.workerCount > 4 ||
    !Number.isFinite(config.targetVertexSpacingMetres) ||
    config.targetVertexSpacingMetres <= 0 ||
    !Number.isFinite(config.surfaceDetailDistanceMetres) ||
    config.surfaceDetailDistanceMetres <= 0 ||
    !Number.isFinite(config.screenSpaceErrorPixels) ||
    config.screenSpaceErrorPixels <= 0 ||
    !Number.isInteger(config.maxActiveChunks) ||
    config.maxActiveChunks < ROOTS * 4 ||
    !Number.isInteger(config.maxQueuedGenerationTasks) ||
    config.maxQueuedGenerationTasks < ROOTS * 2 ||
    config.maxActiveChunks < config.maxQueuedGenerationTasks * 2 ||
    !Number.isInteger(config.maxBuildsPerFrame) ||
    config.maxBuildsPerFrame < 1 ||
    !Number.isInteger(config.maxStitchesPerFrame) ||
    config.maxStitchesPerFrame < 1 ||
    !Number.isFinite(config.buildTimeBudgetMs) ||
    config.buildTimeBudgetMs <= 0 ||
    !Number.isFinite(config.selectionTimeBudgetMs) ||
    config.selectionTimeBudgetMs <= 0 ||
    !Number.isFinite(config.predictionLookaheadSeconds) ||
    config.predictionLookaheadSeconds < 0 ||
    !Number.isFinite(config.memoryBudgetBytes) ||
    config.memoryBudgetBytes <= 0 ||
    !Number.isFinite(config.lodHysteresis) ||
    config.lodHysteresis < 0 ||
    config.lodHysteresis >= 1 ||
    !Number.isFinite(config.collisionRegionRadiusMetres) ||
    config.collisionRegionRadiusMetres <= 0
  ) {
    throw new RangeError('Invalid planetary terrain demo configuration.');
  }
  const resolution = config.chunkResolution;
  const bytesPerChunk = (resolution + 1) ** 2 * 84 + resolution ** 2 * 48 + 24;
  const leafBudget =
    Math.min(config.maxActiveChunks, config.maxQueuedGenerationTasks) - ROOTS;
  if (config.memoryBudgetBytes < (leafBudget * 2 + ROOTS) * bytesPerChunk) {
    throw new RangeError(
      'Terrain memory budget must accommodate the current and replacement covers.',
    );
  }
}
