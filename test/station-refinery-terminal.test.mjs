import assert from 'node:assert/strict';
import test from 'node:test';
import { InputManager } from '../src/engine/input/inputManager.js';
import {
  PLANETARY_WALK_BINDINGS,
  PlanetaryShipSurface,
} from '../src/demos/planetaryShipSurface.js';
import { StationStorageHud } from '../src/demos/stationStorageHud.js';
import { ProductionFacility } from '../src/game/economy/productionFacility.js';
import { FACILITY_TYPES } from '../src/game/resources/productionRecipes.js';
import { facilityRecipes } from '../src/demos/stationStorageHud.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import { StationStorage } from '../src/game/stations/stationStorage.js';

function fixture() {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = new EventTarget();
  const element = () => ({
    style: {},
    children: [],
    append(...children) {
      this.children.push(...children);
    },
    setAttribute() {},
    remove() {},
  });
  globalThis.document = {
    body: element(),
    createElement: element,
    pointerLockElement: null,
  };
  const buttons = Array.from({ length: 16 }, () => ({ value: 0 }));
  const input = new InputManager(new EventTarget(), {
    gamepad: {
      getGamepads: () => [
        {
          index: 0,
          connected: true,
          mapping: 'standard',
          axes: [0, 0, 0, 0],
          buttons,
        },
      ],
    },
  });
  input.registerContext('walk', PLANETARY_WALK_BINDINGS);
  input.activateContext('walk');
  const stationStorage = new StationStorage();
  const inventory = stationStorage.forStation('starter');
  const facility = new ProductionFacility({
    id: 'starter:refinery',
    type: FACILITY_TYPES.REFINERY,
    inventory,
  });
  const assembler = new ProductionFacility({
    id: 'starter:component-factory',
    type: FACILITY_TYPES.COMPONENT_FACTORY,
    inventory,
  });
  const shipCargo = new SuitInventory();
  const surface = Object.create(PlanetaryShipSurface.prototype);
  Object.assign(surface, {
    demo: {
      starterStation: { id: 'starter' },
      stationStorage,
      shipCargo,
      productionFacility: facility,
      productionFacilities: [facility, assembler],
    },
    stationStorageOpen: false,
    stationStorageMessage: '',
    stationFacilityIndex: 0,
    stationRecipeIndex: 0,
    canUseStationStorage: () => true,
  });
  const hud = new StationStorageHud();
  function step() {
    input.beginStep();
    surface.updateStationStorage(input);
    input.endStep();
  }
  function press(key, button) {
    if (key) input.handleKeyDown({ code: key });
    if (button != null) buttons[button].value = 1;
    step();
    if (key) input.handleKeyUp({ code: key });
    if (button != null) buttons[button].value = 0;
    step();
  }
  function render() {
    hud.update(
      surface.stationStorageOpen,
      inventory,
      shipCargo,
      surface.stationStorageMessage,
      surface.demo.productionFacilities[surface.stationFacilityIndex],
      facilityRecipes(
        surface.demo.productionFacilities[surface.stationFacilityIndex],
      )[surface.stationRecipeIndex],
    );
  }
  return {
    surface,
    inventory,
    shipCargo,
    facility,
    assembler,
    hud,
    press,
    render,
    close() {
      hud.dispose();
      input.dispose();
      globalThis.window = previousWindow;
      globalThis.document = previousDocument;
    },
  };
}

for (const device of [
  {
    name: 'keyboard',
    open: ['KeyE'],
    start: ['KeyR'],
    cancel: ['KeyC'],
    toStation: ['KeyB'],
    toShip: ['KeyN'],
    close: ['KeyI'],
    nextFacility: ['KeyQ'],
    nextRecipe: ['KeyT'],
  },
  {
    name: 'gamepad',
    open: [null, 2],
    start: [null, 12],
    cancel: [null, 13],
    toStation: [null, 4],
    toShip: [null, 5],
    close: [null, 3],
    nextFacility: [null, 14],
    nextRecipe: [null, 15],
  },
]) {
  test(`${device.name} terminal controls operate independently`, () => {
    const f = fixture();
    try {
      f.press(...device.open);
      assert.equal(f.surface.stationStorageOpen, true);
      f.render();
      assert.match(f.hud.refinery.textContent, /REFINED METAL BATCH/);
      assert.match(f.hud.refinery.textContent, /STATE: IDLE\s+REMAINING: --/);
      f.press(...device.start);
      assert.match(
        f.surface.stationStorageMessage,
        /MISSING INPUT: IRON ORE 0 \/ 100/,
      );
      f.shipCargo.add('iron', 100);
      f.press(...device.toStation);
      assert.equal(f.shipCargo.slots.filter(Boolean).length, 0);
      f.press(...device.start);
      assert.equal(f.facility.isRunning, true);
      assert.equal(f.surface.stationStorageOpen, true);
      f.facility.update(12.5);
      f.render();
      assert.match(
        f.hud.refinery.textContent,
        /STATE: RUNNING\s+REMAINING: 48s/,
      );
      f.press(...device.cancel);
      assert.equal(f.facility.isRunning, false);
      assert.equal(f.inventory.slots.filter(Boolean).length, 4);
      f.press(...device.toShip);
      assert.equal(f.inventory.slots.filter(Boolean).length, 0);
      assert.equal(f.shipCargo.slots.filter(Boolean).length, 4);
      f.press(...device.close);
      assert.equal(f.surface.stationStorageOpen, false);
    } finally {
      f.close();
    }
  });

  test(`${device.name} selects recipes and facilities without starting production`, () => {
    const f = fixture();
    try {
      f.press(...device.open);
      f.inventory.add('copper_ore', 100);
      f.press(...device.nextRecipe);
      f.render();
      assert.match(f.hud.refinery.textContent, /REFINED COPPER BATCH/);
      assert.match(
        f.hud.refinery.textContent,
        /100 COPPER ORE -> 50 REFINED COPPER/,
      );
      assert.equal(f.facility.isRunning, false);
      f.press(...device.start);
      f.press(...device.nextRecipe);
      f.render();
      assert.match(
        f.hud.refinery.textContent,
        /ACTIVE JOB: REFINED COPPER BATCH/,
      );
      assert.match(
        f.hud.refinery.textContent,
        /100 COPPER ORE -> 50 REFINED COPPER/,
      );
      f.press(...device.nextFacility);
      f.render();
      assert.match(
        f.hud.refinery.textContent,
        /COMPONENT FACTORY: ELECTRONICS BATCH/,
      );
      assert.match(
        f.hud.refinery.textContent,
        /20 REFINED METAL, 20 REFINED COPPER -> 5 ELECTRONICS/,
      );
      f.press(...device.start);
      assert.match(
        f.surface.stationStorageMessage,
        /MISSING INPUT: REFINED METAL/,
      );
      assert.equal(f.assembler.isRunning, false);
      f.inventory.add('refined_metal', 20);
      f.inventory.add('refined_copper', 20);
      f.press(...device.start);
      assert.equal(f.assembler.isRunning, true);
      f.press(...device.cancel);
      assert.equal(f.assembler.isRunning, false);
      assert.equal(f.facility.isRunning, true);
      f.press(...device.nextRecipe);
      f.render();
      assert.match(f.hud.refinery.textContent, /HULL COMPONENT BATCH/);
      f.press(...device.nextFacility);
      f.press(...device.cancel);
      assert.equal(f.facility.isRunning, false);
    } finally {
      f.close();
    }
  });
}

test('terminal shows a blocked job and updates when inputs return', () => {
  const f = fixture();
  try {
    f.press('KeyE');
    f.inventory.add('iron', 100);
    f.press('KeyR');
    f.inventory.transferAllTo(f.shipCargo);
    f.facility.update(60);
    f.render();
    assert.match(f.hud.refinery.textContent, /STATE: BLOCKED\s+REMAINING: 0s/);
    assert.equal(f.hud.status.textContent, 'REFINERY BATCH STARTED');
    assert.match(
      f.hud.refinery.textContent,
      /MISSING INPUT: IRON ORE 0 \/ 100/,
    );
    f.shipCargo.transferAllTo(f.inventory);
    f.facility.update(0);
    f.render();
    assert.match(f.hud.refinery.textContent, /STATE: IDLE/);
    assert.equal(f.hud.status.textContent, '');
    assert.equal(
      f.inventory.slots.filter((slot) => slot?.resource === 'refined_metal')
        .length,
      2,
    );
  } finally {
    f.close();
  }
});

test('terminal reports output space failures on start and for blocked jobs', () => {
  const f = fixture();
  try {
    f.press('KeyE');
    f.facility.start = () => ({
      success: false,
      reason: 'insufficient-output-space',
    });
    f.press('KeyR');
    assert.match(f.surface.stationStorageMessage, /OUTPUT STORAGE FULL/);
    f.facility.recipeId = 'industrial_refined_metal';
    f.facility.remainingSeconds = 0;
    f.facility.checkRecipe = () => ({
      success: false,
      reason: 'insufficient-output-space',
    });
    f.render();
    assert.match(f.hud.refinery.textContent, /STATE: BLOCKED/);
    assert.match(f.hud.refinery.textContent, /OUTPUT STORAGE FULL/);
  } finally {
    f.close();
  }
});
