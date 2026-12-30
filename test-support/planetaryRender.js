import * as THREE from 'three';
import { Engine } from '../src/engine/core/engine.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { ReferenceFrameComponent } from '../src/engine/coordinates/referenceFrameSystem.js';
import { runPlanetaryPerformanceBenchmark } from './planetaryPerformance.js';
import { samplePlanetarySurface } from '../src/game/planets/planetaryTerrain.js';
import { atmosphericDensityAtAltitude } from '../src/game/planets/planetaryAtmosphere.js';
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

function renderPixels(size = 256, prepare = null) {
  demo.update(0);
  prepare?.();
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
  const atmosphereVisible = demo.atmosphereRenderer?.mesh.visible;
  if (demo.atmosphereRenderer) demo.atmosphereRenderer.mesh.visible = false;
  let unobstructed;
  let visible;
  try {
    visible = renderPixels();
    demo.terrainGroup.visible = false;
    unobstructed = renderPixels();
  } finally {
    demo.terrainGroup.visible = true;
    if (demo.atmosphereRenderer) {
      demo.atmosphereRenderer.mesh.visible = atmosphereVisible;
    }
  }
  return {
    visibleStars: countMagenta(visible),
    centralStars: countMagenta(visible, true),
    unobstructedStars: countMagenta(unobstructed),
    centralUnobstructedStars: countMagenta(unobstructed, true),
  };
}

/** Compares the ground just inside and just outside the atmosphere's top. */
function checkAtmosphereBoundary() {
  const savedSun = demo.stellarDirection.clone();
  const nadir = engine.camera.position.clone().normalize();
  const outerMetres =
    demo.atmosphereRenderer.uniforms.outerRadius.value *
    demo.descriptor.radiusMetres;
  const renderNadir = (radius) =>
    renderPixels(256, () => {
      engine.camera.position.copy(nadir).multiplyScalar(radius);
      engine.camera.up.set(0, 1, 0);
      if (Math.abs(nadir.y) > 0.9) engine.camera.up.set(1, 0, 0);
      engine.camera.lookAt(0, 0, 0);
      engine.camera.updateMatrixWorld();
      demo.atmosphereRenderer.update(engine.camera, demo.stellarDirection);
    });
  const meanDifference = (first, second) => {
    let total = 0;
    for (let index = 0; index < first.length; index += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        total += Math.abs(first[index + channel] - second[index + channel]);
      }
    }
    return total / ((first.length / 4) * 3);
  };
  const measure = (sun) => {
    demo.stellarDirection.copy(sun);
    demo.atmosphereLightElapsed = 0;
    return meanDifference(
      renderNadir(outerMetres * 1.0005),
      renderNadir(outerMetres * 0.9995),
    );
  };
  const day = measure(nadir);
  const night = measure(nadir.clone().negate());
  demo.stellarDirection.copy(nadir);
  const hazed = renderNadir(outerMetres * 0.9995);
  const haze = demo.atmosphereUniforms.hazeMultiplier.value;
  demo.atmosphereUniforms.hazeMultiplier.value = 0;
  const clear = renderNadir(outerMetres * 0.9995);
  demo.atmosphereUniforms.hazeMultiplier.value = haze;
  demo.stellarDirection.copy(savedSun);
  return { day, night, haze: meanDifference(hazed, clear) };
}

export async function runRenderingRegression() {
  elements.oblique.checked = false;
  await settle(100_000);
  const atmosphereBoundary = checkAtmosphereBoundary();
  // Disables both the sky shell and terrain haze.
  const setScattering = (enabled) => {
    demo.atmosphereUniforms.scatteringEnabled.value = enabled ? 1 : 0;
  };
  demo.stellarDirection.copy(engine.camera.position).normalize();
  demo.atmosphereLightElapsed = 0;
  const outsideAtmosphere = renderPixels();
  setScattering(false);
  const outsideWithoutAtmosphere = renderPixels();
  setScattering(true);
  let outsideAtmosphereDifferences = 0;
  for (let index = 0; index < outsideAtmosphere.length; index += 4) {
    if (
      Math.abs(outsideAtmosphere[index] - outsideWithoutAtmosphere[index]) +
        Math.abs(
          outsideAtmosphere[index + 1] - outsideWithoutAtmosphere[index + 1],
        ) +
        Math.abs(
          outsideAtmosphere[index + 2] - outsideWithoutAtmosphere[index + 2],
        ) >
      3
    ) {
      outsideAtmosphereDifferences += 1;
    }
  }
  elements.oblique.checked = true;
  await settle(10_000);
  const cameraRadialUpDot = engine.camera.up
    .clone()
    .dot(engine.camera.position.clone().normalize());
  demo.updateStats();
  const expectedAtmosphereDensity = atmosphericDensityAtAltitude(
    demo.selectedBody.atmosphere,
    engine.camera.position.length() - demo.descriptor.radiusMetres,
  ).toExponential(2);
  const atmosphereDensityMatchesReference = elements.stats.textContent.includes(
    `DENSITY ${expectedAtmosphereDensity} kg/m^3`,
  );
  const savedSun = demo.stellarDirection.clone();
  const sunward = engine.camera.position.clone().normalize();
  demo.stellarDirection.copy(sunward);
  demo.atmosphereLightElapsed = 0;
  const atmosphereDay = renderPixels();
  demo.stellarDirection.copy(sunward).negate();
  const atmosphereNight = renderPixels();
  setScattering(false);
  const atmosphereDisabled = renderPixels();
  setScattering(true);
  const previousBackground = engine.scene.background;
  engine.scene.background = new THREE.Color(0xffffff);
  const nightWithAtmosphere = renderPixels();
  setScattering(false);
  const nightWithoutAtmosphere = renderPixels();
  setScattering(true);
  engine.scene.background = previousBackground;
  demo.stellarDirection.copy(savedSun);
  let atmospherePixelDifferences = 0;
  let atmosphereDayNightDifferences = 0;
  let atmosphereExtinctionPixels = 0;
  for (let index = 0; index < atmosphereDay.length; index += 4) {
    if (
      Math.abs(atmosphereDay[index] - atmosphereDisabled[index]) +
        Math.abs(atmosphereDay[index + 1] - atmosphereDisabled[index + 1]) +
        Math.abs(atmosphereDay[index + 2] - atmosphereDisabled[index + 2]) >
      3
    ) {
      atmospherePixelDifferences += 1;
    }
    if (
      Math.abs(atmosphereDay[index] - atmosphereNight[index]) +
        Math.abs(atmosphereDay[index + 1] - atmosphereNight[index + 1]) +
        Math.abs(atmosphereDay[index + 2] - atmosphereNight[index + 2]) >
      3
    ) {
      atmosphereDayNightDifferences += 1;
    }
    if (
      nightWithoutAtmosphere[index] -
        nightWithAtmosphere[index] +
        nightWithoutAtmosphere[index + 1] -
        nightWithAtmosphere[index + 1] +
        nightWithoutAtmosphere[index + 2] -
        nightWithAtmosphere[index + 2] >
      3
    ) {
      atmosphereExtinctionPixels += 1;
    }
  }
  const savedTimeOfDay = demo.atmosphereTimeOfDayHours;
  const rotationPeriodHours = Math.max(
    0.5,
    demo.selectedBody.rotationPeriodHours ?? 24,
  );
  const dayCycleMeans = [];
  for (let index = 0; index <= 24; index += 1) {
    demo.atmosphereTimeOfDayHours = (rotationPeriodHours * index) / 24;
    demo.updateStellarIllumination();
    const pixels = renderPixels();
    let total = 0;
    let channels = 0;
    for (let pixel = 0; pixel < pixels.length; pixel += 4) {
      total += pixels[pixel] + pixels[pixel + 1] + pixels[pixel + 2];
      channels += 3;
    }
    dayCycleMeans.push(total / channels);
  }
  const dayCycleMaximumStep = Math.max(
    ...dayCycleMeans
      .slice(1)
      .map((value, index) => Math.abs(value - dayCycleMeans[index])),
  );
  const dayCycleEndpointDifference = Math.abs(
    dayCycleMeans[0] - dayCycleMeans.at(-1),
  );
  demo.atmosphereTimeOfDayHours = savedTimeOfDay;
  demo.updateStellarIllumination();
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
  const previousAtmosphere = demo.atmosphereRenderer;
  let atmosphereDisposed = false;
  previousAtmosphere.geometry.addEventListener('dispose', () => {
    atmosphereDisposed = true;
  });
  const airless = [...demo.bodyById.values()].find(
    (body) => !body.atmosphere.present,
  );
  demo.selectBody(airless.id);
  const airlessSwitchClean = !demo.atmosphereRenderer && atmosphereDisposed;
  demo.selectBody(previousAtmosphereProfileId());
  const atmosphereRecreated = Boolean(demo.atmosphereRenderer);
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
    atmospherePixelDifferences,
    atmosphereDayNightDifferences,
    outsideAtmosphereDifferences,
    atmosphereBoundary,
    atmosphereExtinctionPixels,
    atmosphereDensityMatchesReference,
    cameraRadialUpDot,
    dayCycleMaximumStep,
    dayCycleEndpointDifference,
    airlessSwitchClean,
    atmosphereRecreated,
  };
  demo.dispose();
  engine.dispose();
  result.resourcesAfterDisposal = engine.resourceManager.getStats().resources;
  return result;
}

function previousAtmosphereProfileId() {
  return [...demo.bodyById.values()].find((body) => body.atmosphere.present).id;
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
