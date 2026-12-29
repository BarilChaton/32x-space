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
      inset: 0;
      z-index: 200;
      width: 100vw;
      height: 100vh;
      overflow: auto;
      box-sizing: border-box;
      padding: clamp(20px, 5vw, 72px);
      border: 1px solid #527a85;
      background: rgba(3, 12, 21, 0.88);
      color: #d7f4f4;
      font: 16px monospace;
      pointer-events: auto;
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

    const style = document.createElement('style');

    style.textContent = `
      .station-action {
        background: rgba(20, 45, 54, 0.9);
        color: #d7f4f4;
        border: 1px solid #527a85;
        padding: 14px;
        font: inherit;
        text-align: left;
        cursor: pointer;
      }

      .station-action:hover,
      .station-action:focus-visible,
      .station-action.is-pointed {
        background: #245c64;
        border-color: #8ef4de;
        outline: 2px solid #8ef4de;
      }

      .station-action.is-selected {
        box-shadow: inset 4px 0 #e9b864;
      }

      .station-menu--gamepad,
      .station-menu--gamepad * {
        cursor: none !important;
      }
    `;

    this.actions = document.createElement('div');

    this.actions.style.cssText = `
      display: grid;
      grid-template-columns: repeat(
        auto-fit,
        minmax(170px, 1fr)
      );
      gap: 10px;
      margin-top: 20px;
    `;

    this.actionButtons = new Map();

    const actionNames = [
      'transferToShip',
      'transferToSuit',
      'nextFacility',
      'nextRecipe',
      'startRefinery',
      'cancelRefinery',
      'toggleMarket',
      'inventory',
    ];

    for (const action of actionNames) {
      const button = document.createElement('button');

      button.type = 'button';
      button.className = 'station-action';
      button.setAttribute('data-station-action', action);

      // Keep mouse clicks from stealing keyboard focus.
      button.addEventListener?.(
        'pointerdown',
        (event) => event.preventDefault(),
      );

      button.addEventListener?.('click', () => {
        this.onAction?.(action);
      });

      this.actionButtons.set(action, button);
      this.actions.append(button);
    }

    this.productionLists = document.createElement('section');

    this.productionLists.setAttribute(
      'aria-label',
      'Facilities and recipes',
    );

    this.productionLists.style.cssText = `
      display: none;
      grid-template-columns: repeat(
        auto-fit,
        minmax(240px, 1fr)
      );
      gap: 16px;
      margin-top: 16px;
    `;

    this.productionListsState = '';

    this.marketList = document.createElement('section');

    this.marketList.setAttribute(
      'aria-label',
      'Market goods',
    );

    this.marketList.style.cssText = `
      display: none;
      margin-top: 16px;
    `;

    this.marketButtons = new Map();
    this.marketListKey = '';

    // Square pointer for gamepad navigation.
    this.cursor = document.createElement('div');

    this.cursor.style.cssText = `
      position: fixed;
      width: 18px;
      height: 18px;
      border: 2px solid #8ef4de;
      transform: translate(-50%, -50%);
      pointer-events: none;
      z-index: 1;
      box-sizing: border-box;
    `;

    this.cursor.hidden = true;
    this.pointerX = null;
    this.pointerY = null;
    this.pointedButton = null;

    // Moving the mouse over the menu switches back to mouse input.
    this.root.addEventListener?.('pointermove', () => {
      if (this.input) {
        this.input.activeDevice = 'keyboard/mouse';
      }
    });

    this.root.append(
      style,
      title,
      columns,
      this.productionLists,
      this.marketList,
      this.refinery,
      this.status,
      this.actions,
      hint,
      this.cursor,
    );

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
    productionView = null,
  ) {
    this.root.hidden = !open;

    if (!open) return;

    this.updateProductionLists(
      marketView ? null : productionView,
    );

    this.updateMarketList(marketView, ship);

    const labels = marketView
      ? {
        transferToShip: 'SELL',
        transferToSuit: 'BUY',
        nextFacility: 'PREVIOUS GOOD',
        nextRecipe: 'NEXT GOOD',
        startRefinery: 'MORE',
        cancelRefinery: 'LESS',
        toggleMarket: 'STORAGE',
        inventory: 'CLOSE',
      }
      : {
        transferToShip: 'TO STATION',
        transferToSuit: 'TO SHIP',
        nextFacility: 'NEXT FACILITY',
        nextRecipe: 'NEXT RECIPE',
        startRefinery: 'START',
        cancelRefinery: 'CANCEL',
        toggleMarket: 'MARKET',
        inventory: 'CLOSE',
      };

    for (const [action, label] of Object.entries(labels)) {
      this.actionButtons.get(action).textContent = label;
    }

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

  updateProductionLists(view) {
    this.productionLists.hidden = !view;
    this.productionLists.style.display = view ? 'grid' : 'none';

    if (!view) return;

    const {
      facilities,
      facilityIndex,
      recipeIndex,
    } = view;

    const recipes = facilityRecipes(
      facilities[facilityIndex],
    );

    // Avoid rebuilding buttons on every frame. This also keeps
    // the controller pointer over the same button.
    const state = JSON.stringify([
      facilities.map((item) => item.type),
      facilityIndex,
      recipes.map((item) => item.id),
      recipeIndex,
    ]);

    if (state === this.productionListsState) return;

    this.productionListsState = state;
    this.productionLists.replaceChildren();

    const makeList = (
      heading,
      items,
      selected,
      actionPrefix,
    ) => {
      const section = document.createElement('div');
      const label = document.createElement('strong');

      label.textContent = heading;

      label.style.cssText = `
        display: block;
        color: #8ef4de;
        margin-bottom: 8px;
      `;

      const list = document.createElement('div');

      list.style.cssText = `
        display: grid;
        gap: 6px;
      `;

      items.forEach((name, index) => {
        const action = `${actionPrefix}:${index}`;
        const button = document.createElement('button');

        button.type = 'button';

        button.className =
          index === selected
            ? 'station-action is-selected'
            : 'station-action';

        button.textContent =
          `${index === selected ? '[X] ' : '[ ] '}` +
          name.toUpperCase();

        button.setAttribute(
          'data-station-action',
          action,
        );

        button.setAttribute(
          'aria-pressed',
          String(index === selected),
        );

        button.addEventListener('pointerdown', (event) => {
          event.preventDefault();
        });

        button.addEventListener('click', () => {
          this.onAction?.(action);
        });

        list.append(button);
      });

      section.append(label, list);
      this.productionLists.append(section);
    };

    makeList(
      'FACILITIES',
      facilities.map(facilityName),
      facilityIndex,
      'facility',
    );

    makeList(
      'RECIPES',
      recipes.map((item) => item.name),
      recipeIndex,
      'recipe',
    );
  }

  updateMarketList(view, ship) {
    this.marketList.hidden = !view;
    this.marketList.style.display = view ? 'block' : 'none';

    if (!view) return;

    const {
      market,
      stationId,
      goodId,
    } = view;

    const goodIds = Object.keys(MARKET_GOODS);
    const key = JSON.stringify(goodIds);

    // Build the buttons only when the list of goods changes.
    // Updating stock and prices keeps the same buttons so the
    // controller pointer doesn't lose its target.
    if (key !== this.marketListKey) {
      this.marketListKey = key;
      this.marketList.replaceChildren();
      this.marketButtons.clear();

      const heading = document.createElement('strong');

      heading.textContent =
        'MARKET GOODS — BUY FROM OR SELL TO STATION';

      heading.style.cssText = `
        display: block;
        color: #8ef4de;
        margin-bottom: 8px;
      `;

      const list = document.createElement('div');

      list.style.cssText = `
        display: grid;
        grid-template-columns: repeat(
          auto-fit,
          minmax(300px, 1fr)
        );
        gap: 6px;
      `;

      for (const id of goodIds) {
        const action = `market:${id}`;
        const button = document.createElement('button');

        button.type = 'button';
        button.className = 'station-action';

        button.setAttribute(
          'data-station-action',
          action,
        );

        button.addEventListener('pointerdown', (event) => {
          event.preventDefault();
        });

        button.addEventListener('click', () => {
          this.onAction?.(action);
        });

        this.marketButtons.set(id, button);
        list.append(button);
      }

      this.marketList.append(heading, list);
    }

    // Refresh prices and quantities without replacing the buttons.
    for (const id of goodIds) {
      const quote = market.quote(stationId, id);

      const held = ship.slots.reduce(
        (sum, slot) =>
          sum + (slot?.resource === id ? slot.quantity : 0),
        0,
      );

      const selected = id === goodId;
      const name = (getGood(id)?.name ?? id).toUpperCase();

      const label =
        `${selected ? '[X]' : '[ ]'} ${name}` +
        ` | STOCK ${quote.stock}` +
        ` | SHIP ${held}` +
        ` | BUY ${quote.stationSellsFor}` +
        ` | SELL ${quote.stationBuysFor}`;

      const button = this.marketButtons.get(id);

      if (button.textContent !== label) {
        button.textContent = label;
      }

      button.classList.toggle(
        'is-selected',
        selected,
      );

      button.setAttribute(
        'aria-pressed',
        String(selected),
      );
    }
  }

  setActionHandler(handler) {
    this.onAction = handler;
  }

  updatePointer(open, input, delta) {
    this.input = input;

    const gamepad = Boolean(
      open && input?.activeDevice === 'gamepad',
    );

    this.cursor.hidden = !gamepad;

    this.root.classList?.toggle(
      'station-menu--gamepad',
      gamepad,
    );

    if (!gamepad) {
      this.pointedButton?.classList?.remove('is-pointed');
      this.pointedButton = null;
      return;
    }

    const width = window.innerWidth;
    const height = window.innerHeight;

    this.pointerX ??= width / 2;
    this.pointerY ??= height / 2;

    const elapsed = Math.min(Math.max(delta, 0), 0.05);
    const speed = 750;

    this.pointerX = Math.max(
      0,
      Math.min(
        width - 1,
        this.pointerX +
        input.gamepads.value('axis', 0) * speed * elapsed,
      ),
    );

    this.pointerY = Math.max(
      0,
      Math.min(
        height - 1,
        this.pointerY +
        input.gamepads.value('axis', 1) * speed * elapsed,
      ),
    );

    // Scroll a tall menu when the controller pointer reaches
    // the top or bottom edge of the screen.
    const vertical = input.gamepads.value('axis', 1);

    if (
      (this.pointerY < 40 && vertical < 0) ||
      (this.pointerY > height - 40 && vertical > 0)
    ) {
      this.root.scrollTop += vertical * 500 * elapsed;
    }

    this.cursor.style.left = `${this.pointerX}px`;
    this.cursor.style.top = `${this.pointerY}px`;

    const target = document
      .elementFromPoint?.(this.pointerX, this.pointerY)
      ?.closest?.('button[data-station-action]');

    const next =
      target && this.root.contains?.(target)
        ? target
        : null;

    if (next !== this.pointedButton) {
      this.pointedButton?.classList?.remove('is-pointed');

      this.pointedButton = next;

      next?.classList?.add('is-pointed');
    }
  }

  activatePointer() {
    if (
      this.pointedButton &&
      !this.pointedButton.disabled
    ) {
      this.pointedButton.click();
    }
  }

  dispose() {
    this.root.remove();
  }
}
