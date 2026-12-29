import { SuitInventory } from '../resources/suitInventory.js';

export const DEFAULT_ROUTE_TRAVEL_SECONDS = 180;
export const DEFAULT_ROUTE_TRADE_INTERVAL_SECONDS = 120;
const STARTING_CREDITS = 250;
const GOOD_ID = 'refined_metal';
const PHASES = ['buying', 'outbound', 'selling', 'returning'];

/** Selects one settled, same-system pair, preferring to leave the starter alone. */
export function selectStationTradeRoute(universe, starterStationId) {
  for (const excludeStarter of [true, false]) {
    for (const systemId of universe?.settledSystemIds ?? []) {
      const stations = universe.stations.filter(
        (station) =>
          station.systemId === systemId &&
          (!excludeStarter || station.id !== starterStationId),
      );
      if (stations.length >= 2) {
        return {
          systemId,
          sourceStationId: stations[0].id,
          destinationStationId: stations[1].id,
        };
      }
    }
  }
  return null;
}

function validDuration(value) {
  return Number.isFinite(value) && value > 0;
}

/** A finite-account trader carrying one unit per round trip on simulation time. */
export class StationTradeRoute {
  constructor(
    market,
    route,
    {
      travelSeconds = DEFAULT_ROUTE_TRAVEL_SECONDS,
      intervalSeconds = DEFAULT_ROUTE_TRADE_INTERVAL_SECONDS,
    } = {},
  ) {
    if (
      !route ||
      !['systemId', 'sourceStationId', 'destinationStationId'].every(
        (key) => typeof route[key] === 'string' && route[key].length > 0,
      ) ||
      route.sourceStationId === route.destinationStationId ||
      !validDuration(travelSeconds) ||
      !validDuration(intervalSeconds)
    ) {
      throw new TypeError('Invalid station trade route');
    }
    this.market = market;
    this.route = { ...route };
    this.initialTravelSeconds = travelSeconds;
    this.initialIntervalSeconds = intervalSeconds;
    this.restore(null);
    this.market.forStation(this.route.sourceStationId);
    this.market.forStation(this.route.destinationStationId);
  }

  /** Stable identity derived from the saved route, never from runtime entities. */
  get id() {
    const { systemId, sourceStationId, destinationStationId } = this.route;
    return `route-trader:${systemId}:${sourceStationId}:${destinationStationId}`;
  }

  /** Advances dockside retries and both travel legs, never using wall-clock time. */
  fixedUpdate(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new TypeError('Invalid route trader delta');
    }
    let remaining = this.elapsedSeconds + deltaSeconds;
    if (
      !Number.isSafeInteger(
        Math.floor(
          remaining / Math.min(this.travelSeconds, this.intervalSeconds),
        ),
      )
    ) {
      throw new TypeError('Route trader delta is too large');
    }
    while (true) {
      const duration =
        this.phase === 'outbound' || this.phase === 'returning'
          ? this.travelSeconds
          : this.intervalSeconds;
      if (remaining < duration - Math.min(1e-9, duration * 1e-9)) break;
      remaining = Math.max(0, remaining - duration);
      this.advance();
    }
    this.elapsedSeconds = remaining;
  }

  advance() {
    if (this.phase === 'returning') {
      this.phase = 'buying';
      return;
    }
    if (this.phase === 'outbound') this.phase = 'selling';
    const buying = this.phase === 'buying';
    this.lastTradeResult = this.market.tradeForAccount(
      buying ? this.route.sourceStationId : this.route.destinationStationId,
      this.account,
      GOOD_ID,
      1,
      buying ? 'buy' : 'sell',
    );
    if (this.lastTradeResult.success) {
      this.phase = buying ? 'outbound' : 'returning';
    }
  }

  serialize() {
    return {
      version: 1,
      route: { ...this.route },
      travelSeconds: this.travelSeconds,
      intervalSeconds: this.intervalSeconds,
      phase: this.phase,
      elapsedSeconds: this.elapsedSeconds,
      credits: this.account.credits,
      inventory: this.account.inventory.serialize(),
    };
  }

  /** Validates the complete snapshot before replacing any trader state. */
  restore(data) {
    const inventory = new SuitInventory({ slots: 4, stackSize: 25 });
    if (data == null) {
      this.travelSeconds = this.initialTravelSeconds;
      this.intervalSeconds = this.initialIntervalSeconds;
      this.phase = 'buying';
      this.elapsedSeconds = 0;
      this.account = { credits: STARTING_CREDITS, inventory };
      this.lastTradeResult = null;
      return;
    }
    const duration =
      data.phase === 'outbound' || data.phase === 'returning'
        ? data.travelSeconds
        : data.intervalSeconds;
    if (
      data.version !== 1 ||
      !Object.keys(this.route).every(
        (key) => data.route?.[key] === this.route[key],
      ) ||
      !validDuration(data.travelSeconds) ||
      !validDuration(data.intervalSeconds) ||
      !PHASES.includes(data.phase) ||
      !Number.isFinite(data.elapsedSeconds) ||
      data.elapsedSeconds < 0 ||
      data.elapsedSeconds >= duration ||
      !Number.isSafeInteger(data.credits) ||
      data.credits < 0 ||
      data.inventory == null
    ) {
      throw new TypeError('Invalid station trade route save');
    }
    inventory.restore(data.inventory);
    const cargo = inventory.slots.filter(Boolean);
    const carrying = data.phase === 'outbound' || data.phase === 'selling';
    if (
      inventory.depletedRocks.size !== 0 ||
      (carrying
        ? cargo.length !== 1 ||
          cargo[0].resource !== GOOD_ID ||
          cargo[0].quantity !== 1
        : cargo.length !== 0)
    ) {
      throw new TypeError('Invalid station trade route cargo');
    }
    this.travelSeconds = data.travelSeconds;
    this.intervalSeconds = data.intervalSeconds;
    this.phase = data.phase;
    this.elapsedSeconds = data.elapsedSeconds;
    this.account = { credits: data.credits, inventory };
    this.lastTradeResult = null;
  }
}
