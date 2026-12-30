import { findTradeDestination } from './tradeDestination.js';
import {
  findInterstellarTradeOpportunity,
} from './interstellarTradeOpportunity.js';

/**
 * Compare available local and interstellar trade opportunities.
 *
 * This does not start a trip, move goods or deduct jump costs.
 */
export function findBestTradePlan({
  universe,
  sourceStationId,
  market,
  trader,
  jumpRangeLy,
  jumpCostPerLy = 0,
}) {
  if (!Array.isArray(universe?.stations)) {
    throw new TypeError('Invalid trade plan universe');
  }

  const sourceStation = universe.stations.find(
    (station) => station.id === sourceStationId,
  );

  if (!sourceStation) return null;

  const local = findTradeDestination({
    stations: universe.stations,
    systemId: sourceStation.systemId,
    sourceStationId,
    market,
    trader,
  });

  const interstellar = findInterstellarTradeOpportunity({
    universe,
    sourceStationId,
    market,
    trader,
    jumpRangeLy,
    jumpCostPerLy,
  });

  const localPlan = local
    ? {
      kind: 'local',
      destinationSystemId: sourceStation.systemId,
      estimatedJumpCost: 0,
      netProfit: local.profit,
      ...local,
    }
    : null;

  if (interstellar && (!localPlan || interstellar.netProfit > localPlan.netProfit)) {
    return {
      kind: 'interstellar',
      ...interstellar,
    };
  }

  return localPlan;
}