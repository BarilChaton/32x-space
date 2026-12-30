import {
  PropulsionStateComponent,
  PROPULSION_STATES,
} from './propulsionState.js';
import {
  clearFlightControls,
  SpaceshipFlightComponent,
} from '../../engine/controllers/flightSystem.js';

const DEFAULT_CONFIG = Object.freeze({
  chargingSeconds: 4,
  transitSeconds: 5,
  arrivalSeconds: 1.5,
  cooldownSeconds: 6,
  minimumSafeDepartureDistanceMetres: 100_000,
  alignmentDegrees: 5,
});

/** Coordinates asynchronous, stable-ID interstellar transitions through engine managers. */
export class JumpDriveSystem {
  constructor({
    navigation,
    transitions,
    prepareDestination,
    sourceEnvironmentForSystem,
    entitiesForTransfer,
    getDepartureDistanceMetres = () => 0,
    getArrival = () => null,
    applyArrival = () => {},
    canAfford = () => true,
    consumeResources = () => {},
    releaseSource = () => {},
    cleanupDestination = () => {},
    onCommit = () => {},
    onError = () => {},
    getControlledEntity = () => null,
    getAlignmentAngle,
    canStartCharging = () => true,
    canContinueAlignment = () => true,
    config = {},
  } = {}) {
    if (
      !navigation ||
      !transitions ||
      typeof prepareDestination !== 'function' ||
      typeof sourceEnvironmentForSystem !== 'function' ||
      typeof entitiesForTransfer !== 'function' ||
      typeof getAlignmentAngle !== 'function'
    ) {
      throw new TypeError(
        'JumpDriveSystem requires navigation and transition adapters.',
      );
    }
    this.navigation = navigation;
    this.transitions = transitions;
    this.prepareDestination = prepareDestination;
    this.sourceEnvironmentForSystem = sourceEnvironmentForSystem;
    this.entitiesForTransfer = entitiesForTransfer;
    this.getDepartureDistanceMetres = getDepartureDistanceMetres;
    this.getArrival = getArrival;
    this.applyArrival = applyArrival;
    this.canAfford = canAfford;
    this.consumeResources = consumeResources;
    this.releaseSource = releaseSource;
    this.cleanupDestination = cleanupDestination;
    this.onCommit = onCommit;
    this.onError = onError;
    for (const [name, callback] of Object.entries({
      getDepartureDistanceMetres,
      getArrival,
      applyArrival,
      canAfford,
      consumeResources,
      releaseSource,
      cleanupDestination,
      onCommit,
      onError,
      getControlledEntity,
      getAlignmentAngle,
      canStartCharging,
      canContinueAlignment,
    })) {
      if (typeof callback !== 'function') {
        throw new TypeError(`${name} must be a function.`);
      }
    }
    this.getControlledEntity = getControlledEntity;
    this.getAlignmentAngle = getAlignmentAngle;
    this.canStartCharging = canStartCharging;
    this.canContinueAlignment = canContinueAlignment;
    const configuredRange =
      config.jumpRangeLy ?? navigation.universe?.config?.baselineJumpRangeLy;
    if (!Number.isFinite(configuredRange) || configuredRange < 0) {
      throw new RangeError(
        'JumpDriveSystem requires a finite jump range in light-years.',
      );
    }
    this.config = validateConfig({
      ...DEFAULT_CONFIG,
      ...config,
      jumpRangeLy: configuredRange,
    });
    if (this.config.alignmentDegrees > 180) {
      throw new RangeError('Jump alignment must not exceed 180 degrees.');
    }
    this.pending = null;
    this.pendingByEntity = new Map();
    this.transitioning = false;
    this.disposed = false;
  }

  initialize(world) {
    this.world = world;
  }

  /** Checks the confirmed stable system ID and all current drive constraints. */
  validate(entity, destinationId = this.navigation.destinationId) {
    const destination = destinationId
      ? this.navigation.systemsById.get(destinationId)
      : null;
    const drive = this.getDrive(entity);
    if (!destination)
      return { valid: false, reason: 'SELECT A STAR DESTINATION' };
    if (destination.id === this.navigation.currentSystemId) {
      return { valid: false, reason: 'DESTINATION IS THE CURRENT SYSTEM' };
    }
    if (
      ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
        drive.state,
      )
    ) {
      return { valid: false, reason: 'ANOTHER PROPULSION MODE IS ACTIVE' };
    }
    if (drive.state === PROPULSION_STATES.COOLDOWN) {
      return { valid: false, reason: 'DRIVE COOLDOWN ACTIVE' };
    }
    const distanceLy = this.navigation.distanceTo(destination.id);
    const jumpRangeLy = drive.jumpRangeLy || this.config.jumpRangeLy;
    if (!this.navigation.isWithinJumpRange(destination.id, jumpRangeLy)) {
      return {
        valid: false,
        reason: 'DESTINATION OUT OF JUMP RANGE',
        distanceLy,
      };
    }
    const departureDistance = this.getDepartureDistanceMetres(entity);
    if (
      !Number.isFinite(departureDistance) ||
      departureDistance < this.config.minimumSafeDepartureDistanceMetres
    ) {
      return {
        valid: false,
        reason: 'TOO CLOSE TO THE DEPARTURE STAR',
        distanceLy,
      };
    }
    if (!this.canAfford({ entity, destination, distanceLy })) {
      return {
        valid: false,
        reason: 'INSUFFICIENT JUMP RESOURCES',
        distanceLy,
      };
    }
    return { valid: true, destination, distanceLy };
  }

  engage(entity, destinationId = this.navigation.destinationId) {
    if (this.pendingByEntity.has(entity) || this.disposed) return false;
    const drive = this.getDrive(entity);
    const result = this.validate(entity, destinationId);
    if (!result.valid) {
      drive.warning = result.reason;
      return false;
    }
    this.pending = {
      entity,
      elapsed: 0,
      phase: 'alignment',
      destinationId: result.destination.id,
      selectedDestinationId: this.navigation.destinationId,
      sourceId: this.navigation.currentSystemId,
      controller: new AbortController(),
      transitionStarted: false,
      destinationEnvironment: null,
      arrival: null,
      ready: false,
      error: null,
      committed: false,
    };
    const pending = this.pending;
    this.pendingByEntity.set(entity, pending);
    drive.destinationId = result.destination.id;
    drive.destinationName = result.destination.name;
    drive.progress = 0;
    this.align(pending);
    return this.isPending(pending);
  }

  cancel(entity = this.pending?.entity, warning = 'JUMP CANCELLED') {
    const pending = this.pendingByEntity.get(entity);
    if (!pending) return false;
    if (pending.transitionStarted || pending.committed) return false;
    pending.controller.abort();
    this.removePending(pending);
    this.tryCleanupDestination(pending);
    const drive = this.getDrive(entity);
    if (
      pending.phase === 'alignment' &&
      drive.state !== PROPULSION_STATES.CONVENTIONAL
    ) {
      drive.warning = warning;
      return true;
    }
    drive.state = PROPULSION_STATES.CONVENTIONAL;
    drive.progress = 0;
    drive.warning = warning;
    drive.destinationId = null;
    drive.destinationName = null;
    return true;
  }

  fixedUpdate(delta, input) {
    const controlled = this.getControlledEntity();
    if (controlled && input?.getAction('jumpDrive').pressed) {
      this.engage(controlled);
    }
    if (controlled && input?.getAction('cancelDrive').pressed) {
      this.cancel(controlled);
    }
    for (const pending of this.pendingByEntity.values()) {
      this.advance(pending, delta);
    }
    for (const entity of this.world.query(PropulsionStateComponent)) {
      const drive = this.getDrive(entity);
      if (drive.state === PROPULSION_STATES.JUMP_ARRIVAL) {
        drive.cooldownRemaining = Math.max(0, drive.cooldownRemaining - delta);
        drive.progress =
          this.config.arrivalSeconds === 0
            ? 1
            : 1 - drive.cooldownRemaining / this.config.arrivalSeconds;
        if (drive.cooldownRemaining === 0) {
          drive.state = PROPULSION_STATES.COOLDOWN;
          drive.cooldownRemaining = this.config.cooldownSeconds;
          drive.progress = 0;
        }
      } else if (drive.state === PROPULSION_STATES.COOLDOWN) {
        drive.cooldownRemaining = Math.max(0, drive.cooldownRemaining - delta);
        drive.progress =
          this.config.cooldownSeconds === 0
            ? 1
            : 1 - drive.cooldownRemaining / this.config.cooldownSeconds;
        if (drive.cooldownRemaining === 0) {
          drive.state = PROPULSION_STATES.CONVENTIONAL;
          drive.progress = 0;
        }
      }
    }
  }

  advance(pending, delta) {
    const drive = this.getDrive(pending.entity);
    if (pending.phase === 'alignment') {
      this.align(pending);
      return;
    }
    pending.elapsed += delta;
    if (drive.state === PROPULSION_STATES.JUMP_CHARGING) {
      drive.progress =
        this.config.chargingSeconds === 0
          ? 1
          : Math.min(1, pending.elapsed / this.config.chargingSeconds);
      if (drive.progress < 1) return;
      drive.state = PROPULSION_STATES.JUMP_TRANSIT;
      pending.phase = 'transit';
      drive.progress = 0;
      pending.elapsed = 0;
      this.prepare(pending);
      return;
    }
    if (drive.state === PROPULSION_STATES.JUMP_TRANSIT) {
      drive.progress =
        this.config.transitSeconds === 0
          ? 1
          : Math.min(1, pending.elapsed / this.config.transitSeconds);
      if (
        pending.elapsed >= this.config.transitSeconds &&
        pending.destinationEnvironment &&
        pending.ready
      ) {
        this.commit(pending);
      }
      return;
    }
  }

  align(pending) {
    const drive = this.getDrive(pending.entity);
    if (this.navigation.destinationId !== pending.selectedDestinationId) {
      this.cancel(pending.entity, 'JUMP CANCELLED: TARGET CHANGED');
      return;
    }
    try {
      if (!this.canContinueAlignment(pending.entity)) {
        this.cancel(pending.entity, 'JUMP CANCELLED: PILOT UNAVAILABLE');
        return;
      }
      const angle = this.getAlignmentAngle(
        pending.entity,
        pending.destinationId,
      );
      if (!Number.isFinite(angle) || angle < 0 || angle > Math.PI) {
        throw new RangeError('Jump target direction is unavailable.');
      }
      if (angle > (this.config.alignmentDegrees * Math.PI) / 180) {
        drive.warning = 'ALIGN SHIP TO TARGET';
        return;
      }
      if (!this.canStartCharging(pending.entity)) {
        drive.warning = 'CLOSE MAP TO CHARGE JUMP';
        return;
      }
      const validation = this.validate(pending.entity, pending.destinationId);
      if (!validation.valid) {
        this.cancel(pending.entity, validation.reason);
        return;
      }
      const flight = this.world.getComponent(
        pending.entity,
        SpaceshipFlightComponent,
      );
      if (flight) {
        clearFlightControls(flight.controls);
        flight.strafeVelocity.set(0, 0);
        flight.steering.set(0, 0, 0);
        flight.bank = 0;
      }
      pending.phase = 'charging';
      pending.elapsed = 0;
      drive.state = PROPULSION_STATES.JUMP_CHARGING;
      drive.warning = null;
    } catch (error) {
      this.fail(pending, error);
    }
  }

  async prepare(pending) {
    try {
      const destination = this.navigation.systemsById.get(
        pending.destinationId,
      );
      pending.destinationEnvironment = await this.prepareDestination(
        destination,
        { signal: pending.controller.signal },
      );
      if (
        typeof pending.destinationEnvironment !== 'string' ||
        !pending.destinationEnvironment
      ) {
        throw new TypeError(
          'Destination preparation must return an environment ID.',
        );
      }
      if (pending.controller.signal.aborted || !this.isPending(pending)) {
        if (this.isPending(pending)) {
          this.fail(pending, new Error('Jump preparation interrupted.'));
        } else {
          this.tryCleanupDestination(pending);
        }
        return;
      }
      pending.ready = true;
    } catch (error) {
      if (this.isPending(pending)) this.fail(pending, error);
    }
  }

  async commit(pending) {
    if (pending.transitionStarted || !this.isPending(pending)) return;
    if (this.transitioning) return;
    pending.transitionStarted = true;
    this.transitioning = true;
    try {
      const destination = this.navigation.systemsById.get(
        pending.destinationId,
      );
      const source = this.sourceEnvironmentForSystem(pending.sourceId);
      pending.arrival = await this.getArrival({
        destination,
        entity: pending.entity,
        signal: pending.controller.signal,
      });
      if (pending.controller.signal.aborted || !this.isPending(pending)) {
        this.transitioning = false;
        if (this.isPending(pending)) {
          this.fail(pending, new Error('Jump transition interrupted.'));
        } else {
          this.tryCleanupDestination(pending);
        }
        return;
      }
      await this.transitions.transition({
        source,
        destination: pending.destinationEnvironment,
        entities: this.entitiesForTransfer(pending.entity),
        signal: pending.controller.signal,
      });
      if (!this.isPending(pending)) {
        this.transitioning = false;
        return;
      }
      this.applyArrival({
        entity: pending.entity,
        destination,
        arrival: pending.arrival,
      });
      const distanceLy = this.navigation.distanceTo(destination.id);
      this.navigation.setCurrentSystem(destination.id);
      this.navigation.clearDestination();
      pending.committed = true;
      const drive = this.getDrive(pending.entity);
      drive.state = PROPULSION_STATES.JUMP_ARRIVAL;
      drive.progress = 0;
      drive.cooldownRemaining = this.config.arrivalSeconds;
      drive.destinationId = null;
      drive.destinationName = null;
      drive.warning = null;
      this.removePending(pending);
      this.transitioning = false;
      try {
        this.consumeResources({
          entity: pending.entity,
          destination,
          distanceLy,
        });
      } catch (error) {
        this.onError(error);
        drive.warning = `ARRIVAL RESOURCE HOOK FAILED: ${error.message}`;
      }
      try {
        this.onCommit({
          sourceId: pending.sourceId,
          destination,
          entity: pending.entity,
        });
      } catch (error) {
        this.onError(error);
      }
      try {
        this.releaseSource(pending.sourceId);
      } catch (error) {
        this.onError(error);
      }
    } catch (error) {
      this.transitioning = false;
      if (this.isPending(pending)) {
        this.fail(pending, error);
      } else if (pending.controller.signal.aborted) {
        this.tryCleanupDestination(pending);
      }
    }
  }

  fail(pending, error) {
    if (!this.isPending(pending)) return;
    pending.error = error;
    this.removePending(pending);
    const drive = this.getDrive(pending.entity);
    drive.state = PROPULSION_STATES.CONVENTIONAL;
    drive.progress = 0;
    drive.warning = `JUMP FAILED: ${error.message}`;
    drive.destinationId = null;
    drive.destinationName = null;
    this.tryCleanupDestination(pending);
    this.onError(error);
  }

  tryCleanupDestination(pending) {
    if (
      [...this.pendingByEntity.values()].some(
        (active) =>
          active !== pending && active.destinationId === pending.destinationId,
      )
    ) {
      return;
    }
    try {
      this.cleanupDestination(
        pending.destinationId,
        pending.destinationEnvironment,
      );
    } catch (error) {
      this.onError(error);
    }
  }

  removePending(pending) {
    this.pendingByEntity.delete(pending.entity);
    this.pending = this.pendingByEntity.values().next().value ?? null;
  }

  isPending(pending) {
    return this.pendingByEntity.get(pending.entity) === pending;
  }

  getDrive(entity) {
    const drive = this.world?.getComponent(entity, PropulsionStateComponent);
    if (!drive) throw new Error(`Entity ${entity} has no propulsion state.`);
    return drive;
  }

  onEntityDestroyed(entity) {
    const pending = this.pendingByEntity.get(entity);
    if (!pending) return;
    pending.controller.abort();
    this.removePending(pending);
    if (!pending.transitionStarted) this.tryCleanupDestination(pending);
  }

  dispose() {
    this.disposed = true;
    for (const pending of this.pendingByEntity.values()) {
      pending.controller.abort();
      if (!pending.transitionStarted) this.tryCleanupDestination(pending);
      if (pending.phase === 'alignment') {
        const drive = this.getDrive(pending.entity);
        if (drive.state === PROPULSION_STATES.CONVENTIONAL) {
          drive.warning = 'JUMP INTERRUPTED';
          drive.destinationId = null;
          drive.destinationName = null;
        }
      }
    }
    if (this.world) {
      for (const entity of this.world.query(PropulsionStateComponent)) {
        const drive = this.getDrive(entity);
        if (
          drive.state === PROPULSION_STATES.JUMP_CHARGING ||
          drive.state === PROPULSION_STATES.JUMP_TRANSIT ||
          drive.state === PROPULSION_STATES.JUMP_ARRIVAL
        ) {
          drive.state = PROPULSION_STATES.CONVENTIONAL;
          drive.progress = 0;
          drive.warning = 'JUMP INTERRUPTED';
          drive.destinationId = null;
          drive.destinationName = null;
        }
      }
    }
    this.pendingByEntity.clear();
    this.pending = null;
    this.transitioning = false;
    this.world = null;
  }
}

function validateConfig(config) {
  for (const [key, value] of Object.entries(config)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`Jump configuration ${key} must be nonnegative.`);
    }
  }
  return Object.freeze(config);
}
