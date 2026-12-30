import {
  MeshRendererComponent,
  TransformComponent,
} from '../ecs/components.js';
import { ReferenceFrameComponent } from '../coordinates/referenceFrameSystem.js';
import {
  collectThreeResources,
  ResourceManager,
} from '../assets/resourceManager.js';

/** Keeps ECS transforms and their Three.js objects synchronized. */
export class RenderSystem {
  constructor(scene, resourceManager = null) {
    this.scene = scene;
    this.resourceManager = resourceManager ?? new ResourceManager();
    this.ownsResourceManager = resourceManager === null;
    this.renderedObjects = new Map();
    this.entityResources = new Map();
    this.entityOwners = new Map();
    this.pendingDisposal = new Map();
  }

  initialize(world) {
    this.world = world;
  }

  fixedUpdate() {
    for (const entityId of this.world.query(TransformComponent)) {
      this.world
        .getComponent(entityId, TransformComponent)
        .capturePreviousPose();
      this.world
        .getComponent(entityId, ReferenceFrameComponent)
        ?.capturePreviousPose();
    }
  }

  update(_delta, _input, interpolationAlpha = 1) {
    const currentEntities = new Set(
      this.world.query(TransformComponent, MeshRendererComponent),
    );

    for (const [entityId, object] of this.renderedObjects) {
      if (!currentEntities.has(entityId)) {
        this.detachEntity(entityId, object);
      }
    }

    for (const entityId of currentEntities) {
      const renderer = this.world.getComponent(entityId, MeshRendererComponent);
      const object = renderer.object;
      if (this.renderedObjects.get(entityId) !== object) {
        this.detachEntity(entityId, this.renderedObjects.get(entityId));
        this.scene.add(object);
        this.renderedObjects.set(entityId, object);
        const resources = collectThreeResources(object);
        const owner = Symbol(`render-entity:${entityId}`);
        const acquired = [];
        try {
          for (const resource of resources) {
            this.resourceManager.acquire(resource, owner);
            acquired.push(resource);
          }
        } catch (error) {
          for (const resource of acquired) {
            this.resourceManager.release(resource, owner);
          }
          this.scene.remove(object);
          this.renderedObjects.delete(entityId);
          throw error;
        }
        this.entityResources.set(entityId, resources);
        this.entityOwners.set(entityId, owner);
      }

      const pose = this.getInterpolatedTransform(entityId, interpolationAlpha);
      object.position.copy(pose.position);
      object.quaternion.copy(pose.rotation);
      object.scale.copy(pose.scale);
    }
    this.disposeUnusedResources();
  }

  /** Returns a render-only world pose without changing authoritative transforms. */
  getInterpolatedTransform(entityId, alpha = 1) {
    if (!this.world.entities.has(entityId)) {
      throw new Error(`Entity ${entityId} does not exist.`);
    }
    const cache = new Map();
    const resolving = new Set();
    const interpolate = (id) => {
      if (cache.has(id)) return cache.get(id);
      if (resolving.has(id)) throw new Error('Reference frame cycle.');
      resolving.add(id);
      const transform = this.world.getComponent(id, TransformComponent);
      if (!transform) throw new Error(`Entity ${id} requires a transform.`);
      const frame = this.world.getComponent(id, ReferenceFrameComponent);
      const pose = {
        position: new transform.position.constructor(),
        rotation: new transform.rotation.constructor(),
        scale: new transform.scale.constructor(),
      };
      pose.scale.lerpVectors(transform.previousScale, transform.scale, alpha);
      if (frame) {
        const parent = interpolate(frame.parent);
        const localPosition = frame.previousPosition
          .clone()
          .lerp(frame.position, alpha);
        const localRotation = frame.previousRotation
          .clone()
          .slerp(frame.rotation, alpha);
        pose.position.copy(localPosition).applyQuaternion(parent.rotation);
        pose.position.add(parent.position);
        pose.rotation.copy(parent.rotation).multiply(localRotation).normalize();
      } else {
        pose.position.lerpVectors(
          transform.previousPosition,
          transform.position,
          alpha,
        );
        pose.rotation
          .copy(transform.previousRotation)
          .slerp(transform.rotation, alpha)
          .normalize();
      }
      resolving.delete(id);
      cache.set(id, pose);
      return pose;
    };
    return interpolate(entityId);
  }

  /** Snaps render history to the authoritative pose after a teleport. */
  resetInterpolation(entityId) {
    const transform = this.world.getComponent(entityId, TransformComponent);
    if (!transform) throw new Error(`Entity ${entityId} requires a transform.`);
    transform.capturePreviousPose();
    this.world
      .getComponent(entityId, ReferenceFrameComponent)
      ?.capturePreviousPose();
  }

  onComponentRemoved(entityId, componentType) {
    if (componentType === MeshRendererComponent) {
      this.detachEntity(entityId, this.renderedObjects.get(entityId));
    }
  }

  onEntityDestroyed(entityId) {
    this.detachEntity(entityId, this.renderedObjects.get(entityId));
  }

  detachEntity(entityId, object) {
    if (object) {
      this.scene.remove(object);
    }
    this.renderedObjects.delete(entityId);
    const resources = this.entityResources.get(entityId);
    if (!resources) {
      return;
    }

    this.entityResources.delete(entityId);
    const owner = this.entityOwners.get(entityId);
    this.entityOwners.delete(entityId);
    for (const resource of resources) {
      if (this.resourceManager.getReferenceCount(resource) === 1) {
        this.pendingDisposal.set(resource, owner);
      } else this.resourceManager.release(resource, owner);
    }
  }

  disposeUnusedResources() {
    // Walking the whole scene is costly, so only do it when something is queued.
    if (this.pendingDisposal.size === 0) return;
    const sceneResources = getSceneResources(this.scene);
    for (const [resource, owner] of this.pendingDisposal) {
      if (sceneResources.has(resource)) continue;
      this.resourceManager.release(resource, owner);
      this.pendingDisposal.delete(resource);
    }
  }

  dispose() {
    for (const [entityId, object] of this.renderedObjects) {
      this.detachEntity(entityId, object);
    }
    this.disposeUnusedResources();
    if (this.ownsResourceManager) this.resourceManager.dispose();
    this.world = null;
  }
}

function getSceneResources(scene) {
  const resources = collectThreeResources(scene);
  if (scene.background?.isTexture) {
    resources.add(scene.background);
  }
  if (scene.environment?.isTexture) {
    resources.add(scene.environment);
  }
  return resources;
}
