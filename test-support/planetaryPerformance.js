import { ReferenceFrameComponent } from '../src/engine/coordinates/referenceFrameSystem.js';
import { samplePlanetarySurface } from '../src/game/planets/planetaryTerrain.js';

function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)
  ];
}

function summarizeSamples(samples) {
  return {
    count: samples.length,
    averageMs: samples.length
      ? samples.reduce((sum, value) => sum + value, 0) / samples.length
      : 0,
    medianMs: percentile(samples, 0.5),
    p95Ms: percentile(samples, 0.95),
    p99Ms: percentile(samples, 0.99),
    maximumMs: Math.max(0, ...samples),
  };
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function sampleCounters(engine, demo, timers) {
  const chunkStats = demo.chunkManager?.getStats();
  const diagnostics = demo.getDiagnostics();
  const memory = performance.memory;
  const surface = demo.surfaceSession;
  const playerTransform = surface?.active
    ? engine.world.getComponent(demo.player, ReferenceFrameComponent)
    : null;
  return {
    activeTerrainChunks: chunkStats?.activeChunks ?? 0,
    residentTerrainChunks: chunkStats?.totalChunks ?? 0,
    activeTerrainColliders: surface?.manager?.active.size ?? 0,
    surfaceGrounded: surface?.character?.grounded ?? null,
    surfaceCollisionCoverage: playerTransform
      ? surface.manager.covers(playerTransform.position)
      : null,
    workerCount: engine.workerPool.getStats().workerCount,
    activeWorkers: engine.workerPool.getStats().activeWorkers,
    workerQueue: engine.workerPool.getStats().queuedTasks,
    drawCalls: engine.renderer.renderer.info.render.calls,
    triangles: engine.renderer.renderer.info.render.triangles,
    residentBytes: chunkStats?.residentMemoryBytes ?? 0,
    gpuBufferBytesEstimate: diagnostics.gpuBufferBytes,
    cpuMeshBytesEstimate: diagnostics.cpuMeshBytes,
    heapUsedBytes: memory?.usedJSHeapSize ?? null,
    gcEvents: timers.gcEvents,
    gcDurationMs: timers.gcDurationMs,
  };
}

export async function runPlanetaryPerformanceBenchmark({
  engine,
  demo,
  settle,
  settleNearest = settle,
  continuousApproachOnly = false,
  approachProfile = null,
}) {
  const timers = {
    update: [],
    selection: [],
    selectionApplication: [],
    intermediateScheduling: [],
    chunkProcessing: [],
    terrainPublication: [],
    regionalCoverPlanning: [],
    visibility: [],
    diagnostics: [],
    meshBuild: [],
    chunkDisposal: [],
    workerResultProcessing: [],
    physics: [],
    collisionCoverage: [],
    renderCpu: [],
    uploadCpu: [],
    gpuQueries: [],
    gcEvents: 0,
    gcDurationMs: 0,
  };
  const restore = [];
  let gcObserverSupported = false;
  let gpuExtension = null;
  let gpuContext = null;
  const pendingGpuQueries = [];
  const slowOperations = [];
  const longFrames = [];
  const renderer = engine.renderer.renderer;
  const gl = renderer.getContext();
  const telemetryLimitations = [];

  if (typeof PerformanceObserver === 'function') {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          timers.gcEvents += 1;
          timers.gcDurationMs += entry.duration;
        }
      });
      observer.observe({ entryTypes: ['gc'] });
      gcObserverSupported = true;
      restore.push(() => observer.disconnect());
    } catch (error) {
      telemetryLimitations.push(`GC observer unavailable: ${error.message}`);
    }
  } else {
    telemetryLimitations.push(
      'GC observer unavailable in this Chromium build.',
    );
  }

  if (typeof gl.createQuery === 'function') {
    gpuExtension = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    gpuContext = gl;
  }

  const wrap = (object, property, operation, timingSamples) => {
    const original = object[property];
    object[property] = function (...args) {
      const started = performance.now();
      try {
        return operation
          ? operation.call(this, original, args)
          : original.apply(this, args);
      } finally {
        const duration = performance.now() - started;
        timingSamples.push(duration);
        if (duration >= 2) {
          slowOperations.push({
            operation: `${object.constructor?.name ?? 'object'}.${property}`,
            started,
            duration,
          });
        }
      }
    };
    restore.push(() => {
      object[property] = original;
    });
  };

  wrap(
    demo,
    'update',
    (original, args) => original.apply(demo, args),
    timers.update,
  );
  wrap(
    demo,
    'updateSelection',
    (original, args) => original.apply(demo, args),
    timers.selection,
  );
  for (const [method, samples] of [
    ['applySelection', timers.selectionApplication],
    ['scheduleIntermediateTerrain', timers.intermediateScheduling],
    ['publishReadyTarget', timers.terrainPublication],
    ['advanceRegionalPlanning', timers.regionalCoverPlanning],
    ['applyVisibility', timers.visibility],
    ['updateStats', timers.diagnostics],
  ]) {
    wrap(demo, method, (original, args) => original.apply(demo, args), samples);
  }
  wrap(
    demo.chunkManager,
    'processFrame',
    (original, args) => original.apply(demo.chunkManager, args),
    timers.chunkProcessing,
  );
  wrap(
    demo,
    'buildChunk',
    (original, args) => original.apply(demo, args),
    timers.meshBuild,
  );
  wrap(
    demo,
    'disposeChunk',
    (original, args) => original.apply(demo, args),
    timers.chunkDisposal,
  );
  wrap(
    demo.chunkManager,
    'generationCompleted',
    (original, args) => original.apply(demo.chunkManager, args),
    timers.workerResultProcessing,
  );
  wrap(
    renderer,
    'render',
    (original, args) => {
      let query = null;
      if (gpuExtension && gpuContext) {
        query = gpuContext.createQuery();
        gpuContext.beginQuery(gpuExtension.TIME_ELAPSED_EXT, query);
      }
      try {
        return original.apply(renderer, args);
      } finally {
        if (query) {
          gpuContext.endQuery(gpuExtension.TIME_ELAPSED_EXT);
          pendingGpuQueries.push(query);
        }
      }
    },
    timers.renderCpu,
  );
  if (typeof gl.bufferData === 'function') {
    wrap(
      gl,
      'bufferData',
      (original, args) => original.apply(gl, args),
      timers.uploadCpu,
    );
  }

  const wrapPhysics = (system) => {
    if (
      system?.constructor?.name !== 'PhysicsSystem' ||
      typeof system?.fixedUpdate !== 'function' ||
      system.__terrainProfileWrapped
    ) {
      return;
    }
    Object.defineProperty(system, '__terrainProfileWrapped', {
      value: true,
      configurable: true,
    });
    wrap(
      system,
      'fixedUpdate',
      (original, args) => original.apply(system, args),
      timers.physics,
    );
  };
  for (const system of engine.world.systems) wrapPhysics(system);
  const addSystem = engine.world.addSystem;
  engine.world.addSystem = function (system) {
    const added = addSystem.call(this, system);
    wrapPhysics(added);
    return added;
  };
  restore.push(() => {
    engine.world.addSystem = addSystem;
  });

  const rafSamples = [];
  let previousFrame = null;
  let recording = true;
  const collectFrames = (timestamp) => {
    if (!recording) return;
    if (previousFrame !== null) {
      const duration = timestamp - previousFrame;
      rafSamples.push(duration);
      if (duration > 33) {
        longFrames.push({
          timestamp,
          durationMs: duration,
          overlappingOperations: slowOperations.filter(
            (operation) =>
              operation.started <= timestamp &&
              operation.started + operation.duration >= previousFrame,
          ),
        });
      }
    }
    previousFrame = timestamp;
    if (gpuExtension && gpuContext) {
      for (let index = pendingGpuQueries.length - 1; index >= 0; index -= 1) {
        const query = pendingGpuQueries[index];
        if (
          gpuContext.getQueryParameter(query, gpuContext.QUERY_RESULT_AVAILABLE)
        ) {
          if (!gpuContext.getParameter(gpuExtension.GPU_DISJOINT_EXT)) {
            timers.gpuQueries.push(
              gpuContext.getQueryParameter(query, gpuContext.QUERY_RESULT) /
                1_000_000,
            );
          }
          gpuContext.deleteQuery(query);
          pendingGpuQueries.splice(index, 1);
        }
      }
    }
    requestAnimationFrame(collectFrames);
  };
  requestAnimationFrame(collectFrames);

  const capture = async (name, durationMs, step = null) => {
    const start = performance.now();
    const startFrame = rafSamples.length;
    const startLongFrame = longFrames.length;
    const heapSamples = [];
    const starts = Object.fromEntries(
      Object.entries(timers).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.length : value,
      ]),
    );
    const generationStart = demo.chunkManager?.completedGenerationTasks ?? 0;
    const terrainMemoryStart = demo.chunkManager?.residentMemoryBytes ?? 0;
    const surfaceSafety = {
      samples: 0,
      unsupportedFrames: 0,
      uncoveredFrames: 0,
      terrainTileTransitions: 0,
    };
    let previousTerrainTile = null;
    const terrainProgress = [];
    let nextTerrainSample = 0;
    let peakTerrainMemoryBytes = terrainMemoryStart;
    const startPosition = demo.surfaceSession?.active
      ? engine.world
          .getComponent(demo.player, ReferenceFrameComponent)
          .position.clone()
      : null;
    if (step) step(0, durationMs);
    while (performance.now() - start < durationMs) {
      await nextFrame();
      const elapsed = performance.now() - start;
      if (performance.memory)
        heapSamples.push(performance.memory.usedJSHeapSize);
      peakTerrainMemoryBytes = Math.max(
        peakTerrainMemoryBytes,
        demo.chunkManager?.residentMemoryBytes ?? 0,
      );
      if (demo.surfaceSession?.active) {
        const frame = engine.world.getComponent(
          demo.player,
          ReferenceFrameComponent,
        );
        surfaceSafety.samples += 1;
        if (!demo.surfaceSession.character.grounded)
          surfaceSafety.unsupportedFrames += 1;
        if (!demo.surfaceSession.manager.covers(frame.position))
          surfaceSafety.uncoveredFrames += 1;
        const { face, u, v } = samplePlanetarySurface(
          demo.descriptor,
          frame.position.toArray(),
        ).surfaceCoordinates;
        const tile = demo.currentVisibleLeaves.find((node) => {
          if (node.face !== face) return false;
          const count = 2 ** node.level;
          return (
            node.x === Math.min(count - 1, Math.floor(((u + 1) * count) / 2)) &&
            node.y === Math.min(count - 1, Math.floor(((v + 1) * count) / 2))
          );
        });
        if (
          tile &&
          previousTerrainTile !== null &&
          tile.id !== previousTerrainTile
        ) {
          surfaceSafety.terrainTileTransitions += 1;
        }
        if (tile) previousTerrainTile = tile.id;
      }
      if (step) step(Math.min(1, elapsed / durationMs), durationMs);
      if (name.startsWith('orbital-approach') && elapsed >= nextTerrainSample) {
        const diagnostics = demo.getDiagnostics();
        const surface = samplePlanetarySurface(
          demo.descriptor,
          engine.camera.position.toArray(),
        );
        const observerTile = demo.currentVisibleLeaves.find((node) => {
          if (node.face !== surface.surfaceCoordinates.face) return false;
          const count = 2 ** node.level;
          return (
            node.x ===
              Math.min(
                count - 1,
                Math.floor(((surface.surfaceCoordinates.u + 1) * count) / 2),
              ) &&
            node.y ===
              Math.min(
                count - 1,
                Math.floor(((surface.surfaceCoordinates.v + 1) * count) / 2),
              ) &&
            demo.meshes.get(node.id)?.mesh.visible
          );
        });
        const activeChunk = observerTile
          ? demo.chunkManager.get(observerTile.id)
          : null;
        terrainProgress.push({
          elapsedMs: elapsed,
          altitudeMetres: diagnostics.altitudeMetres,
          requestedLod: diagnostics.requestedDepth,
          activeLod: observerTile?.level ?? null,
          actualVertexSpacingMetres:
            activeChunk?.value?.maximumVertexSpacingMetres ?? null,
          visibleTerrainChunks: [...demo.currentVisibleIds].filter(
            (id) => demo.meshes.get(id)?.mesh.visible,
          ).length,
          renderedTriangles: [...demo.currentVisibleIds].reduce(
            (sum, id) =>
              sum +
              (demo.meshes.get(id)?.mesh.visible
                ? (demo.meshes.get(id)?.triangles ?? 0)
                : 0),
            0,
          ),
          pendingTasks: diagnostics.pendingRefinementTasks,
          completedWorkerTasks: diagnostics.completedWorkerTasks,
          cancelledWorkerTasks: diagnostics.cancelledWorkerTasks,
          cachedCompletedChunks: diagnostics.cachedCompletedChunks,
          publishedTerrainChunks: diagnostics.publishedTerrainChunks,
          publicationDependencies: diagnostics.publicationDependencies,
          oldestPendingTaskAgeMs: diagnostics.oldestPendingTaskAgeMs,
        });
        nextTerrainSample = elapsed + 250;
      }
    }
    if (name.startsWith('orbital-approach')) {
      const diagnostics = demo.getDiagnostics();
      const surface = samplePlanetarySurface(
        demo.descriptor,
        engine.camera.position.toArray(),
      );
      const observerTile = demo.currentVisibleLeaves.find((node) => {
        if (node.face !== surface.surfaceCoordinates.face) return false;
        const count = 2 ** node.level;
        return (
          node.x ===
            Math.min(
              count - 1,
              Math.floor(((surface.surfaceCoordinates.u + 1) * count) / 2),
            ) &&
          node.y ===
            Math.min(
              count - 1,
              Math.floor(((surface.surfaceCoordinates.v + 1) * count) / 2),
            ) &&
          demo.meshes.get(node.id)?.mesh.visible
        );
      });
      const activeChunk = observerTile
        ? demo.chunkManager.get(observerTile.id)
        : null;
      terrainProgress.push({
        elapsedMs: performance.now() - start,
        altitudeMetres: diagnostics.altitudeMetres,
        requestedLod: diagnostics.requestedDepth,
        activeLod: observerTile?.level ?? null,
        actualVertexSpacingMetres:
          activeChunk?.value?.maximumVertexSpacingMetres ?? null,
        visibleTerrainChunks: [...demo.currentVisibleIds].filter(
          (id) => demo.meshes.get(id)?.mesh.visible,
        ).length,
        renderedTriangles: [...demo.currentVisibleIds].reduce(
          (sum, id) =>
            sum +
            (demo.meshes.get(id)?.mesh.visible
              ? (demo.meshes.get(id)?.triangles ?? 0)
              : 0),
          0,
        ),
        pendingTasks: diagnostics.pendingRefinementTasks,
        completedWorkerTasks: diagnostics.completedWorkerTasks,
        cancelledWorkerTasks: diagnostics.cancelledWorkerTasks,
        cachedCompletedChunks: diagnostics.cachedCompletedChunks,
        publishedTerrainChunks: diagnostics.publishedTerrainChunks,
        publicationDependencies: diagnostics.publicationDependencies,
        oldestPendingTaskAgeMs: diagnostics.oldestPendingTaskAgeMs,
      });
    }
    const frameTimes = rafSamples.slice(startFrame);
    const stats = sampleCounters(engine, demo, timers);
    return {
      name,
      durationMs: performance.now() - start,
      fps: frameTimes.length
        ? (frameTimes.length * 1000) /
          frameTimes.reduce((sum, value) => sum + value, 0)
        : 0,
      frameTime: {
        ...summarizeSamples(frameTimes),
        over33Ms: frameTimes.filter((duration) => duration > 33).length,
        over50Ms: frameTimes.filter((duration) => duration > 50).length,
      },
      longFrames: longFrames.slice(startLongFrame),
      cpuUpdate: summarizeSamples(timers.update.slice(starts.update)),
      quadtreeScheduling: summarizeSamples(
        timers.selection.slice(starts.selection),
      ),
      selectionApplication: summarizeSamples(
        timers.selectionApplication.slice(starts.selectionApplication),
      ),
      intermediateScheduling: summarizeSamples(
        timers.intermediateScheduling.slice(starts.intermediateScheduling),
      ),
      chunkProcessing: summarizeSamples(
        timers.chunkProcessing.slice(starts.chunkProcessing),
      ),
      terrainPublication: summarizeSamples(
        timers.terrainPublication.slice(starts.terrainPublication),
      ),
      regionalCoverPlanning: summarizeSamples(
        timers.regionalCoverPlanning.slice(starts.regionalCoverPlanning),
      ),
      visibility: summarizeSamples(timers.visibility.slice(starts.visibility)),
      diagnostics: summarizeSamples(
        timers.diagnostics.slice(starts.diagnostics),
      ),
      mainThreadMeshCreation: summarizeSamples(
        timers.meshBuild.slice(starts.meshBuild),
      ),
      chunkDisposal: summarizeSamples(
        timers.chunkDisposal.slice(starts.chunkDisposal),
      ),
      workerResultProcessing: summarizeSamples(
        timers.workerResultProcessing.slice(starts.workerResultProcessing),
      ),
      physics: summarizeSamples(timers.physics.slice(starts.physics)),
      collisionCoverage: summarizeSamples(
        timers.collisionCoverage.slice(starts.collisionCoverage),
      ),
      terrainGeneration: {
        completed:
          (demo.chunkManager?.completedGenerationTasks ?? 0) - generationStart,
        tasksPerSecond:
          (((demo.chunkManager?.completedGenerationTasks ?? 0) -
            generationStart) *
            1000) /
          Math.max(1, performance.now() - start),
        recentAverageMs: demo.chunkManager?.getStats().averageGenerationMs ?? 0,
      },
      renderCpu: summarizeSamples(timers.renderCpu.slice(starts.renderCpu)),
      gpuUploadSubmissionCpu: summarizeSamples(
        timers.uploadCpu.slice(starts.uploadCpu),
      ),
      gpuFrameTime: gpuExtension
        ? summarizeSamples(timers.gpuQueries.slice(starts.gpuQueries))
        : null,
      heapUsedBytes: heapSamples.length
        ? {
            minimum: Math.min(...heapSamples),
            maximum: Math.max(...heapSamples),
            last: heapSamples.at(-1),
          }
        : null,
      counters: stats,
      movementDistanceMetres:
        startPosition && demo.surfaceSession?.active
          ? engine.world
              .getComponent(demo.player, ReferenceFrameComponent)
              .position.distanceTo(startPosition)
          : null,
      surfaceSafety,
      terrainMemoryBytes: {
        start: terrainMemoryStart,
        peak: peakTerrainMemoryBytes,
        end: demo.chunkManager?.residentMemoryBytes ?? 0,
      },
      ...(terrainProgress.length ? { terrainProgress } : {}),
    };
  };

  const results = [];
  const setBenchmarkAltitude = (altitude) => {
    const direction = [
      Math.sin(demo.yaw) * Math.cos(demo.pitch),
      Math.sin(demo.pitch),
      Math.cos(demo.yaw) * Math.cos(demo.pitch),
    ];
    const surfaceRadius =
      demo.descriptor.radiusMetres + demo.heightSampler(direction);
    demo.distance = surfaceRadius + altitude;
    demo.updateCamera(0);
  };
  const runApproach = async (name, durationMs) => {
    await settleNearest(10_000_000);
    const approach = await capture(name, durationMs, (progress) => {
      setBenchmarkAltitude(10_000_000 * (1 - progress) + 2 * progress);
    });
    const firstLod = approach.terrainProgress.find(
      (sample) => sample.activeLod !== null,
    )?.activeLod;
    approach.progressedWhileMoving = approach.terrainProgress.some(
      (sample) => sample.activeLod !== null && sample.activeLod > firstLod,
    );
    if (continuousApproachOnly) {
      approach.settleAfterMovement = { deferred: true };
    } else {
      const settleStarted = performance.now();
      const settledApproach = await settleNearest(2, 180_000);
      approach.settleAfterMovement = {
        durationMs: performance.now() - settleStarted,
        activeLod: settledApproach.nearestDepth,
        pendingTasks: settledApproach.pendingRefinementTasks,
      };
    }
    return approach;
  };
  const approachProfiles = [
    ['orbital-approach-slow', 12_000],
    ['orbital-approach', 5000],
    ['orbital-approach-rapid', 4000],
  ].filter(([name]) =>
    approachProfile === null
      ? name === 'orbital-approach'
      : approachProfile === name,
  );
  if (!approachProfiles.length) {
    throw new RangeError(
      `Unknown orbital approach profile: ${approachProfile}`,
    );
  }

  try {
    const approaches = [];
    for (const [name, durationMs] of approachProfiles) {
      approaches.push(await runApproach(name, durationMs));
    }
    results.push(...approaches);
    console.info(
      'Continuous orbital approach samples:',
      JSON.stringify(
        approaches.map((approach) => ({
          name: approach.name,
          durationMs: approach.durationMs,
          progressedWhileMoving: approach.progressedWhileMoving,
          samples: approach.terrainProgress.map((sample) => ({
            altitudeMetres: sample.altitudeMetres,
            requestedLod: sample.requestedLod,
            activeLod: sample.activeLod,
            actualVertexSpacingMetres: sample.actualVertexSpacingMetres,
            renderedTriangles: sample.renderedTriangles,
          })),
          settled: approach.settleAfterMovement,
        })),
      ),
    );
    if (approaches.some((approach) => !approach.progressedWhileMoving)) {
      throw new Error(
        `Rendered observer terrain LOD did not progress during every continuous orbital approach: ${JSON.stringify(
          approaches.map((approach) => ({
            name: approach.name,
            progressedWhileMoving: approach.progressedWhileMoving,
            samples: approach.terrainProgress.map((sample) => ({
              altitudeMetres: sample.altitudeMetres,
              requestedLod: sample.requestedLod,
              activeLod: sample.activeLod,
              actualVertexSpacingMetres: sample.actualVertexSpacingMetres,
              renderedTriangles: sample.renderedTriangles,
            })),
            settled: approach.settleAfterMovement,
          })),
        )}`,
      );
    }
    if (continuousApproachOnly) {
      const settleStarted = performance.now();
      const settledApproach = await settleNearest(2, 180_000);
      return {
        continuousApproaches: approaches,
        settleAfterMovement: {
          durationMs: performance.now() - settleStarted,
          activeLod: settledApproach.nearestDepth,
          requestedLod: settledApproach.requestedDepth,
          pendingTasks: settledApproach.pendingRefinementTasks,
        },
      };
    }

    await settleNearest(2);
    await demo.spawnOnSurface();
    wrap(
      demo.surfaceSession.manager,
      'update',
      (original, args) => original.apply(demo.surfaceSession.manager, args),
      timers.collisionCoverage,
    );
    results.push(await capture('stationary-surface-observation', 2500));

    const input = engine.input;
    const originalGetAction = input.getAction.bind(input);
    const startPosition = engine.world
      .getComponent(demo.player, ReferenceFrameComponent)
      .position.clone();
    let walking = false;
    let sprinting = false;
    input.getAction = (name) => {
      if (name === 'forward' && (walking || sprinting)) {
        return { value: 1, held: true, pressed: false, released: false };
      }
      if (name === 'sprint' && sprinting) {
        return { value: 1, held: true, pressed: false, released: false };
      }
      return originalGetAction(name);
    };
    results.push(
      await capture('walking', 3500, () => {
        walking = true;
      }),
    );
    walking = false;
    results.push(
      await capture('sprinting', 3500, () => {
        sprinting = true;
      }),
    );
    sprinting = false;
    const traversalDistanceMetres = engine.world
      .getComponent(demo.player, ReferenceFrameComponent)
      .position.distanceTo(startPosition);
    results.push(
      await capture('rapid-camera-rotation', 2500, (progress) => {
        engine.camera.rotateY(0.18 * Math.sin(progress * Math.PI * 24));
        engine.camera.updateMatrixWorld();
      }),
    );
    input.getAction = originalGetAction;
    demo.returnToOrbit();

    const lodAltitudes = [1000, 100, 10, 2, 100, 10, 2, 1000];
    let previousLodStep = -1;
    results.push(
      await capture('lod-transitions', 6000, (progress) => {
        const index = Math.min(
          lodAltitudes.length - 1,
          Math.floor(progress * lodAltitudes.length),
        );
        if (index !== previousLodStep) {
          previousLodStep = index;
          setBenchmarkAltitude(lodAltitudes[index]);
        }
      }),
    );

    setBenchmarkAltitude(2);
    await settleNearest(2);
    await demo.spawnOnSurface();
    walking = false;
    sprinting = false;
    input.getAction = (name) => {
      if (name === 'forward' && (walking || sprinting)) {
        return { value: 1, held: true, pressed: false, released: false };
      }
      if (name === 'sprint' && sprinting) {
        return { value: 1, held: true, pressed: false, released: false };
      }
      return originalGetAction(name);
    };
    walking = true;
    const extendedWalking = await capture('extended-walking', 30_000);
    if (
      extendedWalking.surfaceSafety.uncoveredFrames ||
      extendedWalking.surfaceSafety.unsupportedFrames
    ) {
      throw new Error('Extended walking lost terrain or collision support.');
    }
    results.push(extendedWalking);
    walking = false;
    sprinting = true;
    const extendedSprinting = await capture('extended-sprinting', 30_000);
    if (
      extendedSprinting.surfaceSafety.uncoveredFrames ||
      extendedSprinting.surfaceSafety.unsupportedFrames
    ) {
      throw new Error('Extended sprinting lost terrain or collision support.');
    }
    if (
      extendedWalking.surfaceSafety.terrainTileTransitions +
        extendedSprinting.surfaceSafety.terrainTileTransitions <
      2
    ) {
      throw new Error(
        `Extended traversal did not cross multiple terrain tiles: ${JSON.stringify(
          {
            walkingDistanceMetres: extendedWalking.movementDistanceMetres,
            walkingTileTransitions:
              extendedWalking.surfaceSafety.terrainTileTransitions,
            sprintingDistanceMetres: extendedSprinting.movementDistanceMetres,
            sprintingTileTransitions:
              extendedSprinting.surfaceSafety.terrainTileTransitions,
          },
        )}`,
      );
    }
    results.push(extendedSprinting);
    sprinting = false;
    input.getAction = originalGetAction;
    demo.returnToOrbit();

    for (let cycle = 1; cycle <= 2; cycle += 1) {
      setBenchmarkAltitude(10_000_000);
      await settleNearest(2);
      setBenchmarkAltitude(2);
      await settleNearest(2);
      await demo.spawnOnSurface();
      const spawnResult = await capture(`repeat-surface-spawn-${cycle}`, 1000);
      if (
        spawnResult.surfaceSafety.uncoveredFrames ||
        spawnResult.surfaceSafety.unsupportedFrames
      ) {
        throw new Error(`Repeated surface spawn ${cycle} lacked safe support.`);
      }
      results.push(spawnResult);
      demo.returnToOrbit();
    }

    const summary = {
      seed: demo.seed,
      planetId: demo.descriptor.planetId,
      planetName: demo.descriptor.planetName,
      radiusMetres: demo.descriptor.radiusMetres,
      renderer: renderer.capabilities.isWebGL2 ? 'WebGL2' : 'WebGL1',
      gpuTimerSupported: Boolean(gpuExtension),
      heapTelemetrySupported: Boolean(performance.memory),
      gcTelemetrySupported: gcObserverSupported,
      telemetryLimitations,
      scenarios: results,
      traversalDistanceMetres,
      totals: {
        generatedChunkAverageMs:
          demo.chunkManager?.getStats().averageGenerationMs ?? 0,
        measuredFrameTime: summarizeSamples(rafSamples),
        quadtreeScheduling: summarizeSamples(timers.selection),
        mainThreadMeshCreation: summarizeSamples(timers.meshBuild),
        physics: summarizeSamples(timers.physics),
        collisionCoverage: summarizeSamples(timers.collisionCoverage),
        renderCpu: summarizeSamples(timers.renderCpu),
        gpuUploadSubmissionCpu: summarizeSamples(timers.uploadCpu),
        gpuFrameTime: gpuExtension ? summarizeSamples(timers.gpuQueries) : null,
        gcEvents: timers.gcEvents,
        gcDurationMs: timers.gcDurationMs,
      },
    };
    const generatedChunkAverageMs =
      demo.chunkManager?.getStats().averageGenerationMs ?? 0;
    summary.totals.generatedChunkAverageMs = generatedChunkAverageMs;
    input.getAction = originalGetAction;
    demo.dispose();
    engine.dispose();
    return summary;
  } finally {
    recording = false;
    for (const cleanup of restore.reverse()) cleanup();
  }
}
