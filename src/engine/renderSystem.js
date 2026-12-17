import { MeshRendererComponent, TransformComponent } from './components.js';
import { ReferenceFrameComponent } from './referenceFrameSystem.js';

/** Keeps ECS transforms and their Three.js objects synchronized. */
export class RenderSystem {
  constructor(scene) {
    this.scene = scene;
    this.renderedObjects = new Map();
    this.entityResources = new Map();
    this.resourceUsers = new Map();
    this.pendingDisposal = new Set();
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
        const resources = getObjectResources(object);
        this.entityResources.set(entityId, resources);
        for (const resource of resources) {
          this.pendingDisposal.delete(resource);
          this.resourceUsers.set(
            resource,
            (this.resourceUsers.get(resource) ?? 0) + 1,
          );
        }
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
    for (const resource of resources) {
      const users = this.resourceUsers.get(resource) - 1;
      if (users > 0) {
        this.resourceUsers.set(resource, users);
      } else {
        this.resourceUsers.delete(resource);
        this.pendingDisposal.add(resource);
      }
    }
  }

  disposeUnusedResources() {
    const sceneResources = getSceneResources(this.scene);
    for (const resource of this.pendingDisposal) {
      if (!sceneResources.has(resource)) {
        resource.dispose();
      }
    }
    this.pendingDisposal.clear();
  }

  dispose() {
    for (const [entityId, object] of this.renderedObjects) {
      this.detachEntity(entityId, object);
    }
    this.disposeUnusedResources();
    this.world = null;
  }
}

function getObjectResources(root) {
  const resources = new Set();
  root.traverse((object) => collectObjectResources(object, resources));
  return resources;
}

function getSceneResources(scene) {
  const resources = new Set();
  scene.traverse((object) => collectObjectResources(object, resources));
  if (scene.background?.isTexture) {
    resources.add(scene.background);
  }
  if (scene.environment?.isTexture) {
    resources.add(scene.environment);
  }
  return resources;
}

function collectObjectResources(object, resources) {
  if (object.geometry) {
    resources.add(object.geometry);
  }
  if (!object.material) {
    return;
  }

  const materials = Array.isArray(object.material)
    ? object.material
    : [object.material];
  for (const material of materials) {
    resources.add(material);
    for (const value of Object.values(material)) {
      if (value?.isTexture) {
        resources.add(value);
      }
    }
    for (const uniform of Object.values(material.uniforms ?? {})) {
      if (uniform.value?.isTexture) {
        resources.add(uniform.value);
      }
    }
  }
}
