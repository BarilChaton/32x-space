function percentile(samples, value) {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((left, right) => left - right);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil(sorted.length * value) - 1)
  ];
}

function emptyIntervalTimings() {
  return {
    fixedSteps: 0,
    fixedWorldMs: 0,
    physicsSteps: 0,
    physicsMs: 0,
    terrainCollisionMs: 0,
    rockCollisionMs: 0,
    floraCollisionMs: 0,
    workerMessages: 0,
    workerMessageMs: 0,
    workerMessageMaxMs: 0,
  };
}

/** Toggleable live diagnostics for the planetary terrain demonstration. */
export class PlanetaryPerformanceOverlay {
  constructor({ engine, demo, toggle, panel, graph }) {
    this.engine = engine;
    this.demo = demo;
    this.toggle = toggle;
    this.panel = panel;
    this.graph = graph;
    this.context = graph?.getContext('2d') ?? null;
    this.frameTimes = new Float32Array(120);
    this.frameCount = 0;
    this.frameIndex = 0;
    this.gpuTimes = [];
    this.pendingGpuQueries = [];
    this.lastFrameAt = null;
    this.lastRenderCpuMs = 0;
    this.lastUpdateCpuMs = 0;
    this.lastRefreshAt = 0;
    this.gcEvents = 0;
    this.gcDurationMs = 0;
    this.recentLongTasks = [];
    this.recentGc = [];
    this.recentAnimationFrames = [];
    this.recentWork = [];
    this.intervalWork = {};
    this.workSources = new Set(
      typeof demo.buildChunk === 'function' ? ['terrainColour', 'terrainGeometry'] : [],
    );
    this.chunkTimingRestorers = [];
    this.timedChunkManager = null;
    this.slowFrames = [];
    this.slowFrameCount = 0;
    this.runtimeErrorCount = 0;
    this.lastRuntimeError = null;
    this.onRuntimeError = (event) => {
      this.runtimeErrorCount += 1;
      this.lastRuntimeError = String(
        event.message ??
          event.reason?.message ??
          event.reason ??
          'Unknown error',
      ).slice(0, 300);
    };
    this.eventTarget = typeof window === 'undefined' ? null : window;
    this.gpuExtension = null;
    this.gl = null;
    this.originalRender = null;
    this.intervalTimings = emptyIntervalTimings();
    this.timingRestorers = [];
    this.currentFrame = null;
    this.completedFrame = null;
    this.lastSampleFrame = null;
    this.enabled = Boolean(toggle?.checked);
    this.boundChange = () => this.setEnabled(Boolean(this.toggle.checked));
    this.toggle?.addEventListener('change', this.boundChange);
    this.setEnabled(this.enabled);
    this.observeGarbageCollection();
    this.observeLongTasks();
    this.observeAnimationFrames();
    this.installRendererTiming();
    this.installIntervalTiming();
    this.eventTarget?.addEventListener('error', this.onRuntimeError);
    this.eventTarget?.addEventListener(
      'unhandledrejection',
      this.onRuntimeError,
    );
  }

  observeGarbageCollection() {
    if (
      typeof PerformanceObserver !== 'function' ||
      !PerformanceObserver.supportedEntryTypes?.includes('gc')
    ) return;
    try {
      this.gcObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.gcEvents += 1;
          this.gcDurationMs += entry.duration;
          this.recordPerformanceEntry(this.recentGc, entry);
        }
      });
      this.gcObserver.observe({ entryTypes: ['gc'] });
    } catch (error) {
      this.gcError = error.message;
    }
  }

  observeLongTasks() {
    if (
      typeof PerformanceObserver !== 'function' ||
      !PerformanceObserver.supportedEntryTypes?.includes('longtask')
    ) return;
    try {
      this.longTaskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.recordPerformanceEntry(this.recentLongTasks, entry);
        }
      });
      this.longTaskObserver.observe({ entryTypes: ['longtask'] });
    } catch (error) {
      this.longTaskError = error.message;
    }
  }

  recordPerformanceEntry(entries, entry) {
    entries.push({
      startMs: Number(entry.startTime.toFixed(1)),
      durationMs: Number(entry.duration.toFixed(1)),
    });
    if (entries.length > 8) entries.shift();
  }

  observeAnimationFrames() {
    if (
      typeof PerformanceObserver !== 'function' ||
      !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')
    ) return;
    try {
      this.animationFrameObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.recentAnimationFrames.push({
            startMs: Number(entry.startTime.toFixed(1)),
            durationMs: Number(entry.duration.toFixed(1)),
            blockingMs: Number(entry.blockingDuration.toFixed(1)),
            scripts: Array.from(entry.scripts ?? []).slice(0, 8).map(
              (script) => ({
                startMs: Number(script.startTime.toFixed(1)),
                durationMs: Number(script.duration.toFixed(1)),
                invoker: String(script.invoker ?? '').slice(0, 300),
                sourceURL: String(script.sourceURL ?? '').slice(0, 500),
                sourceFunctionName: String(script.sourceFunctionName ?? '').slice(0, 300),
              }),
            ),
          });
          if (this.recentAnimationFrames.length > 8) {
            this.recentAnimationFrames.shift();
          }
        }
      });
      this.animationFrameObserver.observe({
        entryTypes: ['long-animation-frame'],
      });
    } catch (error) {
      this.animationFrameError = error.message;
    }
  }

  recordWork(name, startedAt, context = null) {
    const durationMs = performance.now() - startedAt;
    const summary = this.intervalWork[name] ??= {
      calls: 0,
      totalMs: 0,
      maxMs: 0,
      bytes: 0,
    };
    summary.calls += 1;
    summary.totalMs += durationMs;
    summary.maxMs = Math.max(summary.maxMs, durationMs);
    summary.bytes += context?.bytes ?? context?.allocatedBytes ?? 0;
    if (durationMs >= 4) {
      this.recentWork.push({
        name,
        startMs: Number(startedAt.toFixed(1)),
        durationMs: Number(durationMs.toFixed(1)),
        context,
      });
      if (this.recentWork.length > 8) this.recentWork.shift();
    }
  }

  measureWorkMethod(object, method, name, restorers = this.timingRestorers) {
    if (typeof object?.[method] !== 'function') return;
    this.workSources.add(name);
    const original = object[method];
    const wrapped = (...args) => {
      const started = performance.now();
      try {
        return original.apply(object, args);
      } finally {
        let context = null;
        if (method === 'generationCompleted') context = { chunkId: args[0]?.id };
        if (method === 'buildChunk') context = { chunkId: args[1]?.id };
        if (method === 'createTrimesh') {
          context = {
            entity: args[0],
            vertices: args[1]?.length / 3,
            triangles: args[2]?.length / 3,
          };
        }
        if (method === 'bufferData' || method === 'bufferSubData') {
          const data = args[method === 'bufferData' ? 1 : 2];
          context = {
            bytes: typeof data === 'number' ? data : (data?.byteLength ?? 0),
          };
        }
        this.recordWork(name, started, context);
        if (method === 'selectBody') this.installChunkTiming();
      }
    };
    object[method] = wrapped;
    restorers.push(() => {
      if (object[method] === wrapped) object[method] = original;
    });
  }

  installChunkTiming() {
    const manager = this.demo.chunkManager;
    if (manager === this.timedChunkManager) return;
    for (const restore of this.chunkTimingRestorers.reverse()) restore();
    this.chunkTimingRestorers.length = 0;
    this.timedChunkManager = manager;
    this.measureWorkMethod(
      manager,
      'generationCompleted',
      'terrainResultCallback',
      this.chunkTimingRestorers,
    );
    this.measureWorkMethod(
      manager,
      'processFrame',
      'terrainBuildBudget',
      this.chunkTimingRestorers,
    );
  }

  installRendererTiming() {
    const renderer = this.engine.renderer;
    this.originalRender = renderer.render;
    this.gl = renderer.renderer.getContext();
    if (typeof this.gl.createQuery === 'function') {
      this.gpuExtension = this.gl.getExtension(
        'EXT_disjoint_timer_query_webgl2',
      );
    }
    renderer.render = (scene) => {
      const started = performance.now();
      let query = null;
      if (
        this.enabled &&
        this.gpuExtension &&
        this.pendingGpuQueries.length < 8
      ) {
        query = this.gl.createQuery();
        this.gl.beginQuery(this.gpuExtension.TIME_ELAPSED_EXT, query);
      }
      try {
        return this.originalRender.call(renderer, scene);
      } finally {
        this.lastRenderCpuMs = performance.now() - started;
        if (query) {
          this.gl.endQuery(this.gpuExtension.TIME_ELAPSED_EXT);
          this.pendingGpuQueries.push(query);
        }
      }
    };
  }

  installIntervalTiming() {
    const engine = this.engine;
    if (typeof engine.frame === 'function') {
      const original = engine.frame;
      const wrapped = (timestamp) => {
        const frame = { startedAt: performance.now(), endedAt: null };
        this.currentFrame = frame;
        try {
          return original.call(engine, timestamp);
        } finally {
          frame.endedAt = performance.now();
          this.completedFrame = frame;
          this.currentFrame = null;
        }
      };
      engine.frame = wrapped;
      this.timingRestorers.push(() => {
        if (engine.frame === wrapped) engine.frame = original;
      });
    }

    const measure = (object, method, durationKey, countKey, maxKey) => {
      if (typeof object?.[method] !== 'function') return false;
      const original = object[method];
      const wrapped = (...args) => {
        const started = performance.now();
        try {
          return original.apply(object, args);
        } finally {
          const duration = performance.now() - started;
          this.intervalTimings[durationKey] += duration;
          if (countKey) this.intervalTimings[countKey] += 1;
          if (maxKey) {
            this.intervalTimings[maxKey] = Math.max(
              this.intervalTimings[maxKey],
              duration,
            );
          }
        }
      };
      object[method] = wrapped;
      this.timingRestorers.push(() => {
        if (object[method] === wrapped) object[method] = original;
      });
      return true;
    };
    this.timingAvailable = {};
    this.timingAvailable.fixedWorldMs = measure(
      engine.world, 'fixedUpdate', 'fixedWorldMs', 'fixedSteps',
    );
    this.timingAvailable.fixedSteps = this.timingAvailable.fixedWorldMs;
    const sources = this.demo.exploration?.getPerformanceTimingSources?.();
    this.timingAvailable.physicsMs = measure(
      sources?.physics, 'fixedUpdate', 'physicsMs', 'physicsSteps',
    );
    this.timingAvailable.physicsSteps = this.timingAvailable.physicsMs;
    this.timingAvailable.terrainCollisionMs = measure(
      sources?.collisionOwner, 'updateCollisionCover', 'terrainCollisionMs',
    );
    this.timingAvailable.rockCollisionMs = measure(
      sources?.collisionOwner, 'updateRockColliders', 'rockCollisionMs',
    );
    this.timingAvailable.floraCollisionMs = measure(
      sources?.collisionOwner, 'updateFloraColliders', 'floraCollisionMs',
    );
    this.timingAvailable.workerMessageMs = measure(
      engine.workerPool,
      'handleWorkerMessage',
      'workerMessageMs',
      'workerMessages',
      'workerMessageMaxMs',
    );
    this.timingAvailable.workerMessages = this.timingAvailable.workerMessageMs;
    this.timingAvailable.workerMessageMaxMs =
      this.timingAvailable.workerMessageMs;
    for (const [method, name] of [
      ['selectBody', 'terrainBodySetup'],
      ['updateSelection', 'terrainSelection'],
      ['scheduleIntermediateTerrain', 'terrainScheduling'],
      ['buildChunk', 'terrainBuild'],
      ['publishReadyTarget', 'terrainPublication'],
      ['applyVisibility', 'terrainVisibility'],
      ['disposeChunk', 'terrainDisposal'],
      ['updateRockStream', 'rockStreaming'],
    ]) this.measureWorkMethod(this.demo, method, name);
    for (const [method, name] of [
      ['syncColliderPoses', 'physicsPoseSync'],
      ['createTrimesh', 'physicsTrimeshCreation'],
      ['recoverFromStepError', 'physicsRecovery'],
    ]) this.measureWorkMethod(sources?.physics, method, name);
    this.measureWorkMethod(engine.workerPool, 'dispatch', 'workerDispatch');
    this.measureWorkMethod(this.gl, 'bufferData', 'uploadBufferData');
    this.measureWorkMethod(this.gl, 'bufferSubData', 'uploadBufferSubData');
    this.installChunkTiming();
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.panel) this.panel.hidden = !enabled;
    if (this.graph) this.graph.hidden = !enabled;
    if (this.toggle) this.toggle.setAttribute('aria-expanded', String(enabled));
    if (enabled) this.refresh(performance.now());
  }

  update(cpuUpdateMs) {
    const now = performance.now();
    if (this.lastFrameAt !== null) {
      const interval = now - this.lastFrameAt;
      this.frameTimes[this.frameIndex] = interval;
      this.frameIndex = (this.frameIndex + 1) % this.frameTimes.length;
      this.frameCount = Math.min(this.frameCount + 1, this.frameTimes.length);
      if (interval >= 250) {
        const previous = this.completedFrame;
        const current = this.currentFrame;
        const partition =
          previous &&
          current &&
          previous === this.lastSampleFrame &&
          previous.endedAt >= this.lastFrameAt &&
          current.startedAt >= previous.endedAt
            ? {
                previousFrameTailMs: previous.endedAt - this.lastFrameAt,
                betweenFrameCallbacksMs: current.startedAt - previous.endedAt,
                currentFrameBeforeSampleMs: now - current.startedAt,
              }
            : null;
        this.recordSlowFrame(now, interval, cpuUpdateMs, partition);
      }
    }
    this.lastFrameAt = now;
    this.lastSampleFrame = this.currentFrame;
    this.intervalTimings = emptyIntervalTimings();
    this.intervalWork = {};
    this.lastUpdateCpuMs = cpuUpdateMs;
    this.collectGpuQueries();
    if (this.enabled && now - this.lastRefreshAt >= 250) this.refresh(now);
  }

  recordSlowFrame(now, interval, cpuUpdateMs, partition) {
    const renderer = this.engine.renderer.renderer;
    const memory = performance.memory;
    const context = this.demo.exploration?.getPerformanceSnapshot?.() ?? null;
    let failedTerrainChunks = 0;
    for (const chunk of this.demo.chunkManager?.chunks.values() ?? []) {
      if (chunk.state === 'failed') failedTerrainChunks += 1;
    }
    this.slowFrameCount += 1;
    this.slowFrames.push({
      elapsedSeconds: Number((now / 1000).toFixed(1)),
      intervalMs: Number(interval.toFixed(1)),
      currentTerrainUpdateMs: Number(cpuUpdateMs.toFixed(1)),
      previousTerrainUpdateMs: Number(this.lastUpdateCpuMs.toFixed(1)),
      previousRenderCpuMs: Number(this.lastRenderCpuMs.toFixed(1)),
      intervalCpuMs: Object.fromEntries(
        Object.entries(this.intervalTimings).map(([key, value]) => [
          key,
          this.timingAvailable[key] ? Number(value.toFixed(1)) : null,
        ]),
      ),
      intervalPartitionMs: partition
        ? Object.fromEntries(
            Object.entries(partition).map(([key, value]) => [
              key,
              Number(value.toFixed(1)),
            ]),
          )
        : null,
      intervalWork: Object.fromEntries(
        [...this.workSources].map((name) => {
          const work = this.intervalWork[name];
          return [name, work ? {
            calls: work.calls,
            totalMs: Number(work.totalMs.toFixed(1)),
            maxMs: Number(work.maxMs.toFixed(1)),
            bytes: work.bytes,
          } : { calls: 0, totalMs: 0, maxMs: 0, bytes: 0 }];
        }),
      ),
      pendingTerrainBuilds: this.demo.chunkManager?.pendingBuilds?.length ?? null,
      recentGpuMs: this.enabled ? (this.gpuTimes.at(-1) ?? null) : null,
      gpuTimingEnabled: this.enabled,
      simulationPaused: this.engine.simulationPaused,
      visibility:
        typeof document === 'undefined' ? null : document.visibilityState,
      visibleTerrainChunks: this.demo.currentVisibleIds.size,
      failedTerrainChunks,
      floraRegions: this.demo.floraStream?.regions.size ?? 0,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      heapBytes: memory?.usedJSHeapSize ?? null,
      context,
    });
    if (this.slowFrames.length > 8) this.slowFrames.shift();
  }

  /** Returns a bounded, local report of severe frame intervals. */
  getSlowFrameReport() {
    return JSON.stringify(
      {
        thresholdMs: 250,
        total: this.slowFrameCount,
        runtimeErrorCount: this.runtimeErrorCount,
        lastRuntimeError: this.lastRuntimeError,
        longTaskObservation: this.longTaskObserver
          ? 'available'
          : (this.longTaskError ?? 'unavailable'),
        recentLongTasks: this.recentLongTasks,
        gcObservation: this.gcObserver
          ? 'available'
          : (this.gcError ?? 'unavailable'),
        recentGc: this.recentGc,
        animationFrameObservation: this.animationFrameObserver
          ? 'available'
          : (this.animationFrameError ?? 'unavailable'),
        recentAnimationFrames: this.recentAnimationFrames,
        recentWorkThresholdMs: 4,
        recentWork: this.recentWork,
        currentContext: this.demo.exploration?.getPerformanceSnapshot?.() ?? null,
        recent: this.slowFrames,
      },
      null,
      2,
    );
  }

  collectGpuQueries() {
    if (!this.gpuExtension || !this.pendingGpuQueries.length) return;
    for (
      let index = this.pendingGpuQueries.length - 1;
      index >= 0;
      index -= 1
    ) {
      const query = this.pendingGpuQueries[index];
      if (!this.gl.getQueryParameter(query, this.gl.QUERY_RESULT_AVAILABLE)) {
        continue;
      }
      if (!this.gl.getParameter(this.gpuExtension.GPU_DISJOINT_EXT)) {
        this.gpuTimes.push(
          this.gl.getQueryParameter(query, this.gl.QUERY_RESULT) / 1_000_000,
        );
        if (this.gpuTimes.length > 120) this.gpuTimes.shift();
      }
      this.gl.deleteQuery(query);
      this.pendingGpuQueries.splice(index, 1);
    }
  }

  refresh(now) {
    if (!this.panel) return;
    this.lastRefreshAt = now;
    const frameTimes = this.currentFrameTimes();
    const chunkStats = this.demo.chunkManager?.getStats();
    const diagnostics = this.demo.getDiagnostics();
    const renderer = this.engine.renderer.renderer;
    const memory = performance.memory;
    const gpu = this.gpuTimes.length
      ? `${percentile(this.gpuTimes, 0.5).toFixed(2)} ms`
      : this.gpuExtension
        ? 'warming'
        : 'N/A';
    const physicsMs = this.demo.surfaceSession?.physics.lastStepMs;
    const gcStatus = this.gcObserver
      ? `${this.gcEvents} / ${this.gcDurationMs.toFixed(1)} ms`
      : 'N/A';
    this.panel.textContent = [
      `FPS ${frameTimes.length ? (1000 / (frameTimes.reduce((sum, value) => sum + value, 0) / frameTimes.length)).toFixed(1) : '--'}  FRAME ${percentile(frameTimes, 0.5).toFixed(2)} ms / P95 ${percentile(frameTimes, 0.95).toFixed(2)} ms`,
      `CPU UPDATE ${this.lastUpdateCpuMs.toFixed(2)} ms / RENDER ${this.lastRenderCpuMs.toFixed(2)} ms / GPU ${gpu}`,
      `PHYSICS ${Number.isFinite(physicsMs) ? physicsMs.toFixed(2) : '--'} ms / TERRAIN SELECT ${this.demo.lastSelectionMs.toFixed(2)} ms`,
      `LOD REQUESTED ${diagnostics.requestedDepth ?? '--'} / ACTIVE ${diagnostics.nearestDepth ?? '--'}`,
      `TASK COMPLETE ${diagnostics.completedWorkerTasks} / CANCELLED ${diagnostics.cancelledWorkerTasks} / CACHED ${diagnostics.cachedCompletedChunks} / PUBLISHED ${diagnostics.publishedTerrainChunks}`,
      `PUBLICATION DEPS ${diagnostics.publicationDependencies} / OLDEST PENDING ${diagnostics.oldestPendingTaskAgeMs.toFixed(0)} ms / SPACING ${(diagnostics.actualVertexSpacingMetres ?? 0).toFixed(2)} m`,
      `WORKERS ${this.engine.workerPool.getStats().activeWorkers}/${this.engine.workerPool.getStats().workerCount} / QUEUED ${this.engine.workerPool.getStats().queuedTasks} / GENERATION AVG ${(chunkStats?.averageGenerationMs ?? 0).toFixed(1)} ms`,
      `CHUNKS VISIBLE ${this.demo.currentVisibleIds.size} / ACTIVE ${chunkStats?.activeChunks ?? 0} / COLLIDERS ${this.demo.surfaceSession?.manager.active.size ?? 0}`,
      `DRAW ${renderer.info.render.calls} / TRIANGLES ${renderer.info.render.triangles.toLocaleString()} / GPU GEOMETRIES ${renderer.info.memory.geometries}`,
      `HEAP ${memory ? `${(memory.usedJSHeapSize / 1048576).toFixed(1)} / ${(memory.jsHeapSizeLimit / 1048576).toFixed(0)} MB` : 'N/A'} / TERRAIN CPU ${(diagnostics.cpuMeshBytes / 1048576).toFixed(1)} MB / GPU BUFFER EST. ${(diagnostics.gpuBufferBytes / 1048576).toFixed(1)} MB`,
      `GC ${gcStatus} / RESIDENT ${(chunkStats?.residentMemoryBytes / 1048576 || 0).toFixed(1)} MB`,
    ].join('\n');
    this.drawGraph(frameTimes);
  }

  currentFrameTimes() {
    const samples = [];
    const start =
      (this.frameIndex - this.frameCount + this.frameTimes.length) %
      this.frameTimes.length;
    for (let index = 0; index < this.frameCount; index += 1) {
      samples.push(this.frameTimes[(start + index) % this.frameTimes.length]);
    }
    return samples;
  }

  drawGraph(samples) {
    if (!this.context) return;
    const width = this.graph.width;
    const height = this.graph.height;
    const context = this.context;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#07111b';
    context.fillRect(0, 0, width, height);
    context.strokeStyle = '#547080';
    context.beginPath();
    context.moveTo(0, (16.7 / 50) * height);
    context.lineTo(width, (16.7 / 50) * height);
    context.stroke();
    context.strokeStyle = '#71f6dc';
    context.beginPath();
    samples.forEach((value, index) => {
      const x = (index / Math.max(1, samples.length - 1)) * width;
      const y = height - (Math.min(50, value) / 50) * height;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.stroke();
  }

  dispose() {
    this.toggle?.removeEventListener('change', this.boundChange);
    this.eventTarget?.removeEventListener('error', this.onRuntimeError);
    this.eventTarget?.removeEventListener(
      'unhandledrejection',
      this.onRuntimeError,
    );
    this.gcObserver?.disconnect();
    this.longTaskObserver?.disconnect();
    this.animationFrameObserver?.disconnect();
    for (const restore of this.chunkTimingRestorers.reverse()) restore();
    this.chunkTimingRestorers.length = 0;
    this.timedChunkManager = null;
    for (const restore of this.timingRestorers.reverse()) restore();
    this.timingRestorers.length = 0;
    if (this.originalRender) {
      this.engine.renderer.render = this.originalRender;
      this.originalRender = null;
    }
    for (const query of this.pendingGpuQueries) this.gl.deleteQuery(query);
    this.pendingGpuQueries.length = 0;
  }
}
