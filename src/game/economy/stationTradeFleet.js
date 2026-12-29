import { ROUTE_SHIP_SIZE } from './stationTradeRoute.js';
import { StationPortReservations } from '../stations/stationLayout.js';

/**
 * Groups route traders for simulation and serialization.
 * Traders continue to own their individual accounts and reservations.
 */
export class StationTradeFleet {
  constructor(traders = []) {
    if (!Array.isArray(traders)) {
      throw new TypeError('Traders must be an array');
    }

    const ids = new Set();

    for (const trader of traders) {
      if (
        !trader ||
        typeof trader.id !== 'string' ||
        !trader.id ||
        typeof trader.fixedUpdate !== 'function' ||
        typeof trader.serialize !== 'function' ||
        ids.has(trader.id)
      ) {
        throw new TypeError('Invalid or duplicate fleet trader');
      }

      ids.add(trader.id);
    }

    this.traders = [...traders];
  }

  /**
 * Replace fleet bay reservations only if the entire swap is valid.
 * Player and other non-fleet reservations are preserved.
 */
  static replaceReservations(previousFleet, nextFleet) {
    const previous = previousFleet?.traders ?? [];
    const next = nextFleet?.traders ?? [];

    const copies = new Map();

    function copyFor(trader) {
      const live = trader.getReservations(trader.stationId);

      if (!copies.has(live)) {
        const copy = new StationPortReservations([...live.ports.values()]);
        copy.owners = new Map(live.owners);
        copies.set(live, copy);
      }

      return copies.get(live);
    }

    // Remove the old fleet's claims from the copies.
    for (const trader of previous) {
      if (trader.bayId === null) continue;

      if (!copyFor(trader).release(trader.bayId, trader.id)) {
        throw new Error('Previous fleet reservation was lost');
      }
    }

    // Validate every incoming claim against the copies.
    for (const trader of next) {
      if (trader.bayId === null) continue;

      if (!copyFor(trader).reserve(trader.bayId, trader.id, ROUTE_SHIP_SIZE)) {
        throw new Error('Saved fleet bay is unavailable');
      }
    }

    // All checks passed. Apply the validated ownership maps.
    for (const [live, copy] of copies) {
      live.owners.clear();
      for (const [bayId, owner] of copy.owners) {
        live.owners.set(bayId, owner);
      }
    }
  }

  fixedUpdate(deltaSeconds) {
    for (const trader of this.traders) {
      trader.fixedUpdate(deltaSeconds);
    }
  }

  serialize() {
    return {
      version: 1,
      traders: this.traders.map((trader) => trader.serialize()),
    };
  }

  /**
 * Rebuild traders without reserving bays yet. The caller must activate
 * reservations only after the complete game save has been validated.
 */
  static fromSaved(data, createTrader) {
    if (
      data?.version !== 1 ||
      !Array.isArray(data.traders) ||
      typeof createTrader !== 'function'
    ) {
      throw new TypeError('Invalid station trade fleet save');
    }

    const traders = data.traders.map((savedTrader) => {
      const trader = createTrader(savedTrader);
      trader.restore(savedTrader, { reserve: false });
      return trader;
    });

    return new StationTradeFleet(traders);
  }
}