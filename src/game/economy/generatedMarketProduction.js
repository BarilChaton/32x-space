import { MarketProduction } from './marketProduction.js';

const STATION_ROLES = new Set(['mining', 'refinery', 'industrial']);

/**
 * Advances generated stations in stable order, spreading one pass across
 * approximately one second of simulation time.
 */
export class GeneratedMarketProduction {
  constructor(market, stations, homeStationId, saved = null) {
    if (!Array.isArray(stations)) {
      throw new TypeError('Invalid generated production stations');
    }

    const descriptors = stations
      .filter((station) =>
        station &&
        station.id !== homeStationId &&
        typeof station.id === 'string' &&
        !station.id.startsWith('starter-station:') &&
        STATION_ROLES.has(station.role),
      )
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    if (new Set(descriptors.map((station) => station.id)).size !== descriptors.length) {
      throw new TypeError('Duplicate generated production station');
    }

    let savedById = null;
    if (saved !== null) {
      if (
        saved.version !== 1 ||
        !Number.isFinite(saved.elapsedSeconds) ||
        saved.elapsedSeconds < 0 ||
        !Number.isFinite(saved.budget) ||
        saved.budget < 0 ||
        saved.budget >= 1 ||
        !Number.isInteger(saved.nextIndex) ||
        saved.nextIndex < 0 ||
        saved.nextIndex >= Math.max(1, descriptors.length) ||
        !Array.isArray(saved.stations) ||
        saved.stations.length !== descriptors.length
      ) {
        throw new TypeError('Invalid generated market production save');
      }
      const byId = new Map(saved.stations.map((entry) => [entry?.stationId, entry]));
      if (
        byId.size !== descriptors.length ||
        descriptors.some(({ id }) =>
          !byId.has(id) || !market.stations.has(id),
        )
      ) {
        throw new TypeError('Saved generated production stations do not match markets');
      }
      for (const entry of byId.values()) {
        if (
          !Number.isFinite(entry.lastUpdateSeconds) ||
          entry.lastUpdateSeconds < 0 ||
          entry.lastUpdateSeconds > saved.elapsedSeconds ||
          !entry.production
        ) {
          throw new TypeError('Invalid generated production station');
        }
      }
      savedById = byId;
    }

    this.elapsedSeconds = saved?.elapsedSeconds ?? 0;
    this.budget = saved?.budget ?? 0;
    this.nextIndex = saved?.nextIndex ?? 0;
    this.stations = descriptors.map(({ id }) => {
      const entry = savedById?.get(id);
      const production = new MarketProduction(market, id);
      production.restore(entry?.production ?? null);
      return {
        id,
        production,
        lastUpdateSeconds: entry?.lastUpdateSeconds ?? 0,
      };
    });
    this.byId = new Map(this.stations.map((entry) => [entry.id, entry.production]));
  }

  forStation(id) {
    return this.byId.get(id) ?? null;
  }

  fixedUpdate(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new TypeError('Invalid generated production delta');
    }
    const nextElapsed = this.elapsedSeconds + deltaSeconds;
    if (!Number.isFinite(nextElapsed)) {
      throw new TypeError('Generated production time is too large');
    }
    this.elapsedSeconds = nextElapsed;
    const count = this.stations.length;
    if (count === 0) return;

    const budget = Math.min(count, this.budget + count * deltaSeconds);
    const due = Math.floor(budget);
    this.budget = budget - due;
    for (let index = 0; index < due; index += 1) {
      const station = this.stations[this.nextIndex];
      station.production.fixedUpdate(this.elapsedSeconds - station.lastUpdateSeconds);
      station.lastUpdateSeconds = this.elapsedSeconds;
      this.nextIndex = (this.nextIndex + 1) % count;
    }
  }

  serialize() {
    return {
      version: 1,
      elapsedSeconds: this.elapsedSeconds,
      budget: this.budget,
      nextIndex: this.nextIndex,
      stations: this.stations.map(({ id, production, lastUpdateSeconds }) => ({
        stationId: id,
        lastUpdateSeconds,
        production: production.serialize(),
      })),
    };
  }
}
