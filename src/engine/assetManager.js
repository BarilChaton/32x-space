import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TextureLoader } from 'three';
import { collectThreeResources } from './resourceManager.js';

/** Loads, deduplicates, caches and groups asynchronous game assets. */
export class AssetManager {
  constructor(
    resourceManager,
    {
      maxCacheEntries = 128,
      fetchImpl = globalThis.fetch?.bind(globalThis),
      gltfLoader = null,
      textureLoader = null,
      audioContext = null,
    } = {},
  ) {
    if (!resourceManager)
      throw new TypeError('AssetManager requires a ResourceManager.');
    if (!Number.isInteger(maxCacheEntries) || maxCacheEntries < 1) {
      throw new RangeError('maxCacheEntries must be a positive integer.');
    }
    if (typeof fetchImpl !== 'function') {
      throw new TypeError('AssetManager requires a fetch implementation.');
    }
    this.resourceManager = resourceManager;
    this.maxCacheEntries = maxCacheEntries;
    this.fetch = fetchImpl;
    this.gltfLoader = gltfLoader ?? new GLTFLoader();
    this.textureLoader = textureLoader ?? new TextureLoader();
    this.audioContext = audioContext;
    this.cache = new Map();
    this.pending = new Map();
    this.groups = new Set();
    this.leases = new Set();
    this.sequence = 0;
    this.isDisposed = false;
  }

  /** Loads one asset; repeated or concurrent requests share the same result. */
  async load(type, url, { signal, onProgress } = {}) {
    const entry = await this.loadEntry(type, url, { signal, onProgress });
    this.assertActive();
    this.evictOverflow(entry);
    return entry.asset;
  }

  async loadEntry(type, url, { signal, onProgress, owner = null } = {}) {
    this.assertActive();
    validateRequest(type, url);
    throwIfAborted(signal);
    const key = `${type}:${url}`;
    let entry = this.cache.get(key);
    if (entry) {
      entry.lastUsed = ++this.sequence;
      onProgress?.({ loaded: 1, total: 1, percent: 100, url, type });
      if (owner !== null) this.retainEntry(entry, owner);
      return entry;
    }

    let request = this.pending.get(key);
    if (!request) {
      request = {
        listeners: new Set(),
        controller: new AbortController(),
        consumers: 0,
        settled: false,
        promise: null,
      };
      this.pending.set(key, request);
      request.promise = this.loadAsset(
        type,
        url,
        (progress) => {
          for (const listener of request.listeners) listener(progress);
        },
        request.controller.signal,
      )
        .then((asset) => {
          if (this.isDisposed) {
            disposeAsset(asset, type);
            throw new Error('Asset manager was disposed while loading.');
          }
          const resources = collectAssetResources(asset, type);
          const cacheOwner = Symbol(`asset-cache:${key}`);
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
          entry = {
            key,
            type,
            url,
            asset,
            resources,
            cacheOwner,
            activeReferences: 0,
            lastUsed: ++this.sequence,
          };
          this.cache.set(key, entry);
          return entry;
        })
        .finally(() => {
          request.settled = true;
          this.settleRequest(key, request);
        });
    }
    if (onProgress) request.listeners.add(onProgress);
    request.consumers += 1;
    let cancelled = false;
    try {
      const loaded = await raceWithAbort(request.promise, signal, () => {
        cancelled = true;
        request.consumers -= 1;
        if (request.consumers === 0 && this.pending.get(key) === request) {
          if (request.settled) this.pending.delete(key);
          else request.controller.abort();
        }
      });
      loaded.lastUsed = ++this.sequence;
      if (owner !== null) this.retainEntry(loaded, owner);
      return loaded;
    } finally {
      if (!cancelled) request.consumers -= 1;
      this.settleRequest(key, request);
      if (onProgress) request.listeners.delete(onProgress);
    }
  }

  /** Loads one asset and returns a lease that keeps its resources referenced. */
  async acquire(type, url, options = {}) {
    const owner = Symbol(`asset-lease:${type}:${url}`);
    const entry = await this.loadEntry(type, url, { ...options, owner });
    if (this.isDisposed) {
      entry.activeReferences -= 1;
      this.resourceManager.releaseOwner(owner);
      throw new Error('Asset manager was disposed while acquiring an asset.');
    }
    this.evictOverflow();
    let released = false;
    const lease = {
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
            'Asset lease failed to release cleanly.',
          );
        }
        return true;
      },
    };
    this.leases.add(lease);
    return lease;
  }

  /**
   * Loads a set of `{ type, url }` requests and returns one release lease.
   * The returned assets preserve request order; group resources stay retained
   * until the lease is released.
   */
  async loadGroup(name, requests, { signal, onProgress } = {}) {
    this.assertActive();
    if (typeof name !== 'string' || !name) {
      throw new TypeError('Asset groups require a non-empty name.');
    }
    if (!Array.isArray(requests) || requests.length === 0) {
      throw new TypeError('Asset groups require at least one request.');
    }
    const owner = Symbol(`asset-group:${name}`);
    const retained = [];
    let completed = 0;
    try {
      const results = await Promise.allSettled(
        requests.map(async (request) => {
          const entry = await this.loadEntry(request.type, request.url, {
            signal,
            owner,
            onProgress: (progress) => {
              onProgress?.({
                ...progress,
                group: name,
                completed,
                total: requests.length,
              });
            },
          });
          retained.push(entry);
          if (this.isDisposed) {
            throw new Error(
              'Asset manager was disposed while loading a group.',
            );
          }
          throwIfAborted(signal);
          completed += 1;
          onProgress?.({
            loaded: 1,
            total: 1,
            percent: 100,
            completed,
            group: name,
            url: request.url,
            type: request.type,
          });
          return entry.asset;
        }),
      );
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
      const assets = results.map((result) => result.value);
      this.evictOverflow();
      const group = {
        name,
        assets,
        released: false,
        release: () => this.releaseGroup(group, owner, retained),
      };
      this.groups.add(group);
      return group;
    } catch (error) {
      this.releaseEntries(owner, retained);
      this.evictOverflow();
      throw error;
    }
  }

  async loadAsset(type, url, onProgress, signal) {
    if (type === 'gltf' || type === 'glb') {
      return this.gltfLoader.loadAsync(url, onProgress);
    }
    if (type === 'texture') {
      return this.textureLoader.loadAsync(url, onProgress);
    }
    if (type === 'json' || type === 'audio') {
      const response = await this.fetch(url, { signal });
      if (!response.ok) {
        throw new Error(
          `Unable to load ${type} asset ${url}: HTTP ${response.status}`,
        );
      }
      const bytes = await readResponse(response, (loaded, total) => {
        onProgress?.({
          loaded,
          total,
          percent: total > 0 ? Math.round((loaded / total) * 100) : 0,
          url,
          type,
        });
      });
      if (type === 'json') {
        return JSON.parse(new TextDecoder().decode(bytes));
      }
      const context = this.audioContext ?? createAudioContext();
      this.audioContext = context;
      return context.decodeAudioData(bytes.buffer.slice(0));
    }
    throw new TypeError(`Unsupported asset type: ${type}`);
  }

  releaseGroup(group, owner, entries) {
    if (group.released) return false;
    group.released = true;
    this.groups.delete(group);
    const errors = [];
    try {
      this.releaseEntries(owner, entries);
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
        `Asset group "${group.name}" failed to release cleanly.`,
      );
    }
    return true;
  }

  releaseEntries(owner, entries) {
    const errors = [];
    for (const entry of entries) {
      for (const resource of entry.resources) {
        try {
          this.resourceManager.release(resource, owner);
        } catch (error) {
          errors.push(error);
        }
      }
      entry.activeReferences -= 1;
    }
    entries.length = 0;
    if (errors.length) {
      throw new AggregateError(
        errors,
        'One or more asset resources failed to release.',
      );
    }
  }

  retainEntry(entry, owner) {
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
  }

  settleRequest(key, request) {
    if (
      request.settled &&
      request.consumers === 0 &&
      this.pending.get(key) === request
    ) {
      this.pending.delete(key);
    }
  }

  /** Evicts least-recently-used assets whose group leases have ended. */
  evictOverflow(protectedEntry = null) {
    while (this.cache.size > this.maxCacheEntries) {
      const candidate = [...this.cache.values()]
        .filter(
          (entry) =>
            entry !== protectedEntry &&
            entry.activeReferences === 0 &&
            !this.pending.has(entry.key),
        )
        .sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!candidate) return;
      this.evict(candidate);
    }
  }

  evict(entry) {
    if (entry.activeReferences !== 0 || !this.cache.delete(entry.key))
      return false;
    for (const resource of entry.resources) {
      this.resourceManager.release(resource, entry.cacheOwner);
    }
    if (!entry.resources.size && entry.type === 'audio') {
      entry.asset = null;
    }
    return true;
  }

  /** Returns cache and active group statistics. */
  getStats() {
    let activeAssets = 0;
    for (const entry of this.cache.values()) {
      if (entry.activeReferences > 0) activeAssets += 1;
    }
    return {
      cachedAssets: this.cache.size,
      activeAssets,
      pendingRequests: this.pending.size,
    };
  }

  /** Releases every group and cached asset during engine shutdown. */
  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const request of this.pending.values()) request.controller.abort();
    const errors = [];
    for (const group of this.groups) {
      try {
        group.release();
      } catch (error) {
        errors.push(error);
      }
    }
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
    if (errors.length) {
      throw new AggregateError(
        errors,
        'One or more asset leases failed to release.',
      );
    }
  }

  assertActive() {
    if (this.isDisposed) throw new Error('Asset manager is disposed.');
  }
}

function collectAssetResources(asset, type) {
  const resources = collectThreeResources(asset);
  if (type === 'audio' && asset && typeof asset === 'object') {
    resources.add(asset);
  }
  return resources;
}

function disposeAsset(asset, type) {
  for (const resource of collectAssetResources(asset, type)) {
    if (typeof resource.dispose === 'function') resource.dispose();
    else if (typeof resource.close === 'function') resource.close();
  }
}

function validateRequest(type, url) {
  if (!['gltf', 'glb', 'texture', 'audio', 'json'].includes(type)) {
    throw new TypeError(`Unsupported asset type: ${type}`);
  }
  if (typeof url !== 'string' || !url) {
    throw new TypeError('Asset URLs must be non-empty strings.');
  }
}

async function readResponse(response, onProgress) {
  const total = Number(response.headers?.get('content-length')) || 0;
  if (!response.body?.getReader) {
    const buffer = await response.arrayBuffer();
    onProgress(buffer.byteLength, total || buffer.byteLength);
    return new Uint8Array(buffer);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded, total);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function createAudioContext() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Context)
    throw new Error('Web Audio is unavailable in this environment.');
  return new Context();
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw (
      signal.reason ??
      new DOMException('The operation was aborted.', 'AbortError')
    );
  }
}

function raceWithAbort(promise, signal, onAbort = () => {}) {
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
