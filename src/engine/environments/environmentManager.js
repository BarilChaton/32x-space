import { TransformComponent } from '../ecs/components.js';
import { ReferenceFrameComponent } from '../coordinates/referenceFrameSystem.js';

export const ENVIRONMENT_STATES = Object.freeze({
  UNLOADED: 'Unloaded',
  PREPARING: 'Preparing',
  READY: 'Ready',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  UNLOADING: 'Unloading',
  FAILED: 'Failed',
});

/**
 * Owns logical locations within an existing ECS world. Preparation callbacks
 * must register each acquired object with their scope before awaiting again.
 */
export class EnvironmentManager {
  constructor({ world, resourceManager, frames = null }) {
    if (!world || !resourceManager) {
      throw new TypeError('EnvironmentManager requires a world and resources.');
    }
    this.world = world;
    this.resources = resourceManager;
    this.frames = frames;
    this.environments = new Map();
    this.entityOwners = new Map();
    this.disposed = false;
  }

  /** Registers a location. Its parent, if any, must already be registered. */
  register(
    id,
    { parent = null, prepare = () => {}, activate = () => {} } = {},
  ) {
    this.assertActive();
    if (typeof id !== 'string' || !id || this.environments.has(id)) {
      throw new Error('Environment IDs must be unique nonempty strings.');
    }
    if (parent !== null) this.require(parent);
    if (typeof prepare !== 'function' || typeof activate !== 'function') {
      throw new TypeError('Environment lifecycle callbacks must be functions.');
    }
    const record = {
      id,
      parent,
      prepare,
      activate,
      state: ENVIRONMENT_STATES.UNLOADED,
      error: null,
      scope: null,
      controller: null,
      revision: 0,
    };
    this.environments.set(id, record);
    return record;
  }

  /** Prepares rendering and collision resources without stopping the game loop. */
  async prepare(id, { signal } = {}) {
    this.assertActive();
    const record = this.require(id);
    if (
      record.state === ENVIRONMENT_STATES.READY ||
      record.state === ENVIRONMENT_STATES.ACTIVE ||
      record.state === ENVIRONMENT_STATES.SUSPENDED
    )
      return record;
    if (
      record.state !== ENVIRONMENT_STATES.UNLOADED &&
      record.state !== ENVIRONMENT_STATES.FAILED
    )
      throw new Error(`Cannot prepare ${id} while ${record.state}.`);
    if (record.parent !== null) {
      const parent = this.require(record.parent);
      if (
        parent.state !== ENVIRONMENT_STATES.READY &&
        parent.state !== ENVIRONMENT_STATES.ACTIVE &&
        parent.state !== ENVIRONMENT_STATES.SUSPENDED
      )
        throw new Error(`Parent environment ${record.parent} is not ready.`);
    }
    if (signal?.aborted) throw abortError();
    const revision = ++record.revision;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    record.controller = controller;
    record.error = null;
    record.state = ENVIRONMENT_STATES.PREPARING;
    const scope = new EnvironmentScope(this, record, revision, controller);
    record.scope = scope;
    try {
      await runUntilAborted(
        () => record.prepare(scope, controller.signal),
        controller.signal,
      );
      scope.assertCurrent();
      record.state = ENVIRONMENT_STATES.READY;
      return record;
    } catch (error) {
      if (record.revision === revision) {
        record.controller = null;
        const cancelled = controller.signal.aborted;
        const errors = scope.cleanup();
        record.scope = null;
        record.error = errors.length
          ? new AggregateError([error, ...errors], `Failed to prepare ${id}.`)
          : error;
        record.state =
          cancelled && !errors.length
            ? ENVIRONMENT_STATES.UNLOADED
            : ENVIRONMENT_STATES.FAILED;
        throw record.error;
      }
      throw controller.signal.aborted ? abortError() : error;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (record.revision === revision) record.controller = null;
    }
  }

  /** Activates a prepared environment; activation may itself be asynchronous. */
  async activate(id, { signal } = {}) {
    this.assertActive();
    const record = this.require(id);
    if (record.state === ENVIRONMENT_STATES.ACTIVE) return record;
    if (record.state === ENVIRONMENT_STATES.SUSPENDED) {
      if (signal?.aborted) throw abortError();
      record.state = ENVIRONMENT_STATES.ACTIVE;
      return record;
    }
    if (record.state !== ENVIRONMENT_STATES.READY || record.controller) {
      throw new Error(`Environment ${id} is not ready to activate.`);
    }
    if (signal?.aborted) throw abortError();
    const revision = record.revision;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    record.controller = controller;
    try {
      await runUntilAborted(
        () => record.activate(record.scope, controller.signal),
        controller.signal,
      );
      if (controller.signal.aborted) throw abortError();
      record.scope.assertCurrent();
      record.state = ENVIRONMENT_STATES.ACTIVE;
      return record;
    } catch (error) {
      if (record.revision === revision) {
        const cancelled = controller.signal.aborted;
        const errors = record.scope.cleanup();
        record.scope = null;
        record.error = errors.length
          ? new AggregateError([error, ...errors], `Failed to activate ${id}.`)
          : error;
        record.state =
          cancelled && !errors.length
            ? ENVIRONMENT_STATES.UNLOADED
            : ENVIRONMENT_STATES.FAILED;
        throw record.error;
      }
      throw controller.signal.aborted ? abortError() : error;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (record.revision === revision) record.controller = null;
    }
  }

  /** Pauses environment-owned systems without removing its world objects. */
  suspend(id) {
    const record = this.require(id);
    if (record.state !== ENVIRONMENT_STATES.ACTIVE) {
      throw new Error(`Environment ${id} is not active.`);
    }
    record.state = ENVIRONMENT_STATES.SUSPENDED;
  }

  /**
   * Transfers existing persistent entities as a group without recreating them.
   * Root entities can optionally be attached to a destination frame.
   */
  transfer(entities, destination, { frame } = {}) {
    this.assertActive();
    const target = this.require(destination);
    if (target.state !== ENVIRONMENT_STATES.ACTIVE) {
      throw new Error('Destination environment must be active.');
    }
    if (!Array.isArray(entities) || !entities.length) {
      throw new TypeError('Transfer requires a nonempty entity array.');
    }
    const selected = new Set(entities);
    if (selected.size !== entities.length) throw new Error('Duplicate entity.');
    for (const entity of entities) {
      const source = this.entityOwners.get(entity);
      if (!source?.persistent.has(entity) || !this.world.entities.has(entity)) {
        throw new Error(`Entity ${entity} is not a managed persistent entity.`);
      }
      const attached = this.world.getComponent(entity, ReferenceFrameComponent);
      if (attached && !selected.has(attached.parent) && frame === undefined) {
        throw new Error(
          'Transfer must include the parent frame or specify a frame.',
        );
      }
    }
    if (frame !== undefined && !this.frames) {
      throw new Error('Frame transfers require a reference frame system.');
    }
    if (frame !== undefined && frame !== null) {
      if (selected.has(frame))
        throw new Error('Destination frame is being transferred.');
      if (!this.world.getComponent(frame, TransformComponent)) {
        throw new Error('Destination frame requires a transform.');
      }
      let ancestor = frame;
      while (ancestor !== null) {
        if (selected.has(ancestor)) throw new Error('Reference frame cycle.');
        ancestor =
          this.world.getComponent(ancestor, ReferenceFrameComponent)?.parent ??
          null;
      }
    }
    if (frame !== undefined) {
      for (const entity of entities) {
        if (!this.world.getComponent(entity, TransformComponent)) {
          throw new Error('Frame transfers require transforms.');
        }
      }
      this.frames.sync();
    }
    if (frame !== undefined) {
      for (const entity of entities) {
        const attached = this.world.getComponent(
          entity,
          ReferenceFrameComponent,
        );
        if (attached && selected.has(attached.parent)) continue;
        if (frame === null) {
          if (attached) this.frames.detach(entity);
        } else {
          this.frames.attach(entity, frame);
        }
      }
    }
    for (const entity of entities) {
      const source = this.entityOwners.get(entity);
      source.entities.delete(entity);
      source.persistent.delete(entity);
      target.scope.entities.add(entity);
      target.scope.persistent.add(entity);
      this.entityOwners.set(entity, target.scope);
    }
  }

  /** Unloads a location. Children and persistent entities prevent accidental loss. */
  unload(id, { children = false } = {}) {
    this.assertActive();
    const record = this.require(id);
    this.assertUnloadable(record, children);
    this.unloadRecord(record, children);
  }

  assertUnloadable(record, children) {
    if (record.scope) {
      for (const entity of record.scope.persistent) {
        if (!this.world.entities.has(entity)) {
          record.scope.persistent.delete(entity);
          record.scope.entities.delete(entity);
          this.entityOwners.delete(entity);
        }
      }
    }
    const dependents = [...this.environments.values()].filter(
      (child) =>
        child.parent === record.id &&
        child.state !== ENVIRONMENT_STATES.UNLOADED,
    );
    if (dependents.length && !children) {
      throw new Error(`Environment ${record.id} has loaded children.`);
    }
    if (children) {
      for (const child of dependents) this.assertUnloadable(child, true);
    }
    if (record.scope?.persistent.size) {
      throw new Error(`Environment ${record.id} contains persistent entities.`);
    }
  }

  unloadRecord(record, children) {
    if (children) {
      for (const child of this.environments.values()) {
        if (
          child.parent === record.id &&
          child.state !== ENVIRONMENT_STATES.UNLOADED
        ) {
          this.unloadRecord(child, true);
        }
      }
    }
    if (record.state === ENVIRONMENT_STATES.UNLOADED) return;
    ++record.revision;
    record.controller?.abort();
    record.controller = null;
    record.state = ENVIRONMENT_STATES.UNLOADING;
    const errors = record.scope?.cleanup() ?? [];
    record.scope = null;
    record.error = errors.length
      ? new AggregateError(errors, `Failed to unload ${record.id}.`)
      : null;
    record.state = errors.length
      ? ENVIRONMENT_STATES.FAILED
      : ENVIRONMENT_STATES.UNLOADED;
    if (record.error) throw record.error;
  }

  /** Returns a registered environment's live lifecycle record. */
  get(id) {
    return this.require(id);
  }

  /** Reports environment and shared resource usage. */
  getStats() {
    return {
      environments: [...this.environments.values()].map((record) => ({
        id: record.id,
        parent: record.parent,
        state: record.state,
        entities: record.scope?.entities.size ?? 0,
        persistent: record.scope?.persistent.size ?? 0,
      })),
      resources: this.resources.getStats(),
    };
  }

  /** Releases all environments. Persistent entities remain owned by the world. */
  dispose() {
    if (this.disposed) return;
    const errors = [];
    for (const record of [...this.environments.values()].reverse()) {
      if (record.scope) {
        for (const entity of record.scope.persistent) {
          record.scope.entities.delete(entity);
          this.entityOwners.delete(entity);
        }
        record.scope.persistent.clear();
      }
      try {
        this.unload(record.id, { children: true });
      } catch (error) {
        errors.push(error);
      }
    }
    this.disposed = true;
    if (errors.length)
      throw new AggregateError(errors, 'Environment cleanup failed.');
  }

  require(id) {
    const record = this.environments.get(id);
    if (!record) throw new Error(`Unknown environment: ${id}`);
    return record;
  }

  assertActive() {
    if (this.disposed) throw new Error('Environment manager is disposed.');
  }
}

class EnvironmentScope {
  constructor(manager, record, revision, controller) {
    this.manager = manager;
    this.record = record;
    this.revision = revision;
    this.controller = controller;
    this.entities = new Set();
    this.persistent = new Set();
    this.cleanups = [];
    this.owner = Symbol(`environment:${record.id}`);
    this.closed = false;
  }

  assertCurrent() {
    if (
      this.closed ||
      this.controller.signal.aborted ||
      this.record.revision !== this.revision ||
      this.manager.disposed
    )
      throw abortError();
  }

  /** Registers an existing entity; persistent entities must be transferred before unload. */
  ownEntity(entity, { persistent = false } = {}) {
    this.assertCurrent();
    this.manager.world.getEntity(entity);
    if (this.manager.entityOwners.has(entity)) {
      throw new Error(`Entity ${entity} already has an environment.`);
    }
    this.entities.add(entity);
    if (persistent) this.persistent.add(entity);
    this.manager.entityOwners.set(entity, this);
    return entity;
  }

  /** Acquires a resource under this environment's ResourceManager owner. */
  acquire(resource) {
    this.assertCurrent();
    return this.manager.resources.acquire(resource, this.owner);
  }

  /** Registers synchronous cleanup for leases, colliders, streamers or scene objects. */
  defer(cleanup) {
    this.assertCurrent();
    if (typeof cleanup !== 'function')
      throw new TypeError('Cleanup must be a function.');
    this.cleanups.push(cleanup);
  }

  /** Retains an asynchronous lease, releasing it if the scope has been cancelled. */
  async retainLease(promise) {
    const lease = await promise;
    if (!lease || typeof lease.release !== 'function') {
      throw new TypeError('An environment lease requires a release method.');
    }
    try {
      this.assertCurrent();
    } catch (error) {
      lease.release();
      throw error;
    }
    this.defer(() => lease.release());
    return lease;
  }

  /** Registers a system that only updates while this environment is active. */
  addSystem(system) {
    this.assertCurrent();
    const record = this.record;
    const wrapper = {
      initialize: (world) => system.initialize?.(world),
      fixedUpdate: (...args) => {
        if (record.state === ENVIRONMENT_STATES.ACTIVE)
          system.fixedUpdate?.(...args);
      },
      update: (...args) => {
        if (record.state === ENVIRONMENT_STATES.ACTIVE)
          system.update?.(...args);
      },
      onEntityDestroyed: (...args) => system.onEntityDestroyed?.(...args),
      onComponentRemoved: (...args) => system.onComponentRemoved?.(...args),
      dispose: () => system.dispose?.(),
    };
    try {
      this.manager.world.addSystem(wrapper);
    } catch (error) {
      if (this.manager.world.systems.includes(wrapper)) {
        try {
          this.manager.world.removeSystem(wrapper);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            'System initialization failed.',
          );
        }
      }
      throw error;
    }
    this.defer(() => this.manager.world.removeSystem(wrapper));
    return system;
  }

  cleanup() {
    if (this.closed) return [];
    this.closed = true;
    this.controller.abort();
    const errors = [];
    for (const cleanup of this.cleanups.reverse()) {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    for (const entity of this.entities) {
      this.manager.entityOwners.delete(entity);
      if (!this.manager.world.entities.has(entity)) continue;
      try {
        this.manager.world.destroyEntity(entity);
      } catch (error) {
        errors.push(error);
      }
    }
    try {
      this.manager.resources.releaseOwner(this.owner);
    } catch (error) {
      errors.push(error);
    }
    this.entities.clear();
    this.persistent.clear();
    this.cleanups.length = 0;
    return errors;
  }
}

function abortError() {
  return new DOMException('Environment operation was cancelled.', 'AbortError');
}

async function runUntilAborted(callback, signal) {
  if (signal.aborted) throw abortError();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(abortError());
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        if (signal.aborted) throw abortError();
        return callback();
      }),
      cancelled,
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
