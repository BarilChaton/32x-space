import * as THREE from 'three';
import { TransformComponent } from './components.js';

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
  } = {}) {
    this.position = position.clone();
    this.rotation = rotation.clone();
    this.context = context;
    this.occupant = null;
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
  exitVehicle(character, { frame = null } = {}) {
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
    if (frame === null) this.frames.detach(character);
    else this.frames.attach(character, frame);
    seat.occupant = null;
    target.owner = null;
    ownTarget.owner = character;
    controller.target = character;
    controller.seat = null;
    this.input.activateContext(controller.characterContext);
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
      this.exitVehicle(seat.occupant);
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
        this.exitVehicle(seat.occupant);
    }
  }

  releaseCharacter(entity, controller) {
    if (controller.seat !== null) this.exitVehicle(entity);
    const target = this.world.getComponent(entity, ControlTargetComponent);
    if (target?.owner === entity) target.owner = null;
    controller.target = null;
    this.character = null;
    this.input.deactivateContext();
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
