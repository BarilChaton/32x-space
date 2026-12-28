import { getGood } from '../game/resources/goodsCatalogue.js';
import { MARKET_GOODS } from '../game/economy/stationMarketPrices.js';
import { getRecipe, RECIPES } from '../game/resources/productionRecipes.js';

export function facilityRecipes(facility) {
  return Object.values(RECIPES).filter(
    (recipe) => recipe.facility === facility.type,
  );
}

export function facilityName(facility) {
  return facility.type.replaceAll('-', ' ').toUpperCase();
}

export function formatProductionFailure(result) {
  if (result.reason === 'missing-input') {
    const name = getGood(result.goodId)?.name ?? result.goodId;
    return `MISSING INPUT: ${name.toUpperCase()} ${result.available} / ${result.required}`;
  }
  if (result.reason === 'insufficient-output-space') {
    return 'OUTPUT STORAGE FULL - FREE STATION SPACE';
  }
  if (result.reason === 'facility-busy') {
    return 'FACILITY ALREADY RUNNING';
  }
  return `PRODUCTION ERROR: ${result.reason}`;
}

/**
 * Read-only storage display.
 * Input is handled by PlanetaryShipSurface.
 */
export class StationStorageHud {
  constructor() {
    this.root = document.createElement('section');

    this.root.setAttribute('aria-label', 'Station storage');

    this.root.style.cssText = `
      position: fixed;
      right: 3%;
      top: 18%;
      z-index: 25;
      width: min(760px, 94vw);
      max-height: 70vh;
      overflow: auto;
      box-sizing: border-box;
      padding: 18px;
      border: 1px solid #527a85;
      background: rgba(3, 12, 21, 0.96);
      color: #d7f4f4;
      font: 13px monospace;
      pointer-events: none;
    `;

    const title = document.createElement('strong');
    this.title = title;

    title.textContent = 'STATION STORAGE / DOCKED SHIP';

    title.style.cssText = `
      color: #8ef4de;
      letter-spacing: 0.08em;
    `;

    const columns = document.createElement('div');

    columns.style.cssText = `
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
      margin-top: 12px;
    `;

    this.station = document.createElement('pre');
    this.ship = document.createElement('pre');

    for (const column of [this.station, this.ship]) {
      column.style.cssText = `
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        flex: 1 1 220px;
        margin: 0;
        padding: 10px;
        border: 1px solid #37545d;
      `;

      columns.append(column);
    }

    this.status = document.createElement('div');

    this.status.style.cssText = `
      color: #8ef4de;
      margin-top: 12px;
    `;

    this.refinery = document.createElement('pre');
    this.refinery.style.cssText = `
      white-space: pre-wrap;
      margin: 12px 0 0;
      padding: 10px;
      border: 1px solid #37545d;
    `;

    const hint = document.createElement('div');
    this.hint = hint;

    hint.style.cssText = `
      color: #9ab5bd;
      margin-top: 12px;
    `;

    hint.textContent =
      '[B / LB] TO STATION   ' +
      '[N / RB] TO SHIP   ' +
      '[I / Y] CLOSE\n' +
      '[Q / D-PAD LEFT] NEXT FACILITY   ' +
      '[T / D-PAD RIGHT] NEXT RECIPE\n' +
      '[R / D-PAD UP] START   ' +
      '[C / D-PAD DOWN] CANCEL\n' +
      '[V / SELECT] MARKET';
    this.storageHint = hint.textContent;
    hint.style.whiteSpace = 'pre-wrap';

    this.root.append(title, columns, this.refinery, this.status, hint);

    this.root.hidden = true;

    document.body.append(this.root);

    this.lastState = '';
  }

  update(
    open,
    station,
    ship,
    status,
    facility,
    recipe,
    marketView = null,
  ) {
    this.root.hidden = !open;

    if (!open) return;

    if (marketView) {
      const {
        market,
        stationId,
        goodId,
        quantity,
      } = marketView;

      const marketStation = market.forStation(stationId);
      const quote = market.quote(stationId, goodId);
      const name = getGood(goodId)?.name ?? goodId;

      const held = ship.slots.reduce(
        (sum, slot) =>
          sum + (slot?.resource === goodId ? slot.quantity : 0),
        0,
      );

      this.title.textContent = 'STATION MARKET / DOCKED SHIP';

      this.station.textContent =
        `STATION CREDITS: ${marketStation.credits}\n` +
        `STOCK: ${quote.stock} / TARGET ${quote.targetStock}\n` +
        `STATION SELLS: ${quote.stationSellsFor} CREDITS / UNIT\n` +
        `STATION BUYS: ${quote.stationBuysFor} CREDITS / UNIT`;

      this.ship.textContent =
        `PLAYER CREDITS: ${market.playerCredits}\n` +
        `SHIP HOLDS: ${held}\n` +
        `TRADE QUANTITY: ${quantity}`;

      this.refinery.textContent =
        `SELECTED: ${name.toUpperCase()}\n` +
        `${Object.keys(MARKET_GOODS).indexOf(goodId) + 1} / ` +
        `${Object.keys(MARKET_GOODS).length}\n` +
        'PRICES CHANGE WITH STOCK; BATCH TOTAL MAY DIFFER.';

      this.status.textContent = status;

      this.hint.textContent =
        '[B / LB] SELL   [N / RB] BUY   [I / Y] CLOSE\n' +
        '[Q / LEFT] PREVIOUS GOOD   [T / RIGHT] NEXT GOOD\n' +
        '[R / UP] MORE   [C / DOWN] LESS   [V / SELECT] STORAGE';

      // Force the storage columns to refresh when returning.
      this.lastState = '';
      return;
    }

    this.title.textContent = 'STATION STORAGE / DOCKED SHIP';
    this.hint.textContent = this.storageHint;

    const state = JSON.stringify([station.slots, ship.slots]);

    if (state !== this.lastState) {
      this.lastState = state;

      const format = (title, inventory) => {
        const used = inventory.slots.filter(Boolean).length;

        const totals = new Map();

        for (const slot of inventory.slots) {
          if (!slot) continue;

          totals.set(
            slot.resource,
            (totals.get(slot.resource) ?? 0) + slot.quantity,
          );
        }

        const lines = [...totals].map(([id, quantity]) => {
          const name = getGood(id)?.name ?? id;

          return `${name.toUpperCase()}: ${quantity}`;
        });

        return (
          `${title}\n` +
          `${used} / ${inventory.slotCount} SLOTS\n\n` +
          (lines.join('\n') || 'EMPTY')
        );
      };

      this.station.textContent = format('STATION', station);

      this.ship.textContent = format('SHIP CARGO', ship);
    }

    this.status.textContent =
      status.endsWith(' BATCH STARTED') && !facility.isRunning ? '' : status;
    const running = facility.isRunning;
    const activeRecipe = running ? getRecipe(facility.recipeId) : null;
    const check =
      running && facility.remainingSeconds === 0
        ? facility.checkRecipe(activeRecipe.id)
        : null;
    const productionState = !running
      ? 'IDLE'
      : check && !check.success
        ? 'BLOCKED'
        : 'RUNNING';
    const remaining = running
      ? `${Math.ceil(facility.remainingSeconds)}s`
      : '--';
    const quantities = (items) =>
      items
        .map(
          ({ goodId, quantity }) =>
            `${quantity} ${(getGood(goodId)?.name ?? goodId).toUpperCase()}`,
        )
        .join(', ');
    this.refinery.textContent =
      `${facilityName(facility)}: ${recipe.name.toUpperCase()}\n` +
      `${quantities(recipe.inputs)} -> ${quantities(recipe.outputs)}\n` +
      (running && activeRecipe.id !== recipe.id
        ? `ACTIVE JOB: ${activeRecipe.name.toUpperCase()}\n` +
        `${quantities(activeRecipe.inputs)} -> ${quantities(activeRecipe.outputs)}\n`
        : '') +
      `STATE: ${productionState}   REMAINING: ${remaining}` +
      (productionState === 'BLOCKED'
        ? `\n${formatProductionFailure(check)}`
        : '');
  }

  dispose() {
    this.root.remove();
  }
}
