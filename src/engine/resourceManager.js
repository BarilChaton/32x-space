/** Tracks explicit owners of disposable Three.js and audio resources. */
export class ResourceManager {
  constructor() {
    this.resources = new Map();
    this.disposedResources = new WeakSet();
    this.isDisposed = false;
  }

  /** Adds one reference for an owner, creating a managed resource if needed. */
  acquire(resource, owner) {
    this.assertActive();
    if (!resource || typeof resource !== 'object') {
      throw new TypeError('Managed resources must be objects.');
    }
    if (owner === undefined || owner === null) {
      throw new TypeError('Resource ownership requires an owner.');
    }
    if (this.disposedResources.has(resource)) {
      throw new Error('Cannot acquire a disposed resource.');
    }

    let entry = this.resources.get(resource);
    if (!entry) {
      entry = { owners: new Map() };
      this.resources.set(resource, entry);
    }
    entry.owners.set(owner, (entry.owners.get(owner) ?? 0) + 1);
    return resource;
  }

  /** Releases one reference and disposes the resource after its final owner. */
  release(resource, owner) {
    this.assertActive();
    const entry = this.resources.get(resource);
    const references = entry?.owners.get(owner) ?? 0;
    if (!references) {
      throw new Error('Owner does not hold this resource.');
    }
    if (references === 1) entry.owners.delete(owner);
    else entry.owners.set(owner, references - 1);
    if (entry.owners.size === 0) this.disposeResource(resource);
    return true;
  }

  /** Releases every reference held by one owner. */
  releaseOwner(owner) {
    this.assertActive();
    const errors = [];
    for (const [resource, entry] of this.resources) {
      if (!entry.owners.has(owner)) continue;
      entry.owners.delete(owner);
      if (entry.owners.size === 0) {
        try {
          this.disposeResource(resource);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length) {
      throw new AggregateError(
        errors,
        'One or more owned resources failed to dispose.',
      );
    }
  }

  /** Returns the number of references held by all owners. */
  getReferenceCount(resource) {
    const owners = this.resources.get(resource)?.owners;
    if (!owners) return 0;
    let count = 0;
    for (const references of owners.values()) count += references;
    return count;
  }

  /** Returns one owner's reference count for cache-eviction decisions. */
  getOwnerReferenceCount(resource, owner) {
    return this.resources.get(resource)?.owners.get(owner) ?? 0;
  }

  /** Returns whether the manager currently tracks this resource. */
  has(resource) {
    return this.resources.has(resource);
  }

  /** Returns whether this manager has already disposed the resource. */
  wasDisposed(resource) {
    return this.disposedResources.has(resource);
  }

  /** Returns managed-resource and reference totals for diagnostics. */
  getStats() {
    let references = 0;
    for (const entry of this.resources.values()) {
      for (const count of entry.owners.values()) references += count;
    }
    return { resources: this.resources.size, references };
  }

  /** Disposes all remaining resources during engine shutdown. */
  dispose() {
    if (this.isDisposed) return;
    const errors = [];
    for (const resource of this.resources.keys()) {
      try {
        this.disposeResource(resource);
      } catch (error) {
        errors.push(error);
      }
    }
    this.isDisposed = true;
    if (errors.length) {
      throw new AggregateError(
        errors,
        'One or more resources failed to dispose.',
      );
    }
  }

  disposeResource(resource) {
    this.resources.delete(resource);
    this.disposedResources.add(resource);
    if (typeof resource.dispose === 'function') resource.dispose();
    else if (typeof resource.close === 'function') resource.close();
  }

  assertActive() {
    if (this.isDisposed) throw new Error('Resource manager is disposed.');
  }
}

/** Collects the Three.js resources referenced by an object or asset result. */
export function collectThreeResources(root) {
  const resources = new Set();
  if (root?.isTexture) resources.add(root);
  if (root?.isBufferGeometry) resources.add(root);
  if (root?.isMaterial) collectMaterialResources(root, resources);
  if (root?.scene?.isObject3D) root = root.scene;
  root?.traverse?.((object) => collectObjectResources(object, resources));
  return resources;
}

function collectObjectResources(object, resources) {
  if (object.geometry) resources.add(object.geometry);
  const materials = Array.isArray(object.material)
    ? object.material
    : object.material
      ? [object.material]
      : [];
  for (const material of materials)
    collectMaterialResources(material, resources);
}

function collectMaterialResources(material, resources) {
  resources.add(material);
  for (const value of Object.values(material))
    collectTextures(value, resources);
  for (const uniform of Object.values(material.uniforms ?? {})) {
    collectTextures(uniform.value, resources);
  }
}

function collectTextures(value, resources) {
  if (value?.isTexture) {
    resources.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectTextures(item, resources);
  }
}
