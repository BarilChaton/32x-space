import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { InputManager } from '../src/engine/input/inputManager.js';
import {
  PLANETARY_WALK_BINDINGS,
  STATION_MENU_BINDINGS,
  PlanetaryShipSurface,
} from '../src/demos/planetaryShipSurface.js';
import { StationStorageHud } from '../src/demos/stationStorageHud.js';
import { MarketProduction } from '../src/game/economy/marketProduction.js';
import { ProductionFacility } from '../src/game/economy/productionFacility.js';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import { MARKET_GOODS as marketGoods } from '../src/game/economy/stationMarketPrices.js';
import { FACILITY_TYPES } from '../src/game/resources/productionRecipes.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import { StationStorage } from '../src/game/stations/stationStorage.js';
import { stationConsolePosition } from '../src/game/stations/stationInteriorDetails.js';

function element() {
  const classes = new Set();
  return {
    style: {},
    children: [],
    attributes: {},
    listeners: {},
    classList: {
      toggle(name, active) {
        if (active) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name),
    },
    append(...children) {
      this.children.push(...children);
    },
    replaceChildren(...children) {
      this.children = children;
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    },
    click() {
      if (!this.disabled) this.listeners.click?.();
    },
    remove() {},
  };
}

function fixture(stationId = 'home') {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = new EventTarget();
  globalThis.document = {
    body: element(),
    createElement: element,
    pointerLockElement: null,
  };
  const buttons = Array.from({ length: 16 }, () => ({ value: 0 }));
  const axes = [0, 0, 0, 0];
  const input = new InputManager(new EventTarget(), {
    gamepad: {
      getGamepads: () => [
        { index: 0, connected: true, mapping: 'standard', axes, buttons },
      ],
    },
  });
  input.registerContext('demo.planetary-walk', PLANETARY_WALK_BINDINGS);
  input.registerContext('demo.station-menu', STATION_MENU_BINDINGS);
  input.activateContext('demo.planetary-walk');
  const market = new StationMarket();
  const production = new MarketProduction(market, 'home');
  const generatedProduction = stationId === 'home'
    ? null
    : new MarketProduction(market, stationId);
  const storage = new StationStorage();
  const cargo = new SuitInventory();
  const hud = new StationStorageHud();
  const surface = Object.create(PlanetaryShipSurface.prototype);
  Object.assign(surface, {
    input,
    demo: {
      homeStationId: 'home',
      stationDocking: {
        reservedStation: { id: stationId, name: 'Test Station' },
      },
      stationStorage: storage,
      shipCargo: cargo,
      stationMarket: market,
      marketProduction: production,
    },
    characterSystem: { enabled: true },
    character: { velocity: new THREE.Vector3() },
    stationStorageHud: hud,
    stationStorageOpen: false,
    stationMenuClosing: false,
    stationView: 'trade',
    stationStorageMessage: '',
    marketGoodIndex: 0,
    marketQuantityIndex: 0,
    storageSelection: null,
    storageQuantity: 1,
    canUseStationStorage: () => true,
  });
  hud.setActionHandler((action) => {
    surface.pendingStationAction = action;
  });
  const render = () => {
    hud.update(
      surface.stationStorageOpen,
      surface.stationStorageOpen
        ? {
            view: surface.stationView,
            stationName: 'Test Station',
            stationId,
            market,
            production: stationId === 'home' ? production : generatedProduction,
            storage: storage.forStation(stationId),
            cargo,
            goodId: Object.keys(marketGoods)[surface.marketGoodIndex],
            quantity: [1, 10, 25][surface.marketQuantityIndex],
            message: surface.stationStorageMessage,
            storageSelection: surface.storageSelection,
            storageQuantity: surface.storageQuantity,
          }
        : null,
    );
    hud.updateInput(input);
  };
  function step() {
    input.beginStep();
    surface.updateStationStorage(input);
    input.endStep();
    render();
  }
  function press(key, button) {
    if (key) input.handleKeyDown({ code: key });
    if (button != null) buttons[button].value = 1;
    step();
    if (key) input.handleKeyUp({ code: key });
    if (button != null) buttons[button].value = 0;
    step();
  }
  function click(action) {
    const button = hud.buttons.find(
      (item) => item.attributes['data-station-action'] === action,
    );
    assert.ok(button, `missing button ${action}`);
    assert.equal(Boolean(button.disabled), false, `${action} is disabled`);
    button.click();
    step();
  }
  return {
    input,
    surface,
    market,
    production,
    generatedProduction,
    storage,
    cargo,
    hud,
    buttons,
    axes,
    step,
    press,
    click,
    close() {
      hud.dispose();
      input.dispose();
      globalThis.window = previousWindow;
      globalThis.document = previousDocument;
    },
  };
}

test('home console displays real market-production needs, not personal storage', () => {
  const f = fixture();
  try {
    f.production.inventory.slots = f.production.inventory.slots.map(() => null);
    f.production.inventory.add('iron', 40);
    f.storage.forStation('home').add('iron', 100);
    f.press('KeyE');
    assert.equal(f.input.activeContext, 'demo.station-menu');
    assert.match(f.hud.title.textContent, /TEST STATION/);
    assert.match(f.hud.sectionTitle.textContent, /STATION NEEDS/);
    const iron = f.hud.needsList.children.find((row) =>
      row.children[0].textContent.startsWith('IRON ORE'),
    );
    assert.ok(iron);
    assert.deepEqual(
      iron.children.slice(1).map((cell) => cell.textContent),
      [
        '40',
        '100',
        '60',
        `${f.market.quote('home', 'iron').stationBuysFor} CR / UNIT`,
      ],
    );
    assert.match(f.hud.description.textContent, /PER BATCH.*NOT GUARANTEED/);
    assert.ok(
      !f.hud.buttons.some((button) =>
        /FACILITY|RECIPE|START|CANCEL/.test(button.textContent),
      ),
    );
  } finally {
    f.close();
  }
});

test('market lists real prices, keeps focus distinct from selection, and previews exact batch totals', () => {
  const f = fixture('generated');
  try {
    f.press(null, 2);
    f.press(null, 0);
    assert.equal(f.surface.stationView, 'market');
    const iron = f.hud.goods.get('iron');
    const copper = f.hud.goods.get('copper_ore');
    const quote = f.market.quote('generated', 'iron');
    assert.deepEqual(
      iron.cells.map((cell) => cell.textContent),
      [
        'IRON ORE',
        String(quote.stock),
        `${quote.stationSellsFor} CR`,
        `${quote.stationBuysFor} CR`,
        '0',
      ],
    );
    assert.match(f.hud.description.textContent, /UNIT PRICES ARE INDICATIVE/);
    f.press(null, 13);
    assert.equal(copper.button.classList.contains('is-pointed'), true);
    assert.equal(iron.button.classList.contains('is-selected'), true);
    assert.equal(copper.button.classList.contains('is-selected'), false);
    f.press(null, 0);
    assert.equal(copper.button.classList.contains('is-selected'), true);

    f.click('quantity:10');
    const marketBefore = f.market.serialize();
    const cargoBefore = f.cargo.serialize();
    f.step();
    assert.deepEqual(f.market.serialize(), marketBefore);
    assert.deepEqual(f.cargo.serialize(), cargoBefore);
    const total = f.hud.buyPreview.total;
    assert.match(
      f.hud.details.textContent,
      new RegExp(`BUY: TOTAL: ${total} CR`),
    );
    f.click('buy');
    assert.equal(f.market.playerCredits, marketBefore.playerCredits - total);
    assert.match(
      f.surface.stationStorageMessage,
      new RegExp(`FOR ${total} CREDITS`),
    );
  } finally {
    f.close();
  }
});

test('market explains unavailable trades without mutating accounts', () => {
  const f = fixture('generated');
  try {
    f.press('KeyE');
    f.click('market');
    f.market.playerCredits = 0;
    f.step();
    assert.equal(f.hud.buy.disabled, true);
    assert.match(f.hud.details.textContent, /NOT ENOUGH PLAYER CREDITS/);

    f.market.playerCredits = 1000;
    f.cargo.add('stone', 300);
    f.step();
    assert.equal(f.hud.buy.disabled, true);
    assert.match(f.hud.details.textContent, /SHIP CARGO CAPACITY TOO LOW/);

    f.cargo.slots = f.cargo.slots.map(() => null);
    f.cargo.add('iron', 1);
    f.market.forStation('generated').credits = 0;
    f.step();
    assert.equal(f.hud.sell.disabled, true);
    assert.match(f.hud.details.textContent, /NOT ENOUGH STATION CREDITS/);
    assert.equal(f.cargo.slots[0].quantity, 1);
    const inventory = f.market.forStation('generated').inventory;
    inventory.slots = inventory.slots.map((slot) =>
      slot?.resource === 'iron' ? null : slot,
    );
    f.step();
    assert.equal(f.hud.buy.disabled, true);
    assert.match(f.hud.details.textContent, /NOT ENOUGH STATION STOCK/);
  } finally {
    f.close();
  }
});

test('generated console separates storage transfers from market trades', () => {
  const f = fixture('generated');
  try {
    f.cargo.add('iron', 10);
    f.press('KeyE');
    assert.match(f.hud.description.textContent, /NO MISSING INPUTS/);
    const stock = f.market.quote('generated', 'iron').stock;
    f.click('storage');
    f.click('to-storage');
    assert.equal(f.storage.forStation('generated').slots[0].quantity, 10);
    assert.equal(f.market.quote('generated', 'iron').stock, stock);
    f.click('to-ship');
    f.click('back');
    f.click('market');
    const credits = f.market.playerCredits;
    f.click('sell');
    assert.equal(f.market.quote('generated', 'iron').stock, stock + 1);
    assert.ok(f.market.playerCredits > credits);
    assert.equal(
      f.storage.forStation('generated').slots.filter(Boolean).length,
      0,
    );
    f.click('buy');
    assert.equal(f.market.quote('generated', 'iron').stock, stock);
  } finally {
    f.close();
  }
});

test('generated console shows needs from its station-owned production stock', () => {
  const f = fixture('generated');
  try {
    f.generatedProduction.inventory.slots =
      f.generatedProduction.inventory.slots.map(() => null);
    f.generatedProduction.inventory.add('copper_ore', 30);
    f.storage.forStation('generated').add('copper_ore', 100);
    f.press('KeyE');
    const copper = f.hud.needsList.children.find((row) =>
      row.children[0].textContent.startsWith('COPPER ORE'),
    );
    assert.ok(copper);
    assert.deepEqual(copper.children.slice(1, 4).map((cell) => cell.textContent),
      ['30', '100', '70']);
  } finally {
    f.close();
  }
});

for (const stationId of ['home', 'generated']) {
  test(`${stationId} storage transfers selected quantities in both directions`, () => {
    const f = fixture(stationId);
    try {
      const personal = f.storage.forStation(stationId);
      personal.add('copper_ore', 3);
      f.cargo.add('iron', 10);
      f.market.forStation(stationId);
      const market = f.market.serialize();
      f.press('KeyE');
      f.click('storage');
      f.click('cargo-slot:0');
      f.click('storage-more');
      f.click('storage-more');
      assert.match(f.hud.details.textContent, /FROM SHIP CARGO.*QUANTITY 3 \/ 10/);
      f.click('transfer-selected');
      assert.equal(f.cargo.slots[0].quantity, 7);
      assert.equal(personal.slots[1].quantity, 3);
      f.click('storage-slot:0');
      f.click('storage-max');
      assert.match(f.hud.details.textContent, /FROM PERSONAL STORAGE.*QUANTITY 3 \/ 3/);
      f.click('transfer-selected');
      assert.equal(personal.slots[0], null);
      assert.equal(f.cargo.slots[1].quantity, 3);
      assert.deepEqual(f.market.serialize(), market);
      assert.match(f.hud.stationHeading.textContent, /1 \/ 64/);
      assert.match(f.hud.shipHeading.textContent, /2 \/ 12/);
    } finally {
      f.close();
    }
  });
}

test('storage reports capacity and stale-selection failures without moving goods', () => {
  const f = fixture();
  try {
    const personal = f.storage.forStation('home');
    personal.add('iron', 5);
    f.cargo.add('stone', 300);
    f.press('KeyE');
    f.click('storage');
    f.click('storage-slot:0');
    f.click('storage-max');
    const beforeStorage = personal.serialize();
    const beforeCargo = f.cargo.serialize();
    f.click('transfer-selected');
    assert.match(f.surface.stationStorageMessage, /INSUFFICIENT SPACE/);
    assert.deepEqual(personal.serialize(), beforeStorage);
    assert.deepEqual(f.cargo.serialize(), beforeCargo);

    personal.slots[0] = { resource: 'copper_ore', quantity: 5 };
    f.surface.pendingStationAction = 'transfer-selected';
    f.step();
    assert.match(f.surface.stationStorageMessage, /STACK CHANGED/);
    assert.equal(personal.slots[0].quantity, 5);
    assert.deepEqual(f.cargo.serialize(), beforeCargo);
  } finally {
    f.close();
  }
});

test('gamepad storage navigation keeps focus distinct from selected stack', () => {
  const f = fixture();
  try {
    f.storage.forStation('home').add('iron', 3);
    f.cargo.add('copper_ore', 4);
    f.press('KeyE');
    f.click('storage');
    const stationItem = f.hud.buttons.find((button) => button.stationAction === 'storage-slot:0');
    const cargoItem = f.hud.buttons.find((button) => button.stationAction === 'cargo-slot:0');
    f.press(null, 0);
    assert.equal(stationItem.classList.contains('is-selected'), true);
    f.press(null, 13);
    assert.equal(cargoItem.classList.contains('is-pointed'), true);
    assert.equal(stationItem.classList.contains('is-selected'), true);
    assert.equal(cargoItem.classList.contains('is-selected'), false);
    f.press(null, 0);
    f.press(null, 13);
    f.press(null, 0);
    assert.match(f.hud.details.textContent, /FROM SHIP CARGO.*QUANTITY 2 \/ 4/);
    assert.equal(f.input.getAction('forward').held, false);
    f.press(null, 13);
    f.press(null, 13);
    f.press(null, 0);
    assert.equal(f.cargo.slots[0].quantity, 2);
    assert.equal(f.storage.forStation('home').slots[1].quantity, 2);
    f.press(null, 1);
    assert.equal(f.surface.stationView, 'trade');
  } finally {
    f.close();
  }
});

test('storage explains why metadata-bearing stacks cannot be transferred', () => {
  const f = fixture();
  try {
    f.cargo.slots[0] = { resource: 'iron', quantity: 2, metadata: { grade: 'A' } };
    f.press('KeyE');
    f.click('storage');
    assert.equal(f.hud.toStorage.disabled, true);
    assert.match(f.hud.description.textContent, /TRANSFER ALL UNAVAILABLE: UNSUPPORTED STACK METADATA/);
    f.click('cargo-slot:0');
    f.click('transfer-selected');
    assert.match(f.surface.stationStorageMessage, /UNSUPPORTED METADATA/);
    assert.deepEqual(f.cargo.slots[0], {
      resource: 'iron', quantity: 2, metadata: { grade: 'A' },
    });
    assert.equal(f.storage.forStation('home').slots.filter(Boolean).length, 0);
  } finally {
    f.close();
  }
});

test('menu isolates hotkeys and leaves existing personal jobs running', () => {
  const f = fixture();
  try {
    const personal = f.storage.forStation('home');
    personal.add('iron', 100);
    const job = new ProductionFacility({
      id: 'legacy',
      type: FACILITY_TYPES.REFINERY,
      inventory: personal,
    });
    assert.equal(job.start('industrial_refined_metal').success, true);
    f.press('KeyE');
    for (const key of ['KeyB', 'KeyN', 'KeyQ', 'KeyT', 'KeyR', 'KeyC', 'KeyV'])
      f.press(key);
    assert.equal(f.surface.stationView, 'trade');
    assert.equal(job.isRunning, true);
    f.input.handleKeyDown({ code: 'KeyW' });
    f.input.beginStep();
    assert.equal(f.input.getAction('forward').held, false);
    assert.equal(f.input.getAction('interact').pressed, false);
    f.input.endStep();
    f.input.handleKeyUp({ code: 'KeyW' });
    job.fixedUpdate(60);
    assert.equal(job.isRunning, false);
    assert.equal(
      personal.slots.filter((slot) => slot?.resource === 'refined_metal')
        .length,
      2,
    );
    f.press('Escape');
    assert.equal(f.surface.stationStorageOpen, false);
    assert.equal(f.input.activeContext, 'demo.planetary-walk');
  } finally {
    f.close();
  }
});

test('gamepad navigation highlights selections and back cannot crouch the player', () => {
  const f = fixture();
  try {
    f.press(null, 2);
    assert.equal(f.hud.buttons[0].classList.contains('is-pointed'), true);
    f.press(null, 13);
    assert.equal(f.hud.buttons[1].classList.contains('is-pointed'), true);
    f.axes[1] = 1;
    f.step();
    assert.equal(f.hud.buttons[2].classList.contains('is-pointed'), true);
    f.axes[1] = 0;
    f.step();
    f.press(null, 12);
    f.press(null, 0);
    assert.equal(f.surface.stationView, 'storage');
    f.press(null, 1);
    assert.equal(f.surface.stationView, 'trade');
    f.buttons[1].value = 1;
    f.step();
    assert.equal(f.surface.stationStorageOpen, false);
    assert.equal(f.input.activeContext, 'demo.station-menu');
    assert.equal(f.input.getAction('crouch').held, false);
    f.buttons[1].value = 0;
    f.step();
    assert.equal(f.input.activeContext, 'demo.planetary-walk');
    assert.equal(f.input.getAction('crouch').held, false);
  } finally {
    f.close();
  }
});

test('generated console proximity follows station rotation and docked identity', () => {
  const surface = Object.create(PlanetaryShipSurface.prototype);
  const interior = {
    floorY: 200,
    room: { position: [0, 200, 150], size: [50, 8, 50] },
  };
  const rotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    Math.PI / 2,
  );
  const station = {
    id: 'generated',
    systemId: 'system',
    bodyId: 'body',
    interior,
    group: { quaternion: rotation },
    getOffsetAt: () => new THREE.Vector3(10, 20, 30),
  };
  const body = new THREE.Vector3(100, 200, 300);
  const position = new THREE.Vector3(...stationConsolePosition(interior))
    .applyQuaternion(rotation)
    .add(body)
    .add(new THREE.Vector3(10, 20, 30));
  Object.assign(surface, {
    stationOnFoot: true,
    player: 1,
    controller: { target: 1, seat: null },
    input: { activeContext: 'demo.planetary-walk' },
    world: { getComponent: () => ({ position }) },
    demo: {
      starterStation: { id: 'starter' },
      stationDocking: { mode: 'docked', reservedStation: station },
      travel: {
        currentPresentation: { elapsed: 0 },
        navigation: { currentSystemId: 'system' },
      },
      getBodyPosition: () => body,
    },
  });
  assert.equal(surface.canUseStationStorage(), true);
  position.x += 4;
  assert.equal(surface.canUseStationStorage(), false);
  position.x -= 4;
  surface.stationStorageOpen = true;
  surface.stationStorageId = 'another-station';
  assert.equal(surface.canUseStationStorage(), false);
});
