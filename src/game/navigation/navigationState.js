import { DEFAULT_STATION_GENERATION } from '../config/universeConfig.js';

/** Owns the stable, game-level navigation state for a generated universe. */
export class NavigationState {
  constructor(universe, { currentSystemId = universe?.systems?.[0]?.id } = {}) {
    if (!universe?.universeId || !Array.isArray(universe.systems)) {
      throw new TypeError('NavigationState requires a generated universe.');
    }
    this.universe = universe;
    this.systemsById = new Map(
      universe.systems.map((system) => [system.id, system]),
    );
    this.currentSystemId = this.requireSystem(currentSystemId).id;
    this.destinationId = null;
    this.candidateId = null;
    this.discoveredIds = new Set([this.currentSystemId]);
  }

  get currentSystem() {
    return this.systemsById.get(this.currentSystemId);
  }

  get destination() {
    return this.destinationId
      ? (this.systemsById.get(this.destinationId) ?? null)
      : null;
  }

  get candidate() {
    return this.candidateId
      ? (this.systemsById.get(this.candidateId) ?? null)
      : null;
  }

  isDiscovered(systemId) {
    return this.discoveredIds.has(systemId);
  }

  setCurrentSystem(systemId) {
    const system = this.requireSystem(systemId);
    this.currentSystemId = system.id;
    this.discoveredIds.add(system.id);
    if (this.destinationId === system.id) this.destinationId = null;
    return system;
  }

  setCandidate(systemId) {
    this.candidateId =
      systemId === null ? null : this.requireSystem(systemId).id;
    return this.candidate;
  }

  confirmCandidate() {
    if (!this.candidateId) return null;
    return this.setDestination(this.candidateId);
  }

  setDestination(systemId) {
    const system = this.requireSystem(systemId);
    if (system.id === this.currentSystemId) {
      this.destinationId = null;
      return null;
    }
    this.destinationId = system.id;
    return system;
  }

  clearDestination() {
    this.destinationId = null;
  }

  distanceTo(systemId) {
    const system = this.requireSystem(systemId);
    return this.universe.query.calculateInterstellarDistance(
      this.currentSystem.positionLy,
      system.positionLy,
    );
  }

  isWithinJumpRange(
    systemId,
    jumpRangeLy = this.universe.config.baselineJumpRangeLy,
  ) {
    if (!Number.isFinite(jumpRangeLy) || jumpRangeLy < 0) {
      throw new RangeError('Jump range must be a finite nonnegative distance.');
    }
    return this.distanceTo(systemId) <= jumpRangeLy;
  }

  /** Returns JSON-compatible state suitable for SaveManager's gameState field. */
  serialize() {
    return {
      version: 1,
      universeId: this.universe.universeId,
      masterSeed: this.universe.masterSeed ?? null,
      generatorVersions: { ...this.universe.generatorVersions },
      configuration: clonePlain(
        this.universe.configuration ?? this.universe.config.toJSON?.() ?? {},
      ),
      currentSystemId: this.currentSystemId,
      destinationId: this.destinationId,
      discoveredSystemIds: [...this.discoveredIds].sort(),
    };
  }

  /** Merges navigation into the application-owned SaveManager gameState object. */
  toGameState(existing = {}) {
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw new TypeError('Game state must be a plain object.');
    }
    return { ...existing, navigation: this.serialize() };
  }

  restoreGameState(gameState) {
    return this.restore(gameState?.navigation);
  }

  /** Restores only stable IDs that exist in the regenerated universe. */
  restore(snapshot) {
    if (
      !snapshot ||
      snapshot.version !== 1 ||
      snapshot.universeId !== this.universe.universeId ||
      snapshot.masterSeed !== (this.universe.masterSeed ?? null) ||
      !compatibleNavigationGenerators(
        snapshot.generatorVersions ?? {},
        this.universe.generatorVersions ?? {},
      ) ||
      JSON.stringify(
        sortKeys(
          withStationDefaults(
            snapshot.configuration ?? this.universe.config.toJSON?.() ?? {},
          ),
        ),
      ) !==
        JSON.stringify(
          sortKeys(
            withStationDefaults(
              this.universe.configuration ??
                this.universe.config.toJSON?.() ??
                {},
            ),
          ),
        )
    ) {
      return false;
    }
    const currentId = this.systemsById.has(snapshot.currentSystemId)
      ? snapshot.currentSystemId
      : this.universe.systems[0]?.id;
    if (!currentId) return false;

    this.currentSystemId = currentId;
    this.discoveredIds = new Set(
      Array.isArray(snapshot.discoveredSystemIds)
        ? snapshot.discoveredSystemIds.filter((id) => this.systemsById.has(id))
        : [],
    );
    this.discoveredIds.add(currentId);
    this.destinationId =
      snapshot.destinationId !== currentId &&
      this.systemsById.has(snapshot.destinationId)
        ? snapshot.destinationId
        : null;
    this.candidateId = null;
    return true;
  }

  requireSystem(systemId) {
    const system = this.systemsById.get(systemId);
    if (!system) throw new RangeError(`Unknown star system: ${systemId}`);
    return system;
  }
}

function compatibleNavigationGenerators(saved, current) {
  const withoutSolarSystems = (versions) =>
    Object.fromEntries(
      Object.entries({ stations: '1', surfacePlacement: '1', ...versions }).filter(
        ([name]) => name !== 'solarSystems',
      ),
    );
  return (
    JSON.stringify(sortKeys(withoutSolarSystems(saved))) ===
    JSON.stringify(sortKeys(withoutSolarSystems(current)))
  );
}

function withStationDefaults(configuration) {
  return {
    ...configuration,
    stationGeneration: {
      ...DEFAULT_STATION_GENERATION,
      ...configuration.stationGeneration,
    },
  };
}

function clonePlain(value) {
  if (Array.isArray(value)) return value.map(clonePlain);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, clonePlain(child)]),
  );
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}
