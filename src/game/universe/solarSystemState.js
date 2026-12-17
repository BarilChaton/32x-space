const STATE_VERSION = 1;

/** Persistent, JSON-only simulation clock and stable local selection IDs. */
export class SolarSystemState {
  constructor({
    simulationTimeSeconds = 0,
    systemId = null,
    selectedBodyId = null,
  } = {}) {
    this.setSimulationTime(simulationTimeSeconds);
    this.systemId = systemId;
    this.selectedBodyId = selectedBodyId;
  }

  setSimulationTime(value) {
    if (!Number.isFinite(value)) {
      throw new TypeError('Solar-system simulation time must be finite.');
    }
    this.simulationTimeSeconds = value;
  }

  advance(deltaSeconds, timeScale = 1) {
    if (
      !Number.isFinite(deltaSeconds) ||
      deltaSeconds < 0 ||
      !Number.isFinite(timeScale) ||
      timeScale < 0
    ) {
      throw new RangeError(
        'Simulation delta and time scale must be finite and nonnegative.',
      );
    }
    this.simulationTimeSeconds += deltaSeconds * timeScale;
    return this.simulationTimeSeconds;
  }

  serialize() {
    return {
      version: STATE_VERSION,
      systemId: this.systemId,
      simulationTimeSeconds: this.simulationTimeSeconds,
      selectedBodyId: this.selectedBodyId,
    };
  }

  toGameState(existing = {}) {
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw new TypeError('Game state must be a plain object.');
    }
    return { ...existing, solarSystem: this.serialize() };
  }

  restoreGameState(gameState, solarSystem) {
    const snapshot = gameState?.solarSystem;
    if (
      !snapshot ||
      snapshot.version !== STATE_VERSION ||
      !solarSystem ||
      typeof solarSystem.systemId !== 'string' ||
      snapshot.systemId !== solarSystem.systemId ||
      !Array.isArray(solarSystem.stars) ||
      !Array.isArray(solarSystem.planets) ||
      !Array.isArray(solarSystem.moons) ||
      !Array.isArray(solarSystem.rings) ||
      !Array.isArray(solarSystem.asteroidBelts) ||
      !Number.isFinite(snapshot.simulationTimeSeconds)
    ) {
      return false;
    }
    const validIds = new Set(
      [
        ...solarSystem.stars,
        ...solarSystem.planets,
        ...solarSystem.moons,
        ...solarSystem.rings,
        ...solarSystem.asteroidBelts,
      ].map((body) => body.id),
    );
    this.systemId = snapshot.systemId;
    this.simulationTimeSeconds = snapshot.simulationTimeSeconds;
    this.selectedBodyId = validIds.has(snapshot.selectedBodyId)
      ? snapshot.selectedBodyId
      : null;
    return true;
  }
}
