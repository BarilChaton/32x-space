import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { World } from '../src/engine/ecs/world.js';
import { Engine } from '../src/engine/core/engine.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import { EnvironmentManager } from '../src/engine/environments/environmentManager.js';
import { TransitionManager } from '../src/engine/environments/transitionManager.js';
import {
  PersistentEntityComponent,
  TransformComponent,
} from '../src/engine/ecs/components.js';
import { SpaceshipStateComponent } from '../src/engine/controllers/flightSystem.js';
import { ProductionFacility } from '../src/game/economy/productionFacility.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { StationStorage } from '../src/game/stations/stationStorage.js';
import { FACILITY_TYPES } from '../src/game/resources/productionRecipes.js';
import { SuitInventory } from '../src/game/resources/suitInventory.js';
import {
  buildExpandedPopulationFleet,
} from '../src/game/economy/expandedTraderPopulation.js';

import {
  StationPortReservations,
  generateExteriorBays,
} from '../src/game/stations/stationLayout.js';

function count(inventory, goodId) {
  return inventory.slots.reduce(
    (total, slot) =>
      total + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );
}

function createRefinery() {
  return new ProductionFacility({
    id: 'test-refinery',
    type: FACILITY_TYPES.REFINERY,
  });
}

test('a refinery produces a batch only after its timer completes', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 100);

  assert.equal(
    facility.start('industrial_refined_metal').success,
    true,
  );

  const halfway = facility.update(30);

  assert.equal(halfway.status, 'running');
  assert.equal(halfway.remainingSeconds, 30);
  assert.equal(count(facility.storage, 'iron'), 100);
  assert.equal(count(facility.storage, 'refined_metal'), 0);

  const completed = facility.update(30);

  assert.equal(completed.status, 'completed');
  assert.equal(count(facility.storage, 'iron'), 0);
  assert.equal(count(facility.storage, 'refined_metal'), 50);
  assert.equal(facility.isRunning, false);
});

test('a refinery cannot start without the required inputs', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 20);

  const before = facility.storage.serialize();

  const result = facility.start('industrial_refined_metal');

  assert.equal(result.success, false);
  assert.equal(result.reason, 'missing-input');
  assert.deepEqual(facility.storage.serialize(), before);
  assert.equal(facility.isRunning, false);
});

test('a facility cannot run a recipe for a different facility', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 2);

  const result = facility.start('personal_refined_metal');

  assert.equal(result.success, false);
  assert.equal(result.reason, 'wrong-facility');
});

test('a job waits if its inputs are removed before completion', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 100);

  assert.equal(
    facility.start('industrial_refined_metal').success,
    true,
  );

  // Simulate cargo being removed while the job is running.
  facility.storage.slots = facility.storage.slots.map(() => null);

  const blocked = facility.update(60);

  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.reason, 'missing-input');
  assert.equal(facility.isRunning, true);
  assert.equal(count(facility.storage, 'refined_metal'), 0);

  // A delivery lets the waiting job complete.
  facility.storage.add('iron', 100);

  const completed = facility.update(0);

  assert.equal(completed.status, 'completed');
  assert.equal(count(facility.storage, 'refined_metal'), 50);
});

test('a job survives serialization and resumes with its remaining time', () => {
  const original = createRefinery();

  original.storage.add('iron', 100);
  original.start('industrial_refined_metal');
  original.update(20);

  const saved = original.serialize();
  const restored = ProductionFacility.fromSave(saved);

  assert.equal(restored.remainingSeconds, 40);
  assert.equal(count(restored.storage, 'iron'), 100);

  const completed = restored.update(40);

  assert.equal(completed.status, 'completed');
  assert.equal(count(restored.storage, 'refined_metal'), 50);
});

test('a cancelled job does not consume its inputs', () => {
  const facility = createRefinery();

  facility.storage.add('iron', 100);
  facility.start('industrial_refined_metal');
  facility.update(20);

  assert.equal(facility.cancel(), true);
  assert.equal(facility.isRunning, false);
  assert.equal(count(facility.storage, 'iron'), 100);
  assert.equal(count(facility.storage, 'refined_metal'), 0);
});

test('shared station facilities refine copper and assemble electronics', () => {
  const demo = explorationFixture();
  try {
    const [refinery, factory] = demo.productionFacilities;
    const inventory = refinery.storage;
    assert.strictEqual(factory.storage, inventory);
    inventory.add('iron', 100);
    inventory.add('copper_ore', 100);
    assert.equal(refinery.start('industrial_refined_metal').success, true);
    demo.engine.world.fixedUpdate(60);
    assert.equal(refinery.start('industrial_refined_copper').success, true);
    demo.engine.world.fixedUpdate(60);
    assert.equal(factory.start('industrial_electronics').success, true);
    demo.engine.world.fixedUpdate(45);
    assert.equal(count(inventory, 'iron'), 0);
    assert.equal(count(inventory, 'copper_ore'), 0);
    assert.equal(count(inventory, 'refined_metal'), 30);
    assert.equal(count(inventory, 'refined_copper'), 30);
    assert.equal(count(inventory, 'electronics'), 5);
    demo.engine.world.fixedUpdate(120);
    assert.equal(count(inventory, 'electronics'), 5);
  } finally {
    demo.engine.world.dispose();
  }
});

test('component production is atomic when inputs or output space are missing', () => {
  const inventory = new SuitInventory({ slots: 3 });
  const factory = new ProductionFacility({
    id: 'factory',
    type: FACILITY_TYPES.COMPONENT_FACTORY,
    inventory,
  });
  inventory.add('refined_metal', 21);
  let before = inventory.serialize();
  assert.equal(factory.start('industrial_electronics').reason, 'missing-input');
  assert.deepEqual(inventory.serialize(), before);
  inventory.add('refined_copper', 21);
  inventory.add('stone', 25);
  before = inventory.serialize();
  assert.equal(factory.start('industrial_electronics').reason, 'insufficient-output-space');
  assert.deepEqual(inventory.serialize(), before);
  inventory.slots[2] = null;
  assert.equal(factory.start('industrial_electronics').success, true);
  inventory.add('stone', 25);
  before = inventory.serialize();
  assert.equal(factory.update(45).reason, 'insufficient-output-space');
  assert.deepEqual(inventory.serialize(), before);
  assert.equal(factory.cancel(), true);
  assert.deepEqual(inventory.serialize(), before);
  assert.equal(count(inventory, 'electronics'), 0);
  inventory.slots[2] = null;
  assert.equal(factory.start('industrial_electronics').success, true);
  inventory.add('stone', 25);
  assert.equal(factory.update(45).status, 'blocked');
  inventory.slots[2] = null;
  assert.equal(factory.update(0).status, 'completed');
  assert.equal(count(inventory, 'refined_metal'), 1);
  assert.equal(count(inventory, 'refined_copper'), 1);
  assert.equal(count(inventory, 'electronics'), 5);
});

test('a station refinery uses station storage and advances on fixed simulation time', () => {
  const stationStorage = new StationStorage();
  const inventory = stationStorage.forStation('starter-station:test');
  const facility = new ProductionFacility({
    id: 'starter-station:test:refinery',
    type: FACILITY_TYPES.REFINERY,
    inventory,
  });
  inventory.add('iron', 100);
  stationStorage.restore(stationStorage.serialize());
  const restoredInventory = stationStorage.forStation('starter-station:test');
  facility.setInventory(restoredInventory);

  const world = new World();
  world.addSystem(facility);

  assert.equal(facility.start('industrial_refined_metal').success, true);

  world.fixedUpdate(59);
  assert.strictEqual(facility.storage, restoredInventory);
  assert.equal(count(restoredInventory, 'iron'), 100);
  assert.equal(count(restoredInventory, 'refined_metal'), 0);

  world.fixedUpdate(1);
  assert.equal(count(restoredInventory, 'iron'), 0);
  assert.equal(count(restoredInventory, 'refined_metal'), 50);
  assert.equal(facility.isRunning, false);
  world.dispose();
});

test('a station refinery with missing inputs leaves station storage unchanged', () => {
  const stationStorage = new StationStorage();
  const inventory = stationStorage.forStation('starter-station:test');
  const facility = new ProductionFacility({
    id: 'starter-station:test:refinery',
    type: FACILITY_TYPES.REFINERY,
    inventory,
  });

  const before = inventory.serialize();
  const result = facility.start('industrial_refined_metal');

  assert.equal(result.success, false);
  assert.equal(result.reason, 'missing-input');
  assert.deepEqual(inventory.serialize(), before);
  assert.equal(facility.isRunning, false);
});

function explorationFixture(options = {}) {
  const world = new World();
  const ship = world.createEntity('ship');
  const player = world.createEntity('player');
  for (const [entity, id] of [
    [ship, 'ship'],
    [player, 'player'],
  ]) {
    world.addComponent(entity, new PersistentEntityComponent(id));
    world.addComponent(
      entity,
      new TransformComponent({
        position: new THREE.Vector3(0, 10, 0),
      }),
    );
  }
  world.addComponent(
    ship,
    new SpaceshipStateComponent({ state: SpaceshipStateComponent.LANDED }),
  );
  const demo = new PlanetaryExplorationEnvironment({ world }, {}, options);
  demo.starterStation = {
    id: 'starter-station:test',
    portReservations: new StationPortReservations(
      generateExteriorBays({
        seed: 'test',
        stationId: 'starter-station:test',
      }),
    ),
  };
  demo.travel = {
    jump: { pending: false },
    flight: {
      entity: ship,
      player,
      camera: { mode: 'cockpit' },
      shipDesign: {},
    },
    navigation: { currentSystemId: 'system' },
    universe: {
      manifest: {},
      settledSystemIds: ['system'],
      query: {
        findByIdentifier: () => ({ seed: 'system-seed' }),
        calculateInterstellarDistance: (from, to) => from === to ? 0 : 5,
      },
      stations: [
        { id: demo.starterStation.id, systemId: 'system' },
        { id: 'route-source', systemId: 'system' },
        { id: 'route-destination', systemId: 'system' },
      ],
    },
    saveGameState: (state) => ({
      ...state,
      travel: { solarTimeSeconds: 0 },
      navigation: { currentSystemId: demo.travel.navigation.currentSystemId },
    }),
    restoreGameState: async () => true,
  };
  demo.initializeStarterStationProduction();
  demo.traffic = { serialize: () => ({}), restore() { } };
  demo.playerMultiTool = { stats: {} };
  demo.shipFrame = { parent: null };
  demo.planetEntity = 1;
  demo.landing = { anchor: { bodyId: 'planet' } };
  demo.surface = {
    pending: false,
    onFoot: false,
    character: { pitch: 0, crouched: false },
  };
  demo.getDynamicsBody = () => ({
    id: 'planet',
    position: new THREE.Vector3(),
    rotation: new THREE.Quaternion(),
  });
  return demo;
}

test('generated automation restores alongside traders and legacy personal jobs', () => {
  const source = explorationFixture();
  const target = explorationFixture();
  const legacy = explorationFixture();
  try {
    for (const demo of [source, target, legacy]) {
      demo.engine.world.removeSystem(demo.productionSystem);
      demo.travel.universe.stations.find((station) => station.id === 'route-source').role = 'refinery';
      demo.travel.universe.stations.find((station) => station.id === 'route-destination').role = 'industrial';
      demo.initializeStarterStationProduction();
    }

    const personal = source.stationStorage.forStation('route-source');
    personal.add('copper_ore', 100);
    const manual = source.facilitiesForStation('route-source')[0];
    assert.equal(manual.start('industrial_refined_copper').success, true);
    const automatic = source.marketProductionForStation('route-source');
    automatic.inventory.slots = automatic.inventory.slots.map(() => null);
    automatic.inventory.add('iron', 100);
    source.shipCargo.add('iron', 7);
    source.engine.world.fixedUpdate(10);
    assert.equal(manual.remainingSeconds, 50);
    assert.equal(automatic.workers[0].facility.remainingSeconds, 50);
    const saved = structuredClone(source.captureSaveState().gameState);
    target.restoreStationState(saved);
    assert.deepEqual(target.stationTradeRoute.serialize(), saved.stationTradeRoute);
    assert.deepEqual(target.stationMarket.serialize(), saved.stationMarket);
    assert.deepEqual(target.generatedMarketProduction.serialize(), saved.generatedMarketProduction);
    assert.equal(target.facilitiesForStation('route-source')[0].remainingSeconds, 50);

    const damaged = structuredClone(saved);
    damaged.stationMarket.stations = damaged.stationMarket.stations.filter(
      (entry) => entry.stationId !== 'route-source',
    );
    assert.throws(() => target.restoreStationState(damaged), /saved station markets/);
    assert.deepEqual(target.stationMarket.serialize(), saved.stationMarket);
    assert.deepEqual(target.stationTradeRoute.serialize(), saved.stationTradeRoute);

    const oldSave = structuredClone(saved);
    delete oldSave.generatedMarketProduction;
    legacy.restoreStationState(oldSave);
    assert.deepEqual(legacy.stationMarket.serialize(), saved.stationMarket);
    assert.equal(legacy.facilitiesForStation('route-source')[0].remainingSeconds, 50);
    assert.equal(legacy.marketProductionForStation('route-source').workers[0].facility.isRunning, false);

    source.travel.navigation.currentSystemId = 'away';
    target.travel.navigation.currentSystemId = 'away';
    source.engine.world.fixedUpdate(50);
    target.engine.world.fixedUpdate(50);
    assert.deepEqual(target.stationMarket.serialize(), source.stationMarket.serialize());
    assert.deepEqual(target.stationTradeRoute.serialize(), source.stationTradeRoute.serialize());
    assert.deepEqual(target.stationStorage.serialize(), source.stationStorage.serialize());
    assert.equal(count(personal, 'refined_copper'), 50);
    assert.equal(count(automatic.inventory, 'iron'), 0);
    assert.ok(count(automatic.inventory, 'refined_metal') > 0);
    assert.equal(count(source.shipCargo, 'iron'), 7);
  } finally {
    source.engine.world.dispose();
    target.engine.world.dispose();
    legacy.engine.world.dispose();
  }
});

test('generated station markets and concurrent jobs remain isolated across save and load', () => {
  const source = explorationFixture();
  const target = explorationFixture();
  try {
    const starter = source.stationStorage.forStation(source.starterStation.id);
    starter.add('iron', 9);
    const a = source.stationStorage.forStation('station-a');
    const b = source.stationStorage.forStation('station-b');
    a.add('iron', 100);
    b.add('copper_ore', 100);
    const [refineryA] = source.facilitiesForStation('station-a');
    const [refineryB] = source.facilitiesForStation('station-b');
    assert.equal(refineryA.start('industrial_refined_metal').success, true);
    assert.equal(refineryB.start('industrial_refined_copper').success, true);
    assert.equal(source.stationMarket.trade('station-a', source.shipCargo, 'iron', 1, 'buy').success, true);
    source.engine.world.fixedUpdate(20);
    const state = JSON.parse(JSON.stringify(source.captureSaveState().gameState));
    target.restoreStationState(state);
    assert.deepEqual(target.stationMarket.serialize(), state.stationMarket);
    assert.deepEqual(target.stationStorage.serialize(), state.stationStorage);
    assert.equal(target.facilitiesForStation('station-a')[0].remainingSeconds, 40);
    assert.equal(target.facilitiesForStation('station-b')[0].remainingSeconds, 40);
    assert.strictEqual(target.facilitiesForStation('station-a')[0].storage, target.stationStorage.forStation('station-a'));
    target.engine.world.fixedUpdate(40);
    assert.equal(count(target.stationStorage.forStation('station-a'), 'refined_metal'), 50);
    assert.equal(count(target.stationStorage.forStation('station-b'), 'refined_copper'), 50);
    assert.equal(count(target.stationStorage.forStation(target.starterStation.id), 'iron'), 9);
    assert.equal(count(target.stationStorage.forStation(target.starterStation.id), 'refined_metal'), 0);
    assert.equal(target.stationMarket.quote('station-a', 'iron').stock, 99);
    assert.equal(target.stationMarket.quote('station-b', 'iron').stock, 100);
  } finally {
    source.engine.world.dispose();
    target.engine.world.dispose();
  }
});

test('legacy saves clear generated jobs and malformed jobs do not replace existing state', () => {
  const demo = explorationFixture();
  try {
    const inventory = demo.stationStorage.forStation('station-a');
    inventory.add('iron', 100);
    const [facility] = demo.facilitiesForStation('station-a');
    facility.start('industrial_refined_metal');
    const state = demo.captureSaveState().gameState;
    state.generatedStationFacilities.stations[0].facilities[0].job.remainingSeconds = -1;
    assert.throws(() => demo.restoreStationState(state), TypeError);
    assert.strictEqual(demo.stationStorage.forStation('station-a'), inventory);
    assert.equal(facility.isRunning, true);
    delete state.generatedStationFacilities;
    demo.restoreStationState(state);
    assert.equal(demo.facilitiesForStation('station-a')[0].isRunning, false);
    assert.equal(count(demo.stationStorage.forStation('station-a'), 'iron'), 100);
  } finally {
    demo.engine.world.dispose();
  }
});

test('starter refinery keeps its original storage through system transitions', async () => {
  const demo = explorationFixture();
  const world = demo.engine.world;
  const resources = new ResourceManager();
  const environments = new EnvironmentManager({
    world,
    resourceManager: resources,
  });
  const transitions = new TransitionManager(environments);
  const entities = [demo.travel.flight.entity, demo.travel.flight.player];
  const inventory = demo.stationStorage.forStation(demo.starterStation.id);
  const otherInventory = demo.stationStorage.forStation('other-station');
  let owned = false;
  let localTicks = 0;
  environments.register('home', {
    prepare(scope) {
      if (!owned) {
        for (const entity of entities) {
          scope.ownEntity(entity, { persistent: true });
        }
        owned = true;
      }
      scope.addSystem({ fixedUpdate: () => localTicks++ });
    },
  });
  environments.register('away');
  try {
    await environments.prepare('home');
    await environments.activate('home');
    inventory.add('iron', 200);
    otherInventory.add('iron', 100);
    otherInventory.add('refined_metal', 7);
    assert.equal(
      demo.productionFacility.start('industrial_refined_metal').success,
      true,
    );

    world.fixedUpdate(10);
    world.update(50);
    assert.equal(demo.productionFacility.remainingSeconds, 50);
    assert.equal(demo.marketConsumption.serialize().elapsedSeconds.electronics, 10);
    assert.equal(demo.marketTrader.elapsedSeconds, 10);

    await transitions.transition({
      source: 'home',
      destination: 'away',
      entities,
    });
    environments.unload('home');
    demo.travel.navigation.currentSystemId = 'away';
    const ticksAtDeparture = localTicks;
    world.fixedUpdate(20);
    world.update(100);
    assert.equal(localTicks, ticksAtDeparture);
    assert.equal(demo.productionFacility.remainingSeconds, 30);
    assert.equal(demo.marketConsumption.serialize().elapsedSeconds.electronics, 30);
    assert.equal(demo.marketTrader.elapsedSeconds, 30);
    assert.strictEqual(demo.productionFacility.storage, inventory);
    assert.equal(count(inventory, 'iron'), 200);
    assert.equal(count(inventory, 'refined_metal'), 0);

    const savedAway = JSON.parse(
      JSON.stringify(demo.captureSaveState().gameState),
    );
    const restoredDemo = explorationFixture();
    try {
      await restoreStationThroughExploration(restoredDemo, savedAway);
      const restored = restoredDemo.stationStorage.forStation(
        demo.starterStation.id,
      );
      restoredDemo.engine.world.update(120);
      assert.equal(restoredDemo.productionFacility.remainingSeconds, 30);
      restoredDemo.engine.world.fixedUpdate(30);
      restoredDemo.engine.world.fixedUpdate(60);
      assert.equal(count(restored, 'iron'), 100);
      assert.equal(count(restored, 'refined_metal'), 50);
      assert.equal(
        count(restoredDemo.stationStorage.forStation('other-station'), 'iron'),
        100,
      );
    } finally {
      restoredDemo.engine.world.dispose();
    }

    await transitions.transition({
      source: 'away',
      destination: 'home',
      entities,
    });
    environments.unload('away');
    demo.travel.navigation.currentSystemId = 'system';
    world.fixedUpdate(30);
    world.fixedUpdate(60);
    world.update(60);
    assert.equal(demo.productionFacility.isRunning, false);
    assert.equal(count(inventory, 'iron'), 100);
    assert.equal(count(inventory, 'refined_metal'), 50);
    assert.equal(count(otherInventory, 'iron'), 100);
    assert.equal(count(otherInventory, 'refined_metal'), 7);
  } finally {
    environments.dispose();
    world.dispose();
    resources.dispose();
  }
});

test('market consumption continues while away and restores its timers and inventory', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    const id = source.starterStation.id;
    const marketInventory = source.stationMarket.forStation(id).inventory;
    marketInventory.slots = marketInventory.slots.map((slot) =>
      slot && ['electronics', 'hull_components'].includes(slot.resource) ? slot : null,
    );
    const personal = source.stationStorage.forStation(id);
    personal.add('electronics', 5);
    source.shipCargo.add('hull_components', 5);
    const otherMarket = source.stationMarket.forStation('other-station');
    const playerCredits = source.stationMarket.playerCredits;
    const stationCredits = source.stationMarket.forStation(id).credits;

    for (let i = 0; i < 125; i += 1) source.engine.world.fixedUpdate(1);
    source.travel.navigation.currentSystemId = 'away';
    source.engine.world.update(1000);
    source.engine.world.fixedUpdate(200);
    assert.equal(count(marketInventory, 'electronics'), 9);
    assert.equal(count(marketInventory, 'hull_components'), 10);
    assert.equal(count(personal, 'electronics'), 5);
    assert.equal(count(source.shipCargo, 'hull_components'), 5);
    assert.equal(count(otherMarket.inventory, 'electronics'), 10);
    assert.equal(source.stationMarket.playerCredits, playerCredits);
    assert.equal(source.stationMarket.forStation(id).credits, stationCredits);

    const state = JSON.parse(JSON.stringify(source.captureSaveState().gameState));
    await restoreStationThroughExploration(destination, state);
    const restored = destination.stationMarket.forStation(id).inventory;
    destination.engine.world.update(10000);
    destination.engine.world.fixedUpdate(274);
    assert.equal(count(restored, 'electronics'), 9);
    assert.equal(count(restored, 'hull_components'), 10);
    destination.engine.world.fixedUpdate(1);
    assert.equal(count(restored, 'electronics'), 8);
    assert.equal(count(restored, 'hull_components'), 9);
    assert.equal(count(destination.stationStorage.forStation(id), 'electronics'), 5);
    assert.equal(count(destination.shipCargo, 'hull_components'), 5);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('starter market trader runs while away and restores with no offline or render-time progress', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    const id = source.starterStation.id;
    const personal = source.stationStorage.forStation(id);
    personal.add('iron', 5);
    source.shipCargo.add('iron', 3);
    source.travel.navigation.currentSystemId = 'away';
    source.engine.world.fixedUpdate(125);
    assert.equal(count(source.marketTrader.account.inventory, 'refined_metal'), 1);
    assert.equal(source.marketTrader.elapsedSeconds, 5);
    assert.equal(source.stationMarket.playerCredits, 1000);
    const state = JSON.parse(JSON.stringify(source.captureSaveState().gameState));
    await restoreStationThroughExploration(destination, state);
    assert.deepEqual(destination.marketTrader.serialize(), source.marketTrader.serialize());
    destination.engine.world.update(10000);
    assert.deepEqual(destination.marketTrader.serialize(), source.marketTrader.serialize());
    for (let i = 0; i < 114; i += 1) destination.engine.world.fixedUpdate(1);
    assert.equal(count(destination.marketTrader.account.inventory, 'refined_metal'), 1);
    destination.engine.world.fixedUpdate(1);
    assert.equal(count(destination.marketTrader.account.inventory, 'refined_metal'), 0);
    assert.equal(count(destination.stationStorage.forStation(id), 'iron'), 5);
    assert.equal(count(destination.shipCargo, 'iron'), 3);
    assert.equal(destination.stationMarket.playerCredits, 1000);

    delete state.marketTrader;
    await restoreStationThroughExploration(destination, state);
    assert.equal(destination.marketTrader.elapsedSeconds, 0);
    assert.equal(destination.marketTrader.account.credits, 250);
    assert.equal(count(destination.marketTrader.account.inventory, 'refined_metal'), 0);
    const market = destination.stationMarket;
    const trader = destination.marketTrader;
    state.marketTrader = { ...trader.serialize(), credits: -1 };
    assert.throws(() => destination.restoreStationState(state), TypeError);
    assert.strictEqual(destination.stationMarket, market);
    assert.strictEqual(destination.marketTrader, trader);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('route survives environment unloading and save/load during travel without render or offline progress', async () => {
  const options = { routeTravelSeconds: 20, routeTradeIntervalSeconds: 10 };
  const source = explorationFixture(options);
  const destination = explorationFixture();
  const world = source.engine.world;
  const resources = new ResourceManager();
  const environments = new EnvironmentManager({
    world,
    resourceManager: resources,
  });
  const transitions = new TransitionManager(environments);
  const entities = [source.travel.flight.entity, source.travel.flight.player];
  environments.register('home', {
    prepare(scope) {
      for (const entity of entities) {
        scope.ownEntity(entity, { persistent: true });
      }
    },
  });
  environments.register('away');
  try {
    await environments.prepare('home');
    await environments.activate('home');
    // Make refined metal profitable to carry from source to destination.
    const sourceInventory = source.stationMarket.forStation('route-source').inventory;
    const destinationInventory =
      source.stationMarket.forStation('route-destination').inventory;

    sourceInventory.add('refined_metal', 50);
    destinationInventory.slots = destinationInventory.slots.map((slot) =>
      slot?.resource === 'refined_metal' ? null : slot,
    );
    // Keep the second trader from buying while this test follows the first.
    source.secondStationTradeRoute.account.credits = 0;
    world.fixedUpdate(30);
    world.fixedUpdate(source.stationTradeRoute.serviceRemaining);
    world.fixedUpdate(30);
    assert.equal(source.stationTradeRoute.phase, 'outbound');
    await transitions.transition({
      source: 'home',
      destination: 'away',
      entities,
    });
    environments.unload('home');
    source.travel.navigation.currentSystemId = 'away';
    world.fixedUpdate(7);
    const state = JSON.parse(JSON.stringify(source.captureSaveState().gameState));
    assert.equal(state.stationTradeRoute.elapsedSeconds, 7);
    await restoreStationThroughExploration(destination, state);
    assert.deepEqual(
      destination.stationTradeRoute.serialize(),
      state.stationTradeRoute,
    );
    assert.deepEqual(destination.stationMarket.serialize(), state.stationMarket);
    destination.engine.world.update(10000);
    assert.deepEqual(
      destination.stationTradeRoute.serialize(),
      state.stationTradeRoute,
    );
    world.fixedUpdate(13);
    destination.engine.world.fixedUpdate(13);
    assert.equal(source.stationTradeRoute.phase, 'selling');
    world.fixedUpdate(30);
    destination.engine.world.fixedUpdate(30);
    const serviceRemaining = source.stationTradeRoute.serviceRemaining;
    world.fixedUpdate(serviceRemaining);
    destination.engine.world.fixedUpdate(serviceRemaining);
    assert.equal(source.stationTradeRoute.dockingPhase, 'docked');
    assert.equal(source.stationTradeRoute.phase, 'buying');
    assert.equal(
      source.stationTradeRoute.route.sourceStationId,
      'route-destination',
    );
    // Other population traders can also change the station stock.
    assert.equal(source.stationTradeRoute.lastTradeResult.success, true);
    assert.equal(source.stationTradeRoute.lastTradeResult.direction, 'sell');
    assert.equal(source.stationTradeRoute.lastTradeResult.goodId, 'refined_metal');
    assert.equal(source.stationTradeRoute.lastTradeResult.quantity, 1);
    assert.deepEqual(
      destination.stationTradeRoute.serialize(),
      source.stationTradeRoute.serialize(),
    );
    assert.deepEqual(
      destination.stationMarket.serialize(),
      source.stationMarket.serialize(),
    );
    assert.equal(
      source.stationMarket.quote(source.starterStation.id, 'refined_metal').stock,
      destination.stationMarket.quote(destination.starterStation.id, 'refined_metal').stock,
    );

    const market = destination.stationMarket;
    const trader = destination.stationTradeRoute;
    state.stationTradeRoute.credits = -1;
    assert.throws(() => destination.restoreStationState(state), TypeError);
    assert.strictEqual(destination.stationMarket, market);
    assert.strictEqual(destination.stationTradeRoute, trader);
    state.stationTradeRoute = trader.serialize();
    const savedMarket = state.stationMarket;
    state.stationMarket = {
      ...savedMarket,
      stations: savedMarket.stations.filter(
        (entry) => entry.stationId !== 'route-source',
      ),
    };
    assert.throws(() => destination.restoreStationState(state), TypeError);
    assert.strictEqual(destination.stationMarket, market);
    assert.strictEqual(destination.stationTradeRoute, trader);
    delete state.stationMarket;
    assert.throws(() => destination.restoreStationState(state), TypeError);

    state.stationMarket = savedMarket;
    delete state.stationTradeRoute;
    destination.restoreStationState(state);
    assert.equal(destination.stationTradeRoute.phase, 'buying');
    assert.equal(destination.stationTradeRoute.elapsedSeconds, 0);
    assert.equal(destination.stationTradeRoute.account.credits, 250);
    assert.equal(
      count(destination.stationTradeRoute.account.inventory, 'refined_metal'),
      0,
    );
    assert.deepEqual(destination.stationMarket.serialize(), savedMarket);
    delete state.stationMarket;
    delete state.secondStationTradeRoute;
    delete state.populationTradeFleet;
    destination.restoreStationState(state);
    assert.equal(destination.marketTrader.elapsedSeconds, 0);
  } finally {
    environments.dispose();
    resources.dispose();
    world.dispose();
    destination.engine.world.dispose();
  }
});

test('pausing the engine freezes route service even while rendering continues', () => {
  const demo = explorationFixture();
  const originalRequest = globalThis.requestAnimationFrame;
  const engine = Object.assign(Object.create(Engine.prototype), {
    world: demo.engine.world,
    isRunning: true,
    simulationPaused: false,
    accumulator: 0,
    previousTimestamp: 0,
    debugTimeScale: 1,
    config: { fixedTimeStep: 1, maximumFrameDelta: 1 },
    input: { beginStep() { }, endStep() { } },
    renderer: { render() { } },
    fpsCounter: { update() { } },
    update() { },
  });
  try {
    globalThis.requestAnimationFrame = () => 1;
    demo.engine.world.fixedUpdate(30);
    const saved = demo.stationTradeRoute.serialize();
    engine.pauseSimulation();
    engine.frame(1000);
    engine.frame(2000);
    assert.deepEqual(demo.stationTradeRoute.serialize(), saved);
    engine.resumeSimulation();
    engine.frame(3000);
    assert.equal(demo.stationTradeRoute.serviceRemaining, saved.serviceRemaining - 1);
  } finally {
    globalThis.requestAnimationFrame = originalRequest;
    demo.engine.world.dispose();
  }
});

test('older station saves start consumption timers at zero', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    const id = source.starterStation.id;
    const inventory = source.stationMarket.forStation(id).inventory;
    inventory.slots = inventory.slots.map((slot) =>
      slot && ['electronics', 'hull_components'].includes(slot.resource) ? slot : null,
    );
    source.engine.world.fixedUpdate(200);
    const state = JSON.parse(JSON.stringify(source.captureSaveState().gameState));
    delete state.marketConsumption;
    destination.engine.world.fixedUpdate(250);
    await restoreStationThroughExploration(destination, state);
    const restored = destination.stationMarket.forStation(id).inventory;
    destination.engine.world.fixedUpdate(299);
    assert.equal(count(restored, 'electronics'), 10);
    destination.engine.world.fixedUpdate(1);
    assert.equal(count(restored, 'electronics'), 9);
    assert.equal(count(restored, 'hull_components'), 10);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('older saves without market data start a fresh market and timers', () => {
  const demo = explorationFixture();
  try {
    demo.engine.world.fixedUpdate(100);
    const state = demo.captureSaveState().gameState;
    delete state.stationMarket;
    delete state.stationTradeRoute;
    delete state.secondStationTradeRoute;
    delete state.populationTradeFleet;
    demo.restoreStationState(state);
    assert.equal(demo.stationMarket.quote(demo.starterStation.id, 'electronics').stock, 10);
    assert.deepEqual(demo.marketConsumption.serialize().elapsedSeconds, {
      electronics: 0,
      hull_components: 0,
    });
  } finally {
    demo.engine.world.dispose();
  }
});

test('invalid consumption saves leave the current station state unchanged', () => {
  const demo = explorationFixture();
  try {
    demo.engine.world.fixedUpdate(50);
    const market = demo.stationMarket;
    const consumption = demo.marketConsumption;
    const state = demo.captureSaveState().gameState;
    state.marketConsumption.elapsedSeconds.hull_components = 600;
    assert.throws(() => demo.restoreStationState(state), TypeError);
    assert.strictEqual(demo.stationMarket, market);
    assert.strictEqual(demo.marketConsumption, consumption);
    assert.equal(consumption.serialize().elapsedSeconds.electronics, 50);
  } finally {
    demo.engine.world.dispose();
  }
});

test('refinery completes while away and remains completed when saved and restored', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    const inventory = source.stationStorage.forStation(source.starterStation.id);
    const other = source.stationStorage.forStation('other-station');
    inventory.add('iron', 200);
    other.add('iron', 100);
    source.productionFacility.start('industrial_refined_metal');
    source.engine.world.fixedUpdate(20);
    source.travel.navigation.currentSystemId = 'away';
    source.engine.world.fixedUpdate(40);
    source.engine.world.fixedUpdate(60);
    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );
    await restoreStationThroughExploration(destination, state);
    destination.engine.world.fixedUpdate(60);
    const restored = destination.stationStorage.forStation(
      destination.starterStation.id,
    );
    const restoredOther = destination.stationStorage.forStation('other-station');
    assert.strictEqual(destination.productionFacility.storage, restored);
    assert.equal(destination.productionFacility.isRunning, false);
    assert.equal(count(restored, 'iron'), 100);
    assert.equal(count(restored, 'refined_metal'), 50);
    assert.equal(count(restoredOther, 'iron'), 100);
    assert.equal(count(restoredOther, 'refined_metal'), 0);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

function flightSave() {
  return {
    version: 2,
    mode: 'flight',
    systemId: 'system',
    bodyId: null,
    selectedBodyId: null,
    shipId: 'ship',
    playerId: 'player',
    referenceFrame: { type: 'system' },
    position: {
      astronomical: { segmentSize: 1000, cells: [0, 0, 0], offset: [0, 0, 0] },
    },
    rotation: [0, 0, 0, 1],
    velocity: {
      speed: 0,
      gravity: [0, 0, 0],
      drift: [0, 0, 0],
      frame: [0, 0, 0],
      orbital: [0, 0, 0],
    },
    pilot: { context: 'demo.flight', device: 'keyboard/mouse' },
    camera: { mode: 'cockpit', look: { yaw: 0, pitch: 0 } },
    inputSettings: {
      mouseMode: 'direct',
      mouseSteeringSensitivity: 1,
      mouseLookSensitivity: 1,
      invertMouseY: false,
    },
  };
}

async function restoreStationThroughExploration(demo, gameState) {
  // Stop after station restoration; rebuilding the planet and physics is unrelated.
  const stop = new Error('station restored');
  demo.restorePlayerMultiTool = () => {
    throw stop;
  };
  await assert.rejects(
    demo.restorePlanetaryExplorationGameState(gameState),
    (error) => error === stop,
  );
}

for (const mode of ['surface', 'flight']) {
  test(`station production resumes against restored inventory from a ${mode} save`, async () => {
    const source = explorationFixture();
    const destination = explorationFixture();
    try {
      source.productionFacility.storage.add('iron', 100);
      assert.equal(
        source.productionFacility.start('industrial_refined_metal').success,
        true,
      );
      source.engine.world.fixedUpdate(20);
      const state = JSON.parse(
        JSON.stringify(source.captureSaveState().gameState),
      );
      assert.deepEqual(state.starterStationFacilities.facilities[0].job, {
        version: 1,
        recipeId: 'industrial_refined_metal',
        remainingSeconds: 40,
      });
      if (mode === 'flight') state.planetaryExploration = flightSave();

      await restoreStationThroughExploration(destination, state);
      const inventory = destination.stationStorage.forStation(
        destination.starterStation.id,
      );
      assert.strictEqual(destination.productionFacility.storage, inventory);
      assert.equal(
        destination.productionFacility.recipeId,
        'industrial_refined_metal',
      );
      assert.equal(destination.productionFacility.remainingSeconds, 40);
      assert.equal(count(inventory, 'iron'), 100);
      destination.engine.world.fixedUpdate(39);
      assert.equal(count(inventory, 'refined_metal'), 0);
      destination.engine.world.fixedUpdate(1);
      assert.equal(count(inventory, 'iron'), 0);
      assert.equal(count(inventory, 'refined_metal'), 50);
      destination.engine.world.fixedUpdate(60);
      assert.equal(count(inventory, 'refined_metal'), 50);
    } finally {
      source.engine.world.dispose();
      destination.engine.world.dispose();
    }
  });
}

test('a completed station job is not repeated after loading', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    source.productionFacility.storage.add('iron', 200);
    source.productionFacility.start('industrial_refined_metal');
    source.engine.world.fixedUpdate(60);
    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );
    await restoreStationThroughExploration(destination, state);
    destination.engine.world.fixedUpdate(60);
    const inventory = destination.stationStorage.forStation(
      destination.starterStation.id,
    );
    assert.equal(destination.productionFacility.isRunning, false);
    assert.equal(count(inventory, 'iron'), 100);
    assert.equal(count(inventory, 'refined_metal'), 50);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('both station jobs resume against shared storage without offline progress', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    const [refinery, factory] = source.productionFacilities;
    const inventory = refinery.storage;
    inventory.add('copper_ore', 100);
    inventory.add('refined_metal', 40);
    inventory.add('refined_copper', 20);
    assert.equal(refinery.start('industrial_refined_copper').success, true);
    assert.equal(factory.start('industrial_electronics').success, true);
    source.engine.world.fixedUpdate(20);
    const state = JSON.parse(JSON.stringify(source.captureSaveState().gameState));
    await restoreStationThroughExploration(destination, state);
    const [restoredRefinery, restoredFactory] = destination.productionFacilities;
    assert.strictEqual(restoredRefinery.storage, restoredFactory.storage);
    assert.equal(restoredRefinery.remainingSeconds, 40);
    assert.equal(restoredFactory.remainingSeconds, 25);
    destination.engine.world.update(3600);
    assert.equal(restoredFactory.remainingSeconds, 25);
    destination.travel.navigation.currentSystemId = 'away';
    destination.engine.world.fixedUpdate(25);
    assert.equal(count(restoredFactory.storage, 'electronics'), 5);
    destination.engine.world.fixedUpdate(15);
    assert.equal(count(restoredFactory.storage, 'refined_copper'), 50);
    assert.equal(count(restoredFactory.storage, 'refined_metal'), 20);
    destination.engine.world.fixedUpdate(60);
    assert.equal(count(restoredFactory.storage, 'electronics'), 5);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('legacy refinery jobs restore while the new component factory starts idle', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    source.productionFacility.storage.add('iron', 100);
    source.productionFacility.start('industrial_refined_metal');
    source.engine.world.fixedUpdate(20);
    const state = JSON.parse(JSON.stringify(source.captureSaveState().gameState));
    state.starterStationProduction = state.starterStationFacilities.facilities[0].job;
    delete state.starterStationFacilities;
    destination.productionFacilities[1].storage.add('refined_metal', 20);
    destination.productionFacilities[1].storage.add('refined_copper', 20);
    destination.productionFacilities[1].start('industrial_electronics');
    await restoreStationThroughExploration(destination, state);
    assert.equal(destination.productionFacility.remainingSeconds, 40);
    assert.equal(destination.productionFacilities[1].isRunning, false);
    assert.strictEqual(destination.productionFacilities[1].storage, destination.productionFacility.storage);
    destination.engine.world.fixedUpdate(40);
    assert.equal(count(destination.productionFacility.storage, 'refined_metal'), 50);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('invalid multi-facility saves do not replace station jobs or storage', () => {
  const demo = explorationFixture();
  try {
    const inventory = demo.productionFacility.storage;
    inventory.add('iron', 100);
    demo.productionFacility.start('industrial_refined_metal');
    const before = inventory.serialize();
    const state = demo.captureSaveState().gameState;
    state.starterStationFacilities.facilities[1].job = {
      version: 1,
      recipeId: 'industrial_refined_copper',
      remainingSeconds: 30,
    };
    assert.throws(() => demo.restoreStationState(state), TypeError);
    assert.strictEqual(demo.productionFacility.storage, inventory);
    assert.deepEqual(inventory.serialize(), before);
    assert.equal(demo.productionFacility.remainingSeconds, 60);
    assert.equal(demo.productionFacilities[1].isRunning, false);
  } finally {
    demo.engine.world.dispose();
  }
});

test('an older save clears a running station job while restoring inventory', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    source.productionFacility.storage.add('iron', 100);
    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );
    delete state.starterStationFacilities;
    destination.productionFacility.storage.add('iron', 100);
    destination.productionFacility.start('industrial_refined_metal');
    await restoreStationThroughExploration(destination, state);
    destination.engine.world.fixedUpdate(60);
    const inventory = destination.stationStorage.forStation(
      destination.starterStation.id,
    );
    assert.strictEqual(destination.productionFacility.storage, inventory);
    assert.equal(destination.productionFacility.isRunning, false);
    assert.equal(count(inventory, 'iron'), 100);
    assert.equal(count(inventory, 'refined_metal'), 0);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('a blocked station job remains blocked after loading until inputs return', async () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    const inventory = source.productionFacility.storage;
    inventory.add('iron', 100);
    source.productionFacility.start('industrial_refined_metal');
    inventory.slots = inventory.slots.map(() => null);
    source.engine.world.fixedUpdate(60);
    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );
    await restoreStationThroughExploration(destination, state);
    const restored = destination.productionFacility.storage;
    assert.equal(destination.productionFacility.remainingSeconds, 0);
    destination.engine.world.fixedUpdate(1);
    assert.equal(destination.productionFacility.isRunning, true);
    assert.equal(count(restored, 'refined_metal'), 0);
    restored.add('iron', 100);
    destination.engine.world.fixedUpdate(1);
    assert.equal(destination.productionFacility.isRunning, false);
    assert.equal(count(restored, 'iron'), 0);
    assert.equal(count(restored, 'refined_metal'), 50);
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('invalid saved jobs are rejected without replacing the current job', () => {
  const facility = createRefinery();
  facility.storage.add('iron', 100);
  facility.start('industrial_refined_metal');
  for (const data of [
    { version: 1, recipeId: 'personal_refined_metal', remainingSeconds: 1 },
    { version: 1, recipeId: 'industrial_refined_metal', remainingSeconds: 61 },
    { version: 1, recipeId: null, remainingSeconds: 0 },
    { version: 2, recipeId: null, remainingSeconds: null },
  ]) {
    assert.throws(() => facility.restoreJob(data), TypeError);
    assert.equal(facility.recipeId, 'industrial_refined_metal');
    assert.equal(facility.remainingSeconds, 60);
  }
});

test('station docking transitions still prevent saving', () => {
  const demo = explorationFixture();
  try {
    demo.stationDocking = { busy: true, mode: 'approach' };
    assert.throws(() => demo.captureSaveState(), /Wait for docking or undocking/);
  } finally {
    demo.engine.world.dispose();
  }
});

test('both route traders survive an environment save and restore', () => {
  const source = explorationFixture();
  const destination = explorationFixture();

  try {
    source.engine.world.fixedUpdate(30);

    const first = source.stationTradeRoute;
    const second = source.secondStationTradeRoute;

    assert.ok(first);
    assert.ok(second);
    assert.notEqual(first.id, second.id);
    assert.notEqual(first.bayId, second.bayId);

    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );

    destination.restoreStationState(state);

    assert.deepEqual(
      destination.stationTradeRoute.serialize(),
      state.stationTradeRoute,
    );
    assert.deepEqual(
      destination.secondStationTradeRoute.serialize(),
      state.secondStationTradeRoute,
    );
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('generated station stock uses its role and survives save/load', () => {
  const source = explorationFixture();
  const destination = explorationFixture();

  try {
    for (const demo of [source, destination]) {
      demo.travel.universe.seed = 'stock-test';
      demo.travel.universe.stations.push({
        id: 'test-mining-station',
        systemId: 'system',
        role: 'mining',
      });
      demo.engine.world.removeSystem(demo.productionSystem);
      demo.initializeStarterStationProduction();
    }

    const stationId = 'test-mining-station';

    const ironBefore = source.stationMarket.quote(stationId, 'iron').stock;
    const metalBefore =
      source.stationMarket.quote(stationId, 'refined_metal').stock;

    // Mining stations start with more raw iron than refined metal.
    assert.ok(ironBefore > metalBefore);

    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );

    destination.restoreStationState(state);

    assert.equal(
      destination.stationMarket.quote(stationId, 'iron').stock,
      ironBefore,
    );
    assert.equal(
      destination.stationMarket.quote(stationId, 'refined_metal').stock,
      metalBefore,
    );
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('the environment restores a trader with a changed destination', () => {
  const source = explorationFixture();
  const destination = explorationFixture();

  try {
    for (const demo of [source, destination]) {
      demo.travel.universe.stations.push({
        id: 'route-third',
        systemId: 'system',
      });
    }

    const originalId = source.stationTradeRoute.id;

    // Make the destination market part of the save.
    source.stationMarket.forStation('route-third');

    // The trader has not reserved a bay or purchased cargo.
    source.stationTradeRoute.route.destinationStationId = 'route-third';

    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );

    destination.restoreStationState(state);

    assert.equal(destination.stationTradeRoute.id, originalId);
    assert.equal(
      destination.stationTradeRoute.route.destinationStationId,
      'route-third',
    );
    assert.equal(
      destination.stationTradeRoute.route.destinationStationId,
      'route-third',
    );

    assert.equal(
      destination.secondStationTradeRoute.route.destinationStationId,
      'route-destination',
    );
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('a newly selected route survives save/load during travel', () => {
  const source = explorationFixture({
    routeTravelSeconds: 20,
    routeTradeIntervalSeconds: 10,
  });
  const destination = explorationFixture();

  try {
    for (const demo of [source, destination]) {
      demo.travel.universe.stations.push({
        id: 'route-third',
        systemId: 'system',
      });
    }

    // Create a profitable iron trade to the third station.
    const sourceInventory =
      source.stationMarket.forStation('route-source').inventory;
    sourceInventory.add('iron', 100);

    const thirdInventory =
      source.stationMarket.forStation('route-third').inventory;
    thirdInventory.slots = thirdInventory.slots.map((slot) =>
      slot?.resource === 'iron' ? null : slot,
    );

    // Keep this test focused on the first trader.
    source.secondStationTradeRoute.account.credits = 0;

    const trader = source.stationTradeRoute;
    const originalId = trader.id;

    // Dock, finish service, depart, then travel for five seconds.
    source.engine.world.fixedUpdate(30);
    source.engine.world.fixedUpdate(trader.serviceRemaining);
    source.engine.world.fixedUpdate(30);
    source.engine.world.fixedUpdate(5);

    assert.equal(trader.phase, 'outbound');
    assert.equal(trader.route.destinationStationId, 'route-third');
    assert.equal(trader.elapsedSeconds, 5);
    assert.equal(count(trader.account.inventory, 'iron'), 1);

    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );

    destination.restoreStationState(state);

    const restored = destination.stationTradeRoute;

    assert.equal(restored.id, originalId);
    assert.deepEqual(restored.serialize(), state.stationTradeRoute);

    // Advance both simulations through the rest of the travel leg.
    source.engine.world.fixedUpdate(15);
    destination.engine.world.fixedUpdate(15);

    assert.equal(trader.phase, 'selling');
    assert.equal(restored.phase, 'selling');
    assert.deepEqual(restored.serialize(), trader.serialize());
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('the second trader resumes its selected route after loading', () => {
  const source = explorationFixture({
    routeTravelSeconds: 20,
    routeTradeIntervalSeconds: 10,
  });
  const destination = explorationFixture();

  try {
    for (const demo of [source, destination]) {
      demo.travel.universe.stations.push({
        id: 'route-third',
        systemId: 'system',
      });
    }

    // Make iron profitable at the third station.
    source.stationMarket.forStation('route-source').inventory.add('iron', 100);

    const thirdInventory =
      source.stationMarket.forStation('route-third').inventory;

    thirdInventory.slots = thirdInventory.slots.map((slot) =>
      slot?.resource === 'iron' ? null : slot,
    );

    // Keep the first trader from buying during this test.
    source.stationTradeRoute.account.credits = 0;

    const trader = source.secondStationTradeRoute;
    const originalId = trader.id;

    source.engine.world.fixedUpdate(30);
    source.engine.world.fixedUpdate(trader.serviceRemaining);
    source.engine.world.fixedUpdate(30);
    source.engine.world.fixedUpdate(5);

    assert.equal(trader.phase, 'outbound');
    assert.equal(trader.route.destinationStationId, 'route-third');
    assert.equal(count(trader.account.inventory, 'iron'), 1);

    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );

    destination.restoreStationState(state);

    const restored = destination.secondStationTradeRoute;

    assert.equal(restored.id, originalId);
    assert.deepEqual(restored.serialize(), state.secondStationTradeRoute);

    source.engine.world.fixedUpdate(15);
    destination.engine.world.fixedUpdate(15);

    assert.equal(trader.phase, 'selling');
    assert.equal(restored.phase, 'selling');
    assert.deepEqual(restored.serialize(), trader.serialize());
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

test('a legacy save records the starter as its home station', () => {
  const demo = explorationFixture();

  try {
    const state = demo.captureSaveState().gameState;

    assert.equal(state.stationStartMode, 'legacy');
    assert.equal(state.homeStationId, demo.starterStation.id);
  } finally {
    demo.engine.world.dispose();
  }
});

test('generated station reservations work without a starter visual', () => {
  const demo = explorationFixture();

  try {
    demo.homeStationOverride = 'route-source';
    demo.starterStation = null;

    const reservations = demo.getStationPortReservations('route-source');

    assert.equal(demo.homeStationId, 'route-source');
    assert.ok(reservations);
    assert.ok(reservations.ports.size > 0);
  } finally {
    demo.engine.world.dispose();
  }
});

test('a generated home station can initialize services without a starter visual', () => {
  const demo = explorationFixture();

  try {
    // Remove the fixture's original production update before rebuilding it.
    demo.engine.world.removeSystem(demo.productionSystem);

    const starterId = demo.starterStation.id;

    // Simulate a universe without the legacy starter station.
    demo.travel.universe.stations =
      demo.travel.universe.stations.filter(
        (station) => station.id !== starterId,
      );

    demo.starterStation = null;
    demo.homeStationOverride = 'route-source';

    demo.initializeStarterStationProduction();

    assert.equal(demo.homeStationId, 'route-source');

    // The home station uses its own market and personal storage.
    assert.strictEqual(
      demo.marketProduction.inventory,
      demo.stationMarket.forStation('route-source').inventory,
    );

    assert.strictEqual(
      demo.productionFacility.storage,
      demo.stationStorage.forStation('route-source'),
    );

    assert.strictEqual(
      demo.facilitiesForStation('route-source'),
      demo.productionFacilities,
    );

    // Simulation updates should also work without the starter visual.
    demo.engine.world.fixedUpdate(1);

    const state = demo.captureSaveState().gameState;
    assert.equal(state.homeStationId, 'route-source');
  } finally {
    demo.engine.world.dispose();
  }
});

test('environment save restores a trader jump in progress', () => {
  const source = explorationFixture();
  const destination = explorationFixture();

  try {
    source.travel.universe.settledSystemIds.push('near-system');
    destination.travel.universe.settledSystemIds.push('near-system');

    const jump = source.stationTradeRoute.traderJump;

    jump.start('near-system', {
      jumpRangeLy: 10,
      durationSeconds: 30,
    });
    jump.fixedUpdate(12);

    const state = JSON.parse(
      JSON.stringify(source.captureSaveState().gameState),
    );

    destination.restoreStationState(state);

    assert.deepEqual(
      destination.stationTradeRoute.traderJump.serialize(),
      state.stationTradeRoute.traderJump,
    );
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});
test('environment restores and completes a real interstellar trade', () => {
  const source = explorationFixture();
  const destination = explorationFixture();
  try {
    for (const demo of [source, destination]) {
      demo.travel.universe.settledSystemIds.push('near-system');
      demo.travel.universe.stations.push({ id: 'remote-station', systemId: 'near-system' });
      demo.populationTradeFleet = buildExpandedPopulationFleet({
        universe: demo.travel.universe,
        market: demo.stationMarket,
        getReservations: (id) =>
          demo.getStationPortReservations(id),
        reservedLegacyCounts: demo.populationReservedLegacyCounts(),
      });
    }
    for (const id of ['route-source', 'route-destination', 'starter-station:test']) {
      source.stationMarket.forStation(id).inventory.add('iron', 100);
    }
    const remote = source.stationMarket.forStation('remote-station');
    remote.inventory.slots = remote.inventory.slots.map(slot => slot?.resource === 'iron' ? null : slot);
    const trader = source.stationTradeRoute;
    trader.fixedUpdate(30);
    trader.fixedUpdate(trader.serviceRemaining);
    assert.equal(trader.pendingInterstellarTrade?.destinationStationId, 'remote-station');
    trader.fixedUpdate(42);
    assert.equal(trader.dockingPhase, 'jumping');
    const state = structuredClone(source.captureSaveState().gameState);
    destination.restoreStationState(state);
    const restored = destination.stationTradeRoute;
    assert.equal(restored.dockingPhase, 'jumping');
    restored.fixedUpdate(18);
    assert.equal(restored.phase, 'selling');
    const arrived = structuredClone(destination.captureSaveState().gameState);
    source.restoreStationState(arrived);
    assert.equal(source.stationTradeRoute.stationId, 'remote-station');
    source.stationTradeRoute.fixedUpdate(30);
    source.stationTradeRoute.fixedUpdate(source.stationTradeRoute.serviceRemaining);
    assert.equal(source.stationTradeRoute.phase, 'buying');
    assert.equal(source.stationTradeRoute.route.sourceStationId, 'remote-station');
  } finally {
    source.engine.world.dispose();
    destination.engine.world.dispose();
  }
});

function populationEnvironmentFixture() {
  const demo = explorationFixture();

  demo.engine.world.removeSystem(demo.productionSystem);

  demo.travel.universe.settledSystemIds.push('population-system');

  demo.travel.universe.stations.push(
    { id: 'population-a', systemId: 'population-system' },
    { id: 'population-b', systemId: 'population-system' },
  );

  demo.initializeStarterStationProduction();

  return demo;
}

test('population advances, saves, restores and preserves bay ownership', () => {
  const source = populationEnvironmentFixture();
  const target = populationEnvironmentFixture();

  try {
    const trader = source.populationTradeFleet.traders.find(
      (item) => item.id === 'population-trader:population-system',
    );

    assert.ok(trader);

    assert.equal(
      trader.id,
      'population-trader:population-system',
    );

    source.engine.world.fixedUpdate(10);

    assert.equal(trader.dockingPhase, 'approach');

    const saved = structuredClone(source.captureSaveState().gameState);

    target.restoreStationState(saved);

    const restored = target.populationTradeFleet.traders.find(
      (item) => item.id === trader.id,
    );

    assert.deepEqual(restored.serialize(), trader.serialize());

    assert.equal(
      target
        .getStationPortReservations(restored.stationId)
        .owners.get(restored.bayId),
      restored.id,
    );

    assert.deepEqual(target.stationMarket.serialize(), saved.stationMarket);

    const bad = structuredClone(saved);

    const badTrader = bad.populationTradeFleet.traders.find(
      (item) => item.traderId === trader.id,
    );

    badTrader.route.sourceStationId = 'missing';

    const previousMarket = target.stationMarket;

    assert.throws(() => target.restoreStationState(bad), TypeError);

    assert.strictEqual(target.stationMarket, previousMarket);
    assert.strictEqual(
      target.populationTradeFleet.traders.find(
        (item) => item.id === trader.id,
      ),
      restored,
    );

    assert.equal(
      target
        .getStationPortReservations(restored.stationId)
        .owners.get(restored.bayId),
      restored.id,
    );
  } finally {
    source.engine.world.dispose();
    target.engine.world.dispose();
  }
});

test('older saves create a fresh population with no offline progress', () => {
  const source = populationEnvironmentFixture();
  const target = populationEnvironmentFixture();

  try {
    source.engine.world.fixedUpdate(10);

    const saved = structuredClone(source.captureSaveState().gameState);

    delete saved.populationTradeFleet;

    target.restoreStationState(saved);

    const trader = target.populationTradeFleet.traders[0];

    assert.equal(trader.phase, 'buying');
    assert.equal(trader.dockingPhase, 'waiting');
    assert.equal(trader.elapsedSeconds, 0);
    assert.equal(trader.bayId, null);
  } finally {
    source.engine.world.dispose();
    target.engine.world.dispose();
  }
});

test('population visuals follow restored traders', () => {
  const demo = populationEnvironmentFixture();

  try {
    demo.engine.scene = new THREE.Scene();
    demo.rebuildPopulationTradeVisuals();

    const oldVisual = demo.populationTradeRouteVisuals[0];

    const state = structuredClone(demo.captureSaveState().gameState);

    demo.restoreStationState(state);

    assert.notStrictEqual(
      demo.populationTradeRouteVisuals[0],
      oldVisual,
    );

    assert.strictEqual(
      demo.populationTradeRouteVisuals[0].getTrader(),
      demo.populationTradeFleet.traders[0],
    );
  } finally {
    for (const visual of demo.populationTradeRouteVisuals ?? []) {
      visual.dispose();
    }

    demo.engine.world.dispose();
  }
});

test('paused simulation freezes the population fleet', () => {
  const demo = populationEnvironmentFixture();
  const originalRequest = globalThis.requestAnimationFrame;

  const engine = Object.assign(Object.create(Engine.prototype), {
    world: demo.engine.world,
    isRunning: true,
    simulationPaused: false,
    accumulator: 0,
    previousTimestamp: 0,
    debugTimeScale: 1,
    config: { fixedTimeStep: 1, maximumFrameDelta: 1 },
    input: { beginStep() { }, endStep() { } },
    renderer: { render() { } },
    fpsCounter: { update() { } },
    update() { },
  });

  try {
    globalThis.requestAnimationFrame = () => 1;

    demo.engine.world.fixedUpdate(1);

    const saved = structuredClone(
      demo.populationTradeFleet.serialize(),
    );

    engine.pauseSimulation();
    engine.frame(1000);
    engine.frame(2000);

    assert.deepEqual(
      demo.populationTradeFleet.serialize(),
      saved,
    );

    engine.resumeSimulation();
    engine.frame(3000);

    assert.notDeepEqual(
      demo.populationTradeFleet.serialize(),
      saved,
    );
  } finally {
    globalThis.requestAnimationFrame = originalRequest;
    demo.engine.world.dispose();
  }
});

test('environment migrates a saved population and adds traders to one-station systems', async () => {
  const { createPopulationFleet } = await import(
    '../src/game/economy/traderPopulation.js'
  );

  const source = populationEnvironmentFixture();
  const target = populationEnvironmentFixture();

  try {
    for (const demo of [source, target]) {
      demo.travel.universe.settledSystemIds.push('single-system');

      demo.travel.universe.stations.push({
        id: 'single-station',
        systemId: 'single-system',
      });
    }

    // Create a fleet in the previous one-trader-per-system format.
    const old = createPopulationFleet({
      universe: source.travel.universe,
      market: source.stationMarket,
      getReservations: (id) =>
        source.getStationPortReservations(id),
      excludedSystemIds: ['system'],
    });

    source.populationTradeFleet = old;

    old.fixedUpdate(10);

    const original = old.traders[0];

    const saved = structuredClone(
      source.captureSaveState().gameState,
    );

    assert.equal(
      saved.populationTradeFleet.populationVersion,
      undefined,
    );

    target.restoreStationState(saved);

    const restored = target.populationTradeFleet.traders.find(
      (trader) => trader.id === original.id,
    );

    assert.deepEqual(restored.serialize(), original.serialize());

    assert.equal(
      target
        .getStationPortReservations(restored.stationId)
        .owners.get(restored.bayId),
      restored.id,
    );

    for (const id of [
      'system',
      'population-system',
      'single-system',
    ]) {
      const populationCount = target.populationTradeFleet.traders.filter(
        (trader) => trader.route.systemId === id,
      ).length;

      const total = populationCount + (id === 'system' ? 2 : 0);

      assert.ok(total >= 3 && total <= 8, `${id}: ${total}`);
    }

    // The migrated format must also survive another save/load.
    const roundTrip = structuredClone(
      target.captureSaveState().gameState,
    );

    assert.equal(
      roundTrip.populationTradeFleet.populationVersion,
      2,
    );

    source.restoreStationState(roundTrip);

    assert.deepEqual(
      source.populationTradeFleet.serialize(),
      target.populationTradeFleet.serialize(),
    );
  } finally {
    source.engine.world.dispose();
    target.engine.world.dispose();
  }
});