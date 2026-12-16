import { MeshRendererComponent, TransformComponent } from './components.js';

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

  update() {
    const currentEntities = new Set(
      this.world.query(TransformComponent, MeshRendererComponent),
    );

    for (const [entityId, object] of this.renderedObjects) {
      if (!currentEntities.has(entityId)) {
        this.detachEntity(entityId, object);
      }
    }

    for (const entityId of currentEntities) {
      const transform = this.world.getComponent(entityId, TransformComponent);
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

      object.position.copy(transform.position);
      object.quaternion.copy(transform.rotation);
      object.scale.copy(transform.scale);
    }
    this.disposeUnusedResources();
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
