// One unit of each good is consumed per interval.
export const STATION_CONSUMPTION_INTERVAL_SECONDS = Object.freeze({
  electronics: 300,
  hull_components: 600,
});

const TIMER_TOLERANCE_SECONDS = 1e-9;

/** Consumes station-owned market stock on simulation time. */
export class MarketConsumption {
  constructor(market, stationId) {
    this.inventory = market.forStation(stationId).inventory;
    this.elapsedSeconds = Object.fromEntries(
      Object.keys(STATION_CONSUMPTION_INTERVAL_SECONDS).map((id) => [id, 0]),
    );
  }

  fixedUpdate(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new TypeError('Invalid consumption delta');
    }

    for (const [id, interval] of Object.entries(
      STATION_CONSUMPTION_INTERVAL_SECONDS,
    )) {
      const total = this.elapsedSeconds[id] + deltaSeconds;
      let due = Math.floor(total / interval);
      let elapsed = total % interval;

      // Avoid missing a boundary after many fractional fixed steps.
      if (interval - elapsed <= TIMER_TOLERANCE_SECONDS) {
        due += 1;
        elapsed = 0;
      }
      this.elapsedSeconds[id] = elapsed;

      for (
        let index = 0;
        index < this.inventory.slots.length && due > 0;
        index += 1
      ) {
        const slot = this.inventory.slots[index];
        if (!slot || slot.resource !== id) continue;

        const amount = Math.min(due, slot.quantity);
        slot.quantity -= amount;
        due -= amount;
        if (slot.quantity === 0) this.inventory.slots[index] = null;
      }
    }
  }

  serialize() {
    return { version: 1, elapsedSeconds: { ...this.elapsedSeconds } };
  }

  restore(data) {
    if (data == null) {
      for (const id of Object.keys(this.elapsedSeconds))
        this.elapsedSeconds[id] = 0;
      return;
    }
    if (
      data.version !== 1 ||
      !data.elapsedSeconds ||
      typeof data.elapsedSeconds !== 'object'
    ) {
      throw new TypeError('Invalid market consumption save');
    }

    const elapsedSeconds = {};
    for (const [id, interval] of Object.entries(
      STATION_CONSUMPTION_INTERVAL_SECONDS,
    )) {
      const elapsed = data.elapsedSeconds[id];
      if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= interval) {
        throw new TypeError('Invalid market consumption timer');
      }
      elapsedSeconds[id] = elapsed;
    }
    this.elapsedSeconds = elapsedSeconds;
  }
}
