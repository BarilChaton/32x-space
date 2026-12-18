import * as THREE from 'three';
import { Engine } from '../src/engine/core/engine.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';

const engine = new Engine({
  canvas: document.querySelector('#canvas'),
  config: { retro: { enabled: false } },
});
window.removeEventListener('resize', engine.handleResize);
engine.renderer.resize(1024, 768);
engine.input.getMouseDelta = () => ({ x: 0, y: 0 });
engine.input.getWheelDelta = () => 0;
const elements = {
  seedForm: document.querySelector('#seed-form'),
  seedInput: document.querySelector('#seed'),
  systemSelect: document.querySelector('#system'),
  bodySelect: document.querySelector('#body'),
  stats: document.querySelector('#stats'),
  frustum: { checked: true },
  horizon: { checked: true },
  wireframe: { checked: false },
  oblique: { checked: true },
  stars: { checked: true },
};
const demo = new PlanetaryTerrainDemo(engine, elements);
engine.start({ update: (delta) => demo.update(delta) });

async function settle(altitudeMetres) {
  demo.setObservationAltitudeMetres(altitudeMetres);
  demo.update(0);
  const deadline = performance.now() + 90_000;
  let stableSince = null;
  while (performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    demo.update(0);
    const failed = demo.chunkManager
      .getStats()
      .chunks.find((chunk) => chunk.error);
    if (failed) throw failed.error;
    if (
      demo.targetKey &&
      demo.targetKey === demo.pendingTargetKey &&
      engine.workerPool.getStats().activeTasks === 0 &&
      engine.workerPool.getStats().queuedTasks === 0
    ) {
      stableSince ??= performance.now();
      if (performance.now() - stableSince > 600) {
        demo.updateStats();
        return demo.getDiagnostics();
      }
    } else {
      stableSince = null;
    }
  }
  throw new Error(`Terrain did not settle at ${altitudeMetres} m.`);
}

function renderPixels(size = 256) {
  demo.update(0);
  const renderer = engine.renderer.renderer;
  const target = new THREE.WebGLRenderTarget(size, size);
  const previousAspect = engine.camera.aspect;
  engine.camera.aspect = 1;
  engine.camera.updateProjectionMatrix();
  renderer.setRenderTarget(target);
  const pixels = new Uint8Array(size * size * 4);
  try {
    renderer.render(engine.scene, engine.camera);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
  } finally {
    renderer.setRenderTarget(null);
    engine.camera.aspect = previousAspect;
    engine.camera.updateProjectionMatrix();
    target.dispose();
  }
  return pixels;
}

function countMagenta(pixels, centralOnly = false) {
  let count = 0;
  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      if (centralOnly && (Math.abs(x - 128) > 12 || Math.abs(y - 128) > 12))
        continue;
      const offset = (y * 256 + x) * 4;
      if (
        pixels[offset] > 200 &&
        pixels[offset + 1] < 30 &&
        pixels[offset + 2] > 200
      )
        count += 1;
    }
  }
  return count;
}

function checkOcclusion() {
  const visible = renderPixels();
  demo.terrainGroup.visible = false;
  let unobstructed;
  try {
    unobstructed = renderPixels();
  } finally {
    demo.terrainGroup.visible = true;
  }
  return {
    visibleStars: countMagenta(visible),
    centralStars: countMagenta(visible, true),
    unobstructedStars: countMagenta(unobstructed),
    centralUnobstructedStars: countMagenta(unobstructed, true),
  };
}

export async function runRenderingRegression() {
  elements.oblique.checked = false;
  const orbit = await settle(10_000_000);
  const orbitOcclusion = checkOcclusion();
  const background = engine.scene.background;
  engine.scene.background = new THREE.Color(0x00ff00);
  elements.oblique.checked = true;
  await settle(100);
  const obliquePixels = renderPixels(1024);
  let obliqueUncoveredPixels = 0;
  for (let index = 0; index < 1024 * 614 * 4; index += 4) {
    if (
      obliquePixels[index] < 30 &&
      obliquePixels[index + 1] > 200 &&
      obliquePixels[index + 2] < 30
    ) {
      obliqueUncoveredPixels += 1;
    }
  }
  elements.oblique.checked = false;
  let uncoveredPixels = 0;
  for (const retreat of [false, true]) {
    for (let step = 0; step <= 60; step += 1) {
      const progress = retreat ? 1 - step / 60 : step / 60;
      const altitude = 2 * 5_000_000 ** (1 - progress);
      demo.setObservationAltitudeMetres(altitude);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const pixels = renderPixels();
      for (let y = 116; y < 140; y += 1) {
        for (let x = 116; x < 140; x += 1) {
          const index = (y * 256 + x) * 4;
          if (
            pixels[index] < 30 &&
            pixels[index + 1] > 200 &&
            pixels[index + 2] < 30
          ) {
            uncoveredPixels += 1;
          }
        }
      }
    }
  }
  engine.scene.background = background;
  const near = await settle(2);
  const nearOcclusion = checkOcclusion();
  engine.scene.background = new THREE.Color(0x00ff00);
  const cullingOn = renderPixels();
  elements.frustum.checked = false;
  elements.horizon.checked = false;
  demo.applyVisibility();
  const cullingOff = renderPixels();
  engine.scene.background = background;
  let cullingPixelDifferences = 0;
  let nearUncoveredPixels = 0;
  for (let index = 0; index < cullingOn.length; index += 1) {
    if (cullingOn[index] !== cullingOff[index]) cullingPixelDifferences += 1;
  }
  for (let index = 0; index < cullingOn.length; index += 4) {
    if (
      cullingOn[index] < 30 &&
      cullingOn[index + 1] > 200 &&
      cullingOn[index + 2] < 30
    ) {
      nearUncoveredPixels += 1;
    }
  }
  const result = {
    orbit,
    near,
    orbitOcclusion,
    nearOcclusion,
    cullingPixelDifferences,
    obliqueUncoveredPixels,
    uncoveredPixels,
    nearUncoveredPixels,
  };
  demo.dispose();
  engine.dispose();
  result.resourcesAfterDisposal = engine.resourceManager.getStats().resources;
  return result;
}

window.terrainInspection = {
  engine,
  demo,
  elements,
  settle,
  checkOcclusion,
  renderPixels,
};
