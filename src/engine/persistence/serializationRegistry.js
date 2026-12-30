import * as THREE from 'three';
import {
  AngularVelocityComponent,
  PersistentEntityComponent,
  TransformComponent,
  VelocityComponent,
} from '../ecs/components.js';
import {
  AstronomicalCoordinateSystem,
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../coordinates/astronomicalCoordinates.js';
import { CharacterComponent } from '../controllers/characterSystem.js';
import {
  ControlTargetComponent,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../controllers/controllerOwnership.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../controllers/flightSystem.js';
import { ReferenceFrameComponent } from '../coordinates/referenceFrameSystem.js';

/** Explicit codecs for persistent ECS components; runtime IDs are never saved. */
export class SerializationRegistry {
  constructor() {
    this.serializers = new Map();
    this.types = new Map();
  }

  /** Registers a version-stable component identifier and explicit codec. */
  register(id, componentType, { serialize, deserialize } = {}) {
    if (typeof id !== 'string' || !id.trim()) {
      throw new TypeError('Serializer IDs must be non-empty strings.');
    }
    if (typeof componentType !== 'function') {
      throw new TypeError('Serializers require a component constructor.');
    }
    if (typeof serialize !== 'function' || typeof deserialize !== 'function') {
      throw new TypeError(
        'Serializers require serialize and deserialize functions.',
      );
    }
    if (this.serializers.has(id) || this.types.has(componentType)) {
      throw new Error(
        `Serializer ID or component type is already registered: ${id}`,
      );
    }
    const serializer = { id, componentType, serialize, deserialize };
    this.serializers.set(id, serializer);
    this.types.set(componentType, serializer);
    return this;
  }

  /** Serializes entities with PersistentEntityComponent and registered codecs. */
  serializeWorld(world) {
    if (!world?.entities || typeof world.query !== 'function') {
      throw new TypeError('World serialization requires an ECS World.');
    }
    const persistentIds = new Map();
    for (const entity of world.query(PersistentEntityComponent)) {
      const { id } = world.getComponent(entity, PersistentEntityComponent);
      if (persistentIds.has(id)) {
        throw new Error(`Duplicate persistent entity ID: ${id}`);
      }
      persistentIds.set(id, entity);
    }
    const entityIdFor = (entity) => {
      const persistent = world.entities.has(entity)
        ? world.getComponent(entity, PersistentEntityComponent)
        : null;
      if (!persistent) {
        throw new Error(
          `Entity relationship target ${entity} has no persistent ID.`,
        );
      }
      return persistent.id;
    };
    const entities = [...persistentIds]
      .map(([id, entityId]) => {
        const entity = world.getEntity(entityId);
        const components = [];
        for (const [componentType, component] of entity.components) {
          const serializer = this.types.get(componentType);
          if (!serializer) continue;
          const data = serializer.serialize(component, {
            world,
            entityId,
            entityIdFor,
          });
          components.push({
            type: serializer.id,
            data: clonePlainData(data),
          });
        }
        return {
          id,
          name: entity.name ?? null,
          components,
        };
      })
      .sort((left, right) => left.id.localeCompare(right.id));
    return { entities };
  }

  /** Exports the authoritative astronomical frame tree without render-space values. */
  serializeCoordinates(coordinates) {
    if (!(coordinates instanceof AstronomicalCoordinateSystem)) {
      throw new TypeError(
        'Coordinate serialization requires an astronomical coordinate system.',
      );
    }
    return {
      segmentSize: coordinates.segmentSize,
      frames: [...coordinates.frames.values()]
        .map((frame) => ({
          id: frame.id,
          parent: frame.parent,
          position: frame.position.toJSON(),
          rotation: quaternion(frame.rotation),
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    };
  }

  /** Rebuilds the registered astronomical frames from saved segmented poses. */
  restoreCoordinates(coordinates, snapshot) {
    if (!(coordinates instanceof AstronomicalCoordinateSystem)) {
      throw new TypeError(
        'Coordinate restoration requires an astronomical coordinate system.',
      );
    }
    if (
      !snapshot ||
      !Number.isFinite(snapshot.segmentSize) ||
      snapshot.segmentSize <= 0 ||
      !Array.isArray(snapshot.frames)
    ) {
      throw new TypeError('Saved astronomical coordinates are invalid.');
    }
    const records = new Map();
    for (const saved of snapshot.frames) {
      if (
        !saved ||
        typeof saved.id !== 'string' ||
        !saved.id ||
        (saved.parent !== null && typeof saved.parent !== 'string') ||
        records.has(saved.id)
      ) {
        throw new TypeError(
          'Saved astronomical frames have invalid identifiers.',
        );
      }
      const position = SegmentedPosition.fromJSON(saved.position);
      if (position.segmentSize !== snapshot.segmentSize) {
        throw new TypeError(
          'Astronomical frames must use the saved segment size.',
        );
      }
      records.set(saved.id, {
        id: saved.id,
        parent: saved.parent,
        position,
        rotation: readQuaternion(saved.rotation),
      });
    }
    const ordered = [];
    const resolved = new Set();
    const resolving = new Set();
    const visit = (id) => {
      if (resolved.has(id)) return;
      if (resolving.has(id))
        throw new Error('Saved astronomical frames contain a cycle.');
      const frame = records.get(id);
      if (!frame) throw new Error(`Saved astronomical frame is missing: ${id}`);
      resolving.add(id);
      if (frame.parent !== null) visit(frame.parent);
      resolving.delete(id);
      resolved.add(id);
      ordered.push(frame);
    };
    for (const id of records.keys()) visit(id);
    coordinates.segmentSize = snapshot.segmentSize;
    coordinates.frames = new Map(ordered.map((frame) => [frame.id, frame]));
    return coordinates;
  }

  /** Captures only floating-origin bookkeeping; local transforms are saved by ECS codecs. */
  serializeFloatingOrigin(system) {
    if (
      !system?.origin?.isVector3 ||
      !system.lastShift?.isVector3 ||
      !Number.isInteger(system.shiftCount)
    ) {
      throw new TypeError(
        'Floating-origin serialization requires a live system.',
      );
    }
    return {
      origin: vector(system.origin),
      shiftCount: system.shiftCount,
      lastShift: vector(system.lastShift),
      threshold: system.threshold,
      gridSize: system.gridSize,
      automatic: system.automatic,
    };
  }

  /** Restores origin bookkeeping without shifting already-restored local poses. */
  restoreFloatingOrigin(system, snapshot) {
    if (
      !system?.origin?.isVector3 ||
      !snapshot ||
      !Number.isInteger(snapshot.shiftCount) ||
      snapshot.shiftCount < 0 ||
      !Number.isFinite(snapshot.threshold) ||
      snapshot.threshold <= 0 ||
      !Number.isFinite(snapshot.gridSize) ||
      snapshot.gridSize <= 0 ||
      typeof snapshot.automatic !== 'boolean'
    ) {
      throw new TypeError('Saved floating-origin data is invalid.');
    }
    system.origin.copy(readVector(snapshot.origin));
    system.lastShift.copy(readVector(snapshot.lastShift));
    system.shiftCount = snapshot.shiftCount;
    system.threshold = snapshot.threshold;
    system.gridSize = snapshot.gridSize;
    system.automatic = snapshot.automatic;
    return system;
  }

  /**
   * Restores persistent entities in two passes so forward references resolve.
   * Existing entities with matching persistent IDs are updated rather than duplicated.
   */
  restoreWorld(world, snapshot, { removeMissing = false } = {}) {
    validateWorldSnapshot(snapshot);
    const existing = new Map();
    for (const entityId of world.query(PersistentEntityComponent)) {
      const id = world.getComponent(entityId, PersistentEntityComponent).id;
      if (existing.has(id))
        throw new Error(`Duplicate persistent entity ID: ${id}`);
      existing.set(id, entityId);
    }
    const snapshotIds = new Set(snapshot.entities.map((entity) => entity.id));
    const runtimeIds = new Map();
    let nextEntityId = world.nextEntityId;
    for (const savedEntity of snapshot.entities) {
      const currentId = existing.get(savedEntity.id);
      runtimeIds.set(
        savedEntity.id,
        currentId === undefined ? nextEntityId++ : currentId,
      );
    }
    const resolveEntity = (id) => {
      const entityId = runtimeIds.get(id);
      if (entityId === undefined) {
        throw new Error(`Saved relationship refers to unknown entity: ${id}`);
      }
      return entityId;
    };
    const prepared = snapshot.entities.map((savedEntity) => {
      const componentData = new Map();
      for (const entry of savedEntity.components) {
        if (
          !entry ||
          typeof entry.type !== 'string' ||
          componentData.has(entry.type)
        ) {
          throw new TypeError(
            `Invalid or duplicate component on ${savedEntity.id}.`,
          );
        }
        const serializer = this.serializers.get(entry.type);
        if (!serializer)
          throw new Error(`Unsupported saved component type: ${entry.type}`);
        const component = serializer.deserialize(clonePlainData(entry.data), {
          world,
          entityId: runtimeIds.get(savedEntity.id),
          resolveEntity,
        });
        componentData.set(serializer.componentType, component);
      }
      componentData.set(
        PersistentEntityComponent,
        new PersistentEntityComponent(savedEntity.id),
      );
      return { savedEntity, componentData };
    });

    if (removeMissing) {
      for (const [id, entityId] of existing) {
        if (!snapshotIds.has(id)) world.destroyEntity(entityId);
      }
    }
    for (const { savedEntity, componentData } of prepared) {
      const entityId = runtimeIds.get(savedEntity.id);
      if (!existing.has(savedEntity.id) || !world.entities.has(entityId)) {
        const createdId = world.createEntity(savedEntity.name ?? undefined);
        if (createdId !== entityId) {
          throw new Error(
            'World runtime entity allocation changed during restoration.',
          );
        }
      } else {
        world.entities.get(entityId).name = savedEntity.name ?? undefined;
      }
      const current = world.getEntity(entityId).components;
      for (const componentType of this.types.keys()) {
        if (!componentData.has(componentType) && current.has(componentType)) {
          world.removeComponent(entityId, componentType);
        }
      }
      for (const [componentType, component] of componentData) {
        if (componentType !== ReferenceFrameComponent) {
          world.addComponent(entityId, component);
        }
      }
    }
    for (const { savedEntity, componentData } of prepared) {
      const frame = componentData.get(ReferenceFrameComponent);
      if (frame) world.addComponent(runtimeIds.get(savedEntity.id), frame);
    }
    return new Map(runtimeIds);
  }
}

/** Creates the codecs for the engine's persistent movement and ownership state. */
export function createDefaultSerializationRegistry() {
  const registry = new SerializationRegistry();
  registry
    .register('transform', TransformComponent, {
      serialize: (component) => ({
        position: vector(component.position),
        rotation: quaternion(component.rotation),
        scale: vector(component.scale),
      }),
      deserialize: (data) =>
        new TransformComponent({
          position: readVector(data.position),
          rotation: readQuaternion(data.rotation),
          scale: readVector(data.scale),
        }),
    })
    .register('linear-velocity', VelocityComponent, {
      serialize: (component) => ({ velocity: vector(component.velocity) }),
      deserialize: (data) => new VelocityComponent(readVector(data.velocity)),
    })
    .register('angular-velocity', AngularVelocityComponent, {
      serialize: (component) => ({ velocity: vector(component.velocity) }),
      deserialize: (data) =>
        new AngularVelocityComponent(readVector(data.velocity)),
    })
    .register('astronomical-position', AstronomicalPositionComponent, {
      serialize: (component) => ({
        position: component.position.toJSON(),
        frameId: component.frameId,
      }),
      deserialize: (data) =>
        new AstronomicalPositionComponent(
          SegmentedPosition.fromJSON(data.position),
          data.frameId,
        ),
    })
    .register('reference-frame', ReferenceFrameComponent, {
      serialize: (component, context) => ({
        parent: context.entityIdFor(component.parent),
        position: vector(component.position),
        rotation: quaternion(component.rotation),
      }),
      deserialize: (data, context) =>
        new ReferenceFrameComponent(
          context.resolveEntity(data.parent),
          readVector(data.position),
          readQuaternion(data.rotation),
        ),
    })
    .register('character', CharacterComponent, {
      serialize: (component) => ({
        config: {
          ...component.config,
          gravity: vector(component.config.gravity),
        },
        velocity: vector(component.velocity),
        grounded: component.grounded,
        crouched: component.crouched,
        yaw: component.yaw,
        pitch: component.pitch,
        speed: component.speed,
      }),
      deserialize: (data) => {
        assertComponentConfig(data.config, 'character');
        const config = {
          ...data.config,
          gravity: readVector(data.config.gravity),
        };
        const component = new CharacterComponent(config);
        component.velocity.copy(readVector(data.velocity));
        component.grounded = boolean(data.grounded, 'character grounded');
        component.crouched = boolean(data.crouched, 'character crouched');
        component.yaw = finiteNumber(data.yaw, 'character yaw');
        component.pitch = finiteNumber(data.pitch, 'character pitch');
        component.speed = finiteNumber(data.speed, 'character speed');
        return component;
      },
    })
    .register('spaceship-flight', SpaceshipFlightComponent, {
      serialize: (component) => ({
        config: { ...component.config },
        speed: component.externalMovement ? 0 : component.speed,
        strafeVelocity:
          component.externalMovement || component.motionLocked
            ? [0, 0]
            : component.strafeVelocity.toArray(),
        steering: vector(component.steering),
        bank: component.bank,
      }),
      deserialize: (data) => {
        assertComponentConfig(data.config, 'spaceship flight', false);
        const component = new SpaceshipFlightComponent(data.config);
        component.speed = finiteNumber(data.speed, 'spaceship speed');
        if (data.strafeVelocity !== undefined) {
          if (
            !Array.isArray(data.strafeVelocity) ||
            data.strafeVelocity.length !== 2
          ) {
            throw new TypeError('Invalid spaceship strafe velocity.');
          }
          component.strafeVelocity.set(
            finiteNumber(data.strafeVelocity[0], 'spaceship strafe velocity'),
            finiteNumber(data.strafeVelocity[1], 'spaceship strafe velocity'),
          );
        }
        component.steering.copy(readVector(data.steering));
        component.bank = finiteNumber(data.bank, 'spaceship bank');
        return component;
      },
    })
    .register('spaceship-state', SpaceshipStateComponent, {
      serialize: (component) => ({
        state: component.state,
        liftoffSpeed: component.liftoffSpeed,
        landingSpeed: component.landingSpeed,
        landingPosition: component.landingPosition
          ? vector(component.landingPosition)
          : null,
        landingRadius: component.landingRadius,
      }),
      deserialize: (data) => {
        if (
          ![
            SpaceshipStateComponent.LANDED,
            SpaceshipStateComponent.TAKING_OFF,
            SpaceshipStateComponent.IN_FLIGHT,
            SpaceshipStateComponent.LANDING,
          ].includes(data.state)
        ) {
          throw new TypeError('Saved spaceship state is unsupported.');
        }
        finiteNumber(data.liftoffSpeed, 'spaceship liftoff speed');
        finiteNumber(data.landingSpeed, 'spaceship landing speed');
        finiteNumber(data.landingRadius, 'spaceship landing radius');
        return new SpaceshipStateComponent({
          ...data,
          landingPosition: data.landingPosition
            ? readVector(data.landingPosition)
            : null,
        });
      },
    })
    .register('vehicle-collision', VehicleCollisionComponent, {
      serialize: (component) => ({
        halfExtents: vector(component.halfExtents),
        maxSweepStep: component.maxSweepStep,
      }),
      deserialize: (data) =>
        new VehicleCollisionComponent({
          halfExtents: readVector(data.halfExtents),
          maxSweepStep: data.maxSweepStep,
        }),
    })
    .register('pilot-seat', PilotSeatComponent, {
      serialize: (component, context) => ({
        position: vector(component.position),
        rotation: quaternion(component.rotation),
        context: component.context,
        occupant:
          component.occupant === null
            ? null
            : context.entityIdFor(component.occupant),
        exitPositions: component.exitPositions.map(vector),
      }),
      deserialize: (data, context) => {
        if (typeof data.context !== 'string' || !data.context) {
          throw new TypeError('Saved pilot seats require an input context.');
        }
        const seat = new PilotSeatComponent({
          position: readVector(data.position),
          rotation: readQuaternion(data.rotation),
          context: data.context,
          exitPositions: data.exitPositions.map(readVector),
        });
        seat.occupant =
          data.occupant === null ? null : context.resolveEntity(data.occupant);
        return seat;
      },
    })
    .register('player-controller', PlayerControllerComponent, {
      serialize: (component, context) => ({
        characterContext: component.characterContext,
        target:
          component.target === null
            ? null
            : context.entityIdFor(component.target),
        seat:
          component.seat === null ? null : context.entityIdFor(component.seat),
      }),
      deserialize: (data, context) => {
        if (
          typeof data.characterContext !== 'string' ||
          !data.characterContext
        ) {
          throw new TypeError(
            'Saved player controllers require an input context.',
          );
        }
        const controller = new PlayerControllerComponent(data.characterContext);
        controller.target =
          data.target === null ? null : context.resolveEntity(data.target);
        controller.seat =
          data.seat === null ? null : context.resolveEntity(data.seat);
        return controller;
      },
    })
    .register('control-target', ControlTargetComponent, {
      serialize: (component, context) => ({
        owner:
          component.owner === null
            ? null
            : context.entityIdFor(component.owner),
      }),
      deserialize: (data, context) => {
        const target = new ControlTargetComponent();
        target.owner =
          data.owner === null ? null : context.resolveEntity(data.owner);
        return target;
      },
    })
    .register('persistent-entity', PersistentEntityComponent, {
      serialize: (component) => ({ id: component.id }),
      deserialize: (data) => new PersistentEntityComponent(data.id),
    });
  return registry;
}

function validateWorldSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.entities)) {
    throw new TypeError('World snapshots require an entities array.');
  }
  const ids = new Set();
  for (const entity of snapshot.entities) {
    if (
      !entity ||
      typeof entity.id !== 'string' ||
      !entity.id.trim() ||
      ids.has(entity.id) ||
      (entity.name !== null && typeof entity.name !== 'string') ||
      !Array.isArray(entity.components)
    ) {
      throw new TypeError(
        'World snapshot contains an invalid or duplicate entity.',
      );
    }
    ids.add(entity.id);
    const componentTypes = new Set();
    for (const component of entity.components) {
      if (
        !component ||
        typeof component.type !== 'string' ||
        !component.type ||
        componentTypes.has(component.type) ||
        !Object.hasOwn(component, 'data')
      ) {
        throw new TypeError(
          `Persistent entity "${entity.id}" has an invalid component.`,
        );
      }
      componentTypes.add(component.type);
    }
  }
}

function clonePlainData(value) {
  assertPlainData(value);
  return value === undefined ? undefined : structuredClone(value);
}

function assertPlainData(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || seen.has(value)) {
    throw new TypeError('Serialized data must be finite, acyclic JSON data.');
  }
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new TypeError(
      'Serialized data must contain only plain objects and arrays.',
    );
  }
  seen.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    assertPlainData(child, seen);
  }
  seen.delete(value);
}

function vector(value) {
  return value.toArray();
}

function quaternion(value) {
  return value.toArray();
}

function readVector(value) {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !value.every(Number.isFinite)
  ) {
    throw new TypeError('Serialized vectors require three finite numbers.');
  }
  return new THREE.Vector3(...value);
}

function readQuaternion(value) {
  if (
    !Array.isArray(value) ||
    value.length !== 4 ||
    !value.every(Number.isFinite)
  ) {
    throw new TypeError('Serialized quaternions require four finite numbers.');
  }
  const result = new THREE.Quaternion(...value);
  if (result.lengthSq() < Number.EPSILON) {
    throw new TypeError('Serialized quaternions cannot have zero length.');
  }
  return result.normalize();
}

function finiteNumber(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite.`);
  return value;
}

function assertComponentConfig(config, name, vectorGravity = true) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError(`Saved ${name} configuration must be an object.`);
  }
  for (const [key, value] of Object.entries(config)) {
    if (key === 'gravity' && vectorGravity) {
      readVector(value);
    } else if (
      typeof value !== 'boolean' &&
      !(typeof value === 'number' && Number.isFinite(value))
    ) {
      throw new TypeError(
        `Saved ${name} configuration contains invalid "${key}".`,
      );
    }
  }
}

function boolean(value, name) {
  if (typeof value !== 'boolean')
    throw new TypeError(`${name} must be boolean.`);
  return value;
}
