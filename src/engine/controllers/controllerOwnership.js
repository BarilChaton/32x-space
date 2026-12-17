import * as THREE from 'three';
import { TransformComponent } from '../ecs/components.js';

/** A character's current control target and its on-foot input context. */
export class PlayerControllerComponent {
  constructor(characterContext) {
    this.characterContext = characterContext;
    this.target = null;
    this.seat = null;
  }
}

/** Exclusive ownership of a controllable character or vehicle. */
export class ControlTargetComponent {
  constructor() {
    this.owner = null;
  }
}

/** A vehicle's pilot seat in vehicle-local coordinates. */
export class PilotSeatComponent {
  constructor({
    position = new THREE.Vector3(0, 0.8, -1),
    rotation = new THREE.Quaternion(),
    context = 'flight',
    exitPositions = [
      new THREE.Vector3(3, -0.25, 0),
      new THREE.Vector3(-3, -0.25, 0),
      new THREE.Vector3(0, -0.25, 3),
    ],
  } = {}) {
    this.position = position.clone();
    this.rotation = rotation.clone();
    this.context = context;
    this.occupant = null;
    this.exitPositions = exitPositions.map((offset) => offset.clone());
  }
}

/** Transfers a character's exclusive control between itself and pilot seats. */
export class ControllerOwnership {
  constructor(world, input, frames) {
    this.world = world;
    this.input = input;
    this.frames = frames;
    this.character = null;
  }

  /** Claims an unowned character as its own initial control target. */
  claimCharacter(character) {
    const controller = this.require(character, PlayerControllerComponent);
    const target = this.require(character, ControlTargetComponent);
    this.require(character, TransformComponent);
    this.requireContext(controller.characterContext);
    if (
      this.character !== null ||
      controller.target !== null ||
      target.owner !== null
    )
      throw new Error('Character is already controlled.');
    this.character = character;
    controller.target = character;
    target.owner = character;
    this.input.activateContext(controller.characterContext);
  }

  /** Reconnects exclusive runtime input ownership from restored component data. */
  restoreOwnership(character) {
    const controller = this.require(character, PlayerControllerComponent);
    const ownTarget = this.require(character, ControlTargetComponent);
    this.require(character, TransformComponent);
    if (this.character !== null && this.character !== character) {
      throw new Error('Another character already owns this controller.');
    }
    if (controller.target === character && controller.seat === null) {
      if (ownTarget.owner !== character) {
        throw new Error(
          'Restored on-foot controller ownership is inconsistent.',
        );
      }
      this.requireContext(controller.characterContext);
      this.character = character;
      this.input.activateContext(controller.characterContext);
      return controller.target;
    }
    if (controller.target === null || controller.seat !== controller.target) {
      throw new Error('Restored pilot controller target is inconsistent.');
    }
    const vehicle = controller.seat;
    const seat = this.require(vehicle, PilotSeatComponent);
    const vehicleTarget = this.require(vehicle, ControlTargetComponent);
    this.require(vehicle, TransformComponent);
    if (
      seat.occupant !== character ||
      vehicleTarget.owner !== character ||
      ownTarget.owner !== null
    ) {
      throw new Error('Restored pilot-seat ownership is inconsistent.');
    }
    this.requireContext(seat.context);
    this.character = character;
    this.input.activateContext(seat.context);
    return vehicle;
  }

  /** Seats a character and transfers control to an unoccupied vehicle. */
  enterVehicle(character, vehicle) {
    const controller = this.require(character, PlayerControllerComponent);
    const ownTarget = this.require(character, ControlTargetComponent);
    const target = this.require(vehicle, ControlTargetComponent);
    const seat = this.require(vehicle, PilotSeatComponent);
    this.require(vehicle, TransformComponent);
    this.requireContext(seat.context);
    if (
      this.character !== character ||
      character === vehicle ||
      controller.target !== character ||
      ownTarget.owner !== character ||
      target.owner !== null ||
      seat.occupant !== null
    )
      throw new Error('Cannot enter this pilot seat.');
    this.frames.attach(character, vehicle, seat);
    ownTarget.owner = null;
    target.owner = character;
    seat.occupant = character;
    controller.target = vehicle;
    controller.seat = vehicle;
    this.input.activateContext(seat.context);
  }

  /** Leaves a seat, retaining world pose; optionally remains in a moving interior frame. */
  exitVehicle(
    character,
    { frame = null, position = null, isSafePosition = () => true } = {},
  ) {
    const controller = this.require(character, PlayerControllerComponent);
    if (
      this.character !== character ||
      controller.seat === null ||
      controller.target !== controller.seat
    )
      throw new Error('Character is not piloting.');
    const vehicle = controller.seat;
    const seat = this.require(vehicle, PilotSeatComponent);
    const target = this.require(vehicle, ControlTargetComponent);
    const ownTarget = this.require(character, ControlTargetComponent);
    this.requireContext(controller.characterContext);
    if (
      seat.occupant !== character ||
      target.owner !== character ||
      ownTarget.owner !== null
    )
      throw new Error('Inconsistent pilot ownership.');
    if (position === null && frame !== null) {
      position = this.require(character, TransformComponent).position.clone();
    }
    const exit = this.findSafeExitPosition(character, {
      position,
      isSafePosition,
    });
    if (!exit) throw new Error('No safe exit position is available.');
    this.frames.detach(character);
    const characterTransform = this.require(character, TransformComponent);
    characterTransform.teleport({
      position: exit.position,
      rotation: exit.rotation,
    });
    if (frame !== null) this.frames.attach(character, frame);
    seat.occupant = null;
    target.owner = null;
    ownTarget.owner = character;
    controller.target = character;
    controller.seat = null;
    this.input.activateContext(controller.characterContext);
  }

  /** Returns the first collision-safe seat exit pose, or null when blocked. */
  findSafeExitPosition(
    character,
    { position = null, isSafePosition = () => true } = {},
  ) {
    const controller = this.require(character, PlayerControllerComponent);
    if (controller.seat === null) return null;
    const vehicle = controller.seat;
    const seat = this.require(vehicle, PilotSeatComponent);
    const transform = this.require(vehicle, TransformComponent);
    const offsets = position
      ? [position.clone()]
      : seat.exitPositions.map((offset) =>
          offset
            .clone()
            .applyQuaternion(transform.rotation)
            .add(transform.position),
        );
    for (const candidate of offsets) {
      if (isSafePosition(candidate, transform.rotation, vehicle)) {
        return {
          position: candidate,
          rotation: transform.rotation.clone(),
        };
      }
    }
    return null;
  }

  canExitVehicle(character, options) {
    return this.findSafeExitPosition(character, options) !== null;
  }

  require(entity, type) {
    const component = this.world.getComponent(entity, type);
    if (!component) throw new Error(`Entity ${entity} requires ${type.name}.`);
    return component;
  }

  requireContext(name) {
    if (!this.input.contexts.has(name))
      throw new Error(`Unknown input context: ${name}`);
  }

  onEntityDestroyed(entity) {
    const controller = this.world.getComponent(
      entity,
      PlayerControllerComponent,
    );
    if (controller && this.character === entity)
      this.releaseCharacter(entity, controller);
    const seat = this.world.getComponent(entity, PilotSeatComponent);
    if (seat?.occupant !== null && seat?.occupant !== undefined)
      this.releaseFromVehicle(seat.occupant);
  }

  onComponentRemoved(entity, type) {
    const controller = this.world.getComponent(
      entity,
      PlayerControllerComponent,
    );
    if (
      controller &&
      this.character === entity &&
      (type === PlayerControllerComponent ||
        type === ControlTargetComponent ||
        type === TransformComponent)
    ) {
      this.releaseCharacter(entity, controller);
    }
    if (
      type === PilotSeatComponent ||
      type === ControlTargetComponent ||
      type === TransformComponent
    ) {
      const seat = this.world.getComponent(entity, PilotSeatComponent);
      if (seat?.occupant !== null && seat?.occupant !== undefined)
        this.releaseFromVehicle(seat.occupant);
    }
  }

  releaseFromVehicle(entity) {
    const controller = this.world.getComponent(
      entity,
      PlayerControllerComponent,
    );
    if (!controller || controller.seat === null) return;
    const vehicle = controller.seat;
    const seat = this.world.getComponent(vehicle, PilotSeatComponent);
    const target = this.world.getComponent(vehicle, ControlTargetComponent);
    const ownTarget = this.world.getComponent(entity, ControlTargetComponent);
    this.frames.detach(entity);
    if (seat?.occupant === entity) seat.occupant = null;
    if (target?.owner === entity) target.owner = null;
    if (ownTarget) ownTarget.owner = entity;
    controller.target = entity;
    controller.seat = null;
    if (this.input.activeContext === seat?.context) {
      this.input.activateContext(controller.characterContext);
    }
  }

  releaseCharacter(entity, controller) {
    if (controller.seat !== null) this.releaseFromVehicle(entity);
    const target = this.world.getComponent(entity, ControlTargetComponent);
    if (target?.owner === entity) target.owner = null;
    controller.target = null;
    this.character = null;
    if (this.input.activeContext === controller.characterContext) {
      this.input.deactivateContext();
    }
  }

  dispose() {
    if (this.character !== null && this.world.entities.has(this.character)) {
      this.releaseCharacter(
        this.character,
        this.require(this.character, PlayerControllerComponent),
      );
    }
    this.world = null;
  }
}
