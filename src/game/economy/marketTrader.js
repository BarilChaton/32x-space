import { SuitInventory } from '../resources/suitInventory.js';

export const DEFAULT_TRADER_INTERVAL_SECONDS = 120;
const STARTING_CREDITS = 250;
const GOOD_ID = 'refined_metal';

/** A station trader with its own account, advanced only by simulation time. */
export class MarketTrader {
  constructor(
    market,
    stationId,
    { intervalSeconds = DEFAULT_TRADER_INTERVAL_SECONDS } = {},
  ) {
    if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) {
      throw new TypeError('Invalid trader interval');
    }
    this.market = market;
    this.stationId = stationId;
    this.initialIntervalSeconds = intervalSeconds;
    this.intervalSeconds = intervalSeconds;
    this.elapsedSeconds = 0;
    this.nextDirection = 'buy';
    this.account = {
      credits: STARTING_CREDITS,
      inventory: new SuitInventory({ slots: 4, stackSize: 25 }),
    };
  }

  fixedUpdate(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new TypeError('Invalid trader delta');
    }
    const total = this.elapsedSeconds + deltaSeconds;
    let due = Math.floor(total / this.intervalSeconds);
    let elapsed = total % this.intervalSeconds;
    if (!Number.isSafeInteger(due) || !Number.isFinite(elapsed)) {
      throw new TypeError('Trader delta is too large');
    }
    if (
      this.intervalSeconds - elapsed <=
      Math.min(1e-9, this.intervalSeconds * 1e-9)
    ) {
      due += 1;
      elapsed = 0;
    }
    if (!Number.isSafeInteger(due))
      throw new TypeError('Trader delta is too large');
    this.elapsedSeconds = elapsed;
    for (let index = 0; index < due; index += 1) {
      this.market.tradeForAccount(
        this.stationId,
        this.account,
        GOOD_ID,
        1,
        this.nextDirection,
      );
      this.nextDirection = this.nextDirection === 'buy' ? 'sell' : 'buy';
    }
  }

  serialize() {
    return {
      version: 1,
      intervalSeconds: this.intervalSeconds,
      elapsedSeconds: this.elapsedSeconds,
      nextDirection: this.nextDirection,
      credits: this.account.credits,
      inventory: this.account.inventory.serialize(),
    };
  }

  restore(data) {
    if (data == null) {
      this.intervalSeconds = this.initialIntervalSeconds;
      this.elapsedSeconds = 0;
      this.nextDirection = 'buy';
      this.account.credits = STARTING_CREDITS;
      this.account.inventory.restore(null);
      return;
    }
    if (
      data.version !== 1 ||
      !Number.isFinite(data.intervalSeconds) ||
      data.intervalSeconds <= 0 ||
      !Number.isFinite(data.elapsedSeconds) ||
      data.elapsedSeconds < 0 ||
      data.elapsedSeconds >= data.intervalSeconds ||
      (data.nextDirection !== 'buy' && data.nextDirection !== 'sell') ||
      !Number.isSafeInteger(data.credits) ||
      data.credits < 0 ||
      data.inventory == null
    ) {
      throw new TypeError('Invalid market trader save');
    }
    const inventory = new SuitInventory({ slots: 4, stackSize: 25 });
    inventory.restore(data.inventory);
    this.intervalSeconds = data.intervalSeconds;
    this.elapsedSeconds = data.elapsedSeconds;
    this.nextDirection = data.nextDirection;
    this.account = { credits: data.credits, inventory };
  }
}
