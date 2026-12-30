import { StationTradeRoute } from './stationTradeRoute.js';
import { StationTradeFleet } from './stationTradeFleet.js';

/**
 * Select one initial route for each settled system with at least two stations.
 * Selection depends only on stable IDs, not the order of generated records.
 * This function does not create traders, markets, or bay reservations.
 */
export function selectPopulationRoutes(universe) {
  if (
    !Array.isArray(universe?.settledSystemIds) ||
    !Array.isArray(universe?.stations)
  ) {
    throw new TypeError('Invalid trader population universe');
  }

  const systemIds = [...new Set(universe.settledSystemIds)].sort();

  if (systemIds.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw new TypeError('Invalid settled system ID');
  }

  return systemIds.flatMap((systemId) => {
    const stationIds = [
      ...new Set(
        universe.stations
          .filter((station) => station?.systemId === systemId)
          .map((station) => station.id),
      ),
    ].sort();

    if (stationIds.some((id) => typeof id !== 'string' || id.length === 0)) {
      throw new TypeError('Invalid station ID');
    }

    if (stationIds.length < 2) return [];

    return [
      {
        traderId: `population-trader:${systemId}`,
        route: {
          systemId,
          sourceStationId: stationIds[0],
          destinationStationId: stationIds[1],
        },
      },
    ];
  });
}

/**
 * Build population traders against shared markets and bay reservations.
 * Nothing is reserved until the fleet advances on simulation time.
 */
export function createPopulationFleet({
  universe,
  market,
  getReservations,
  excludedSystemIds = [],
  travelSeconds,
  intervalSeconds,
}) {
  if (
    typeof market?.forStation !== 'function' ||
    typeof market?.tradeForAccount !== 'function' ||
    typeof getReservations !== 'function' ||
    !Array.isArray(excludedSystemIds) ||
    excludedSystemIds.some((id) => typeof id !== 'string' || !id)
  ) {
    throw new TypeError('Invalid trader population configuration');
  }

  const excluded = new Set(excludedSystemIds);

  const traders = selectPopulationRoutes(universe)
    .filter(({ route }) => !excluded.has(route.systemId))
    .map(
      ({ traderId, route }) =>
        new StationTradeRoute(market, route, {
          traderId,
          universe,
          getReservations,
          getStations: () => universe.stations,
          chooseProfitableGoods: true,
          interstellarEnabled: true,
          travelSeconds,
          intervalSeconds,
        }),
    );

  return new StationTradeFleet(traders);
}

/**
 * Rebuild a saved population without claiming live docking bays.
 */
export function restorePopulationFleet({
  universe,
  market,
  getReservations,
  saved,
  excludedSystemIds = [],
}) {
  if (
    saved?.version !== 1 ||
    !Array.isArray(saved.traders) ||
    !(market?.stations instanceof Map) ||
    typeof getReservations !== 'function' ||
    !Array.isArray(excludedSystemIds) ||
    excludedSystemIds.some((id) => typeof id !== 'string' || !id)
  ) {
    throw new TypeError('Invalid saved trader population');
  }

  const excluded = new Set(excludedSystemIds);

  const expected = new Set(
    selectPopulationRoutes(universe)
      .filter(({ route }) => !excluded.has(route.systemId))
      .map(({ traderId }) => traderId),
  );

  const seen = new Set();

  const stations = new Map(
    universe.stations.map((station) => [station.id, station]),
  );

  const settled = new Set(universe.settledSystemIds);

  // Check all references before constructing any traders.
  for (const entry of saved.traders) {
    const route = entry?.route;
    const source = stations.get(route?.sourceStationId);
    const destination = stations.get(route?.destinationStationId);

    const active = ['buying', 'returning'].includes(entry?.phase)
      ? source
      : destination;

    if (
      !expected.has(entry?.traderId) ||
      seen.has(entry.traderId) ||
      entry.stableId !== entry.traderId ||
      !source ||
      !destination ||
      source.id === destination.id ||
      !settled.has(route?.systemId) ||
      active?.systemId !== route.systemId ||
      (
        entry.dockingPhase === 'travel' &&
        source.systemId !== destination.systemId
      ) ||
      !market.stations.has(source.id) ||
      !market.stations.has(destination.id)
    ) {
      throw new TypeError('Saved population trader is unavailable');
    }

    seen.add(entry.traderId);
  }

  if (seen.size !== expected.size) {
    throw new TypeError('Saved trader population is incomplete');
  }

  return StationTradeFleet.fromSaved(
    saved,
    (entry) =>
      new StationTradeRoute(market, entry.route, {
        traderId: entry.traderId,
        universe,
        getReservations,
        getStations: () => universe.stations,
        chooseProfitableGoods: true,
        interstellarEnabled: true,
      }),
  );
}