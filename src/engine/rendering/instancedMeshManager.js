import * as THREE from 'three';
import { collectThreeResources } from '../assets/resourceManager.js';

/** Manages stable instance IDs and batched transforms/colors for one InstancedMesh. */
export class InstancedMeshManager {
  constructor({
    geometry,
    material,
    parent = null,
    resourceManager,
    capacity = 10000,
    name = 'Managed instances',
  }) {
    if (!geometry?.isBufferGeometry || !material?.isMaterial) {
      throw new TypeError(
        'InstancedMeshManager requires geometry and material.',
      );
    }
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('Instance capacity must be a positive integer.');
    }
    if (!resourceManager) {
      throw new TypeError('InstancedMeshManager requires a ResourceManager.');
    }
    this.geometry = geometry;
    this.material = material;
    this.parent = parent;
    this.resourceManager = resourceManager;
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.name = name;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = true;
    this.capacity = capacity;
    this.nextId = 1;
    this.instances = new Map();
    this.idByIndex = [];
    this.object = new THREE.Object3D();
    this.color = new THREE.Color();
    this.owner = Symbol(`instanced-mesh:${name}`);
    this.resources = collectThreeResources(new THREE.Mesh(geometry, material));
    const acquired = [];
    try {
      for (const resource of this.resources) {
        this.resourceManager.acquire(resource, this.owner);
        acquired.push(resource);
      }
    } catch (error) {
      for (const resource of acquired) {
        this.resourceManager.release(resource, this.owner);
      }
      throw error;
    }
    parent?.add(this.mesh);
  }

  /** Adds an instance and returns its stable ID. */
  addInstance({
    position = new THREE.Vector3(),
    rotation = new THREE.Quaternion(),
    scale = new THREE.Vector3(1, 1, 1),
    color = 0xffffff,
  } = {}) {
    if (this.instances.size >= this.capacity) {
      throw new RangeError('InstancedMesh capacity has been reached.');
    }
    const id = this.nextId++;
    const index = this.mesh.count++;
    this.instances.set(id, index);
    this.idByIndex[index] = id;
    this.writeTransform(index, { position, rotation, scale });
    this.mesh.setColorAt(index, this.color.set(color));
    this.markBuffersUpdated(true, true);
    return id;
  }

  /** Updates only the supplied transform fields and/or color. */
  updateInstance(id, { position, rotation, scale, color } = {}) {
    const index = this.requireIndex(id);
    let matrixChanged = false;
    let colorChanged = false;
    if (position || rotation || scale) {
      this.mesh.getMatrixAt(index, this.object.matrix);
      this.object.matrix.decompose(
        this.object.position,
        this.object.quaternion,
        this.object.scale,
      );
      if (position) this.object.position.copy(position);
      if (rotation) this.object.quaternion.copy(rotation);
      if (scale) this.object.scale.copy(scale);
      this.object.updateMatrix();
      this.mesh.setMatrixAt(index, this.object.matrix);
      matrixChanged = true;
    }
    if (color !== undefined) {
      this.mesh.setColorAt(index, this.color.set(color));
      colorChanged = true;
    }
    this.markBuffersUpdated(matrixChanged, colorChanged);
  }

  /** Removes an instance by compacting the last slot into its position. */
  removeInstance(id) {
    const index = this.instances.get(id);
    if (index === undefined) return false;
    const lastIndex = this.mesh.count - 1;
    const movedId = this.idByIndex[lastIndex];
    if (index !== lastIndex) {
      this.mesh.getMatrixAt(lastIndex, this.object.matrix);
      this.mesh.setMatrixAt(index, this.object.matrix);
      this.mesh.getColorAt(lastIndex, this.color);
      this.mesh.setColorAt(index, this.color);
      this.instances.set(movedId, index);
      this.idByIndex[index] = movedId;
    }
    this.instances.delete(id);
    this.idByIndex.pop();
    this.mesh.count = lastIndex;
    this.markBuffersUpdated(true, true);
    return true;
  }

  /** Returns the number of active instances. */
  get count() {
    return this.instances.size;
  }

  /** Disposes the batch and releases its explicit resource references. */
  dispose() {
    if (!this.mesh) return;
    this.parent?.remove(this.mesh);
    this.instances.clear();
    this.idByIndex.length = 0;
    this.mesh = null;
    this.resourceManager.releaseOwner(this.owner);
  }

  writeTransform(index, { position, rotation, scale }) {
    this.object.position.copy(position);
    this.object.quaternion.copy(rotation);
    this.object.scale.copy(scale);
    this.object.updateMatrix();
    this.mesh.setMatrixAt(index, this.object.matrix);
  }

  markBuffersUpdated(matrixChanged, colorChanged) {
    if (matrixChanged) this.mesh.instanceMatrix.needsUpdate = true;
    if (colorChanged && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Re-bases a standalone batch; frame-parented batches should follow their parent instead. */
  rebase(shift) {
    if (!this.mesh) throw new Error('Instanced mesh manager is disposed.');
    if (!shift?.isVector3 || !shift.toArray().every(Number.isFinite)) {
      throw new TypeError('Instance origin shifts must be a finite Vector3.');
    }
    this.mesh.position.sub(shift);
  }

  requireIndex(id) {
    const index = this.instances.get(id);
    if (index === undefined) throw new Error(`Unknown instance ID: ${id}`);
    return index;
  }
}
