import { SeededRandom } from '../../engine/procedural/index.js';

// Starting quantities only. Once a market exists, its inventory is saved.
const ROLE_STOCK = Object.freeze({
  mining: {
    iron: 200,
    copper_ore: 200,
    refined_metal: 20,
    refined_copper: 20,
    electronics: 5,
    hull_components: 5,
  },

  refinery: {
    iron: 50,
    copper_ore: 50,
    refined_metal: 150,
    refined_copper: 150,
    electronics: 5,
    hull_components: 5,
  },

  industrial: {
    iron: 40,
    copper_ore: 40,
    refined_metal: 20,
    refined_copper: 20,
    electronics: 30,
    hull_components: 30,
  },
});

/**
 * Generate initial stock for one station.
 * The same universe seed, station ID and role always give the same result.
 */
export function generateStationInitialStock(universeSeed, stationId, role) {
  if (
    typeof stationId !== 'string' ||
    !stationId ||
    !Object.hasOwn(ROLE_STOCK, role)
  ) {
    throw new TypeError('Invalid station stock parameters');
  }

  const random = new SeededRandom(
    `${String(universeSeed)}:${stationId}:market-stock-v1`,
  );

  const stock = {};

  for (const [goodId, baseQuantity] of Object.entries(ROLE_STOCK[role])) {
    // Each quantity varies between 80% and 120% of its role's baseline.
    const percent = random.integer(80, 120);
    stock[goodId] = Math.max(0, Math.round(baseQuantity * percent / 100));
  }

  return stock;
}