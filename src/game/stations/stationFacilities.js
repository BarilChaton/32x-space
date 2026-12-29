import { ProductionFacility } from '../economy/productionFacility.js';
import { FACILITY_TYPES } from '../resources/productionRecipes.js';

/** Manages manually operated facilities for generated stations by stable ID. */
export class StationFacilities {
  constructor(storage, starterId) {
    this.storage = storage;
    this.starterId = starterId;
    this.stations = new Map();
  }

  forStation(id) {
    if (typeof id !== 'string' || !id || id === this.starterId) {
      throw new TypeError('Expected a generated station ID.');
    }
    let facilities = this.stations.get(id);
    if (!facilities) {
      const inventory = this.storage.forStation(id);
      facilities = [
        new ProductionFacility({
          id: `${id}:refinery`,
          type: FACILITY_TYPES.REFINERY,
          inventory,
        }),
        new ProductionFacility({
          id: `${id}:component-factory`,
          type: FACILITY_TYPES.COMPONENT_FACTORY,
          inventory,
        }),
      ];
      this.stations.set(id, facilities);
    }
    return facilities;
  }

  fixedUpdate(delta) {
    for (const facilities of this.stations.values()) {
      for (const facility of facilities) facility.fixedUpdate(delta);
    }
  }

  serialize() {
    return {
      version: 1,
      stations: [...this.stations].map(([stationId, facilities]) => ({
        stationId,
        facilities: facilities.map((facility) => ({
          id: facility.id,
          type: facility.type,
          job: facility.serializeJob(),
        })),
      })),
    };
  }

  /** Restores jobs against this registry's already restored station storage. */
  restore(data) {
    if (data == null) {
      this.stations = new Map();
      return;
    }
    if (data.version !== 1 || !Array.isArray(data.stations)) {
      throw new TypeError('Invalid generated station facilities save.');
    }
    const restored = new StationFacilities(this.storage, this.starterId);
    for (const entry of data.stations) {
      if (
        !entry ||
        typeof entry.stationId !== 'string' ||
        !entry.stationId ||
        entry.stationId === this.starterId ||
        restored.stations.has(entry.stationId) ||
        !this.storage.inventories.has(entry.stationId) ||
        !Array.isArray(entry.facilities)
      ) {
        throw new TypeError('Invalid generated station facilities entry.');
      }
      const facilities = restored.forStation(entry.stationId);
      if (entry.facilities.length !== facilities.length) {
        throw new TypeError('Invalid generated station facilities entry.');
      }
      for (const facility of facilities) {
        const matches = entry.facilities.filter(
          (saved) => saved?.id === facility.id,
        );
        if (
          matches.length !== 1 ||
          matches[0].type !== facility.type ||
          !matches[0].job
        ) {
          throw new TypeError('Invalid generated station facility job.');
        }
        facility.restoreJob(matches[0].job);
      }
    }
    this.stations = restored.stations;
  }
}
