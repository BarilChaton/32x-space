export const PROPULSION_STATES = Object.freeze({
  CONVENTIONAL: 'Conventional flight',
  CRUISE_CHARGING: 'Cruise charging',
  CRUISE_ACCELERATION: 'Cruise acceleration',
  CRUISE_TRAVEL: 'Cruise travel',
  CRUISE_DECELERATION: 'Cruise deceleration',
  JUMP_CHARGING: 'Jump charging',
  JUMP_TRANSIT: 'Jump transit',
  JUMP_ARRIVAL: 'Jump arrival',
  COOLDOWN: 'Cooldown',
});

/** True while a jump owns flight controls and the selected destination. */
export function isJumpControlLocked(state) {
  return (
    state === PROPULSION_STATES.JUMP_CHARGING ||
    state === PROPULSION_STATES.JUMP_TRANSIT ||
    state === PROPULSION_STATES.JUMP_ARRIVAL
  );
}

const STATE_VERSION = 1;

/** Game-owned propulsion status shared by travel, navigation, and presentation. */
export class PropulsionStateComponent {
  constructor() {
    this.state = PROPULSION_STATES.CONVENTIONAL;
    this.progress = 0;
    this.destinationId = null;
    this.destinationName = null;
    this.warning = null;
    this.cooldownRemaining = 0;
    this.travelledMetres = 0;
    this.cruiseSpeed = 0;
    this.cruiseInfluenceName = null;
    this.cruiseLockName = null;
    this.jumpRangeLy = 0;
  }

  serialize() {
    return {
      version: STATE_VERSION,
      state: this.state,
      destinationId: this.destinationId,
      destinationName: this.destinationName,
      cruiseSpeed: this.cruiseSpeed,
      travelledMetres: this.travelledMetres,
    };
  }

  toGameState(existing = {}) {
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw new TypeError('Game state must be a plain object.');
    }
    return { ...existing, propulsion: this.serialize() };
  }

  restoreGameState(gameState) {
    const snapshot = gameState?.propulsion;
    if (
      !snapshot ||
      snapshot.version !== STATE_VERSION ||
      !Object.values(PROPULSION_STATES).includes(snapshot.state) ||
      !Number.isFinite(snapshot.cruiseSpeed) ||
      snapshot.cruiseSpeed < 0 ||
      !Number.isFinite(snapshot.travelledMetres) ||
      snapshot.travelledMetres < 0
    ) {
      return false;
    }
    this.state =
      snapshot.state === PROPULSION_STATES.CONVENTIONAL ||
      snapshot.state === PROPULSION_STATES.COOLDOWN
        ? snapshot.state
        : PROPULSION_STATES.CONVENTIONAL;
    this.destinationId =
      typeof snapshot.destinationId === 'string'
        ? snapshot.destinationId
        : null;
    this.destinationName =
      typeof snapshot.destinationName === 'string'
        ? snapshot.destinationName
        : null;
    this.cruiseSpeed = snapshot.state === this.state ? snapshot.cruiseSpeed : 0;
    this.cruiseInfluenceName = null;
    this.cruiseLockName = null;
    this.travelledMetres = snapshot.travelledMetres;
    this.progress = 0;
    this.warning =
      snapshot.state === this.state ? null : 'INTERRUPTED DRIVE RECOVERED';
    this.cooldownRemaining = 0;
    return true;
  }
}
