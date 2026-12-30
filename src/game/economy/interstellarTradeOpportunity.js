import { findTradeOpportunity } from './tradeOpportunity.js';
import { StationMarket } from './stationMarket.js';

/**
 * Find the best profitable one-unit trade in another reachable,
 * settled system whose station market already exists.
 *
 * This only evaluates opportunities. It does not create markets,
 * move goods, deduct fuel or start a jump.
 */
export function findInterstellarTradeOpportunity({
  universe,
  sourceStationId,
  market,
  trader,
  jumpRangeLy,
  jumpCostPerLy = 0,
}) {
  if (
    !Array.isArray(universe?.stations) ||
    !Array.isArray(universe?.settledSystemIds) ||
    typeof universe?.query?.findByIdentifier !== 'function' ||
    typeof universe?.query?.calculateInterstellarDistance !== 'function' ||
    typeof sourceStationId !== 'string' ||
    !(market?.stations instanceof Map) ||
    !Number.isFinite(jumpCostPerLy) ||
    jumpCostPerLy < 0 ||
    !Number.isFinite(jumpRangeLy) ||
    jumpRangeLy < 0
  ) {
    throw new TypeError('Invalid interstellar trade inputs');
  }

  const sourceStation = universe.stations.find(
    (station) => station.id === sourceStationId,
  );
  const sourceMarket = market.stations.get(sourceStationId);

  if (!sourceStation || !sourceMarket) return null;

  const settled = new Set(universe.settledSystemIds);

  if (
    !settled.has(sourceStation.systemId) ||
    !universe.query.findByIdentifier(sourceStation.systemId)
  ) {
    return null;
  }

  // Filter by jump range before sorting: only a few stations are reachable.
  const distances = new Map();
  const candidates = universe.stations
    .filter((station) => {
      const systemId = station.systemId;
      if (systemId === sourceStation.systemId || !settled.has(systemId)) {
        return false;
      }
      let distanceLy = distances.get(systemId);
      if (distanceLy === undefined) {
        distanceLy = universe.query.findByIdentifier(systemId)
          ? universe.query.calculateInterstellarDistance(
            sourceStation.systemId,
            systemId,
          )
          : null;
        distances.set(systemId, distanceLy);
      }
      return (
        Number.isFinite(distanceLy) &&
        distanceLy >= 0 &&
        distanceLy <= jumpRangeLy
      );
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  let best = null;
  let previewMarket = null;

  for (const station of candidates) {
    const distanceLy = distances.get(station.systemId);
    const estimatedJumpCost = Math.ceil(distanceLy * jumpCostPerLy);

    if (
      !Number.isSafeInteger(estimatedJumpCost) ||
      !Number.isSafeInteger(trader.credits) ||
      trader.credits < estimatedJumpCost
    ) {
      continue;
    }

    // Reserve enough credits for the estimated jump when evaluating a purchase.
    // This creates a temporary account view; it does not modify the trader.
    const purchaseBudget = {
      ...trader,
      credits: trader.credits - estimatedJumpCost,
    };

    let destinationMarket = market.stations.get(station.id);

    if (!destinationMarket) {
      // Preview starting stock without adding a station to the real market.
      previewMarket ??= new StationMarket({
        initialStockForStation: market.initialStockForStation,
      });

      destinationMarket = previewMarket.forStation(station.id);
    }

    const opportunity = findTradeOpportunity(
      sourceMarket,
      destinationMarket,
      purchaseBudget,
    );

    if (!opportunity) continue;

    const netProfit = opportunity.profit - estimatedJumpCost;

    if (netProfit <= 0) continue;

    if (!best || netProfit > best.netProfit) {
      best = {
        destinationSystemId: station.systemId,
        destinationStationId: station.id,
        distanceLy,
        estimatedJumpCost,
        netProfit,
        ...opportunity,
      };
    }
  }

  return best;
}