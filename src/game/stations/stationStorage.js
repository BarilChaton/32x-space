import {
  SuitInventory,
} from '../resources/suitInventory.js';

/**
 * Inventories keyed by stable station ID.
 */
export class StationStorage {
  constructor() {
    this.inventories = new Map();
  }

  forStation(id) {
    if (
      typeof id !== 'string' ||
      id.length === 0
    ) {
      throw new TypeError(
        'Station ID must be a non-empty string.',
      );
    }

    let inventory = this.inventories.get(id);

    if (!inventory) {
      inventory = new SuitInventory({
        slots: 64,
        stackSize: 25,
      });

      this.inventories.set(
        id,
        inventory,
      );
    }

    return inventory;
  }

  serialize() {
    return {
      version: 1,

      stations: [...this.inventories].map(
        ([stationId, inventory]) => ({
          stationId,
          inventory: inventory.serialize(),
        }),
      ),
    };
  }

  restore(data) {
    // Older saves have no station storage.
    if (data == null) {
      this.inventories = new Map();
      return;
    }

    if (
      data.version !== 1 ||
      !Array.isArray(data.stations)
    ) {
      throw new TypeError(
        'Invalid station storage save.',
      );
    }

    // Validate everything before replacing the current data.
    const next = new Map();

    for (const entry of data.stations) {
      if (
        !entry ||
        typeof entry.stationId !== 'string' ||
        !entry.stationId ||
        next.has(entry.stationId) ||
        entry.inventory == null
      ) {
        throw new TypeError(
          'Invalid station storage entry.',
        );
      }

      const inventory = new SuitInventory({
        slots: 64,
        stackSize: 25,
      });

      inventory.restore(entry.inventory);

      next.set(
        entry.stationId,
        inventory,
      );
    }

    this.inventories = next;
  }
}