import { MARKET_GOODS, stationMarketQuote } from './stationMarketPrices.js';

/**
 * Find the best currently profitable one-unit trade between two markets.
 * Returns null if no trade is viable.
 *
 * This only evaluates an opportunity. The actual transaction must be
 * checked again when the trader buys and sells.
 */
export function findTradeOpportunity(source, destination, trader) {
  if (
    !source?.inventory ||
    !destination?.inventory ||
    !trader?.inventory ||
    !Number.isSafeInteger(trader.credits) ||
    trader.credits < 0
  ) {
    throw new TypeError('Invalid trade opportunity inputs');
  }

  let best = null;

  for (const goodId of Object.keys(MARKET_GOODS)) {
    const sourceQuote = stationMarketQuote(source.inventory, goodId);
    const destinationQuote = stationMarketQuote(destination.inventory, goodId);

    if (
      sourceQuote.stock < 1 ||
      trader.inventory.availableSpace(goodId) < 1 ||
      destination.inventory.availableSpace(goodId) < 1
    ) {
      continue;
    }

    const buyPrice = sourceQuote.stationSellsFor;

    // StationMarket prices a sale using stock after the unit is added.
    const sellPrice = stationMarketQuote(
      { slots: [{ resource: goodId, quantity: destinationQuote.stock + 1 }] },
      goodId,
    ).stationBuysFor;

    if (
      trader.credits < buyPrice ||
      destination.credits < sellPrice ||
      sellPrice <= buyPrice
    ) {
      continue;
    }

    const profit = sellPrice - buyPrice;

    if (!best || profit > best.profit) {
      best = { goodId, buyPrice, sellPrice, profit };
    }
  }

  return best;
}