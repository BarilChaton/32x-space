/**
 * Initial price settings for goods traded at stations.
 *
 * targetStock represents the amount a station would like to have.
 * These values are starting points and can later vary by station.
 */
export const MARKET_GOODS = Object.freeze({
  iron: Object.freeze({
    basePrice: 10,
    targetStock: 200,
  }),

  copper_ore: Object.freeze({
    basePrice: 12,
    targetStock: 200,
  }),

  refined_metal: Object.freeze({
    basePrice: 30,
    targetStock: 100,
  }),

  refined_copper: Object.freeze({
    basePrice: 36,
    targetStock: 100,
  }),

  electronics: Object.freeze({
    basePrice: 160,
    targetStock: 50,
  }),

  hull_components: Object.freeze({
    basePrice: 100,
    targetStock: 50,
  }),
});

/**
 * Calculate current prices from the station's stock.
 *
 * stationSellsFor: credits the player pays per unit.
 * stationBuysFor: credits the player receives per unit.
 */
export function stationMarketQuote(inventory, goodId) {
  const good = Object.hasOwn(MARKET_GOODS, goodId)
    ? MARKET_GOODS[goodId]
    : null;

  if (!good) {
    throw new RangeError(`Good is not traded: ${goodId}`);
  }

  if (!Array.isArray(inventory?.slots)) {
    throw new TypeError('Invalid station inventory');
  }

  const stock = inventory.slots.reduce(
    (total, slot) =>
      total + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );

  if (!Number.isSafeInteger(stock) || stock < 0) {
    throw new TypeError('Invalid station stock');
  }

  // At target stock the multiplier is 1. Low stock raises the
  // price; surplus stock lowers it, within the configured bounds.
  const scarcity = Math.max(
    0.5,
    Math.min(2, 1.5 - stock / (2 * good.targetStock)),
  );

  const midPrice = good.basePrice * scarcity;

  return {
    goodId,
    stock,
    targetStock: good.targetStock,

    // The difference between the two prices prevents an immediate
    // buy-and-sell transaction from creating free credits.
    stationSellsFor: Math.max(1, Math.ceil(midPrice * 1.1)),
    stationBuysFor: Math.max(0, Math.floor(midPrice * 0.9)),
  };
}