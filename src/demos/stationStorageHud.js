import { getGood } from '../game/resources/goodsCatalogue.js';
import { getRecipe } from '../game/resources/productionRecipes.js';
import { SuitInventory } from '../game/resources/suitInventory.js';
import { StationMarket } from '../game/economy/stationMarket.js';
import { MARKET_GOODS } from '../game/economy/stationMarketPrices.js';

function countGood(inventory, goodId) {
  return inventory.slots.reduce(
    (total, slot) => total + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );
}

function copyInventory(inventory) {
  const copy = new SuitInventory({
    slots: inventory.slotCount,
    stackSize: inventory.stackSize,
  });
  copy.restore(inventory.serialize());
  return copy;
}

// Use the real transaction implementation against copies, never the live accounts.
function previewTrade(market, stationId, cargo, goodId, quantity, direction) {
  const station = market.forStation(stationId);
  const preview = new StationMarket();
  preview.playerCredits = market.playerCredits;
  preview.stations.set(stationId, {
    credits: station.credits,
    inventory: copyInventory(station.inventory),
  });
  return preview.trade(
    stationId,
    copyInventory(cargo),
    goodId,
    quantity,
    direction,
  );
}

function tradeStatus(result, direction) {
  if (result.success) return `TOTAL: ${result.total} CR`;
  switch (result.reason) {
    case 'insufficient-goods':
      return direction === 'buy'
        ? 'NOT ENOUGH STATION STOCK'
        : 'NOT ENOUGH IN SHIP CARGO';
    case 'insufficient-space':
      return direction === 'buy'
        ? 'SHIP CARGO CAPACITY TOO LOW'
        : 'STATION MARKET CAPACITY TOO LOW';
    case 'insufficient-credits':
      return direction === 'buy'
        ? 'NOT ENOUGH PLAYER CREDITS'
        : 'NOT ENOUGH STATION CREDITS';
    case 'amount-too-large':
      return 'CREDIT LIMIT EXCEEDED';
    default:
      return `UNAVAILABLE: ${result.reason.replaceAll('-', ' ').toUpperCase()}`;
  }
}

function addCells(row, labels) {
  return labels.map((label) => {
    const cell = document.createElement('span');
    cell.setAttribute('data-label', label);
    row.append(cell);
    return cell;
  });
}

/** Station trade and personal storage display; simulation owns its actions. */
export class StationStorageHud {
  constructor() {
    this.root = document.createElement('section');
    this.root.setAttribute('aria-label', 'Station trade console');
    this.root.style.cssText = `
      position: fixed; inset: 0; z-index: 200; overflow: auto;
      box-sizing: border-box; padding: clamp(12px, 4vw, 48px);
      background: rgba(3, 12, 21, 0.96); color: #d7f4f4;
      font: 16px monospace; pointer-events: auto;
    `;
    const style = document.createElement('style');
    style.textContent = `
      .station-console { max-width: 1000px; margin: auto; min-width: 0; }
      .station-console h1 { color: #8ef4de; font-size: 1.4em; margin: 0 0 8px; overflow-wrap: anywhere; }
      .station-console h2 { color: #8ef4de; font-size: 1.05em; margin: 18px 0 8px; }
      .station-console pre { white-space: pre-wrap; overflow-wrap: anywhere;
        margin: 0; padding: 12px; border: 1px solid #37545d; font: inherit; }
      .station-console__description { margin: 8px 0; white-space: pre-wrap; line-height: 1.5; }
      .station-console__table[hidden], .station-console__columns[hidden] { display: none; }
      .station-console__table { border: 1px solid #37545d; }
      .station-console__header, .station-console__row {
        display: grid; grid-template-columns: minmax(150px, 2fr) repeat(4, minmax(70px, 1fr));
        gap: 8px; align-items: center; padding: 10px; box-sizing: border-box; }
      .station-console__header { color: #8ef4de; background: #102a32; font-weight: bold; }
      .station-console__row { border-top: 1px solid #37545d; overflow-wrap: anywhere; }
      .station-console__row span { min-width: 0; white-space: pre-line; }
      .station-console__list { max-height: min(45vh, 360px); overflow-y: auto; }
      .station-console__list .station-action { width: 100%; }
      .station-console__columns { display: flex; flex-wrap: wrap; gap: 10px; }
      .station-console__inventory { flex: 1 1 240px; min-width: 0; border: 1px solid #37545d; }
      .station-console__inventory-heading { color: #8ef4de; padding: 10px; }
      .station-console__inventory-list { max-height: min(35vh, 300px); overflow-y: auto; }
      .station-console__inventory-list .station-action { display: block; width: 100%; }
      .station-console__empty { padding: 12px; color: #9ab5bd; }
      .station-console__buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
      .station-console__buttons .station-action { flex: 1 1 150px; }
      .station-action { background: #142d36; color: #d7f4f4; border: 1px solid #527a85;
        padding: 12px; font: inherit; text-align: left; cursor: pointer; }
      .station-action:hover, .station-action:focus-visible, .station-action.is-pointed {
        background: #245c64; outline: 2px solid #8ef4de; outline-offset: -2px; }
      .station-action.is-selected { box-shadow: inset 5px 0 #e9b864; border-color: #e9b864; }
      .station-action:disabled { opacity: 0.45; cursor: not-allowed; }
      .station-console__status { color: #e9b864; min-height: 1.3em; margin-top: 12px; }
      .station-console__hint { color: #9ab5bd; margin-top: 12px; line-height: 1.5; }
      @media (max-width: 680px) {
        .station-console__header { display: none; }
        .station-console__row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .station-console__row span:first-child { grid-column: 1 / -1; color: #8ef4de; }
        .station-console__row span:not(:first-child)::before {
          content: attr(data-label) ': '; color: #9ab5bd; }
      }
    `;
    const panel = document.createElement('div');
    panel.className = 'station-console';
    this.title = document.createElement('h1');
    this.sectionTitle = document.createElement('h2');
    this.description = document.createElement('div');
    this.description.className = 'station-console__description';
    this.table = document.createElement('div');
    this.table.className = 'station-console__table';
    this.columns = document.createElement('div');
    this.columns.className = 'station-console__columns';
    this.station = document.createElement('section');
    this.ship = document.createElement('section');
    this.station.className = 'station-console__inventory';
    this.ship.className = 'station-console__inventory';
    this.stationHeading = document.createElement('div');
    this.shipHeading = document.createElement('div');
    this.stationHeading.className = 'station-console__inventory-heading';
    this.shipHeading.className = 'station-console__inventory-heading';
    this.stationList = document.createElement('div');
    this.shipList = document.createElement('div');
    this.stationList.className = 'station-console__inventory-list';
    this.shipList.className = 'station-console__inventory-list';
    this.station.append(this.stationHeading, this.stationList);
    this.ship.append(this.shipHeading, this.shipList);
    this.columns.append(this.station, this.ship);
    this.buttonsContainer = document.createElement('div');
    this.buttonsContainer.className = 'station-console__buttons';
    this.details = document.createElement('div');
    this.details.className = 'station-console__description';
    this.status = document.createElement('div');
    this.status.className = 'station-console__status';
    this.status.setAttribute('aria-live', 'polite');
    const hint = document.createElement('div');
    hint.className = 'station-console__hint';
    hint.textContent =
      'MOUSE: CLICK / SCROLL  |  GAMEPAD: D-PAD / STICK, SOUTH CONFIRM, EAST BACK  |  ESC: BACK';
    panel.append(
      this.title,
      this.sectionTitle,
      this.description,
      this.table,
      this.columns,
      this.buttonsContainer,
      this.details,
      this.status,
      hint,
    );
    this.root.append(style, panel);
    this.root.addEventListener('keydown', (event) => {
      if (event.code === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.onAction?.('back');
      }
    });
    this.root.addEventListener('pointermove', () => {
      if (this.input) this.input.activeDevice = 'keyboard/mouse';
    });
    this.root.hidden = true;
    this.buttons = [];
    this.selection = 0;
    this.view = null;
    this.previewKey = null;
    document.body.append(this.root);
  }

  setActionHandler(handler) {
    this.onAction = handler;
  }

  makeButton(action, label, container = this.buttonsContainer) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'station-action';
    button.textContent = label;
    button.stationAction = action;
    button.setAttribute('data-station-action', action);
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', () => this.onAction?.(action));
    this.buttons.push(button);
    container.append(button);
    return button;
  }

  makeTable(labels) {
    const header = document.createElement('div');
    header.className = 'station-console__header';
    for (const label of labels) {
      const cell = document.createElement('span');
      cell.textContent = label;
      header.append(cell);
    }
    const list = document.createElement('div');
    list.className = 'station-console__list';
    this.table.append(header, list);
    return list;
  }

  setView(view) {
    if (this.view === view) return;
    this.view = view;
    this.buttonsContainer.replaceChildren();
    this.table.replaceChildren();
    this.buttons = [];
    this.selection = 0;
    this.previewKey = null;
    this.needsKey = null;
    this.storageStructureKey = null;
    this.goods = new Map();
    this.quantities = new Map();
    if (view === 'trade') {
      this.needsList = this.makeTable([
        'ITEM / BATCH',
        'AVAILABLE',
        'REQUIRED',
        'MISSING',
        'STATION BUYS / UNIT EST.',
      ]);
      this.makeButton('market', 'OPEN MARKET');
      this.makeButton('storage', 'PERSONAL STORAGE');
      this.makeButton('close', 'CLOSE');
    } else if (view === 'market') {
      const labels = [
        'ITEM',
        'STOCK',
        'YOU BUY / UNIT',
        'YOU SELL / UNIT',
        'IN CARGO',
      ];
      this.marketList = this.makeTable(labels);
      for (const id of Object.keys(MARKET_GOODS)) {
        const button = this.makeButton(`good:${id}`, '', this.marketList);
        button.className = 'station-action station-console__row';
        this.goods.set(id, { button, cells: addCells(button, labels) });
      }
      for (const quantity of [1, 10, 25]) {
        this.quantities.set(
          quantity,
          this.makeButton(`quantity:${quantity}`, ''),
        );
      }
      this.buy = this.makeButton('buy', 'BUY INTO SHIP CARGO');
      this.sell = this.makeButton('sell', 'SELL FROM SHIP CARGO');
      this.makeButton('back', 'BACK');
    } else {
      this.less = this.makeButton('storage-less', 'QUANTITY -');
      this.more = this.makeButton('storage-more', 'QUANTITY +');
      this.maximum = this.makeButton('storage-max', 'MAX STACK');
      this.transferSelected = this.makeButton('transfer-selected', 'TRANSFER SELECTED');
      this.toStorage = this.makeButton(
        'to-storage',
        'TRANSFER ALL TO PERSONAL STORAGE',
      );
      this.toShip = this.makeButton('to-ship', 'TRANSFER ALL TO SHIP CARGO');
      this.makeButton('back', 'BACK');
      this.storageControls = [...this.buttons];
    }
  }

  update(open, state) {
    this.root.hidden = !open;
    if (!open) {
      this.view = null;
      return;
    }
    const {
      view,
      stationName,
      stationId,
      market,
      production,
      storage,
      cargo,
      goodId,
      quantity,
      message,
      storageSelection,
      storageQuantity,
    } = state;
    this.setView(view);
    const heading =
      view === 'trade'
        ? 'TRADE CONSOLE'
        : view === 'market'
          ? 'STATION MARKET'
          : 'PERSONAL STORAGE';
    this.title.textContent = `${stationName.toUpperCase()} / ${heading}`;
    this.status.textContent = message;
    this.columns.hidden = view !== 'storage';
    this.table.hidden = view === 'storage';
    this.details.textContent = '';
    if (view === 'trade') {
      this.updateNeeds(production, market, stationId);
    } else if (view === 'storage') {
      this.updateStorage(storage, cargo, storageSelection, storageQuantity);
    } else {
      this.updateMarket(market, stationId, cargo, goodId, quantity);
    }
    this.updateHighlight();
  }

  updateNeeds(production, market, stationId) {
    this.sectionTitle.textContent = 'STATION NEEDS';
    const needs = production?.needs();
    this.table.hidden = !production || needs.length === 0;
    if (!production) {
      this.description.textContent =
        'NO AUTOMATIC STATION PRODUCTION AT THIS STATION.';
      return;
    }
    if (needs.length === 0) {
      this.description.textContent =
        'NO MISSING INPUTS FOR CURRENTLY CONSIDERED BATCHES.';
      return;
    }
    this.description.textContent =
      'REQUIREMENTS ARE PER BATCH, NOT GUARANTEED PURCHASE ORDERS.';
    const rows = needs.map((need) => ({
      ...need,
      price: Object.hasOwn(MARKET_GOODS, need.goodId)
        ? market.quote(stationId, need.goodId).stationBuysFor
        : null,
    }));
    const key = JSON.stringify(rows);
    if (key === this.needsKey) return;
    this.needsKey = key;
    this.needsList.replaceChildren();
    const labels = [
      'ITEM / BATCH',
      'AVAILABLE',
      'REQUIRED',
      'MISSING',
      'STATION BUYS / UNIT EST.',
    ];
    for (const row of rows) {
      const element = document.createElement('div');
      element.className = 'station-console__row';
      const cells = addCells(element, labels);
      cells[0].textContent = `${(getGood(row.goodId)?.name ?? row.goodId).toUpperCase()}\nFOR ${getRecipe(row.recipeId).name.toUpperCase()}`;
      cells[1].textContent = String(row.available);
      cells[2].textContent = String(row.required);
      cells[3].textContent = String(row.missing);
      cells[4].textContent =
        row.price === null ? 'NOT TRADED' : `${row.price} CR / UNIT`;
      this.needsList.append(element);
    }
  }

  updateStorage(storage, cargo, selection, quantity) {
    this.sectionTitle.textContent = 'PERSONAL STORAGE / SHIP CARGO';
    const heading = (title, inventory) => {
      const used = inventory.slots.filter(Boolean).length;
      return `${title}: ${used} / ${inventory.slotCount} SLOTS (${inventory.slotCount - used} FREE)`;
    };
    this.stationHeading.textContent = heading('PERSONAL STORAGE', storage);
    this.shipHeading.textContent = heading('SHIP CARGO', cargo);
    const structure = JSON.stringify(
      [storage, cargo].map((inventory) =>
        inventory.slots.map((slot) => slot?.resource ?? null),
      ),
    );
    if (structure !== this.storageStructureKey) {
      this.storageStructureKey = structure;
      const focusedAction = this.buttons[this.selection]?.stationAction;
      this.stationList.replaceChildren();
      this.shipList.replaceChildren();
      this.buttons = [];
      this.storageItems = [];
      for (const [side, inventory, list] of [
        ['storage', storage, this.stationList],
        ['cargo', cargo, this.shipList],
      ]) {
        let count = 0;
        inventory.slots.forEach((slot, index) => {
          if (!slot) return;
          count += 1;
          const button = this.makeButton(`${side}-slot:${index}`, '', list);
          this.storageItems.push({ side, index, button });
        });
        if (count === 0) {
          const empty = document.createElement('div');
          empty.className = 'station-console__empty';
          empty.textContent = 'EMPTY';
          list.append(empty);
        }
      }
      this.buttons.push(...this.storageControls);
      const focusedIndex = this.buttons.findIndex(
        (button) => button.stationAction === focusedAction,
      );
      this.selection = focusedIndex >= 0 ? focusedIndex : 0;
    }

    const selectedInventory = selection?.side === 'storage' ? storage : cargo;
    const selectedSlot = selection &&
      selectedInventory.slots[selection.index] === selection.slot
      ? selection.slot
      : null;
    for (const { side, index, button } of this.storageItems) {
      const slot = (side === 'storage' ? storage : cargo).slots[index];
      const selected = Boolean(selectedSlot && selection.side === side && selection.index === index);
      button.textContent = `${(getGood(slot.resource)?.name ?? slot.resource).toUpperCase()} | SLOT ${index + 1} | ${slot.quantity}`;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label',
        `${side === 'storage' ? 'Personal storage' : 'Ship cargo'}, ${(getGood(slot.resource)?.name ?? slot.resource)}, slot ${index + 1}, ${slot.quantity} units`,
      );
    }
    this.less.disabled = !selectedSlot || quantity <= 1;
    this.more.disabled = !selectedSlot || quantity >= selectedSlot.quantity;
    this.maximum.disabled = !selectedSlot || quantity === selectedSlot.quantity;
    this.transferSelected.disabled =
      !selectedSlot || !Number.isSafeInteger(quantity) || quantity < 1;
    this.transferSelected.textContent = selectedSlot
      ? `TRANSFER TO ${selection.side === 'storage' ? 'SHIP CARGO' : 'PERSONAL STORAGE'}`
      : 'TRANSFER SELECTED';
    this.details.textContent = selectedSlot
      ? `SELECTED: ${(getGood(selectedSlot.resource)?.name ?? selectedSlot.resource).toUpperCase()} | FROM ${selection.side === 'storage' ? 'PERSONAL STORAGE' : 'SHIP CARGO'} | QUANTITY ${quantity} / ${selectedSlot.quantity}`
      : selection
        ? 'SELECTED STACK CHANGED. PLEASE SELECT IT AGAIN.'
        : 'SELECT A STACK, THEN CHOOSE A QUANTITY.';
    const unsupported = storage.hasUnsupportedStackMetadata() ||
      cargo.hasUnsupportedStackMetadata();
    this.toStorage.disabled = unsupported || !cargo.slots.some(
      (slot) => slot && storage.availableSpace(slot.resource) > 0,
    );
    this.toShip.disabled = unsupported || !storage.slots.some(
      (slot) => slot && cargo.availableSpace(slot.resource) > 0,
    );
    this.description.textContent =
      'PERSONAL STORAGE IS SEPARATE FROM MARKET STOCK. SELECTED TRANSFERS MOVE ONE STACK; TRANSFER ALL MOVES WHAT FITS.' +
      (unsupported ? '\nTRANSFER ALL UNAVAILABLE: UNSUPPORTED STACK METADATA.' : '') +
      (this.toStorage.disabled && !unsupported
        ? '\nTO STORAGE UNAVAILABLE: CARGO EMPTY OR STORAGE FULL.'
        : '') +
      (this.toShip.disabled && !unsupported
        ? '\nTO SHIP UNAVAILABLE: STORAGE EMPTY OR CARGO FULL.'
        : '');
  }

  updateMarket(market, stationId, cargo, goodId, quantity) {
    this.sectionTitle.textContent = 'MARKET GOODS';
    const station = market.forStation(stationId);
    this.description.textContent =
      `PLAYER CREDITS: ${market.playerCredits} | STATION CREDITS: ${station.credits}\n` +
      'UNIT PRICES ARE INDICATIVE; BATCH PRICES CHANGE WITH STOCK.';
    for (const [id, { button, cells }] of this.goods) {
      const quote = market.quote(stationId, id);
      const held = countGood(cargo, id);
      const name = (getGood(id)?.name ?? id).toUpperCase();
      const selected = id === goodId;
      const values = [
        name,
        quote.stock,
        `${quote.stationSellsFor} CR`,
        `${quote.stationBuysFor} CR`,
        held,
      ];
      cells.forEach((cell, index) => {
        cell.textContent = String(values[index]);
      });
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute(
        'aria-label',
        `${name}, station stock ${quote.stock}, you buy for ${quote.stationSellsFor} credits per unit, you sell for approximately ${quote.stationBuysFor} credits per unit, ship cargo ${held}`,
      );
    }
    for (const [amount, button] of this.quantities) {
      const selected = amount === quantity;
      button.textContent = `${selected ? '[X]' : '[ ]'} QUANTITY ${amount}`;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    const key = JSON.stringify([
      stationId,
      goodId,
      quantity,
      market.playerCredits,
      station.credits,
      station.inventory.slots,
      cargo.slots,
    ]);
    if (key !== this.previewKey) {
      this.previewKey = key;
      this.buyPreview = previewTrade(
        market,
        stationId,
        cargo,
        goodId,
        quantity,
        'buy',
      );
      this.sellPreview = previewTrade(
        market,
        stationId,
        cargo,
        goodId,
        quantity,
        'sell',
      );
    }
    this.buy.disabled = !this.buyPreview.success;
    this.sell.disabled = !this.sellPreview.success;
    this.details.textContent =
      `SELECTED: ${(getGood(goodId)?.name ?? goodId).toUpperCase()} | QUANTITY: ${quantity}\n` +
      `BUY: ${tradeStatus(this.buyPreview, 'buy')}\nSELL: ${tradeStatus(this.sellPreview, 'sell')}`;
  }

  updateHighlight() {
    if (this.buttons[this.selection]?.disabled) {
      this.selection = this.buttons.findIndex((button) => !button.disabled);
    }
    this.buttons.forEach((button, index) => {
      button.classList.toggle(
        'is-pointed',
        this.input?.activeDevice === 'gamepad' && index === this.selection,
      );
    });
  }

  updateInput(input) {
    this.input = input;
    this.updateHighlight();
  }

  moveSelection(direction) {
    if (!this.buttons.length) return;
    for (let count = 0; count < this.buttons.length; count += 1) {
      this.selection =
        (this.selection + direction + this.buttons.length) %
        this.buttons.length;
      if (!this.buttons[this.selection].disabled) break;
    }
    this.updateHighlight();
    this.buttons[this.selection]?.scrollIntoView?.({ block: 'nearest' });
  }

  activateSelection() {
    const button = this.buttons[this.selection];
    if (button && !button.disabled) button.click();
  }

  dispose() {
    this.root.remove();
  }
}
