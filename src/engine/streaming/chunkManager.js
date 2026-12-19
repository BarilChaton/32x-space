export const CHUNK_STATES = Object.freeze({
  UNLOADED: 'unloaded',
  QUEUED: 'queued',
  GENERATING: 'generating',
  READY: 'ready',
  ACTIVE: 'active',
  UNLOADING: 'unloading',
  FAILED: 'failed',
});

/** Owns chunk generation, activation, stale-result rejection and cleanup. */
export class ChunkManager {
  constructor({
    workerPool,
    generateTaskType = null,
    generate = null,
    buildChunk = (result) => result,
    activateChunk = () => {},
    deactivateChunk = () => {},
    disposeChunk = () => {},
    releaseGeneration = () => {},
    maxBuildsPerFrame = 2,
    buildTimeBudgetMs = 4,
    memoryBudgetBytes = Infinity,
    maxCachedChunks = 256,
    estimateMemory = estimateDataBytes,
    onStateChange = () => {},
    runtime = {},
  } = {}) {
    if (!workerPool && typeof generate !== 'function') {
      throw new TypeError('ChunkManager requires a worker pool or generator.');
    }
    if (generateTaskType !== null && typeof generateTaskType !== 'string') {
      throw new TypeError('Generation task type must be a string or null.');
    }
    for (const [name, callback] of Object.entries({
      buildChunk,
      activateChunk,
      deactivateChunk,
      disposeChunk,
      releaseGeneration,
      onStateChange,
    })) {
      if (typeof callback !== 'function') {
        throw new TypeError(`${name} must be a function.`);
      }
    }
    if (!Number.isInteger(maxBuildsPerFrame) || maxBuildsPerFrame < 1) {
      throw new RangeError('Chunk build budget must be a positive integer.');
    }
    if (!Number.isFinite(buildTimeBudgetMs) || buildTimeBudgetMs <= 0) {
      throw new RangeError('Chunk build time budget must be positive.');
    }
    if (
      !(memoryBudgetBytes === Infinity) &&
      (!Number.isFinite(memoryBudgetBytes) || memoryBudgetBytes <= 0)
    ) {
      throw new RangeError('Chunk memory budget must be positive.');
    }
    if (!Number.isInteger(maxCachedChunks) || maxCachedChunks < 0) {
      throw new RangeError(
        'Cached chunk capacity must be a nonnegative integer.',
      );
    }
    if (typeof estimateMemory !== 'function') {
      throw new TypeError('Chunk memory estimation requires a function.');
    }
    if (!generate && !generateTaskType) {
      throw new TypeError('ChunkManager requires a generation task type.');
    }

    this.workerPool = workerPool;
    this.generateTaskType = generateTaskType;
    this.generate = generate;
    this.buildChunk = buildChunk;
    this.activateChunk = activateChunk;
    this.deactivateChunk = deactivateChunk;
    this.disposeChunk = disposeChunk;
    this.releaseGeneration = releaseGeneration;
    this.maxBuildsPerFrame = maxBuildsPerFrame;
    this.buildTimeBudgetMs = buildTimeBudgetMs;
    this.memoryBudgetBytes = memoryBudgetBytes;
    this.maxCachedChunks = maxCachedChunks;
    this.estimateMemory = estimateMemory;
    this.onStateChange = onStateChange;
    this.runtime = runtime;
    this.chunks = new Map();
    this.cachedChunks = new Set();
    this.pendingBuilds = [];
    this.generationTimes = [];
    this.completedGenerationTasks = 0;
    this.cancelledGenerationTasks = 0;
    this.residentMemoryBytes = 0;
    this.isDisposed = false;
  }

  /** Requests generation once for an ID, updating priority on repeated calls. */
  request(
    id,
    payload,
    { priority = 0, descriptor = null, identity = null } = {},
  ) {
    this.assertActive();
    validateId(id);
    if (!Number.isFinite(priority)) {
      throw new TypeError('Chunk priority must be finite.');
    }
    if (identity !== null && typeof identity !== 'string') {
      throw new TypeError('Chunk identity must be a string or null.');
    }
    let chunk = this.chunks.get(id);
    if (chunk && chunk.identity !== identity) {
      this.unload(id);
      this.chunks.delete(id);
      chunk = null;
    }
    if (!chunk) {
      chunk = {
        id,
        identity,
        state: CHUNK_STATES.UNLOADED,
        revision: 0,
        wanted: false,
        cached: false,
        lastUsedAt: now(),
        queuedAt: null,
        payload,
        descriptor,
        priority,
        task: null,
        controller: null,
        generated: null,
        value: null,
        error: null,
        generationStartedAt: null,
        generationMs: null,
        memoryBytes: 0,
      };
      this.chunks.set(id, chunk);
    }
    chunk.wanted = true;
    chunk.cached = false;
    this.cachedChunks.delete(chunk);
    chunk.lastUsedAt = now();
    chunk.payload = payload;
    chunk.descriptor = descriptor;
    chunk.priority = priority;

    if (
      chunk.state === CHUNK_STATES.FAILED &&
      (chunk.value !== null || chunk.generated !== null)
    ) {
      this.unload(id);
      if (chunk.state === CHUNK_STATES.FAILED) throw chunk.error;
      chunk.wanted = true;
    }
    if (chunk.state === CHUNK_STATES.QUEUED && chunk.task) {
      this.workerPool?.setPriority(chunk.task.id, priority);
    }
    if (
      chunk.state === CHUNK_STATES.UNLOADED ||
      chunk.state === CHUNK_STATES.FAILED
    ) {
      this.queueGeneration(chunk);
    }
    if (chunk.state === CHUNK_STATES.READY) this.activate(chunk);
    return chunk;
  }

  queueGeneration(chunk) {
    chunk.revision += 1;
    const revision = chunk.revision;
    const controller = new AbortController();
    chunk.controller = controller;
    chunk.error = null;
    chunk.generationStartedAt = null;
    chunk.generationMs = null;
    chunk.queuedAt = now();
    this.setState(chunk, CHUNK_STATES.QUEUED);
    const onStart = () => {
      if (chunk.revision !== revision || (!chunk.wanted && !chunk.cached))
        return;
      chunk.generationStartedAt = now();
      this.setState(chunk, CHUNK_STATES.GENERATING);
    };

    let generated;
    try {
      generated = this.generate
        ? this.generate(chunk.payload, {
            signal: controller.signal,
            priority: chunk.priority,
            onProgress: (progress) => {
              if (chunk.revision === revision) chunk.progress = progress;
            },
            onStart,
          })
        : this.workerPool.submit(this.generateTaskType, chunk.payload, {
            priority: chunk.priority,
            signal: controller.signal,
            onProgress: (progress) => {
              if (chunk.revision === revision) chunk.progress = progress;
            },
            onStart,
          });
    } catch (error) {
      this.fail(chunk, revision, error);
      return;
    }

    if (generated?.promise && typeof generated.promise.then === 'function') {
      chunk.task = generated;
      generated.promise.then(
        (result) => this.generationCompleted(chunk, revision, result),
        (error) => this.generationFailed(chunk, revision, error),
      );
    } else {
      chunk.task = null;
      if (chunk.state === CHUNK_STATES.QUEUED) onStart();
      Promise.resolve(generated).then(
        (result) => this.generationCompleted(chunk, revision, result),
        (error) => this.generationFailed(chunk, revision, error),
      );
    }
  }

  generationCompleted(chunk, revision, result) {
    if (
      chunk.revision !== revision ||
      (!chunk.wanted && !chunk.cached) ||
      this.isDisposed
    ) {
      this.releaseGeneration(result, chunk, this.runtime);
      return;
    }
    this.completedGenerationTasks += 1;
    if (chunk.generationStartedAt !== null) {
      chunk.generationMs = Math.max(0, now() - chunk.generationStartedAt);
      this.generationTimes.push(chunk.generationMs);
      if (this.generationTimes.length > 120) this.generationTimes.shift();
    }
    chunk.task = null;
    chunk.controller = null;
    chunk.generated = result;
    this.pendingBuilds.push({ chunk, revision, result });
  }

  generationFailed(chunk, revision, error) {
    if (
      chunk.revision !== revision ||
      (!chunk.wanted && !chunk.cached) ||
      this.isDisposed
    )
      return;
    chunk.task = null;
    chunk.controller = null;
    this.fail(chunk, revision, error);
  }

  /** Builds completed worker data within both count and elapsed-time budgets. */
  processFrame({
    maxBuilds = this.maxBuildsPerFrame,
    timeBudgetMs = this.buildTimeBudgetMs,
  } = {}) {
    this.assertActive();
    if (!Number.isInteger(maxBuilds) || maxBuilds < 0) {
      throw new RangeError('Frame build count must be a nonnegative integer.');
    }
    if (!Number.isFinite(timeBudgetMs) || timeBudgetMs < 0) {
      throw new RangeError('Frame build time must be nonnegative.');
    }
    const started = now();
    let completed = 0;
    while (
      this.pendingBuilds.length &&
      completed < maxBuilds &&
      now() - started <= timeBudgetMs
    ) {
      const { chunk, revision, result } = this.pendingBuilds.shift();
      if (
        chunk.revision !== revision ||
        (!chunk.wanted && !chunk.cached) ||
        chunk.state !== CHUNK_STATES.GENERATING
      ) {
        if (chunk.generated === result) chunk.generated = null;
        this.releaseGeneration(result, chunk, this.runtime);
        continue;
      }
      let estimatedBytes;
      try {
        estimatedBytes = this.estimateMemory(result, chunk);
        if (!Number.isFinite(estimatedBytes) || estimatedBytes < 0) {
          throw new RangeError(
            'Chunk memory estimates must be nonnegative and finite.',
          );
        }
      } catch (error) {
        this.releaseGeneration(result, chunk, this.runtime);
        this.fail(chunk, revision, error);
        completed += 1;
        continue;
      }
      if (estimatedBytes > this.memoryBudgetBytes) {
        this.releaseGeneration(result, chunk, this.runtime);
        this.fail(
          chunk,
          revision,
          new RangeError(
            `Chunk "${chunk.id}" exceeds the configured memory budget.`,
          ),
        );
        completed += 1;
        continue;
      }
      this.evictCachedForMemory(estimatedBytes, chunk);
      if (this.residentMemoryBytes + estimatedBytes > this.memoryBudgetBytes) {
        this.pendingBuilds.unshift({ chunk, revision, result });
        break;
      }
      let generationReleased = false;
      try {
        const value = this.buildChunk(result, chunk, this.runtime);
        if (value && typeof value.then === 'function') {
          throw new TypeError(
            'Chunk builders must finish main-thread work synchronously.',
          );
        }
        chunk.value = value;
        chunk.memoryBytes = estimatedBytes;
        this.residentMemoryBytes += estimatedBytes;
        if (chunk.generated === result) chunk.generated = null;
        generationReleased = true;
        this.releaseGeneration(result, chunk, this.runtime);
        this.setState(chunk, CHUNK_STATES.READY);
        if (chunk.wanted) this.activate(chunk);
      } catch (error) {
        if (chunk.generated === result) chunk.generated = null;
        if (!generationReleased)
          this.releaseGeneration(result, chunk, this.runtime);
        this.fail(chunk, revision, error);
      }
      completed += 1;
    }
    return completed;
  }

  setWanted(id, wanted) {
    const chunk = this.chunks.get(id);
    if (!chunk) return false;
    if (wanted) {
      chunk.wanted = true;
      chunk.cached = false;
      this.cachedChunks.delete(chunk);
      chunk.lastUsedAt = now();
      if (
        chunk.state === CHUNK_STATES.FAILED &&
        (chunk.value !== null || chunk.generated !== null)
      ) {
        this.unload(id);
        if (chunk.state === CHUNK_STATES.FAILED) throw chunk.error;
        chunk.wanted = true;
      }
      if (
        chunk.state === CHUNK_STATES.UNLOADED ||
        chunk.state === CHUNK_STATES.FAILED
      ) {
        this.queueGeneration(chunk);
      }
      if (chunk.state === CHUNK_STATES.READY) this.activate(chunk);
    } else {
      this.unload(id);
    }
    return true;
  }

  /** Retains useful work and resident geometry without making it active. */
  retain(id) {
    const chunk = this.chunks.get(id);
    if (!chunk) return false;
    if (chunk.cached) return true;
    chunk.wanted = false;
    chunk.cached = true;
    this.cachedChunks.add(chunk);
    chunk.cachedAt = now();
    if (chunk.state === CHUNK_STATES.ACTIVE) {
      this.deactivateChunk(chunk.value, chunk, this.runtime);
      this.setState(chunk, CHUNK_STATES.READY);
    }
    this.trimCachedChunks(chunk);
    return true;
  }

  trimCachedChunks(protectedChunk = null) {
    if (this.cachedChunks.size <= this.maxCachedChunks) return;
    const cached = [...this.cachedChunks]
      .filter((chunk) => chunk !== protectedChunk)
      .sort((left, right) => left.lastUsedAt - right.lastUsedAt);
    while (this.cachedChunks.size > this.maxCachedChunks) {
      const chunk = cached.shift() ?? protectedChunk;
      if (!chunk) break;
      this.unload(chunk.id);
      if (chunk.state === CHUNK_STATES.UNLOADED) this.forget(chunk.id);
    }
  }

  evictCachedForMemory(requiredBytes, protectedChunk) {
    if (this.residentMemoryBytes + requiredBytes <= this.memoryBudgetBytes)
      return;
    const cached = [...this.cachedChunks]
      .filter(
        (chunk) =>
          chunk.cached &&
          chunk !== protectedChunk &&
          chunk.value !== null &&
          chunk.state !== CHUNK_STATES.ACTIVE,
      )
      .sort((left, right) => left.lastUsedAt - right.lastUsedAt);
    while (
      cached.length &&
      this.residentMemoryBytes + requiredBytes > this.memoryBudgetBytes
    ) {
      const chunk = cached.shift();
      this.unload(chunk.id);
      if (chunk.state === CHUNK_STATES.UNLOADED) this.forget(chunk.id);
    }
  }

  activate(chunk) {
    if (!chunk.wanted || chunk.state !== CHUNK_STATES.READY) return;
    try {
      this.activateChunk(chunk.value, chunk, this.runtime);
      this.setState(chunk, CHUNK_STATES.ACTIVE);
    } catch (error) {
      this.fail(chunk, chunk.revision, error);
    }
  }

  unload(id) {
    const chunk = this.chunks.get(id);
    if (
      !chunk ||
      chunk.state === CHUNK_STATES.UNLOADED ||
      chunk.state === CHUNK_STATES.UNLOADING
    ) {
      if (chunk) {
        chunk.wanted = false;
        chunk.cached = false;
        this.cachedChunks.delete(chunk);
      }
      return false;
    }
    chunk.wanted = false;
    chunk.cached = false;
    this.cachedChunks.delete(chunk);
    chunk.revision += 1;
    const task = chunk.task;
    if (task) this.cancelledGenerationTasks += 1;
    chunk.task = null;
    chunk.controller?.abort();
    task?.cancel?.();
    const previousState = chunk.state;
    this.setState(chunk, CHUNK_STATES.UNLOADING);
    this.pendingBuilds = this.pendingBuilds.filter(
      (entry) => entry.chunk !== chunk,
    );

    const errors = [];
    try {
      if (previousState === CHUNK_STATES.ACTIVE) {
        this.deactivateChunk(chunk.value, chunk, this.runtime);
      }
    } catch (error) {
      errors.push(error);
    }
    try {
      if (chunk.value !== null) {
        this.disposeChunk(chunk.value, chunk, this.runtime);
      }
    } catch (error) {
      errors.push(error);
    }
    try {
      if (chunk.generated !== null) {
        this.releaseGeneration(chunk.generated, chunk, this.runtime);
      }
    } catch (error) {
      errors.push(error);
    }
    chunk.value = null;
    chunk.generated = null;
    this.residentMemoryBytes = Math.max(
      0,
      this.residentMemoryBytes - chunk.memoryBytes,
    );
    chunk.memoryBytes = 0;
    chunk.controller = null;
    chunk.queuedAt = null;
    chunk.error = errors.length
      ? new AggregateError(
          errors,
          `Chunk "${chunk.id}" failed to unload cleanly.`,
        )
      : null;
    this.setState(
      chunk,
      errors.length ? CHUNK_STATES.FAILED : CHUNK_STATES.UNLOADED,
    );
    return true;
  }

  fail(chunk, revision, error) {
    if (chunk.revision !== revision) return;
    chunk.error = error instanceof Error ? error : new Error(String(error));
    chunk.task = null;
    chunk.controller = null;
    this.setState(chunk, CHUNK_STATES.FAILED);
  }

  setState(chunk, state) {
    const previous = chunk.state;
    chunk.state = state;
    if (previous !== state) {
      this.onStateChange({ id: chunk.id, previous, state, chunk });
    }
  }

  get(id) {
    return this.chunks.get(id);
  }

  /** Removes an unloaded record so long-running traversal cannot grow metadata indefinitely. */
  forget(id) {
    const chunk = this.chunks.get(id);
    if (!chunk) return false;
    if (chunk.state !== CHUNK_STATES.UNLOADED || chunk.wanted) {
      throw new Error(
        `Chunk "${id}" must be unloaded before it can be forgotten.`,
      );
    }
    this.cachedChunks.delete(chunk);
    return this.chunks.delete(id);
  }

  getStats() {
    const states = Object.fromEntries(
      Object.values(CHUNK_STATES).map((state) => [state, 0]),
    );
    for (const chunk of this.chunks.values()) states[chunk.state] += 1;
    const averageGenerationMs = this.generationTimes.length
      ? this.generationTimes.reduce((sum, duration) => sum + duration, 0) /
        this.generationTimes.length
      : 0;
    return {
      totalChunks: this.chunks.size,
      states,
      activeChunks: states[CHUNK_STATES.ACTIVE],
      queuedChunks: states[CHUNK_STATES.QUEUED],
      generatingChunks: states[CHUNK_STATES.GENERATING],
      averageGenerationMs,
      completedGenerationTasks: this.completedGenerationTasks,
      cancelledGenerationTasks: this.cancelledGenerationTasks,
      cachedChunks: this.cachedChunks.size,
      oldestPendingTaskAgeMs: Math.max(
        0,
        ...[...this.chunks.values()]
          .filter(
            (chunk) =>
              chunk.state === CHUNK_STATES.QUEUED ||
              chunk.state === CHUNK_STATES.GENERATING,
          )
          .map((chunk) => now() - chunk.queuedAt),
      ),
      residentMemoryBytes: this.residentMemoryBytes,
      chunks: [...this.chunks.values()],
    };
  }

  /** Cancels generation and releases every built chunk. */
  dispose() {
    if (this.isDisposed) return;
    const errors = [];
    for (const chunk of this.chunks.values()) {
      try {
        this.unload(chunk.id);
        if (chunk.state === CHUNK_STATES.FAILED && chunk.error) {
          errors.push(chunk.error);
        }
      } catch (error) {
        errors.push(error);
      }
    }
    this.isDisposed = true;
    if (errors.length) {
      throw new AggregateError(errors, 'One or more chunks failed to unload.');
    }
  }

  assertActive() {
    if (this.isDisposed) throw new Error('Chunk manager is disposed.');
  }
}

function estimateDataBytes(value, _chunk, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return 0;
  seen.add(value);
  if (ArrayBuffer.isView(value)) {
    if (seen.has(value.buffer)) return 0;
    seen.add(value.buffer);
    return value.byteLength;
  }
  if (value instanceof ArrayBuffer) return value.byteLength;
  let total = 0;
  if (Array.isArray(value)) {
    for (const item of value) total += estimateDataBytes(item, null, seen);
  } else {
    for (const child of Object.values(value)) {
      total += estimateDataBytes(child, null, seen);
    }
  }
  return total;
}

function validateId(id) {
  if (
    !['string', 'number'].includes(typeof id) ||
    (typeof id === 'number' && !Number.isFinite(id))
  ) {
    throw new TypeError('Chunk IDs must be strings or finite numbers.');
  }
}

function now() {
  return globalThis.performance?.now?.() ?? Date.now();
}
