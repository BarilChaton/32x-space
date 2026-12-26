function percentile(samples, value) {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((left, right) => left - right);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil(sorted.length * value) - 1)
  ];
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
    this.gpuExtension = null;
    this.gl = null;
    this.originalRender = null;
    this.enabled = Boolean(toggle?.checked);
    this.boundChange = () => this.setEnabled(Boolean(this.toggle.checked));
    this.toggle?.addEventListener('change', this.boundChange);
    this.setEnabled(this.enabled);
    this.observeGarbageCollection();
    this.installRendererTiming();
  }

  observeGarbageCollection() {
    if (typeof PerformanceObserver !== 'function') return;
    try {
      this.gcObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.gcEvents += 1;
          this.gcDurationMs += entry.duration;
        }
      });
      this.gcObserver.observe({ entryTypes: ['gc'] });
    } catch (error) {
      this.gcError = error.message;
    }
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
      if (this.enabled && this.gpuExtension) {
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
      this.frameTimes[this.frameIndex] = now - this.lastFrameAt;
      this.frameIndex = (this.frameIndex + 1) % this.frameTimes.length;
      this.frameCount = Math.min(this.frameCount + 1, this.frameTimes.length);
    }
    this.lastFrameAt = now;
    this.lastUpdateCpuMs = cpuUpdateMs;
    this.collectGpuQueries();
    if (this.enabled && now - this.lastRefreshAt >= 250) this.refresh(now);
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
    this.gcObserver?.disconnect();
    if (this.originalRender) {
      this.engine.renderer.render = this.originalRender;
      this.originalRender = null;
    }
    for (const query of this.pendingGpuQueries) this.gl.deleteQuery(query);
    this.pendingGpuQueries.length = 0;
  }
}
