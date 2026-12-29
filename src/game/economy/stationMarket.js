import { SuitInventory } from '../resources/suitInventory.js';
import { stationMarketQuote } from './stationMarketPrices.js';

const STARTING_CREDITS = 1000;
const STARTING_STATION_CREDITS = 10000;

// Temporary starting stock for a newly discovered station market.
const INITIAL_STOCK = Object.freeze({
  iron: 100,
  copper_ore: 100,
  refined_metal: 50,
  refined_copper: 50,
  electronics: 10,
  hull_components: 10,
});

function checkCredits(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('Credits must be a non-negative safe integer');
  }
}

function checkStationId(stationId) {
  if (typeof stationId !== 'string' || stationId.length === 0) {
    throw new TypeError('Station ID must be a non-empty string');
  }
}

function countGoods(inventory, goodId) {
  return inventory.slots.reduce(
    (sum, slot) =>
      sum + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );
}

function removeGoods(inventory, goodId, quantity) {
  let remaining = quantity;

  for (
    let i = 0;
    i < inventory.slots.length && remaining > 0;
    i += 1
  ) {
    const slot = inventory.slots[i];

    if (!slot || slot.resource !== goodId) continue;

    const amount = Math.min(remaining, slot.quantity);

    slot.quantity -= amount;
    remaining -= amount;

    if (slot.quantity === 0) {
      inventory.slots[i] = null;
    }
  }
}

export class StationMarket {
  constructor({ initialStockForStation = null } = {}) {
    if (
      initialStockForStation !== null &&
      typeof initialStockForStation !== 'function'
    ) {
      throw new TypeError('Invalid station stock generator');
    }

    this.initialStockForStation = initialStockForStation;
    this.playerCredits = STARTING_CREDITS;
    this.stations = new Map();
  }

  forStation(stationId) {
    checkStationId(stationId);

    let station = this.stations.get(stationId);

    if (!station) {
      const inventory = new SuitInventory({
        slots: 64,
        stackSize: 25,
      });

      const initialStock = this.initialStockForStation?.(stationId) ?? INITIAL_STOCK;

      for (const [id, quantity] of Object.entries(initialStock)) {
        if (inventory.add(id, quantity) !== quantity) {
          throw new Error('Initial market stock does not fit');
        }
      }

      station = {
        inventory,
        credits: STARTING_STATION_CREDITS,
      };

      this.stations.set(stationId, station);
    }

    return station;
  }

  quote(stationId, goodId) {
    return stationMarketQuote(
      this.forStation(stationId).inventory,
      goodId,
    );
  }

  /**
   * Buy from or sell to a station using the docked ship's cargo.
   *
   * direction: 'buy' or 'sell'
   */
  trade(stationId, cargo, goodId, quantity, direction) {
    if (!(cargo instanceof SuitInventory)) {
      throw new TypeError('Invalid ship cargo');
    }

    const account = { inventory: cargo, credits: this.playerCredits };
    const result = this.tradeForAccount(
      stationId, account, goodId, quantity, direction,
    );
    if (result.success) this.playerCredits = account.credits;
    return result;
  }

  /** Trade with a separate account using the same stock and prices as the player. */
  tradeForAccount(stationId, account, goodId, quantity, direction) {
    if (!(account?.inventory instanceof SuitInventory)) {
      throw new TypeError('Invalid trader inventory');
    }
    checkCredits(account.credits);

    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new TypeError('Quantity must be a positive safe integer');
    }

    if (direction !== 'buy' && direction !== 'sell') {
      throw new TypeError('Invalid trade direction');
    }

    const station = this.forStation(stationId);
    const cargo = account.inventory;

    if (cargo === station.inventory) {
      throw new TypeError(
        'Market and trader inventory must differ',
      );
    }

    const quote = stationMarketQuote(
      station.inventory,
      goodId,
    );

    const buying = direction === 'buy';

    const source = buying
      ? station.inventory
      : cargo;

    const destination = buying
      ? cargo
      : station.inventory;

    if (countGoods(source, goodId) < quantity) {
      return {
        success: false,
        reason: 'insufficient-goods',
      };
    }

    if (destination.availableSpace(goodId) < quantity) {
      return {
        success: false,
        reason: 'insufficient-space',
      };
    }

    // Price each unit against the changing stock level.
    // For sales, use the stock level after that unit is added.
    let cost = 0;

    for (let i = 0; i < quantity; i += 1) {
      const stock = quote.stock + (buying ? -i : i + 1);

      const price = stationMarketQuote(
        {
          slots: [
            {
              resource: goodId,
              quantity: stock,
            },
          ],
        },
        goodId,
      );

      cost += buying
        ? price.stationSellsFor
        : price.stationBuysFor;
    }

    if (!Number.isSafeInteger(cost)) {
      return {
        success: false,
        reason: 'amount-too-large',
      };
    }

    const payerCredits = buying
      ? account.credits
      : station.credits;

    if (payerCredits < cost) {
      return {
        success: false,
        reason: 'insufficient-credits',
      };
    }

    const receiverCredits = buying
      ? station.credits
      : account.credits;

    if (!Number.isSafeInteger(receiverCredits + cost)) {
      return {
        success: false,
        reason: 'amount-too-large',
      };
    }

    // All checks have passed; apply the transaction.
    destination.add(goodId, quantity);
    removeGoods(source, goodId, quantity);

    account.credits += buying ? -cost : cost;
    station.credits += buying ? cost : -cost;

    return {
      success: true,
      goodId,
      quantity,
      total: cost,
      direction,
    };
  }

  serialize() {
    return {
      version: 1,
      playerCredits: this.playerCredits,

      stations: [...this.stations].map(
        ([stationId, station]) => ({
          stationId,
          credits: station.credits,
          inventory: station.inventory.serialize(),
        }),
      ),
    };
  }

  restore(data) {
    // Older saves have no market data.
    if (data == null) {
      this.playerCredits = STARTING_CREDITS;
      this.stations = new Map();
      return;
    }

    if (
      data.version !== 1 ||
      !Array.isArray(data.stations)
    ) {
      throw new TypeError('Invalid market save');
    }

    checkCredits(data.playerCredits);

    const stations = new Map();

    // Validate the entire save before replacing the current state.
    for (const entry of data.stations) {
      checkStationId(entry?.stationId);
      checkCredits(entry?.credits);

      if (
        stations.has(entry.stationId) ||
        entry.inventory == null
      ) {
        throw new TypeError('Invalid market station save');
      }

      const inventory = new SuitInventory({
        slots: 64,
        stackSize: 25,
      });

      inventory.restore(entry.inventory);

      stations.set(entry.stationId, {
        inventory,
        credits: entry.credits,
      });
    }

    this.playerCredits = data.playerCredits;
    this.stations = stations;
  }
}