import test from 'node:test';
import assert from 'node:assert/strict';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import {
  generateExteriorBays,
  StationPortReservations,
} from '../src/game/stations/stationLayout.js';
import {
  selectStationTradeRoute,
  StationTradeRoute,
  ROUTE_DOCKING_SECONDS,
} from '../src/game/economy/stationTradeRoute.js';

const route = {
  systemId: 'settled',
  sourceStationId: 'source',
  destinationStationId: 'destination',
};

function setup(options = { travelSeconds: 20, intervalSeconds: 10 }) {
  const market = new StationMarket();
  const reservations = new Map(
    [route.sourceStationId, route.destinationStationId].map((stationId) => [
      stationId,
      new StationPortReservations(
        generateExteriorBays({ seed: 'seed', stationId }),
      ),
    ]),
  );
  const trader = new StationTradeRoute(market, route, {
    ...options,
    getReservations: (stationId) => reservations.get(stationId),
  });
  return {
    market,
    trader,
    source: market.forStation('source'),
    destination: market.forStation('destination'),
  };
}

function count(inventory, goodId = 'refined_metal') {
  return inventory.slots.reduce(
    (total, slot) => total + (slot?.resource === goodId ? slot.quantity : 0),
    0,
  );
}

function totals({ market, trader }) {
  const accounts = [...market.stations.values(), trader.account];
  const goods = {};
  for (const { inventory } of accounts) {
    for (const slot of inventory.slots) {
      if (slot)
        goods[slot.resource] = (goods[slot.resource] ?? 0) + slot.quantity;
    }
  }
  return {
    credits: accounts.reduce((total, account) => total + account.credits, 0),
    playerCredits: market.playerCredits,
    goods,
  };
}

function economicState({ market, trader }) {
  return {
    market: market.serialize(),
    credits: trader.account.credits,
    inventory: trader.account.inventory.serialize(),
  };
}

function dock(trader) {
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS);
  assert.equal(trader.dockingPhase, 'docked');
}

function finishService(trader) {
  trader.fixedUpdate(trader.serviceRemaining);
}

function depart(trader) {
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS);
}

test('one route chooses distinct stations in a settled system and prefers non-starter markets', () => {
  const universe = {
    settledSystemIds: ['single', 'settled'],
    stations: [
      { id: 'outside-a', systemId: 'unsettled' },
      { id: 'outside-b', systemId: 'unsettled' },
      { id: 'starter', systemId: 'single' },
      { id: 'source', systemId: 'settled' },
      { id: 'destination', systemId: 'settled' },
    ],
  };
  assert.deepEqual(selectStationTradeRoute(universe, 'starter'), route);
  universe.settledSystemIds = ['single'];
  assert.equal(selectStationTradeRoute(universe, 'starter'), null);
  universe.stations.push({ id: 'partner', systemId: 'single' });
  assert.deepEqual(selectStationTradeRoute(universe, 'starter'), {
    systemId: 'single',
    sourceStationId: 'starter',
    destinationStationId: 'partner',
  });
});

test('full round trip uses market pricing, finite cargo and conserved station/trader accounts', () => {
  const context = setup();
  const { market, trader, source, destination } = context;
  const before = totals(context);
  const buyPrice = market.quote('source', 'refined_metal').stationSellsFor;
  // Quote the atomic sale at the resulting destination stock.
  const { market: pricingMarket, trader: pricingTrader } = setup();
  pricingTrader.account.inventory.add('refined_metal', 1);
  const sale = pricingMarket.tradeForAccount(
    'destination',
    pricingTrader.account,
    'refined_metal',
    1,
    'sell',
  );
  assert.equal(sale.success, true);

  dock(trader);
  const serviceTime = trader.serviceRemaining;
  assert.ok(serviceTime >= 120 && serviceTime <= 300);
  trader.fixedUpdate(serviceTime - 1);
  assert.equal(count(source.inventory), 50);
  trader.fixedUpdate(1);
  assert.equal(trader.dockingPhase, 'departure');
  assert.equal(count(source.inventory), 49);
  assert.equal(count(trader.account.inventory), 1);
  assert.equal(trader.account.credits, 250 - buyPrice);
  assert.equal(source.credits, 10000 + buyPrice);
  assert.deepEqual(totals(context), before);
  depart(trader);
  assert.equal(trader.phase, 'outbound');
  trader.fixedUpdate(19);
  assert.equal(count(destination.inventory), 50);
  assert.equal(trader.elapsedSeconds, 19);
  trader.fixedUpdate(1);
  assert.equal(trader.phase, 'selling');
  dock(trader);
  finishService(trader);
  assert.equal(trader.dockingPhase, 'departure');
  assert.equal(count(destination.inventory), 51);
  assert.equal(count(trader.account.inventory), 0);
  assert.equal(destination.credits, 10000 - sale.total);
  assert.equal(trader.account.credits, 250 - buyPrice + sale.total);
  assert.deepEqual(totals(context), before);
  depart(trader);
  trader.fixedUpdate(20);
  assert.equal(trader.phase, 'buying');
  assert.equal(count(source.inventory), 49);
  dock(trader);
  finishService(trader);
  assert.equal(trader.dockingPhase, 'departure');
  assert.equal(count(source.inventory), 48);
  assert.deepEqual(totals(context), before);
});

test('blocked purchases retry without moving goods, credits or departing', () => {
  const scenarios = [
    ({ source }) => {
      source.inventory.slots = source.inventory.slots.map((slot) =>
        slot?.resource === 'refined_metal' ? null : slot,
      );
    },
    ({ trader }) => {
      trader.account.credits = 0;
    },
    ({ trader }) => {
      trader.account.inventory.add('copper_ore', 100);
    },
    ({ source }) => {
      source.credits = Number.MAX_SAFE_INTEGER;
    },
  ];
  for (const prepare of scenarios) {
    const context = setup();
    prepare(context);
    const before = economicState(context);
    dock(context.trader);
    const bayId = context.trader.bayId;
    finishService(context.trader);
    context.trader.fixedUpdate(20);
    assert.equal(context.trader.phase, 'buying');
    assert.equal(context.trader.dockingPhase, 'docked');
    assert.equal(
      context.trader.getReservations('source').owner(bayId),
      context.trader.id,
    );
    assert.equal(context.trader.lastTradeResult.success, false);
    assert.deepEqual(economicState(context), before);
  }
  const context = setup();
  context.trader.account.credits = 0;
  dock(context.trader);
  finishService(context.trader);
  context.trader.account.credits = 250;
  context.trader.fixedUpdate(10);
  assert.equal(context.trader.dockingPhase, 'departure');
});

test('blocked destination sales retain cargo and retry until the atomic sale succeeds', () => {
  for (const prepare of [
    ({ destination }) => {
      destination.credits = 0;
    },
    ({ destination }) => {
      destination.inventory.slots = destination.inventory.slots.map(() => ({
        resource: 'copper_ore',
        quantity: 25,
      }));
    },
    ({ trader }) => {
      trader.account.credits = Number.MAX_SAFE_INTEGER;
    },
  ]) {
    const context = setup();
    const { trader } = context;
    dock(trader);
    finishService(trader);
    depart(trader);
    prepare(context);
    const before = economicState(context);
    trader.fixedUpdate(20);
    dock(trader);
    const bayId = trader.bayId;
    finishService(trader);
    assert.equal(trader.phase, 'selling');
    assert.equal(trader.dockingPhase, 'docked');
    assert.equal(trader.getReservations('destination').owner(bayId), trader.id);
    assert.equal(trader.lastTradeResult.success, false);
    assert.deepEqual(economicState(context), before);
    trader.fixedUpdate(30);
    assert.equal(trader.phase, 'selling');
    assert.deepEqual(economicState(context), before);
  }
  const context = setup();
  dock(context.trader);
  finishService(context.trader);
  depart(context.trader);
  const destinationCredits = context.destination.credits;
  context.destination.credits = 0;
  context.trader.fixedUpdate(20);
  dock(context.trader);
  finishService(context.trader);
  context.destination.credits = destinationCredits;
  const before = totals(context);
  context.trader.fixedUpdate(10);
  assert.equal(context.trader.dockingPhase, 'departure');
  assert.equal(count(context.trader.account.inventory), 0);
  assert.deepEqual(totals(context), before);
});

test('fractional fixed steps and a batched delta produce the same route and economic state', () => {
  const batched = setup();
  const stepped = setup();
  batched.trader.fixedUpdate(900);
  for (let index = 0; index < 900 * 60; index += 1) {
    stepped.trader.fixedUpdate(1 / 60);
  }
  assert.ok(
    Math.abs(stepped.trader.elapsedSeconds - batched.trader.elapsedSeconds) <
      1e-9,
  );
  assert.ok(
    Math.abs(
      stepped.trader.serviceRemaining - batched.trader.serviceRemaining,
    ) < 1e-9,
  );
  assert.deepEqual(
    { ...stepped.trader.serialize(), elapsedSeconds: 0, serviceRemaining: 0 },
    { ...batched.trader.serialize(), elapsedSeconds: 0, serviceRemaining: 0 },
  );
  assert.deepEqual(stepped.market.serialize(), batched.market.serialize());
});

test('player and trader contend for the same bays, including throughout departure', () => {
  const reservations = new StationPortReservations(
    generateExteriorBays({ seed: 'seed', stationId: 'source' }),
  );
  const ports = [...reservations.ports.keys()];
  for (const [index, port] of ports.entries()) {
    assert.equal(
      reservations.reserve(port, `player-${index}`, [12, 5, 20]),
      true,
    );
  }
  const market = new StationMarket();
  const trader = new StationTradeRoute(market, route, {
    getReservations: () => reservations,
  });
  trader.fixedUpdate(1000);
  assert.equal(trader.dockingPhase, 'waiting');
  assert.equal(trader.bayId, null);
  assert.equal(count(trader.account.inventory), 0);
  assert.equal(reservations.release(ports[1], 'player-1'), true);
  dock(trader);
  assert.equal(trader.bayId, ports[1]);
  assert.equal(reservations.reserve(ports[1], 'player-1', [12, 5, 20]), false);
  finishService(trader);
  assert.equal(trader.dockingPhase, 'departure');
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS - 1);
  assert.equal(reservations.owner(ports[1]), trader.id);
  trader.fixedUpdate(1);
  assert.equal(reservations.owner(ports[1]), null);
  assert.equal(reservations.reserve(ports[1], 'player-1', [12, 5, 20]), true);
});

test('service saves restore the same reservation and finish without duplicate transactions', () => {
  const original = setup();
  dock(original.trader);
  original.trader.fixedUpdate(42);
  const saved = JSON.parse(
    JSON.stringify({
      trader: original.trader.serialize(),
      market: original.market.serialize(),
    }),
  );
  const loaded = setup();
  loaded.market.restore(saved.market);
  loaded.trader.restore(saved.trader);
  assert.equal(
    loaded.trader.getReservations('source').owner(saved.trader.bayId),
    loaded.trader.id,
  );
  assert.deepEqual(loaded.trader.serialize(), saved.trader);
  original.trader.fixedUpdate(saved.trader.serviceRemaining);
  loaded.trader.fixedUpdate(saved.trader.serviceRemaining);
  assert.deepEqual(loaded.trader.serialize(), original.trader.serialize());
  assert.deepEqual(loaded.market.serialize(), original.market.serialize());
  assert.equal(count(loaded.trader.account.inventory), 1);
});

test('a conflicting restored bay leaves the live trader reservation intact', () => {
  const { trader } = setup();
  dock(trader);
  const before = trader.serialize();
  const reservations = trader.getReservations('source');
  const occupiedBay = [...reservations.ports.keys()].find(
    (id) => id !== before.bayId,
  );
  assert.equal(reservations.reserve(occupiedBay, 'player', [12, 5, 20]), true);
  assert.throws(
    () => trader.restore({ ...before, bayId: occupiedBay }),
    /unavailable/,
  );
  assert.deepEqual(trader.serialize(), before);
  assert.equal(reservations.owner(before.bayId), trader.id);
  assert.equal(reservations.owner(occupiedBay), 'player');
});

test('version one route saves resume travel or approach a bay without trading immediately', () => {
  const original = setup();
  const legacy = {
    version: 1,
    route,
    travelSeconds: 20,
    intervalSeconds: 10,
    phase: 'buying',
    elapsedSeconds: 9,
    credits: 250,
    inventory: original.trader.account.inventory.serialize(),
  };
  original.trader.restore(legacy);
  assert.equal(original.trader.dockingPhase, 'waiting');
  original.trader.fixedUpdate(1);
  assert.equal(original.trader.dockingPhase, 'approach');
  assert.equal(count(original.trader.account.inventory), 0);
  const loaded = setup();
  legacy.phase = 'outbound';
  legacy.elapsedSeconds = 7;
  const cargo = setup().trader.account.inventory;
  cargo.add('refined_metal', 1);
  legacy.inventory = cargo.serialize();
  loaded.trader.restore(legacy);
  assert.equal(loaded.trader.dockingPhase, 'travel');
  assert.equal(loaded.trader.elapsedSeconds, 7);
});

test('travel and blocked-sale saves resume exactly, preserving configuration without offline progress', () => {
  for (const seconds of [17, 37, 277, 577]) {
    const original = setup();
    if (seconds === 577) original.destination.credits = 0;
    original.trader.fixedUpdate(seconds);
    const saved = JSON.parse(
      JSON.stringify({
        market: original.market.serialize(),
        trader: original.trader.serialize(),
      }),
    );
    const restored = setup({ travelSeconds: 100, intervalSeconds: 50 });
    restored.market.restore(saved.market);
    restored.trader.restore(saved.trader);
    assert.deepEqual(restored.trader.serialize(), saved.trader);
    assert.deepEqual(restored.market.serialize(), saved.market);
    const before = totals(restored);
    for (const delta of [1, 7, 42, 3]) {
      original.trader.fixedUpdate(delta);
      restored.trader.fixedUpdate(delta);
      assert.deepEqual(
        restored.trader.serialize(),
        original.trader.serialize(),
      );
      assert.deepEqual(
        restored.market.serialize(),
        original.market.serialize(),
      );
      assert.deepEqual(totals(restored), before);
    }
    restored.trader.restore(null);
    assert.equal(restored.trader.phase, 'buying');
    assert.equal(restored.trader.travelSeconds, 100);
    assert.equal(restored.trader.account.credits, 250);
  }
});

test('malformed saves and deltas fail without replacing live trader state', () => {
  const { trader } = setup();
  trader.fixedUpdate(17);
  const before = trader.serialize();
  for (const invalid of [
    { ...before, version: 3 },
    { ...before, route: { ...route, systemId: 'elsewhere' } },
    { ...before, route: { ...route, destinationStationId: 'source' } },
    { ...before, credits: -1 },
    { ...before, travelSeconds: 0 },
    { ...before, intervalSeconds: NaN },
    { ...before, phase: 'teleporting' },
    { ...before, elapsedSeconds: 30 },
    { ...before, elapsedSeconds: -1 },
    { ...before, inventory: null },
    { ...before, inventory: { ...before.inventory, slots: [] } },
    { ...before, phase: 'returning' },
  ]) {
    assert.throws(() => trader.restore(invalid), TypeError);
    assert.deepEqual(trader.serialize(), before);
  }
  for (const delta of [-1, Infinity, NaN, Number.MAX_VALUE]) {
    assert.throws(() => trader.fixedUpdate(delta), TypeError);
    assert.deepEqual(trader.serialize(), before);
  }
});
