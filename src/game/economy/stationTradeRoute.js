import { SeededRandom } from '../../engine/procedural/index.js';
import { SuitInventory } from '../resources/suitInventory.js';
import { MARKET_GOODS } from './stationMarketPrices.js';
import { findTradeOpportunity } from './tradeOpportunity.js';
import { findTradeDestination } from './tradeDestination.js';
import { TraderJump } from './traderJump.js';
import { findBestTradePlan } from './tradePlan.js';

export const DEFAULT_ROUTE_TRAVEL_SECONDS = 180;
export const DEFAULT_ROUTE_TRADE_INTERVAL_SECONDS = 120;
export const ROUTE_DOCKING_SECONDS = 30;
export const ROUTE_SHIP_SIZE = Object.freeze([24, 12, 24]);
const STARTING_CREDITS = 250;
const GOOD_ID = 'refined_metal';
const PHASES = ['buying', 'outbound', 'selling', 'returning'];
const DOCKING_PHASES = ['waiting', 'approach', 'docked', 'departure', 'travel', 'jumping'];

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

function replaceReservation(getReservations, id, stationId, bayId, previous) {
  const oldStation = previous?.bayId ? previous.stationId : null;
  const oldBay = previous?.bayId ?? null;
  if (oldBay) previous.releaseReservation();
  if (
    bayId &&
    !getReservations(stationId).reserve(bayId, id, ROUTE_SHIP_SIZE)
  ) {
    if (oldBay) {
      if (
        !previous
          .getReservations(oldStation)
          .reserve(oldBay, previous.id, ROUTE_SHIP_SIZE)
      ) {
        throw new Error(
          'Could not restore the previous route trader reservation',
        );
      }
      previous.bayId = oldBay;
    }
    throw new Error('Saved route trader bay is unavailable');
  }
}

/** A finite-account trader carrying one unit per round trip on simulation time. */
export class StationTradeRoute {
  constructor(
    market,
    route,
    {
      travelSeconds = DEFAULT_ROUTE_TRAVEL_SECONDS,
      intervalSeconds = DEFAULT_ROUTE_TRADE_INTERVAL_SECONDS,
      getReservations,
      chooseProfitableGoods = false,
      traderId = null,
      getStations = null,
      universe = null,
      interstellarEnabled = false,
    } = {},
  ) {
    if (
      !route ||
      !['systemId', 'sourceStationId', 'destinationStationId'].every(
        (key) => typeof route[key] === 'string' && route[key].length > 0,
      ) ||
      route.sourceStationId === route.destinationStationId ||
      !validDuration(travelSeconds) ||
      !validDuration(intervalSeconds) ||
      typeof getReservations !== 'function'
    ) {
      throw new TypeError('Invalid station trade route');
    }
    if (traderId !== null && (typeof traderId !== 'string' || !traderId)) {
      throw new TypeError('Invalid route trader ID');
    }
    this.market = market;
    this.route = { ...route };
    this.stableId = traderId ?? `route-trader:${route.systemId}:${route.sourceStationId}:${route.destinationStationId}`;
    this.initialTravelSeconds = travelSeconds;
    this.initialIntervalSeconds = intervalSeconds;
    this.getReservations = getReservations;
    this.getStations = getStations;
    this.universe = universe;
    this.interstellarEnabled = interstellarEnabled;
    this.chooseProfitableGoods = chooseProfitableGoods;
    this.traderId = traderId;
    this.restore(null);
    this.market.forStation(this.route.sourceStationId);
    this.market.forStation(this.route.destinationStationId);
  }

  /** Stable identity derived from the saved route, never from runtime entities. */
  get id() {
    return this.stableId;
  }

  get stationId() {
    return this.phase === 'buying'
      ? this.route.sourceStationId
      : this.route.destinationStationId;
  }

  /**
 * Preview the best next trade without changing markets or trader state.
 * The caller supplies the trader's jump range and estimated cost.
 */
  planNextTrade({
    jumpRangeLy,
    jumpCostPerLy = 0,
    jumpDurationSeconds = 30,
  }) {
    if (
      !this.universe ||
      this.phase !== 'buying' ||
      this.traderJump?.jump
    ) {
      return null;
    }

    const plan = findBestTradePlan({
      universe: this.universe,
      sourceStationId: this.route.sourceStationId,
      market: this.market,
      trader: this.account,
      jumpRangeLy,
      jumpCostPerLy,
    });

    if (plan?.kind === 'interstellar') {
      this.traderJump.validateStart(plan.destinationSystemId, {
        jumpRangeLy,
        durationSeconds: jumpDurationSeconds,
        destinationStationId: plan.destinationStationId,
      });
    }

    return plan;
  }

  /** Advances travel, bay manoeuvres and service exclusively on simulation time. */
  fixedUpdate(deltaSeconds) {
    if (
      !Number.isFinite(deltaSeconds) ||
      deltaSeconds < 0 ||
      !Number.isSafeInteger(
        Math.floor(
          deltaSeconds /
          Math.min(
            this.travelSeconds,
            this.intervalSeconds,
            ROUTE_DOCKING_SECONDS,
          ),
        ),
      )
    ) {
      throw new TypeError('Invalid route trader delta');
    }
    let remaining = deltaSeconds;
    while (remaining > 0) {
      if (this.dockingPhase === 'jumping') {
        remaining = this.traderJump.fixedUpdate(remaining);
        if (this.traderJump.jump) return;
        const trip = this.pendingInterstellarTrade;
        this.route.systemId = trip.destinationSystemId;
        this.route.destinationStationId = trip.destinationStationId;
        this.market.forStation(trip.destinationStationId);
        this.pendingInterstellarTrade = null;
        this.phase = 'selling';
        this.dockingPhase = 'waiting';
        this.elapsedSeconds = 0;
        continue;
      }
      if (this.dockingPhase === 'waiting') {
        const reservations = this.getReservations(this.stationId);
        const port = [...reservations.ports.values()].find((candidate) =>
          reservations.reserve(candidate.id, this.id, ROUTE_SHIP_SIZE),
        );
        if (!port) return;
        this.bayId = port.id;
        this.dockingPhase = 'approach';
        this.elapsedSeconds = 0;
      }
      const duration =
        this.dockingPhase === 'travel'
          ? this.travelSeconds - this.elapsedSeconds
          : this.dockingPhase === 'docked'
            ? this.serviceRemaining
            : ROUTE_DOCKING_SECONDS - this.elapsedSeconds;
      const step = Math.min(remaining, duration);
      remaining = Math.max(0, remaining - step);
      if (this.dockingPhase === 'docked') this.serviceRemaining -= step;
      else this.elapsedSeconds += step;
      if (duration - step > 1e-9) break;
      if (this.dockingPhase === 'approach') {
        this.dockingPhase = 'docked';
        this.elapsedSeconds = 0;
        this.serviceRemaining = new SeededRandom(
          `${this.id}:service:${this.serviceSequence}`,
        ).integer(120, 300);
        this.serviceSequence += 1;
      } else if (this.dockingPhase === 'docked') {
        const buying = this.phase === 'buying';
        let opportunity = null;
        if (buying && this.chooseProfitableGoods) {
          if (this.getStations) {
            const stations = this.getStations();

            // Create markets for stations in this system if they don't exist yet.
            for (const station of stations) {
              if (station.systemId === this.route.systemId) {
                this.market.forStation(station.id);
              }
            }

            opportunity = this.interstellarEnabled && this.universe
              ? this.planNextTrade({ jumpRangeLy: 12, jumpDurationSeconds: 30 })
              : findTradeDestination({
                stations,
                systemId: this.route.systemId,
                sourceStationId: this.route.sourceStationId,
                market: this.market,
                trader: this.account,
              });
          } else {
            // Preserve the fixed-route behavior for callers without station records.
            const source = this.market.forStation(this.route.sourceStationId);
            const destination = this.market.forStation(
              this.route.destinationStationId,
            );

            opportunity = findTradeOpportunity(source, destination, this.account);
          }

          if (!opportunity) {
            this.lastTradeResult = {
              success: false,
              reason: 'no-profitable-opportunity',
            };
            this.serviceRemaining = this.intervalSeconds;
            continue;
          }
        }

        this.lastTradeResult = this.market.tradeForAccount(
          this.stationId,
          this.account,
          opportunity?.goodId ?? this.goodId,
          1,
          buying ? 'buy' : 'sell',
        );

        if (buying && this.lastTradeResult.success && opportunity) {
          this.goodId = opportunity.goodId;
          if (opportunity.kind === 'interstellar') {
            this.pendingInterstellarTrade = {
              destinationSystemId: opportunity.destinationSystemId,
              destinationStationId: opportunity.destinationStationId,
              jumpRangeLy: 12,
              jumpDurationSeconds: 30,
            };
          } else if (opportunity.destinationStationId) {
            this.route.destinationStationId = opportunity.destinationStationId;
          }
        }

        if (
          this.lastTradeResult.success &&
          !buying &&
          this.chooseProfitableGoods &&
          this.getStations
        ) {
          // The trader has sold its cargo. Its destination is now its source.
          const previousSource = this.route.sourceStationId;
          this.route.sourceStationId = this.route.destinationStationId;
          this.route.destinationStationId = previousSource;
          this.phase = 'buying';

          // Stay in the same bay while preparing the next trade.
          this.serviceRemaining = new SeededRandom(
            `${this.id}:service:${this.serviceSequence}`,
          ).integer(120, 300);
          this.serviceSequence += 1;
        } else if (this.lastTradeResult.success) {
          this.dockingPhase = 'departure';
          this.serviceRemaining = 0;
        } else {
          this.serviceRemaining = this.intervalSeconds;
        }
      } else if (this.dockingPhase === 'departure') {
        if (this.pendingInterstellarTrade) {
          const trip = this.pendingInterstellarTrade;
          this.traderJump.validateStart(trip.destinationSystemId, {
            jumpRangeLy: trip.jumpRangeLy,
            durationSeconds: trip.jumpDurationSeconds,
            destinationStationId: trip.destinationStationId,
          });
          this.releaseReservation();
          this.traderJump.start(trip.destinationSystemId, {
            jumpRangeLy: trip.jumpRangeLy,
            durationSeconds: trip.jumpDurationSeconds,
            destinationStationId: trip.destinationStationId,
          });
          this.phase = 'outbound';
          this.dockingPhase = 'jumping';
        } else {
          this.releaseReservation();
          this.phase = this.phase === 'buying' ? 'outbound' : 'returning';
          this.dockingPhase = 'travel';
        }
        this.elapsedSeconds = 0;
      } else {
        this.phase = this.phase === 'outbound' ? 'selling' : 'buying';
        this.dockingPhase = 'waiting';
        this.elapsedSeconds = 0;
      }
    }
  }

  releaseReservation() {
    if (this.bayId !== null) {
      if (!this.getReservations(this.stationId).release(this.bayId, this.id)) {
        throw new Error('Route trader bay reservation was lost');
      }
      this.bayId = null;
    }
  }

  /** Rebuilds the saved reservation, optionally replacing an existing trader. */
  activateReservation(previous = null) {
    replaceReservation(
      this.getReservations,
      this.id,
      this.stationId,
      this.bayId,
      previous,
    );
  }

  serialize() {
    return {
      version: 2,
      route: { ...this.route },
      travelSeconds: this.travelSeconds,
      intervalSeconds: this.intervalSeconds,
      phase: this.phase,
      goodId: this.goodId,
      chooseProfitableGoods: this.chooseProfitableGoods,
      dockingPhase: this.dockingPhase,
      elapsedSeconds: this.elapsedSeconds,
      serviceRemaining: this.serviceRemaining,
      serviceSequence: this.serviceSequence,
      bayId: this.bayId,
      credits: this.account.credits,
      inventory: this.account.inventory.serialize(),
      traderId: this.traderId,
      stableId: this.stableId,
      traderJump: this.traderJump?.serialize() ?? null,
      pendingInterstellarTrade: this.pendingInterstellarTrade
        ? { ...this.pendingInterstellarTrade }
        : null,
    };
  }

  /** Validates the complete snapshot before replacing any trader state. */
  restore(data, { reserve = true } = {}) {
    const inventory = new SuitInventory({ slots: 4, stackSize: 25 });
    if (data == null) {
      if (this.bayId) this.releaseReservation();
      this.travelSeconds = this.initialTravelSeconds;
      this.intervalSeconds = this.initialIntervalSeconds;
      this.phase = 'buying';
      this.dockingPhase = 'waiting';
      this.elapsedSeconds = 0;
      this.serviceRemaining = 0;
      this.serviceSequence = 0;
      this.bayId = null;
      this.account = { credits: STARTING_CREDITS, inventory };
      this.lastTradeResult = null;
      this.pendingInterstellarTrade = null;
      this.goodId = GOOD_ID;
      this.traderJump = this.universe
        ? new TraderJump(this.universe, this.route.systemId)
        : null;
      return;
    }
    const legacy = data.version === 1;
    if (data.traderJump != null && !this.universe) {
      throw new TypeError('Saved trader jump requires a universe');
    }

    const restoredJump = this.universe
      ? new TraderJump(
        this.universe,
        data.traderJump?.currentSystemId ?? this.route.systemId,
      )
      : null;

    if (data.traderJump != null) {
      restoredJump.restore(data.traderJump);
    }
    const stableId = data.stableId ?? this.stableId;

    if (typeof stableId !== 'string' || !stableId) {
      throw new TypeError('Invalid saved route trader identity');
    }
    const savedTraderId = data.traderId ?? null;

    if (savedTraderId !== this.traderId) {
      throw new TypeError('Saved route trader ID does not match');
    }
    const chooseProfitableGoods = data.chooseProfitableGoods ?? false;

    if (typeof chooseProfitableGoods !== 'boolean') {
      throw new TypeError('Invalid trader selection setting');
    }
    const goodId = data.goodId ?? GOOD_ID;
    if (typeof goodId !== 'string' || !Object.hasOwn(MARKET_GOODS, goodId)) {
      throw new TypeError('Invalid station trade route good');
    }
    const travelling = data.phase === 'outbound' || data.phase === 'returning';
    const dockingPhase = legacy
      ? travelling
        ? 'travel'
        : 'waiting'
      : data.dockingPhase;
    const elapsedSeconds = legacy && !travelling ? 0 : data.elapsedSeconds;
    const serviceRemaining = legacy ? 0 : data.serviceRemaining;
    const serviceSequence = legacy ? 0 : data.serviceSequence;
    const bayId = legacy ? null : data.bayId;
    const duration =
      dockingPhase === 'travel' ? data.travelSeconds : ROUTE_DOCKING_SECONDS;
    const needsBay = ['approach', 'docked', 'departure'].includes(dockingPhase);
    if (
      ![1, 2].includes(data.version) ||
      !Object.keys(this.route).every(
        (key) => data.route?.[key] === this.route[key],
      ) ||
      !validDuration(data.travelSeconds) ||
      !validDuration(data.intervalSeconds) ||
      !PHASES.includes(data.phase) ||
      !DOCKING_PHASES.includes(dockingPhase) ||
      travelling !== (dockingPhase === 'travel' || dockingPhase === 'jumping') ||
      !Number.isFinite(data.elapsedSeconds) ||
      data.elapsedSeconds < 0 ||
      (legacy &&
        data.elapsedSeconds >=
        (travelling ? data.travelSeconds : data.intervalSeconds)) ||
      !Number.isFinite(elapsedSeconds) ||
      elapsedSeconds < 0 ||
      (['travel', 'approach', 'departure'].includes(dockingPhase)
        ? elapsedSeconds >= duration
        : elapsedSeconds !== 0) ||
      !Number.isFinite(serviceRemaining) ||
      (dockingPhase === 'docked'
        ? serviceRemaining <= 0 ||
        serviceRemaining > Math.max(300, data.intervalSeconds)
        : serviceRemaining !== 0) ||
      !Number.isSafeInteger(serviceSequence) ||
      serviceSequence < 0 ||
      (needsBay ? typeof bayId !== 'string' || !bayId : bayId !== null) ||
      !Number.isSafeInteger(data.credits) ||
      data.credits < 0 ||
      data.inventory == null
    ) {
      throw new TypeError('Invalid station trade route save');
    }
    let pendingInterstellarTrade = null;
    if (data.pendingInterstellarTrade != null) {
      const trip = data.pendingInterstellarTrade;
      if (
        !restoredJump || typeof trip !== 'object' ||
        typeof trip.destinationStationId !== 'string' || !trip.destinationStationId ||
        !Number.isFinite(trip.jumpRangeLy) || trip.jumpRangeLy < 0 ||
        !validDuration(trip.jumpDurationSeconds) ||
        restoredJump.currentSystemId !== this.route.systemId ||
        trip.destinationSystemId === this.route.systemId ||
        !((data.phase === 'buying' && dockingPhase === 'departure') ||
          (data.phase === 'outbound' && dockingPhase === 'jumping'))
      ) throw new TypeError('Invalid pending interstellar trade');
      restoredJump.validateSystem(trip.destinationSystemId);
      restoredJump.validateDestinationStation(trip.destinationSystemId, trip.destinationStationId);
      const distance = this.universe.query.calculateInterstellarDistance(this.route.systemId, trip.destinationSystemId);
      if (!Number.isFinite(distance) || distance < 0 || distance > trip.jumpRangeLy)
        throw new TypeError('Invalid pending interstellar trade distance');
      if (dockingPhase === 'jumping' && (
        !restoredJump.jump ||
        restoredJump.jump.destinationSystemId !== trip.destinationSystemId ||
        restoredJump.jump.destinationStationId !== trip.destinationStationId ||
        restoredJump.jump.durationSeconds !== trip.jumpDurationSeconds
      )) throw new TypeError('Invalid pending interstellar jump');
      if (dockingPhase === 'departure' && restoredJump.jump)
        throw new TypeError('Invalid pending interstellar jump');
      pendingInterstellarTrade = {
        destinationSystemId: trip.destinationSystemId,
        destinationStationId: trip.destinationStationId,
        jumpRangeLy: trip.jumpRangeLy,
        jumpDurationSeconds: trip.jumpDurationSeconds,
      };
    } else if (dockingPhase === 'jumping') {
      throw new TypeError('Missing pending interstellar trade');
    }
    inventory.restore(data.inventory);
    const cargo = inventory.slots.filter(Boolean);
    const carrying =
      data.phase === 'outbound' ||
      (data.phase === 'selling' && dockingPhase !== 'departure') ||
      (data.phase === 'buying' && dockingPhase === 'departure');
    if (
      inventory.depletedRocks.size !== 0 ||
      (carrying
        ? cargo.length !== 1 ||
        cargo[0].resource !== goodId ||
        cargo[0].quantity !== 1
        : cargo.length !== 0)
    ) {
      throw new TypeError('Invalid station trade route cargo');
    }
    const stationId =
      data.phase === 'buying'
        ? this.route.sourceStationId
        : this.route.destinationStationId;
    if (needsBay) {
      const port = this.getReservations(stationId).ports.get(bayId);
      if (
        !port?.operational ||
        ROUTE_SHIP_SIZE.some((size, index) => size > port.maxSize[index])
      ) {
        throw new TypeError('Invalid station trade route bay');
      }
    }
    if (reserve)
      replaceReservation(this.getReservations, stableId, stationId, bayId, this);

    Object.assign(this, {
      stableId,
      goodId,
      chooseProfitableGoods,
      travelSeconds: data.travelSeconds,
      intervalSeconds: data.intervalSeconds,
      phase: data.phase,
      dockingPhase,
      elapsedSeconds,
      serviceRemaining,
      serviceSequence,
      bayId,
      account: { credits: data.credits, inventory },
      lastTradeResult: null,
      traderJump: restoredJump,
      pendingInterstellarTrade,
    });
  }
}
