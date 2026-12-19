import * as THREE from 'three';
import { Engine } from '../src/engine/core/engine.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { ReferenceFrameComponent } from '../src/engine/coordinates/referenceFrameSystem.js';
import { runPlanetaryPerformanceBenchmark } from './planetaryPerformance.js';
import { samplePlanetarySurface } from '../src/game/planets/planetaryTerrain.js';
import {
  ControlTargetComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';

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
const player = engine.world.createEntity('Persistent test player');
engine.world.addComponent(player, new TransformComponent());
engine.world.addComponent(player, new PlayerControllerComponent('unused'));
engine.world.addComponent(player, new ControlTargetComponent());
const demo = new PlanetaryTerrainDemo(engine, elements, { player });
engine.start();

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
    const altitude = Math.max(
      2,
      engine.camera.position.length() - demo.descriptor.radiusMetres,
    );
    const movementThreshold = Math.max(0.5, Math.min(20, altitude * 0.01));
    const diagnostics = demo.getDiagnostics();
    if (
      demo.targetKey &&
      demo.targetKey === demo.pendingTargetKey &&
      !demo.selectionTraversal &&
      !demo.regionalTraversal &&
      !demo.stitchState &&
      !demo.regionalPlanDirty &&
      demo.selectionObserverPosition?.distanceToSquared(
        engine.camera.position,
      ) <=
        movementThreshold ** 2 &&
      engine.workerPool.getStats().activeTasks === 0 &&
      engine.workerPool.getStats().queuedTasks === 0 &&
      diagnostics.requestedDepth !== null &&
      diagnostics.nearestDepth !== null &&
      diagnostics.nearestDepth >= diagnostics.requestedDepth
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

async function settleNearest(altitudeMetres, timeoutMs = 90_000) {
  demo.setObservationAltitudeMetres(altitudeMetres);
  demo.update(0);
  const deadline = performance.now() + timeoutMs;
  let stableSince = null;
  while (performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    demo.update(0);
    const sample = samplePlanetarySurface(
      demo.descriptor,
      engine.camera.position.toArray(),
    );
    const containsObserver = (node) => {
      const count = 2 ** node.level;
      return (
        node.face === sample.surfaceCoordinates.face &&
        node.x ===
          Math.min(
            count - 1,
            Math.floor(((sample.surfaceCoordinates.u + 1) * count) / 2),
          ) &&
        node.y ===
          Math.min(
            count - 1,
            Math.floor(((sample.surfaceCoordinates.v + 1) * count) / 2),
          )
      );
    };
    const requested = demo.targetNodes.find(containsObserver);
    const active = demo.currentVisibleLeaves.find(containsObserver);
    const chunk = active ? demo.chunkManager.get(active.id) : null;
    if (
      !demo.selectionTraversal &&
      demo.targetKey === demo.pendingTargetKey &&
      requested &&
      active &&
      chunk?.state === 'active' &&
      active.level >= requested.level &&
      !demo.stitchState
    ) {
      stableSince ??= performance.now();
      if (performance.now() - stableSince >= 600) {
        demo.updateStats();
        return demo.getDiagnostics();
      }
    } else {
      stableSince = null;
    }
    const failed = demo.chunkManager
      .getStats()
      .chunks.find((candidate) => candidate.error);
    if (failed) throw failed.error;
  }
  const diagnostics = demo.getDiagnostics();
  const observer = samplePlanetarySurface(
    demo.descriptor,
    engine.camera.position.toArray(),
  );
  const requested = demo.targetNodes.find((node) => {
    const count = 2 ** node.level;
    return (
      node.face === observer.surfaceCoordinates.face &&
      node.x ===
        Math.min(
          count - 1,
          Math.floor(((observer.surfaceCoordinates.u + 1) * count) / 2),
        ) &&
      node.y ===
        Math.min(
          count - 1,
          Math.floor(((observer.surfaceCoordinates.v + 1) * count) / 2),
        )
    );
  });
  const workerStats = engine.workerPool.getStats();
  throw new Error(
    `Nearest terrain did not settle at ${altitudeMetres} m: ${JSON.stringify({
      activeLod: diagnostics.nearestDepth,
      requestedLod: diagnostics.requestedDepth,
      requestedChunk: requested
        ? {
            id: requested.id,
            state: demo.chunkManager.get(requested.id)?.state,
          }
        : null,
      pendingRefinementTasks: diagnostics.pendingRefinementTasks,
      publicationDependencies: diagnostics.publicationDependencies,
      workerStats,
      regionalPublication: demo.lastRegionalDiagnostics,
    })}`,
  );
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
  await demo.setCollisionDebug(true);
  demo.update(0);
  const colliderPixels = renderPixels();
  let colliderPixelDifferences = 0;
  for (let index = 0; index < cullingOff.length; index += 1) {
    if (cullingOff[index] !== colliderPixels[index])
      colliderPixelDifferences += 1;
  }
  const colliderCount = demo.collisionDebug.manager.active.size;
  const colliderProbe = demo.collisionDebug.probe;
  const colliderError = demo.collisionDebugError;
  const diagnosticWorld = demo.collisionDebug.world;
  const diagnosticPhysics = demo.collisionDebug.physics;
  await demo.spawnOnSurface();
  const surfaceSession = demo.surfaceSession;
  const start = engine.world
    .getComponent(player, ReferenceFrameComponent)
    .position.clone();
  const getAction = engine.input.getAction.bind(engine.input);
  let forward = true;
  let sprint = true;
  let crouch = false;
  let jump = false;
  engine.input.getAction = (name) => {
    if (
      (name === 'forward' && forward) ||
      (name === 'sprint' && sprint) ||
      (name === 'crouch' && crouch)
    ) {
      return { value: 1, held: true, pressed: false, released: false };
    }
    if (name === 'jump' && jump) {
      jump = false;
      return { value: 1, held: true, pressed: true, released: false };
    }
    return getAction(name);
  };
  let maximumSprintSpeed = 0;
  const speedMonitor = setInterval(() => {
    maximumSprintSpeed = Math.max(
      maximumSprintSpeed,
      surfaceSession.character.speed,
    );
  }, 30);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  clearInterval(speedMonitor);
  forward = false;
  sprint = false;
  const finish = engine.world
    .getComponent(player, ReferenceFrameComponent)
    .position.clone();
  const surfaceMovementMetres = finish.distanceTo(start);
  const surfaceGrounded = surfaceSession.character.grounded;
  const surfacePixels = renderPixels();
  let surfacePixelDifferences = 0;
  for (let index = 0; index < cullingOff.length; index += 1) {
    if (surfacePixels[index] !== cullingOff[index])
      surfacePixelDifferences += 1;
  }
  crouch = true;
  await new Promise((resolve) => setTimeout(resolve, 350));
  const surfaceCrouched = surfaceSession.character.crouched;
  crouch = false;
  await new Promise((resolve) => setTimeout(resolve, 500));
  const jumpStart = engine.world
    .getComponent(player, ReferenceFrameComponent)
    .position.length();
  jump = true;
  await new Promise((resolve) => setTimeout(resolve, 300));
  const surfaceJumpMetres =
    engine.world
      .getComponent(player, ReferenceFrameComponent)
      .position.length() - jumpStart;
  demo.returnToOrbit();
  const surfaceExitClean =
    engine.world.entities.has(player) &&
    surfaceSession.physics.physics === null &&
    !engine.world.getComponent(player, ReferenceFrameComponent);
  engine.input.getAction = getAction;
  await demo.spawnOnSurface();
  const repeatedSurfaceEntry =
    demo.surfaceSession.active && demo.surfaceSession.player === player;
  demo.returnToOrbit();
  const previousManager = demo.collisionDebug.manager;
  demo.selectBody(elements.bodySelect.value);
  const colliderSwitchClean =
    previousManager.active.size === 0 &&
    demo.collisionDebug.manager === null &&
    diagnosticPhysics.colliders.size === 0;
  demo.disableCollisionDebug();
  const result = {
    orbit,
    near,
    orbitOcclusion,
    nearOcclusion,
    cullingPixelDifferences,
    obliqueUncoveredPixels,
    uncoveredPixels,
    nearUncoveredPixels,
    colliderCount,
    colliderProbe,
    colliderError,
    colliderPixelDifferences,
    collisionWorldDisposed: diagnosticWorld.isDisposed,
    collisionPhysicsDisposed: diagnosticPhysics.physics === null,
    colliderSwitchClean,
    surfaceMovementMetres,
    surfaceGrounded,
    surfacePixelDifferences,
    surfaceExitClean,
    repeatedSurfaceEntry,
    maximumSprintSpeed,
    surfaceCrouched,
    surfaceJumpMetres,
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
  settleNearest,
  checkOcclusion,
  renderPixels,
  runPerformanceBenchmark: ({
    continuousApproachOnly = false,
    approachProfile = null,
  } = {}) =>
    runPlanetaryPerformanceBenchmark({
      engine,
      demo,
      settle,
      settleNearest,
      continuousApproachOnly,
      approachProfile,
    }),
};
