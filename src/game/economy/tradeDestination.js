import { findTradeOpportunity } from './tradeOpportunity.js';

/**
 * Find the best profitable trade from the trader's current station
 * to another initialized market in the same system.
 *
 * This does not create markets or move goods.
 */
export function findTradeDestination({
  stations,
  systemId,
  sourceStationId,
  market,
  trader,
}) {
  if (
    !Array.isArray(stations) ||
    typeof systemId !== 'string' ||
    typeof sourceStationId !== 'string' ||
    !(market?.stations instanceof Map)
  ) {
    throw new TypeError('Invalid trade destination inputs');
  }

  const source = market.stations.get(sourceStationId);
  if (!source) return null;

  const candidates = stations
    .filter(
      (station) =>
        station.systemId === systemId &&
        station.id !== sourceStationId &&
        market.stations.has(station.id),
    )
    .sort((a, b) => a.id.localeCompare(b.id));

  let best = null;

  for (const station of candidates) {
    const destination = market.stations.get(station.id);
    const opportunity = findTradeOpportunity(source, destination, trader);

    if (opportunity && (!best || opportunity.profit > best.profit)) {
      best = {
        destinationStationId: station.id,
        ...opportunity,
      };
    }
  }

  return best;
}