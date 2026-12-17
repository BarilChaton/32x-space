import { collectThreeResources } from './resourceManager.js';

/** Caches deterministic procedural assets by generator, version, seed and input. */
export class ProceduralAssetRegistry {
  constructor(resourceManager, { maxCacheEntries = 128 } = {}) {
    if (!resourceManager) {
      throw new TypeError(
        'ProceduralAssetRegistry requires a ResourceManager.',
      );
    }
    if (!Number.isInteger(maxCacheEntries) || maxCacheEntries < 1) {
      throw new RangeError('maxCacheEntries must be a positive integer.');
    }
    this.resourceManager = resourceManager;
    this.maxCacheEntries = maxCacheEntries;
    this.generators = new Map();
    this.cache = new Map();
    this.pending = new Map();
    this.leases = new Set();
    this.sequence = 0;
    this.isDisposed = false;
  }

  /** Registers a stable generator identifier and algorithm version. */
  register(id, version, generator) {
    this.assertActive();
    if (
      typeof id !== 'string' ||
      !id ||
      typeof version !== 'string' ||
      !version
    ) {
      throw new TypeError(
        'Generators require non-empty identifiers and versions.',
      );
    }
    if (typeof generator !== 'function') {
      throw new TypeError('Procedural generators must be functions.');
    }
    if (this.generators.has(id))
      throw new Error(`Generator already registered: ${id}`);
    this.generators.set(id, { version, generate: generator });
  }

  /** Generates or reuses an asset and returns an explicit releasable lease. */
  async generate(
    id,
    seed,
    parameters = {},
    { signal, priority = 0, onProgress, onStart } = {},
  ) {
    this.assertActive();
    throwIfAborted(signal);
    const generator = this.generators.get(id);
    if (!generator) throw new Error(`Unknown procedural generator: ${id}`);
    const key = createCacheKey(id, generator.version, seed, parameters);
    const cached = this.cache.get(key);
    if (cached) {
      cached.lastUsed = ++this.sequence;
      return this.createLease(cached);
    }

    let request = this.pending.get(key);
    if (!request) {
      this.evictOverflow(null, this.maxCacheEntries - 1);
      const controller = new AbortController();
      request = { controller, consumers: 0, promise: null };
      this.pending.set(key, request);
      request.promise = Promise.resolve()
        .then(() =>
          generator.generate({
            seed,
            parameters,
            signal: controller.signal,
            priority,
            onProgress,
            onStart,
          }),
        )
        .then((asset) => {
          if (controller.signal.aborted) {
            disposeAsset(asset);
            throw (
              controller.signal.reason ?? new Error('Generation was cancelled.')
            );
          }
          if (this.isDisposed) {
            disposeAsset(asset);
            throw new Error(
              'Procedural asset registry was disposed during generation.',
            );
          }
          const cacheOwner = Symbol(`procedural-cache:${key}`);
          const resources = collectThreeResources(asset);
          const acquired = [];
          try {
            for (const resource of resources) {
              this.resourceManager.acquire(resource, cacheOwner);
              acquired.push(resource);
            }
          } catch (error) {
            for (const resource of acquired) {
              this.resourceManager.release(resource, cacheOwner);
            }
            throw error;
          }
          const entry = {
            key,
            asset,
            resources,
            cacheOwner,
            activeReferences: 0,
            lastUsed: ++this.sequence,
          };
          this.cache.set(key, entry);
          return entry;
        })
        .finally(() => this.pending.delete(key));
    }

    request.consumers += 1;
    try {
      const entry = await raceWithAbort(request.promise, signal, () => {
        request.consumers -= 1;
        if (request.consumers === 0 && this.pending.get(key) === request) {
          request.controller.abort();
        }
      });
      entry.lastUsed = ++this.sequence;
      return this.createLease(entry);
    } finally {
      if (!signal?.aborted) request.consumers -= 1;
    }
  }

  createLease(entry) {
    const owner = Symbol(`procedural-lease:${entry.key}`);
    const acquired = [];
    try {
      for (const resource of entry.resources) {
        this.resourceManager.acquire(resource, owner);
        acquired.push(resource);
      }
    } catch (error) {
      for (const resource of acquired) {
        this.resourceManager.release(resource, owner);
      }
      throw error;
    }
    entry.activeReferences += 1;
    let released = false;
    const lease = {
      key: entry.key,
      asset: entry.asset,
      release: () => {
        if (released) return false;
        released = true;
        this.leases.delete(lease);
        entry.activeReferences -= 1;
        const errors = [];
        try {
          this.resourceManager.releaseOwner(owner);
        } catch (error) {
          errors.push(error);
        }
        try {
          this.evictOverflow();
        } catch (error) {
          errors.push(error);
        }
        if (errors.length) {
          throw new AggregateError(
            errors,
            'Procedural asset lease failed to release cleanly.',
          );
        }
        return true;
      },
    };
    this.leases.add(lease);
    return lease;
  }

  /** Removes least-recently-used entries with no external resource owners. */
  evictOverflow(protectedEntry = null, limit = this.maxCacheEntries) {
    while (this.cache.size > limit) {
      const candidate = [...this.cache.values()]
        .filter(
          (entry) =>
            entry !== protectedEntry &&
            entry.activeReferences === 0 &&
            [...entry.resources].every(
              (resource) =>
                this.resourceManager.getReferenceCount(resource) <=
                this.resourceManager.getOwnerReferenceCount(
                  resource,
                  entry.cacheOwner,
                ),
            ),
        )
        .sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!candidate) return;
      this.evict(candidate);
    }
  }

  evict(entry) {
    if (!this.cache.delete(entry.key)) return false;
    for (const resource of entry.resources) {
      this.resourceManager.release(resource, entry.cacheOwner);
    }
    return true;
  }

  /** Returns procedural cache and generator statistics. */
  getStats() {
    let activeAssets = 0;
    for (const entry of this.cache.values()) {
      if (entry.activeReferences > 0) activeAssets += 1;
    }
    return {
      cachedAssets: this.cache.size,
      activeAssets,
      pendingGenerations: this.pending.size,
      generators: this.generators.size,
    };
  }

  /** Releases cached resources and cancels pending generators at shutdown. */
  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const request of this.pending.values()) request.controller.abort();
    const errors = [];
    for (const lease of this.leases) {
      try {
        lease.release();
      } catch (error) {
        errors.push(error);
      }
    }
    for (const entry of this.cache.values()) {
      try {
        this.evict(entry);
      } catch (error) {
        errors.push(error);
      }
    }
    this.cache.clear();
    this.generators.clear();
    if (errors.length) {
      throw new AggregateError(
        errors,
        'One or more procedural assets failed to release.',
      );
    }
  }

  assertActive() {
    if (this.isDisposed)
      throw new Error('Procedural asset registry is disposed.');
  }
}

function createCacheKey(id, version, seed, parameters) {
  if (
    !['string', 'number'].includes(typeof seed) ||
    (typeof seed === 'number' && !Number.isFinite(seed))
  ) {
    throw new TypeError('Procedural seeds must be finite numbers or strings.');
  }
  return JSON.stringify([
    id,
    version,
    canonicalize(seed),
    canonicalize(parameters),
  ]);
}

function canonicalize(value, seen = new Set()) {
  if (value === null) return ['null'];
  if (typeof value === 'string') return ['string', value];
  if (typeof value === 'boolean') return ['boolean', value];
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new TypeError('Parameters must be finite.');
    return ['number', Object.is(value, -0) ? '-0' : String(value)];
  }
  if (typeof value !== 'object') {
    throw new TypeError('Parameters must contain only JSON-compatible values.');
  }
  if (seen.has(value)) throw new TypeError('Parameters cannot contain cycles.');
  seen.add(value);
  let result;
  if (Array.isArray(value)) {
    result = ['array', value.map((item) => canonicalize(item, seen))];
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Parameters must use plain objects and arrays.');
    }
    result = [
      'object',
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key], seen)]),
    ];
  }
  seen.delete(value);
  return result;
}

function disposeAsset(asset) {
  for (const resource of collectThreeResources(asset)) resource.dispose?.();
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw (
      signal.reason ??
      new DOMException('The operation was aborted.', 'AbortError')
    );
  }
}

function raceWithAbort(promise, signal, onAbort) {
  if (!signal) return promise;
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      onAbort();
      reject(
        signal.reason ??
          new DOMException('The operation was aborted.', 'AbortError'),
      );
    };
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}
