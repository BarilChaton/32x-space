import * as THREE from 'three';
import { TransformComponent } from '../ecs/components.js';
import { ReferenceFrameComponent } from './referenceFrameSystem.js';

/** Re-bases local transforms while keeping authoritative universe positions intact. */
export class FloatingOriginSystem {
  constructor(
    world,
    {
      threshold = 10_000,
      gridSize = 1_000,
      automatic = true,
      getObserverPosition = () => null,
      frames = null,
      physics = null,
      renderSystem = null,
    } = {},
  ) {
    if (!world) throw new TypeError('FloatingOriginSystem requires a world.');
    if (!Number.isFinite(threshold) || threshold <= 0) {
      throw new RangeError('Floating-origin threshold must be positive.');
    }
    if (!Number.isFinite(gridSize) || gridSize <= 0) {
      throw new RangeError('Floating-origin grid size must be positive.');
    }
    if (typeof automatic !== 'boolean') {
      throw new TypeError('Automatic rebasing must be a boolean.');
    }
    if (typeof getObserverPosition !== 'function') {
      throw new TypeError('Observer position provider must be a function.');
    }
    this.world = world;
    this.threshold = threshold;
    this.gridSize = gridSize;
    this.automatic = automatic;
    this.getObserverPosition = getObserverPosition;
    this.frames = frames;
    this.physics = physics;
    this.renderSystem = renderSystem;
    this.origin = new THREE.Vector3();
    this.shiftCount = 0;
    this.participants = new Set();
    this.lastShift = new THREE.Vector3();
  }

  /** Registers non-ECS local objects that must move with the floating origin. */
  registerParticipant(participant) {
    const rebase =
      typeof participant === 'function' ? participant : participant?.rebase;
    if (typeof rebase !== 'function') {
      throw new TypeError(
        'Origin participants must provide a rebase callback.',
      );
    }
    const entry = { participant, rebase };
    this.participants.add(entry);
    return () => this.participants.delete(entry);
  }

  /** Registers a standalone Object3D whose position is in origin-relative space. */
  registerObject(object) {
    if (!object?.position?.isVector3) {
      throw new TypeError('Origin-aware objects require a Vector3 position.');
    }
    return this.registerParticipant((shift) => object.position.sub(shift));
  }

  /** Registers a Three.js camera whose pose is expressed in local coordinates. */
  registerCamera(camera) {
    return this.registerObject(camera);
  }

  /** Re-bases once the observer leaves the configured local range. */
  fixedUpdate() {
    if (!this.automatic) return false;
    const observer = this.getObserverPosition();
    if (!observer) return false;
    if (!observer.isVector3 || !observer.toArray().every(Number.isFinite)) {
      throw new TypeError(
        'Floating-origin observers must return a finite Vector3.',
      );
    }
    if (observer.length() < this.threshold) return false;
    const shift = observer
      .clone()
      .set(
        quantize(observer.x, this.gridSize),
        quantize(observer.y, this.gridSize),
        quantize(observer.z, this.gridSize),
      );
    if (shift.lengthSq() === 0) shift.copy(observer);
    if (shift.lengthSq() === 0) return false;
    return this.rebase(shift);
  }

  /** Applies a requested local-space origin shift, useful for explicit rebasing. */
  rebase(shift) {
    if (!shift?.isVector3 || !shift.toArray().every(Number.isFinite)) {
      throw new TypeError('Origin shifts must be a finite Vector3.');
    }
    if (shift.lengthSq() === 0) return false;

    for (const entity of this.world.query(TransformComponent)) {
      if (this.world.getComponent(entity, ReferenceFrameComponent)) continue;
      const transform = this.world.getComponent(entity, TransformComponent);
      transform.position.sub(shift);
      transform.previousPosition.sub(shift);
    }
    this.origin.add(shift);
    this.lastShift.copy(shift);
    this.shiftCount += 1;

    this.frames?.sync();
    for (const { participant, rebase } of this.participants) {
      rebase.call(participant, shift.clone(), this);
    }
    this.physics?.syncColliderPoses();
    if (this.renderSystem) {
      for (const entity of this.world.query(TransformComponent)) {
        this.renderSystem.resetInterpolation(entity);
      }
    }
    return true;
  }

  /** Rebases the observer to its containing grid origin, or by an explicit delta. */
  rebaseObserver(position = null) {
    const observer = position ?? this.getObserverPosition();
    if (!observer?.isVector3 || !observer.toArray().every(Number.isFinite)) {
      throw new TypeError(
        'Manual rebasing requires a finite Vector3 position.',
      );
    }
    const shift = observer
      .clone()
      .set(
        quantize(observer.x, this.gridSize),
        quantize(observer.y, this.gridSize),
        quantize(observer.z, this.gridSize),
      );
    if (shift.lengthSq() === 0) shift.copy(observer);
    if (shift.lengthSq() === 0) return false;
    return this.rebase(shift);
  }

  getStats() {
    return {
      origin: this.origin.clone(),
      shiftCount: this.shiftCount,
      threshold: this.threshold,
      gridSize: this.gridSize,
      automatic: this.automatic,
      lastShift: this.lastShift.clone(),
    };
  }

  dispose() {
    this.participants.clear();
    this.world = null;
    this.frames = null;
    this.physics = null;
    this.renderSystem = null;
  }
}

function quantize(value, gridSize) {
  return Math.trunc(value / gridSize) * gridSize;
}
