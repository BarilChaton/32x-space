import * as THREE from 'three';
import { TransformComponent } from '../ecs/components.js';
import {
  ControlTargetComponent,
  PlayerControllerComponent,
} from './controllerOwnership.js';
import { ReferenceFrameComponent } from '../coordinates/referenceFrameSystem.js';
import { RadialGravityComponent } from './radialGravity.js';

const key = (code) => ({ type: 'key', code });
const button = (index) => ({ type: 'button', index });
const axis = (index, direction) => ({ type: 'axis', index, direction });

/** Standard keyboard and gamepad action map for a character. */
export const CHARACTER_BINDINGS = {
  forward: [key('KeyW'), axis(1, -1)],
  back: [key('KeyS'), axis(1, 1)],
  left: [key('KeyA'), axis(0, -1)],
  right: [key('KeyD'), axis(0, 1)],
  lookX: [{ type: 'axis', index: 2 }],
  lookY: [{ type: 'axis', index: 3 }],
  jump: [key('Space'), button(0)],
  sprint: [key('ShiftLeft'), key('ShiftRight'), button(10)],
  crouch: [key('ControlLeft'), key('ControlRight'), button(1)],
  interact: [key('KeyE'), button(2)],
};

/** Parameters and fixed-step state of an independent kinematic character. */
export class CharacterComponent {
  constructor(options = {}) {
    this.config = {
      radius: 0.3,
      standingHalfHeight: 0.6,
      crouchingHalfHeight: 0.3,
      walkSpeed: 4,
      sprintSpeed: 6,
      crouchSpeed: 2,
      acceleration: 25,
      deceleration: 30,
      jumpSpeed: 6,
      gravity: new THREE.Vector3(0, -18, 0),
      offset: 0.02,
      stepHeight: 0.3,
      stepWidth: 0.2,
      slopeAngle: Math.PI / 4,
      snapDistance: 0.15,
      mouseSensitivity: 0.0025,
      stickSensitivity: 2,
      invertY: false,
      pitchLimit: 1.5,
      maxFrameRotationStep: Math.PI / 36,
      ...options,
    };
    this.velocity = new THREE.Vector3();
    this.grounded = false;
    this.crouched = false;
    this.yaw = 0;
    this.pitch = 0;
    this.speed = 0;
    this.support = null;
    this.supportPose = null;
    this.lastFrame = undefined;
    this.lastFrameRotation = null;
    this.lastFramePosition = null;
    this.lastLocalPosition = null;
    this.lastPosition = null;
    this.lastWorldRotation = null;
    this.radialUp = null;
    this.radialAlignment = null;
  }
}

/** Advances characters using the physics system, after frame and physics updates. */
export class CharacterSystem {
  constructor(physics, { filterMovement = null } = {}) {
    if (filterMovement !== null && typeof filterMovement !== 'function') {
      throw new TypeError('Character movement filter must be a function.');
    }
    this.physics = physics;
    this.filterMovement = filterMovement;
    this.registered = new Set();
    this.enabled = true;
  }

  initialize(world) {
    this.world = world;
  }

  fixedUpdate(delta, input) {
    for (const entity of this.world.query(
      TransformComponent,
      CharacterComponent,
    )) {
      const character = this.world.getComponent(entity, CharacterComponent);
      const transform = this.world.getComponent(entity, TransformComponent);
      const config = character.config;
      if (
        this.world.getComponent(entity, PlayerControllerComponent)?.seat != null
      ) {
        this.remove(entity);
        character.velocity.set(0, 0, 0);
        character.grounded = false;
        character.support = null;
        character.supportPose = null;
        character.lastFrame = undefined;
        character.lastFrameRotation = null;
        character.lastFramePosition = null;
        character.lastLocalPosition = null;
        character.lastPosition = null;
        character.lastWorldRotation = null;
        character.radialUp = null;
        character.radialAlignment = null;
        continue;
      }
      if (!this.registered.has(entity)) {
        this.physics.createCharacter(entity, {
          ...config,
          halfHeight: character.crouched
            ? config.crouchingHalfHeight
            : config.standingHalfHeight,
        });
        this.registered.add(entity);
      }
      const frame = this.world.getComponent(entity, ReferenceFrameComponent);
      const parent =
        frame && this.world.getComponent(frame.parent, TransformComponent);
      const frameRotation = parent?.rotation ?? new THREE.Quaternion();
      const radialGravity =
        frame && this.world.getComponent(frame.parent, RadialGravityComponent);
      const localPosition =
        radialGravity && parent
          ? transform.position
              .clone()
              .sub(parent.position)
              .applyQuaternion(frameRotation.clone().invert())
          : null;
      const localGravity =
        radialGravity && localPosition
          ? radialGravity.getGravityAt(localPosition)
          : config.gravity.clone();
      const gravity = localGravity.clone().applyQuaternion(frameRotation);
      const localUp = radialGravity
        ? radialGravity.getUpAt(localPosition)
        : localGravity.lengthSq() > 0
          ? localGravity.clone().normalize().negate()
          : new THREE.Vector3(0, 1, 0);
      const up = localUp.clone().applyQuaternion(frameRotation);
      const currentFrame = frame?.parent ?? null;
      const frameChanged = character.lastFrame !== currentFrame;
      let localAlignment;
      if (radialGravity) {
        if (frameChanged || !character.radialAlignment) {
          character.radialAlignment = new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            localUp,
          );
        } else {
          character.radialAlignment.premultiply(
            new THREE.Quaternion().setFromUnitVectors(
              character.radialUp,
              localUp,
            ),
          );
        }
        character.radialUp = localUp.clone();
        localAlignment = character.radialAlignment;
      } else {
        character.radialUp = null;
        character.radialAlignment = null;
        localAlignment = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          localUp,
        );
      }
      const alignment = frameRotation.clone().multiply(localAlignment);
      if (frameChanged) {
        character.support = null;
        character.supportPose = null;
        const forward = new THREE.Vector3(0, 0, -1)
          .applyQuaternion(transform.rotation)
          .applyQuaternion(alignment.clone().invert());
        character.yaw = Math.atan2(-forward.x, -forward.z);
        character.lastFrame = currentFrame;
      } else if (character.lastFrameRotation) {
        character.velocity.applyQuaternion(
          frameRotation
            .clone()
            .multiply(character.lastFrameRotation.clone().invert()),
        );
      }
      const owned =
        this.enabled &&
        this.world.getComponent(entity, ControlTargetComponent)?.owner ===
          entity;
      const action = (name) =>
        owned && input
          ? input.getAction(name)
          : { value: 0, held: false, pressed: false };
      if (owned && input) {
        const mouse =
          typeof document !== 'undefined' &&
          document.pointerLockElement === input.canvas
            ? input.getMouseDelta()
            : { x: 0, y: 0 };
        character.yaw -=
          mouse.x * config.mouseSensitivity +
          action('lookX').value * config.stickSensitivity * delta;
        const ySign = config.invertY ? -1 : 1;
        character.pitch = THREE.MathUtils.clamp(
          character.pitch -
            (mouse.y * config.mouseSensitivity +
              action('lookY').value * config.stickSensitivity * delta) *
              ySign,
          -config.pitchLimit,
          config.pitchLimit,
        );
      }
      const desiredRotation = alignment
        .clone()
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            character.yaw,
          ),
        );
      if (
        frame &&
        !frameChanged &&
        character.lastFramePosition &&
        character.lastFrameRotation &&
        character.lastLocalPosition &&
        character.lastPosition &&
        character.lastWorldRotation
      ) {
        transform.rotation.copy(character.lastWorldRotation);
        this.sweepFrameMotion(
          entity,
          character,
          transform,
          frame,
          parent,
          up,
          desiredRotation,
        );
      } else {
        transform.rotation.copy(desiredRotation);
      }
      const oldHalf = character.crouched
        ? config.crouchingHalfHeight
        : config.standingHalfHeight;
      const wantsCrouch = action('crouch').held;
      const newHalf = wantsCrouch
        ? config.crouchingHalfHeight
        : config.standingHalfHeight;
      if (newHalf !== oldHalf) {
        const candidate = transform.position
          .clone()
          .addScaledVector(
            new THREE.Vector3(0, 1, 0).applyQuaternion(transform.rotation),
            newHalf - oldHalf,
          );
        if (
          wantsCrouch ||
          this.physics.capsuleClear(
            entity,
            candidate,
            transform.rotation,
            newHalf,
            config.radius,
          )
        ) {
          character.crouched = wantsCrouch;
          transform.position.copy(candidate);
          this.physics.resizeCapsule(entity, newHalf);
        }
      }
      const direction = new THREE.Vector3(
        action('right').value - action('left').value,
        0,
        action('back').value - action('forward').value,
      );
      if (direction.lengthSq() > 1) direction.normalize();
      const moving = direction.lengthSq() > 0;
      direction.applyQuaternion(transform.rotation);
      const speed = character.crouched
        ? config.crouchSpeed
        : action('sprint').held
          ? config.sprintSpeed
          : config.walkSpeed;
      const verticalSpeed = character.velocity.dot(up);
      const horizontal = character.velocity
        .clone()
        .addScaledVector(up, -verticalSpeed);
      const desired = direction.multiplyScalar(speed);
      const change = desired.sub(horizontal);
      const maxChange =
        (moving ? config.acceleration : config.deceleration) * delta;
      if (change.length() > maxChange) change.setLength(maxChange);
      horizontal.add(change);
      let vertical = verticalSpeed + gravity.dot(up) * delta;
      if (character.grounded && action('jump').pressed)
        vertical = config.jumpSpeed;
      character.velocity.copy(horizontal).addScaledVector(up, vertical);
      this.physics.setPose(entity, transform.position, transform.rotation);
      const movement = character.velocity.clone().multiplyScalar(delta);
      if (
        character.support !== null &&
        this.world.entities.has(character.support)
      ) {
        const support = this.world.getComponent(
          character.support,
          TransformComponent,
        );
        if (support && character.supportPose) {
          const supportPosition = character.supportPose.position.clone();
          const supportRotation = character.supportPose.rotation.clone();
          if (
            frame &&
            !frameChanged &&
            character.lastFramePosition &&
            character.lastFrameRotation &&
            isWithinFrame(this.world, character.support, frame.parent)
          ) {
            const rotationDelta = frameRotation
              .clone()
              .multiply(character.lastFrameRotation.clone().invert());
            supportPosition
              .sub(character.lastFramePosition)
              .applyQuaternion(rotationDelta)
              .add(parent.position);
            supportRotation.premultiply(rotationDelta);
          }
          const local = transform.position
            .clone()
            .sub(supportPosition)
            .applyQuaternion(supportRotation.invert());
          const carried = local
            .applyQuaternion(support.rotation)
            .add(support.position);
          movement.add(carried.sub(transform.position));
        }
      }
      const filteredMovement = this.filterMovement
        ? this.filterMovement({ entity, character, transform, movement, up })
        : movement;
      if (
        !filteredMovement?.isVector3 ||
        !filteredMovement.toArray().every(Number.isFinite)
      ) {
        throw new TypeError(
          'Character movement filter must return a finite Vector3.',
        );
      }
      const result = this.physics.moveCharacter(entity, filteredMovement, up);
      transform.position.add(result.movement);
      character.grounded = result.grounded;
      character.support = result.grounded ? result.support : null;
      const support =
        character.support === null
          ? null
          : this.world.getComponent(character.support, TransformComponent);
      character.supportPose = support
        ? {
            position: support.position.clone(),
            rotation: support.rotation.clone(),
          }
        : null;
      const actualVertical = new THREE.Vector3().copy(result.movement).dot(up);
      const currentVertical = character.velocity.dot(up);
      if (
        (result.grounded && currentVertical < 0) ||
        (currentVertical > 0 &&
          actualVertical < currentVertical * delta - 0.001)
      ) {
        character.velocity.addScaledVector(up, -currentVertical);
      }
      character.speed =
        new THREE.Vector3()
          .copy(result.movement)
          .addScaledVector(up, -actualVertical)
          .length() / delta;
      this.physics.setPose(entity, transform.position, transform.rotation);
      if (frame) {
        const inverse = parent.rotation.clone().invert();
        frame.position
          .copy(transform.position)
          .sub(parent.position)
          .applyQuaternion(inverse);
        frame.rotation.copy(inverse).multiply(transform.rotation);
      }
      character.lastPosition = transform.position.clone();
      character.lastFrameRotation = frameRotation.clone();
      character.lastFramePosition = parent?.position.clone() ?? null;
      character.lastLocalPosition = frame?.position.clone() ?? null;
      character.lastWorldRotation = transform.rotation.clone();
    }
  }

  sweepFrameMotion(
    entity,
    character,
    transform,
    frame,
    parent,
    up,
    desiredRotation,
  ) {
    const previousPosition = character.lastFramePosition;
    const previousRotation = character.lastFrameRotation;
    const previousLocal = character.lastLocalPosition;
    const initialRotation = transform.rotation.clone();
    const angle = Math.max(
      previousRotation.angleTo(parent.rotation),
      initialRotation.angleTo(desiredRotation),
    );
    if (
      !Number.isFinite(character.config.maxFrameRotationStep) ||
      character.config.maxFrameRotationStep <= 0
    ) {
      throw new RangeError(
        'maxFrameRotationStep must be a positive finite angle.',
      );
    }
    const steps = Math.max(
      1,
      Math.ceil(angle / character.config.maxFrameRotationStep),
    );
    const excluded = new Set(
      [...this.physics.colliders.keys()].filter((id) =>
        isWithinFrame(this.world, id, frame.parent),
      ),
    );
    let previousTarget = previousLocal
      .clone()
      .applyQuaternion(previousRotation)
      .add(previousPosition);
    transform.position.copy(character.lastPosition);
    let rotationBlocked = false;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const rotation = previousRotation.clone().slerp(parent.rotation, t);
      const position = previousPosition.clone().lerp(parent.position, t);
      const target = previousLocal
        .clone()
        .applyQuaternion(rotation)
        .add(position);
      const movement = target.clone().sub(previousTarget);
      if (!rotationBlocked) {
        const nextRotation = initialRotation.clone().slerp(desiredRotation, t);
        const halfHeight = character.crouched
          ? character.config.crouchingHalfHeight
          : character.config.standingHalfHeight;
        if (
          this.physics.capsuleClear(
            entity,
            transform.position,
            nextRotation,
            halfHeight,
            character.config.radius,
            excluded,
          )
        ) {
          transform.rotation.copy(nextRotation);
        } else {
          rotationBlocked = true;
        }
      }
      this.physics.setPose(entity, transform.position, transform.rotation);
      const result = this.physics.moveCharacter(entity, movement, up, excluded);
      transform.position.add(result.movement);
      previousTarget = target;
    }
    const localMovement = frame.position
      .clone()
      .sub(previousLocal)
      .applyQuaternion(parent.rotation);
    if (localMovement.lengthSq() > 0) {
      this.physics.setPose(entity, transform.position, transform.rotation);
      const result = this.physics.moveCharacter(entity, localMovement, up);
      transform.position.add(result.movement);
    }
  }

  onEntityDestroyed(entity) {
    this.remove(entity);
  }

  /** Shifts cached world-space poses when registered with a floating origin. */
  rebase(shift) {
    for (const entity of this.world.query(CharacterComponent)) {
      const character = this.world.getComponent(entity, CharacterComponent);
      character.lastPosition?.sub(shift);
      character.lastFramePosition?.sub(shift);
      character.supportPose?.position.sub(shift);
    }
  }

  onComponentRemoved(entity, type) {
    if (type === CharacterComponent || type === TransformComponent)
      this.remove(entity);
  }

  remove(entity) {
    if (this.registered.delete(entity)) this.physics.removeCollider(entity);
  }

  dispose() {
    for (const entity of this.registered) this.physics.removeCollider(entity);
    this.registered.clear();
    this.world = null;
  }
}

function isWithinFrame(world, entity, ancestor) {
  while (entity !== null && world.entities.has(entity)) {
    if (entity === ancestor) return true;
    entity =
      world.getComponent(entity, ReferenceFrameComponent)?.parent ?? null;
  }
  return false;
}
