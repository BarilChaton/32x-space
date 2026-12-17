/**
 * Stores entities and components and dispatches lifecycle calls to systems.
 */
export class World {
  constructor() {
    this.entities = new Map();
    this.systems = [];
    this.nextEntityId = 1;
    this.isInitialized = false;
    this.isDisposed = false;
  }

  /** Creates an entity and returns its unique ID. */
  createEntity(name) {
    this.assertActive();
    if (name !== undefined && typeof name !== 'string') {
      throw new TypeError('Entity names must be strings.');
    }

    const entityId = this.nextEntityId++;
    this.entities.set(entityId, {
      name,
      components: new Map(),
    });
    return entityId;
  }

  /** Destroys an entity and notifies systems so they can release entity state. */
  destroyEntity(entityId) {
    this.assertActive();
    const entity = this.entities.get(entityId);
    if (!entity) {
      return false;
    }

    for (const system of this.systems) {
      system.onEntityDestroyed?.(entityId, entity.components, this);
    }
    this.entities.delete(entityId);
    return true;
  }

  /** Adds or replaces a component, keyed by its constructor. */
  addComponent(entityId, component) {
    this.assertActive();
    const entity = this.getEntity(entityId);
    if (!component || typeof component !== 'object') {
      throw new TypeError('Components must be objects.');
    }

    const componentType = component.constructor;
    const previousComponent = entity.components.get(componentType);
    if (previousComponent) {
      for (const system of this.systems) {
        system.onComponentRemoved?.(
          entityId,
          componentType,
          previousComponent,
          this,
        );
      }
    }
    entity.components.set(componentType, component);
    return component;
  }

  /** Removes a component by its constructor and reports whether it existed. */
  removeComponent(entityId, componentType) {
    this.assertActive();
    const entity = this.getEntity(entityId);
    const component = entity.components.get(componentType);
    if (!component) {
      return false;
    }

    for (const system of this.systems) {
      system.onComponentRemoved?.(entityId, componentType, component, this);
    }
    return entity.components.delete(componentType);
  }

  /** Returns an entity's component, or undefined when it does not have one. */
  getComponent(entityId, componentType) {
    return this.getEntity(entityId).components.get(componentType);
  }

  /** Returns IDs of entities containing every requested component type. */
  query(...componentTypes) {
    this.assertActive();
    return [...this.entities]
      .filter(([, entity]) =>
        componentTypes.every((componentType) =>
          entity.components.has(componentType),
        ),
      )
      .map(([entityId]) => entityId);
  }

  /** Returns an entity's optional name. */
  getEntityName(entityId) {
    return this.getEntity(entityId).name;
  }

  /** Registers a system and initializes it immediately if the world is active. */
  addSystem(system) {
    this.assertActive();
    if (!system || typeof system !== 'object') {
      throw new TypeError('Systems must be objects.');
    }
    if (this.systems.includes(system)) {
      throw new Error('System is already registered.');
    }

    this.systems.push(system);
    if (this.isInitialized) {
      system.initialize?.(this);
    }
    return system;
  }

  /** Unregisters and disposes a system by instance or constructor. */
  removeSystem(systemOrType) {
    this.assertActive();
    const system = this.systems.find(
      (candidate) =>
        candidate === systemOrType ||
        (typeof systemOrType === 'function' &&
          candidate instanceof systemOrType),
    );
    if (!system) {
      return false;
    }

    system.dispose?.();
    this.systems.splice(this.systems.indexOf(system), 1);
    return true;
  }

  /** Initializes registered systems once. */
  initialize() {
    this.assertActive();
    if (this.isInitialized) {
      return;
    }

    this.isInitialized = true;
    for (const system of this.systems) {
      system.initialize?.(this);
    }
  }

  /** Advances all systems by one fixed simulation step. */
  fixedUpdate(delta, input) {
    this.assertActive();
    for (const system of this.systems) {
      system.fixedUpdate?.(delta, input);
    }
  }

  /** Updates systems once per rendered frame. */
  update(delta, input, interpolationAlpha = 1) {
    this.assertActive();
    for (const system of this.systems) {
      system.update?.(delta, input, interpolationAlpha);
    }
  }

  /** Disposes all entities and systems. */
  dispose() {
    if (this.isDisposed) {
      return;
    }

    for (const entityId of this.entities.keys()) {
      const entity = this.entities.get(entityId);
      for (const system of this.systems) {
        system.onEntityDestroyed?.(entityId, entity.components, this);
      }
    }
    this.entities.clear();
    for (const system of this.systems) {
      system.dispose?.();
    }
    this.systems.length = 0;
    this.isDisposed = true;
  }

  assertActive() {
    if (this.isDisposed) {
      throw new Error('Cannot use a disposed world.');
    }
  }

  getEntity(entityId) {
    const entity = this.entities.get(entityId);
    if (!entity) {
      throw new Error(`Entity ${entityId} does not exist.`);
    }
    return entity;
  }
}
