/**
 * Tracks one trader's interstellar jump on simulation time.
 * It does not render a ship or charge for the jump.
 */
export class TraderJump {
  constructor(universe, currentSystemId) {
    if (
      !Array.isArray(universe?.settledSystemIds) ||
      typeof universe?.query?.findByIdentifier !== 'function' ||
      typeof universe?.query?.calculateInterstellarDistance !== 'function'
    ) {
      throw new TypeError('Invalid trader jump universe');
    }

    this.universe = universe;
    this.validateSystem(currentSystemId);

    this.currentSystemId = currentSystemId;
    this.jump = null;
  }

  validateSystem(systemId) {
    if (
      typeof systemId !== 'string' ||
      !systemId ||
      !this.universe.settledSystemIds.includes(systemId) ||
      !this.universe.query.findByIdentifier(systemId)
    ) {
      throw new TypeError('Trader jump system is unavailable');
    }
  }

  start(destinationSystemId, { jumpRangeLy, durationSeconds }) {
    if (this.jump) {
      throw new Error('Trader is already jumping');
    }

    this.validateSystem(destinationSystemId);

    if (destinationSystemId === this.currentSystemId) {
      throw new RangeError('Jump destination must be another system');
    }

    if (
      !Number.isFinite(jumpRangeLy) ||
      jumpRangeLy < 0 ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds <= 0
    ) {
      throw new TypeError('Invalid trader jump configuration');
    }

    const distanceLy = this.universe.query.calculateInterstellarDistance(
      this.currentSystemId,
      destinationSystemId,
    );

    if (!Number.isFinite(distanceLy) || distanceLy < 0) {
      throw new TypeError('Invalid trader jump distance');
    }

    if (distanceLy > jumpRangeLy) {
      throw new RangeError('Trader jump is out of range');
    }

    this.jump = {
      destinationSystemId,
      durationSeconds,
      elapsedSeconds: 0,
    };
  }

  /**
   * Advance the jump and return any time remaining after arrival.
   */
  fixedUpdate(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new TypeError('Invalid trader jump delta');
    }

    if (!this.jump) return deltaSeconds;

    const remaining = this.jump.durationSeconds - this.jump.elapsedSeconds;
    const step = Math.min(deltaSeconds, remaining);

    this.jump.elapsedSeconds += step;

    if (this.jump.elapsedSeconds >= this.jump.durationSeconds) {
      this.currentSystemId = this.jump.destinationSystemId;
      this.jump = null;
    }

    return deltaSeconds - step;
  }

  serialize() {
    return {
      version: 1,
      currentSystemId: this.currentSystemId,
      jump: this.jump ? { ...this.jump } : null,
    };
  }

  restore(data) {
    if (data?.version !== 1) {
      throw new TypeError('Invalid trader jump save');
    }

    this.validateSystem(data.currentSystemId);

    let jump = null;

    if (data.jump !== null) {
      this.validateSystem(data.jump?.destinationSystemId);

      if (
        data.jump.destinationSystemId === data.currentSystemId ||
        !Number.isFinite(data.jump.durationSeconds) ||
        data.jump.durationSeconds <= 0 ||
        !Number.isFinite(data.jump.elapsedSeconds) ||
        data.jump.elapsedSeconds < 0 ||
        data.jump.elapsedSeconds >= data.jump.durationSeconds
      ) {
        throw new TypeError('Invalid saved trader jump');
      }

      jump = {
        destinationSystemId: data.jump.destinationSystemId,
        durationSeconds: data.jump.durationSeconds,
        elapsedSeconds: data.jump.elapsedSeconds,
      };
    }

    // Replace state only after validation succeeds.
    this.currentSystemId = data.currentSystemId;
    this.jump = jump;
  }
}