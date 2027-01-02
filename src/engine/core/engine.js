import * as THREE from 'three';
import { DEFAULT_ENGINE_CONFIG } from './engineConfig.js';
import { FpsCounter } from '../debug/fpsCounter.js';
import { InputManager } from '../input/inputManager.js';
import { RenderSystem } from '../rendering/renderSystem.js';
import { RetroRenderer } from '../rendering/retroRenderer.js';
import { World } from '../ecs/world.js';
import { ResourceManager } from '../assets/resourceManager.js';
import { AssetManager } from '../assets/assetManager.js';
import { ProceduralAssetRegistry } from '../assets/proceduralAssetRegistry.js';
import { WorkerPool } from '../streaming/workerPool.js';
import { EnvironmentManager } from '../environments/environmentManager.js';
import { TransitionManager } from '../environments/transitionManager.js';
import { AstronomicalCoordinateSystem } from '../coordinates/astronomicalCoordinates.js';
import { createDefaultSerializationRegistry } from '../persistence/serializationRegistry.js';
import { SaveManager } from '../persistence/saveManager.js';
import { FloatingOriginSystem } from '../coordinates/floatingOriginSystem.js';

/**
 * Reusable Three.js runtime for fixed-step simulation and independent rendering.
 */
export class Engine {
  /**
   * @param {{
   *   canvas: HTMLCanvasElement,
   *   fpsElement?: HTMLElement | null,
   *   config?: object,
   *   assetOptions?: object,
   *   proceduralAssetOptions?: object,
   *   workerOptions?: object,
   *   fullscreenHandler?: (() => Promise<void>) | null
   * }} options
   */
  constructor({
    canvas,
    fpsElement,
    config = {},
    assetOptions = {},
    proceduralAssetOptions = {},
    workerOptions = {},
    fullscreenHandler = null,
  }) {
    if (!canvas) {
      throw new Error('Engine requires a rendering canvas.');
    }
    if (fullscreenHandler !== null && typeof fullscreenHandler !== 'function') {
      throw new TypeError('Engine fullscreen handler must be a function.');
    }
    this.fullscreenHandler = fullscreenHandler;

    this.config = {
      ...DEFAULT_ENGINE_CONFIG,
      ...config,
      camera: { ...DEFAULT_ENGINE_CONFIG.camera, ...config.camera },
      renderer: { ...DEFAULT_ENGINE_CONFIG.renderer, ...config.renderer },
      retro: { ...DEFAULT_ENGINE_CONFIG.retro, ...config.retro },
    };
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070d);
    this.coordinates = new AstronomicalCoordinateSystem();
    this.world = new World();
    this.floatingOrigin = null;
    this.serialization = createDefaultSerializationRegistry();
    this.saveManager = globalThis.window?.saveSlots
      ? new SaveManager({
        storage: globalThis.window.saveSlots,
        serializationRegistry: this.serialization,
        world: this.world,
        coordinates: this.coordinates,
      })
      : null;
    this.resourceManager = new ResourceManager();
    this.environments = new EnvironmentManager({
      world: this.world,
      resourceManager: this.resourceManager,
    });
    this.transitions = new TransitionManager(this.environments);
    this.assetManager = new AssetManager(this.resourceManager, assetOptions);
    this.proceduralAssets = new ProceduralAssetRegistry(
      this.resourceManager,
      proceduralAssetOptions,
    );
    this.workerPool = new WorkerPool(workerOptions);
    this.renderSystem = this.world.addSystem(
      new RenderSystem(this.scene, this.resourceManager),
    );
    this.camera = new THREE.PerspectiveCamera(
      this.config.camera.fieldOfView,
      window.innerWidth / window.innerHeight,
      this.config.camera.nearPlane,
      this.config.camera.farPlane,
    );
    this.camera.position.fromArray(this.config.camera.initialPosition);
    this.renderer = new RetroRenderer({
      canvas,
      camera: this.camera,
      retro: this.config.retro,
      logarithmicDepthBuffer: this.config.renderer.logarithmicDepthBuffer,
    });
    this.input = new InputManager(canvas, config.input);
    this.fpsCounter = new FpsCounter(fpsElement, this.config.fpsUpdateInterval);

    this.isRunning = false;
    this.simulationPaused = false;
    this.debugTimeScale = 1;
    this.isDisposed = false;
    this.accumulator = 0;
    this.previousTimestamp = null;
    this.frameRequest = null;

    this.handleResize = () => {
      this.renderer.resize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', this.handleResize);
    this.handleResize();
    this.frame = this.frame.bind(this);
  }

  /**
   * Starts the frame loop and calls update at the configured fixed timestep.
   * @param {{ update?: (delta: number, input: InputManager) => void }} options
   */
  start({ update } = {}) {
    if (this.isDisposed) {
      throw new Error('Cannot start a disposed engine.');
    }
    if (this.isRunning) {
      return;
    }

    this.world.initialize();
    this.update = update ?? this.update ?? (() => { });
    this.isRunning = true;
    this.frameRequest = requestAnimationFrame(this.frame);
  }

  /** Stops simulation and rendering while keeping the engine reusable. */
  stop() {
    if (!this.isRunning) {
      return;
    }

    this.isRunning = false;
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = null;
    this.previousTimestamp = null;
    this.accumulator = 0;
  }

  /** Uses the supplied host handler, or browser fullscreen when absent. */
  async toggleFullscreen() {
    if (this.fullscreenHandler) {
      await this.fullscreenHandler();
      return;
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen();
  }

  /** Associates the active world's floating origin with engine save operations. */
  setFloatingOrigin(system) {
    if (!(system instanceof FloatingOriginSystem)) {
      throw new TypeError(
        'Engine floating origin must be a FloatingOriginSystem.',
      );
    }
    if (!this.world.systems.includes(system)) {
      throw new Error(
        'Register the floating-origin system with the world first.',
      );
    }
    this.floatingOrigin = system;
    if (this.saveManager) this.saveManager.floatingOrigin = system;
  }

  /** Pauses fixed-step gameplay while render/update work such as streaming continues. */
  pauseSimulation() {
    this.simulationPaused = true;
  }

  /** Resumes fixed-step gameplay after persistent state and runtime resources are ready. */
  resumeSimulation() {
    this.accumulator = 0;
    this.simulationPaused = false;
  }

  frame(timestamp) {
    if (!this.isRunning) {
      return;
    }

    const elapsed =
      this.previousTimestamp === null
        ? 0
        : Math.min(
          (timestamp - this.previousTimestamp) / 1000,
          this.config.maximumFrameDelta,
        );
    this.previousTimestamp = timestamp;
    this.accumulator += elapsed * this.debugTimeScale;

    while (
      !this.simulationPaused &&
      this.accumulator >= this.config.fixedTimeStep
    ) {
      this.input.beginStep();
      this.world.fixedUpdate(this.config.fixedTimeStep, this.input);
      this.update(this.config.fixedTimeStep, this.input);
      this.input.endStep();
      this.accumulator -= this.config.fixedTimeStep;
      if (!this.isRunning) {
        return;
      }
    }
    if (this.simulationPaused) {
      this.accumulator = 0;
      this.input.endStep();
    }

    this.world.update(
      elapsed,
      this.input,
      this.accumulator / this.config.fixedTimeStep,
    );
    this.renderer.render(this.scene);
    this.fpsCounter.update(timestamp);
    this.frameRequest = requestAnimationFrame(this.frame);
  }

  /** Stops the loop and releases input listeners and owned GPU resources. */
  dispose() {
    if (this.isDisposed) {
      return;
    }

    const errors = [];
    const attempt = (action) => {
      try {
        action();
      } catch (error) {
        errors.push(error);
      }
    };
    attempt(() => this.stop());
    attempt(() => window.removeEventListener('resize', this.handleResize));
    attempt(() => this.input.dispose());
    attempt(() => this.saveManager?.dispose());
    attempt(() => this.environments?.dispose());
    attempt(() => this.world.dispose());
    attempt(() => this.workerPool?.dispose());
    attempt(() => this.assetManager.dispose());
    attempt(() => this.proceduralAssets.dispose());
    attempt(() => this.resourceManager.dispose());
    attempt(() => disposeSceneResources(this.scene, this.resourceManager));
    attempt(() => this.scene.clear());
    attempt(() => this.renderer.dispose());
    this.isDisposed = true;
    if (errors.length) {
      throw new AggregateError(
        errors,
        'One or more engine resources failed to dispose.',
      );
    }
  }
}

function disposeSceneResources(scene, resourceManager) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();

  const collectResources = (object) => {
    if (object.geometry) {
      geometries.add(object.geometry);
    }

    if (!object.material) {
      return;
    }
    const objectMaterials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    for (const material of objectMaterials) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture) {
          textures.add(value);
        }
      }
      for (const uniform of Object.values(material.uniforms ?? {})) {
        if (uniform.value?.isTexture) {
          textures.add(uniform.value);
        }
      }
    }
  };
  scene.traverse(collectResources);

  if (scene.background?.isTexture) {
    textures.add(scene.background);
  }
  if (scene.environment?.isTexture) {
    textures.add(scene.environment);
  }

  for (const geometry of geometries) {
    if (!resourceManager.wasDisposed(geometry)) geometry.dispose();
  }
  for (const material of materials) {
    if (!resourceManager.wasDisposed(material)) material.dispose();
  }
  for (const texture of textures) {
    if (!resourceManager.wasDisposed(texture)) texture.dispose();
  }
}
