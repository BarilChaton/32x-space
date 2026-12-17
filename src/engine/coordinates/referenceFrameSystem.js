import { TransformComponent } from '../ecs/components.js';

/** Rigid local pose relative to another entity's world-space transform. */
export class ReferenceFrameComponent {
  constructor(parent, position, rotation) {
    this.parent = parent;
    this.position = position.clone();
    this.rotation = rotation.clone();
    this.previousPosition = this.position.clone();
    this.previousRotation = this.rotation.clone();
  }

  capturePreviousPose() {
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
  }
}

/** Resolves nested moving rigid frames into the existing world-space transforms. */
export class ReferenceFrameSystem {
  constructor(world) {
    this.world = world;
  }

  /** Attaches an entity, preserving its world pose unless a local pose is provided. */
  attach(entity, parent, localPose) {
    const child = this.world.getComponent(entity, TransformComponent);
    const parentTransform = this.world.getComponent(parent, TransformComponent);
    if (!child || !parentTransform)
      throw new Error('Reference frames require transforms.');
    let ancestor = parent;
    while (ancestor !== null) {
      if (ancestor === entity) throw new Error('Reference frame cycle.');
      ancestor =
        this.world.getComponent(ancestor, ReferenceFrameComponent)?.parent ??
        null;
    }
    this.sync();
    const inverse = parentTransform.rotation.clone().invert();
    const position =
      localPose?.position ??
      child.position
        .clone()
        .sub(parentTransform.position)
        .applyQuaternion(inverse);
    const rotation =
      localPose?.rotation ?? inverse.clone().multiply(child.rotation);
    this.world.addComponent(
      entity,
      new ReferenceFrameComponent(parent, position, rotation),
    );
    this.sync();
  }

  /** Detaches an entity while retaining its current world pose. */
  detach(entity) {
    this.sync();
    return this.world.removeComponent(entity, ReferenceFrameComponent);
  }

  /** Applies a world-space discontinuous pose while preserving any parent frame. */
  teleport(entity, { position, rotation, scale } = {}) {
    this.sync();
    const transform = this.world.getComponent(entity, TransformComponent);
    if (!transform) throw new Error('Teleports require a transform.');
    const worldPosition = position?.clone() ?? transform.position.clone();
    const worldRotation = rotation?.clone() ?? transform.rotation.clone();
    transform.teleport({
      position: worldPosition,
      rotation: worldRotation,
      scale,
    });
    const frame = this.world.getComponent(entity, ReferenceFrameComponent);
    if (frame) {
      const parent = this.world.getComponent(frame.parent, TransformComponent);
      if (!parent) throw new Error('Reference frames require transforms.');
      const inverse = parent.rotation.clone().invert();
      frame.position
        .copy(worldPosition)
        .sub(parent.position)
        .applyQuaternion(inverse);
      frame.rotation.copy(inverse).multiply(worldRotation);
      frame.capturePreviousPose();
    }
    this.sync();
  }

  /** Recomputes world poses parent-first. Frame scale is intentionally unsupported. */
  sync() {
    const resolved = new Set();
    const resolving = new Set();
    const resolve = (entity) => {
      if (resolved.has(entity)) return;
      if (resolving.has(entity)) throw new Error('Reference frame cycle.');
      resolving.add(entity);
      const frame = this.world.getComponent(entity, ReferenceFrameComponent);
      if (frame) {
        resolve(frame.parent);
        const transform = this.world.getComponent(entity, TransformComponent);
        const parent = this.world.getComponent(
          frame.parent,
          TransformComponent,
        );
        if (!transform || !parent)
          throw new Error('Reference frames require transforms.');
        transform.position
          .copy(frame.position)
          .applyQuaternion(parent.rotation)
          .add(parent.position);
        transform.rotation
          .copy(parent.rotation)
          .multiply(frame.rotation)
          .normalize();
      }
      resolving.delete(entity);
      resolved.add(entity);
    };
    for (const entity of this.world.query(ReferenceFrameComponent))
      resolve(entity);
  }

  fixedUpdate() {
    this.sync();
  }

  onEntityDestroyed(entity) {
    this.detachChildren(entity);
  }

  onComponentRemoved(entity, type) {
    if (type === TransformComponent) {
      this.detachChildren(entity);
      if (this.world.getComponent(entity, ReferenceFrameComponent)) {
        this.detach(entity);
      }
    }
  }

  detachChildren(parent) {
    const children = this.world
      .query(ReferenceFrameComponent)
      .filter(
        (entity) =>
          this.world.getComponent(entity, ReferenceFrameComponent).parent ===
          parent,
      );
    if (!children.length) return;
    this.sync();
    for (const entity of children)
      this.world.removeComponent(entity, ReferenceFrameComponent);
  }

  dispose() {
    this.world = null;
  }
}
