import { StationTradeRoute } from './stationTradeRoute.js';
import { StationTradeFleet } from './stationTradeFleet.js';
import { planTraderPopulation } from './traderPopulationPlan.js';
import { selectPopulationRoutes } from './traderPopulation.js';

class ExpandedTraderFleet extends StationTradeFleet {
  serialize() {
    return {
      ...super.serialize(),
      populationVersion: 2,
    };
  }
}

/**
 * Build the expanded population, restoring saved traders before adding new ones.
 *
 * No docking reservations are claimed. The caller must activate the fleet
 * after the complete game state has been validated.
 */
export function buildExpandedPopulationFleet({
  universe,
  market,
  getReservations,
  saved = null,
  reservedLegacyCounts = {},
  travelSeconds,
  intervalSeconds,
}) {
  if (
    !(market?.stations instanceof Map) ||
    typeof market?.tradeForAccount !== 'function' ||
    typeof getReservations !== 'function' ||
    (
      saved !== null &&
      (
        saved?.version !== 1 ||
        !Array.isArray(saved.traders) ||
        (
          saved.populationVersion !== undefined &&
          saved.populationVersion !== 2
        )
      )
    )
  ) {
    throw new TypeError('Invalid expanded trader population');
  }

  const plans = planTraderPopulation(universe, {
    reservedLegacyCounts,
  });

  const expected = new Set(
    plans.map((plan) => plan.traderId),
  );

  const byId = new Map();

  const stations = new Map(
    universe.stations.map((station) => [station.id, station]),
  );

  const settled = new Set(universe.settledSystemIds);

  // Check all saved references before creating any new market entries.
  for (const entry of saved?.traders ?? []) {
    const route = entry?.route;

    const source = stations.get(route?.sourceStationId);
    const destination = stations.get(route?.destinationStationId);

    const atSource =
      entry?.phase === 'buying' ||
      entry?.phase === 'returning' ||
      entry?.dockingPhase === 'jumping';

    const active = atSource ? source : destination;

    if (
      !expected.has(entry?.traderId) ||
      byId.has(entry.traderId) ||
      entry.stableId !== entry.traderId ||
      !source ||
      !destination ||
      source.id === destination.id ||
      !settled.has(source.systemId) ||
      !settled.has(destination.systemId) ||
      !settled.has(route?.systemId) ||
      active?.systemId !== route.systemId ||
      (
        entry.dockingPhase === 'travel' &&
        source.systemId !== destination.systemId
      ) ||
      !market.stations.has(source.id) ||
      !market.stations.has(destination.id)
    ) {
      throw new TypeError(
        'Saved expanded population trader is unavailable',
      );
    }

    byId.set(entry.traderId, entry);
  }

  if (saved !== null) {
    const required =
      saved.populationVersion === 2
        ? expected
        : new Set(
          selectPopulationRoutes(universe)
            .filter(
              ({ route }) =>
                !(reservedLegacyCounts[route.systemId] > 0),
            )
            .map(({ traderId }) => traderId),
        );

    if (
      byId.size !== required.size ||
      [...byId.keys()].some((id) => !required.has(id))
    ) {
      throw new TypeError(
        'Saved expanded trader population is incomplete',
      );
    }
  }

  const create = (traderId, route) =>
    new StationTradeRoute(market, route, {
      traderId,
      universe,
      getReservations,
      getStations: () => universe.stations,
      chooseProfitableGoods: true,
      interstellarEnabled: true,
      travelSeconds,
      intervalSeconds,
    });

  // Restore existing traders before creating the missing population.
  const restored = new Map();

  for (const [id, entry] of byId) {
    const trader = create(id, entry.route);

    trader.restore(entry, { reserve: false });

    restored.set(id, trader);
  }

  return new ExpandedTraderFleet(
    plans.map(
      ({ traderId, route }) =>
        restored.get(traderId) ?? create(traderId, route),
    ),
  );
}