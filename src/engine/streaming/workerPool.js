/** Schedules plain-data generation tasks across reusable module workers. */
export class WorkerPool {
  constructor({
    workerCount = defaultWorkerCount(),
    workerFactory = createGenerationWorker,
  } = {}) {
    if (!Number.isInteger(workerCount) || workerCount < 1) {
      throw new RangeError('Worker count must be a positive integer.');
    }
    if (typeof workerFactory !== 'function') {
      throw new TypeError('WorkerPool requires a worker factory.');
    }
    this.workerCount = workerCount;
    this.workerFactory = workerFactory;
    this.slots = [];
    this.queue = [];
    this.tasks = new Map();
    this.sequence = 0;
    this.completedTasks = 0;
    this.cancelledTasks = 0;
    this.isDisposed = false;
  }

  /**
   * Queues a task and returns its unique ID, promise and cancellation function.
   * Task input and output must be structured-cloneable plain data.
   */
  submit(
    type,
    payload,
    { priority = 0, transfer = [], signal, onProgress, onStart } = {},
  ) {
    this.assertActive();
    if (typeof type !== 'string' || !type) {
      throw new TypeError('Worker tasks require a non-empty type.');
    }
    if (!Number.isFinite(priority)) {
      throw new TypeError('Worker task priority must be finite.');
    }
    if (!Array.isArray(transfer)) {
      throw new TypeError('Worker transferables must be an array.');
    }
    if (typeof onProgress !== 'undefined' && typeof onProgress !== 'function') {
      throw new TypeError('Progress reporting requires a callback.');
    }
    if (signal?.aborted) {
      throw abortReason(signal);
    }

    const id = `generation-${++this.sequence}`;
    let resolve;
    let reject;
    const promise = new Promise((accept, decline) => {
      resolve = accept;
      reject = decline;
    });
    const task = {
      id,
      type,
      payload,
      priority,
      sequence: this.sequence,
      transfer,
      signal,
      onProgress,
      onStart,
      resolve,
      reject,
      slot: null,
      abortListener: null,
      settled: false,
    };
    task.abortListener = () => this.cancel(id, abortReason(signal));
    signal?.addEventListener('abort', task.abortListener, { once: true });
    this.tasks.set(id, task);
    this.queue.push(task);
    this.sortQueue();
    this.dispatch();
    return {
      id,
      promise,
      cancel: (reason) => this.cancel(id, reason),
    };
  }

  /** Changes the priority of a queued task without changing its stable order. */
  setPriority(id, priority) {
    if (!Number.isFinite(priority)) {
      throw new TypeError('Worker task priority must be finite.');
    }
    const task = this.tasks.get(id);
    if (!task || task.slot) return false;
    task.priority = priority;
    this.sortQueue();
    return true;
  }

  /** Changes concurrency; excess running workers drain before being retired. */
  setWorkerCount(workerCount) {
    this.assertActive();
    if (!Number.isInteger(workerCount) || workerCount < 1) {
      throw new RangeError('Worker count must be a positive integer.');
    }
    this.workerCount = workerCount;
    this.trimIdleWorkers();
    this.dispatch();
  }

  cancel(id, reason = createAbortError()) {
    const task = this.tasks.get(id);
    if (!task || task.settled) return false;
    const slot = task.slot;
    if (slot) {
      slot.worker?.terminate();
      slot.worker = null;
      slot.task = null;
      task.slot = null;
    } else {
      const index = this.queue.indexOf(task);
      if (index >= 0) this.queue.splice(index, 1);
    }
    this.cancelledTasks += 1;
    this.settle(task, false, reason);
    this.dispatch();
    return true;
  }

  dispatch() {
    if (this.isDisposed) return;
    this.trimIdleWorkers();
    while (this.queue.length) {
      if (
        this.slots.filter((candidate) => candidate.task).length >=
        this.workerCount
      ) {
        return;
      }
      let slot = this.slots.find((candidate) => !candidate.task);
      if (!slot) {
        if (this.slots.length >= this.workerCount) return;
        slot = { worker: null, task: null, index: this.slots.length };
        this.slots.push(slot);
      }

      const task = this.queue.shift();
      if (task.settled) continue;
      try {
        if (!slot.worker) this.attachWorker(slot);
        slot.task = task;
        task.slot = slot;
        task.onStart?.({ taskId: task.id, type: task.type });
        slot.worker.postMessage(
          {
            kind: 'task',
            taskId: task.id,
            type: task.type,
            payload: task.payload,
          },
          task.transfer,
        );
      } catch (error) {
        slot.task = null;
        task.slot = null;
        this.settle(task, false, error);
      }
    }
  }

  trimIdleWorkers() {
    while (this.slots.length > this.workerCount) {
      let index = this.slots.length - 1;
      while (index >= 0 && this.slots[index].task) index -= 1;
      if (index < 0) return;
      this.slots[index].worker?.terminate();
      this.slots.splice(index, 1);
      this.slots.forEach((slot, slotIndex) => {
        slot.index = slotIndex;
      });
    }
  }

  attachWorker(slot) {
    const worker = this.workerFactory(slot.index);
    if (!worker || typeof worker.postMessage !== 'function') {
      throw new TypeError('Worker factory must return a Worker-like object.');
    }
    slot.worker = worker;
    worker.addEventListener('message', (event) =>
      this.handleWorkerMessage(slot, event.data),
    );
    worker.addEventListener('error', (event) => {
      const task = slot.task;
      slot.worker?.terminate();
      slot.worker = null;
      slot.task = null;
      if (task) {
        task.slot = null;
        this.settle(task, false, event.error ?? new Error(event.message));
      }
      this.dispatch();
    });
    worker.addEventListener('messageerror', () => {
      const task = slot.task;
      slot.worker?.terminate();
      slot.worker = null;
      slot.task = null;
      if (task) {
        task.slot = null;
        this.settle(
          task,
          false,
          new Error('Worker message could not be decoded.'),
        );
      }
      this.dispatch();
    });
  }

  handleWorkerMessage(slot, message) {
    const task = slot.task;
    if (!task || message?.taskId !== task.id) return;
    if (message.kind === 'progress') {
      try {
        task.onProgress?.({
          taskId: task.id,
          type: task.type,
          ...message.progress,
        });
      } catch (error) {
        this.cancel(task.id, error);
      }
      return;
    }
    if (message.kind === 'result') {
      slot.task = null;
      task.slot = null;
      this.completedTasks += 1;
      this.settle(task, true, message.result);
      this.dispatch();
    } else if (message.kind === 'error') {
      slot.task = null;
      task.slot = null;
      this.settle(task, false, deserializeError(message.error));
      this.dispatch();
    }
  }

  settle(task, succeeded, value) {
    if (task.settled) return;
    task.settled = true;
    task.signal?.removeEventListener('abort', task.abortListener);
    this.tasks.delete(task.id);
    if (succeeded) task.resolve(value);
    else task.reject(value);
  }

  sortQueue() {
    this.queue.sort(
      (a, b) => b.priority - a.priority || a.sequence - b.sequence,
    );
  }

  /** Reports queued, running and allocated worker counts. */
  getStats() {
    return {
      queuedTasks: this.queue.length,
      activeTasks: this.slots.filter((slot) => slot.task).length,
      activeWorkers: this.slots.filter((slot) => slot.worker).length,
      workerCount: this.workerCount,
      completedTasks: this.completedTasks,
      cancelledTasks: this.cancelledTasks,
    };
  }

  /** Rejects pending work and terminates every worker. */
  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const slot of this.slots) {
      slot.worker?.terminate();
      slot.worker = null;
      slot.task = null;
    }
    for (const task of this.tasks.values()) {
      task.slot = null;
      this.settle(task, false, createAbortError('Worker pool was disposed.'));
    }
    this.queue.length = 0;
    this.slots.length = 0;
  }

  assertActive() {
    if (this.isDisposed) throw new Error('Worker pool is disposed.');
  }
}

function createGenerationWorker() {
  if (typeof Worker !== 'function') {
    throw new Error('Web Workers are unavailable in this environment.');
  }
  return new Worker(new URL('./generationWorker.js', import.meta.url), {
    type: 'module',
  });
}

function createAbortError(message = 'The operation was aborted.') {
  return new DOMException(message, 'AbortError');
}

function abortReason(signal) {
  return signal?.reason ?? createAbortError();
}

function defaultWorkerCount() {
  const logicalCores = globalThis.navigator?.hardwareConcurrency ?? 2;
  return Math.max(1, Math.min(4, logicalCores - 2));
}

function deserializeError(error) {
  const result = new Error(error?.message ?? 'Worker task failed.');
  result.name = error?.name ?? 'Error';
  if (error?.stack) result.stack = error.stack;
  return result;
}
