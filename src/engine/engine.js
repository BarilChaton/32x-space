import * as THREE from 'three';
import { DEFAULT_ENGINE_CONFIG } from './engineConfig.js';
import { FpsCounter } from './fpsCounter.js';
import { InputManager } from './inputManager.js';
import { RenderSystem } from './renderSystem.js';
import { RetroRenderer } from './retroRenderer.js';
import { World } from './world.js';

/**
 * Reusable Three.js runtime for fixed-step simulation and independent rendering.
 */
export class Engine {
  /**
   * @param {{
   *   canvas: HTMLCanvasElement,
   *   fpsElement?: HTMLElement | null,
   *   config?: object
   * }} options
   */
  constructor({ canvas, fpsElement, config = {} }) {
    if (!canvas) {
      throw new Error('Engine requires a rendering canvas.');
    }

    this.config = {
      ...DEFAULT_ENGINE_CONFIG,
      ...config,
      camera: { ...DEFAULT_ENGINE_CONFIG.camera, ...config.camera },
      retro: { ...DEFAULT_ENGINE_CONFIG.retro, ...config.retro },
    };
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070d);
    this.world = new World();
    this.renderSystem = this.world.addSystem(new RenderSystem(this.scene));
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
    });
    this.input = new InputManager(canvas, config.input);
    this.fpsCounter = new FpsCounter(fpsElement, this.config.fpsUpdateInterval);

    this.isRunning = false;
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
  start({ update = () => {} } = {}) {
    if (this.isDisposed) {
      throw new Error('Cannot start a disposed engine.');
    }
    if (this.isRunning) {
      return;
    }

    this.world.initialize();
    this.update = update;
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

  /** Enters or exits fullscreen mode for the application window. */
  async toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }

    await document.documentElement.requestFullscreen();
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
    this.accumulator += elapsed;

    while (this.accumulator >= this.config.fixedTimeStep) {
      this.input.beginStep();
      this.world.fixedUpdate(this.config.fixedTimeStep, this.input);
      this.update(this.config.fixedTimeStep, this.input);
      this.input.endStep();
      this.accumulator -= this.config.fixedTimeStep;
      if (!this.isRunning) {
        return;
      }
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

    this.stop();
    window.removeEventListener('resize', this.handleResize);
    this.input.dispose();
    this.world.dispose();
    disposeSceneResources(this.scene);
    this.scene.clear();
    this.renderer.dispose();
    this.isDisposed = true;
  }
}

function disposeSceneResources(scene) {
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
    geometry.dispose();
  }
  for (const material of materials) {
    material.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
  }
}
