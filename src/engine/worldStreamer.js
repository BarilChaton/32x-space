import { CHUNK_STATES } from './chunkManager.js';

/** Selects and prioritizes generic spatial chunk descriptors around an observer. */
export class WorldStreamer {
  constructor({
    chunkManager,
    spatialAdapter,
    observerProvider = null,
    loadDistance,
    unloadDistance,
    maxNewChunksPerFrame = 8,
    maxResidentChunks = Infinity,
    memoryBudgetBytes = Infinity,
    estimateMemory = null,
    importanceWeight = 1000,
    distanceWeight = 1,
    directionWeight = 1,
  }) {
    if (!chunkManager || typeof chunkManager.request !== 'function') {
      throw new TypeError('WorldStreamer requires a ChunkManager.');
    }
    if (
      !spatialAdapter ||
      typeof spatialAdapter.getCandidates !== 'function' ||
      typeof spatialAdapter.distance !== 'function'
    ) {
      throw new TypeError(
        'WorldStreamer requires candidate and distance adapters.',
      );
    }
    if (
      !Number.isFinite(loadDistance) ||
      loadDistance <= 0 ||
      !Number.isFinite(unloadDistance) ||
      unloadDistance <= loadDistance
    ) {
      throw new RangeError(
        'Unload distance must be greater than load distance.',
      );
    }
    if (!Number.isInteger(maxNewChunksPerFrame) || maxNewChunksPerFrame < 1) {
      throw new RangeError('Per-frame chunk request budget must be positive.');
    }
    if (
      maxResidentChunks !== Infinity &&
      (!Number.isInteger(maxResidentChunks) || maxResidentChunks < 1)
    ) {
      throw new RangeError('Resident chunk limit must be a positive integer.');
    }
    if (
      memoryBudgetBytes !== Infinity &&
      (!Number.isFinite(memoryBudgetBytes) || memoryBudgetBytes <= 0)
    ) {
      throw new RangeError('Streaming memory budget must be positive.');
    }
    if (estimateMemory !== null && typeof estimateMemory !== 'function') {
      throw new TypeError(
        'Streaming memory estimator must be a function or null.',
      );
    }
    if (
      ![importanceWeight, distanceWeight, directionWeight].every(
        Number.isFinite,
      )
    ) {
      throw new TypeError('Chunk priority weights must be finite.');
    }
    if (observerProvider !== null && typeof observerProvider !== 'function') {
      throw new TypeError('Observer provider must be a function or null.');
    }

    this.chunkManager = chunkManager;
    this.spatialAdapter = spatialAdapter;
    this.observerProvider = observerProvider;
    this.loadDistance = loadDistance;
    this.unloadDistance = unloadDistance;
    this.maxNewChunksPerFrame = maxNewChunksPerFrame;
    this.maxResidentChunks = maxResidentChunks;
    this.memoryBudgetBytes = memoryBudgetBytes;
    this.estimateMemory =
      estimateMemory ?? spatialAdapter.estimateMemory ?? (() => 0);
    this.importanceWeight = importanceWeight;
    this.distanceWeight = distanceWeight;
    this.directionWeight = directionWeight;
    this.previousObserver = null;
    this.priorities = new Map();
    this.lastObserver = null;
  }

  /** Updates desired chunks and advances bounded main-thread chunk construction. */
  update(delta = 0, observer = this.observerProvider?.()) {
    if (observer === null || observer === undefined) return;
    if (!Number.isFinite(delta) || delta < 0) {
      throw new RangeError('Streaming delta must be nonnegative and finite.');
    }
    const motion =
      this.previousObserver !== null &&
      this.previousObserver !== undefined &&
      this.spatialAdapter.getMotion
        ? this.spatialAdapter.getMotion(this.previousObserver, observer, delta)
        : null;
    this.previousObserver = this.spatialAdapter.cloneObserver
      ? this.spatialAdapter.cloneObserver(observer)
      : (observer?.clone?.() ?? observer);
    this.lastObserver = observer;

    const candidates = this.spatialAdapter.getCandidates(
      observer,
      this.unloadDistance,
    );
    if (!Array.isArray(candidates)) {
      throw new TypeError('Spatial adapter candidates must be an array.');
    }
    const measured = candidates.map((candidate) => {
      if (candidate?.id === undefined) {
        throw new TypeError('Spatial candidates require a stable ID.');
      }
      const distance = this.spatialAdapter.distance(observer, candidate);
      if (!Number.isFinite(distance) || distance < 0) {
        throw new RangeError(
          'Spatial candidate distances must be nonnegative.',
        );
      }
      const importance = candidate.importance ?? 1;
      if (!Number.isFinite(importance)) {
        throw new TypeError('Chunk importance must be finite.');
      }
      const alignment = this.spatialAdapter.directionalAlignment
        ? this.spatialAdapter.directionalAlignment(motion, candidate, observer)
        : 0;
      if (!Number.isFinite(alignment)) {
        throw new TypeError('Directional alignment must be finite.');
      }
      const speed = Number.isFinite(motion?.speed) ? motion.speed : 0;
      const priority =
        importance * this.importanceWeight -
        distance * this.distanceWeight +
        alignment * speed * this.directionWeight;
      return { candidate, distance, priority };
    });

    const eligible = measured
      .filter(({ candidate, distance }) => {
        const chunk = this.chunkManager.get(candidate.id);
        return (
          distance <= this.loadDistance ||
          (chunk?.wanted && distance <= this.unloadDistance)
        );
      })
      .sort((a, b) => b.priority - a.priority);
    const selected = [];
    const selectedIds = new Set();
    let reservedMemory = 0;
    for (const entry of eligible) {
      if (selected.length >= this.maxResidentChunks) break;
      const { candidate } = entry;
      const existing = this.chunkManager.get(candidate.id);
      const estimatedBytes =
        existing?.memoryBytes ||
        this.estimateMemory(candidate, entry.distance, observer);
      if (!Number.isFinite(estimatedBytes) || estimatedBytes < 0) {
        throw new RangeError(
          'Streaming chunk memory estimates must be nonnegative.',
        );
      }
      if (reservedMemory + estimatedBytes > this.memoryBudgetBytes) continue;
      reservedMemory += estimatedBytes;
      selected.push(entry);
      selectedIds.add(candidate.id);
    }

    for (const chunk of this.chunkManager.chunks.values()) {
      const candidate = selectedIds.has(chunk.id);
      if (!candidate) {
        this.priorities.delete(chunk.id);
        this.chunkManager.unload(chunk.id);
      } else {
        const entry = selected.find(
          ({ candidate: item }) => item.id === chunk.id,
        );
        this.priorities.set(chunk.id, entry.priority);
        chunk.priority = entry.priority;
        if (chunk.task?.id) {
          this.chunkManager.workerPool?.setPriority(
            chunk.task.id,
            entry.priority,
          );
        }
      }
    }

    let newRequests = 0;
    for (const { candidate, priority, distance } of selected) {
      const existing = this.chunkManager.get(candidate.id);
      this.priorities.set(candidate.id, priority);
      if (distance <= this.loadDistance) {
        if (existing || newRequests < this.maxNewChunksPerFrame) {
          this.chunkManager.request(
            candidate.id,
            candidate.payload ?? candidate,
            {
              priority,
              descriptor: candidate,
            },
          );
          if (!existing) newRequests += 1;
        }
      }
    }
    this.chunkManager.processFrame();
  }

  /** Returns a compact state/priority summary for debug overlays. */
  getStats() {
    const stats = this.chunkManager.getStats();
    return {
      ...stats,
      queuedGenerationTasks: stats.queuedChunks,
      activeWorkers:
        this.chunkManager.workerPool?.getStats().activeWorkers ?? 0,
      memoryBudgetBytes: this.memoryBudgetBytes,
      maxResidentChunks: this.maxResidentChunks,
      priorities: new Map(this.priorities),
    };
  }

  dispose() {
    this.priorities.clear();
    this.previousObserver = null;
    this.lastObserver = null;
    this.chunkManager.dispose();
  }
}

export { CHUNK_STATES };
