import test from 'node:test';
import assert from 'node:assert/strict';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import { StationTradeRoute, ROUTE_DOCKING_SECONDS } from '../src/game/economy/stationTradeRoute.js';
import { StationPortReservations, generateExteriorBays } from '../src/game/stations/stationLayout.js';

function setup() {
  const universe = {
    settledSystemIds: ['home', 'near'],
    stations: [
      { id: 'source', systemId: 'home' },
      { id: 'local', systemId: 'home' },
      { id: 'remote', systemId: 'near' },
    ],
    query: {
      findByIdentifier: id => ['home', 'near'].includes(id) ? { id } : null,
      calculateInterstellarDistance: (a, b) => a === b ? 0 : 5,
    },
  };
  const market = new StationMarket({ initialStockForStation: id => ({ iron: id === 'remote' ? 1 : 200 }) });
  const reservations = new Map(universe.stations.map(s => [s.id, new StationPortReservations(generateExteriorBays({ seed: 'seed', stationId: s.id }))]));
  const make = (route = { systemId: 'home', sourceStationId: 'source', destinationStationId: 'local' }) => new StationTradeRoute(market, route, {
    getReservations: id => reservations.get(id), universe,
    getStations: () => universe.stations,
    chooseProfitableGoods: true, interstellarEnabled: true,
  });
  return { universe, market, reservations, make, trader: make() };
}

test('buys, saves a jump, arrives and sells in a different system', () => {
  const ctx = setup();
  const t = ctx.trader;
  t.fixedUpdate(ROUTE_DOCKING_SECONDS);
  t.fixedUpdate(t.serviceRemaining);
  assert.equal(t.dockingPhase, 'departure');
  assert.equal(t.pendingInterstellarTrade.destinationStationId, 'remote');
  assert.equal(t.account.inventory.slots.filter(Boolean)[0].resource, 'iron');
  assert.equal(ctx.market.stations.has('remote'), false);
  t.fixedUpdate(ROUTE_DOCKING_SECONDS + 12);
  assert.equal(t.dockingPhase, 'jumping');
  const saved = structuredClone(t.serialize());
  const restored = ctx.make(saved.route);
  restored.restore(saved);
  assert.deepEqual(restored.serialize(), saved);
  restored.fixedUpdate(18);
  assert.equal(restored.route.systemId, 'near');
  assert.equal(restored.phase, 'selling');
  restored.fixedUpdate(ROUTE_DOCKING_SECONDS);
  assert.equal(restored.dockingPhase, 'docked');
  restored.fixedUpdate(restored.serviceRemaining);
  assert.equal(restored.phase, 'buying');
  assert.equal(restored.route.sourceStationId, 'remote');
  assert.equal(restored.account.inventory.slots.filter(Boolean).length, 0);
});

test('blocked sale retains the cargo until the remote market can pay', () => {
  const ctx = setup();
  const t = ctx.trader;
  t.fixedUpdate(30);
  t.fixedUpdate(t.serviceRemaining);
  t.fixedUpdate(60);
  assert.equal(t.phase, 'selling');
  t.fixedUpdate(30);
  const market = ctx.market.forStation('remote');
  market.credits = 0;
  const credits = t.account.credits;
  t.fixedUpdate(t.serviceRemaining);
  assert.equal(t.lastTradeResult.success, false);
  assert.equal(t.account.inventory.slots.filter(Boolean)[0].resource, 'iron');
  assert.equal(t.account.credits, credits);
  market.credits = 10000;
  t.fixedUpdate(t.intervalSeconds);
  assert.equal(t.phase, 'buying');
  assert.equal(t.account.inventory.slots.filter(Boolean).length, 0);
});

test('saved departure rejects an altered destination without replacing live state', () => {
  const ctx = setup();
  const t = ctx.trader;
  t.fixedUpdate(30);
  t.fixedUpdate(t.serviceRemaining);
  const saved = structuredClone(t.serialize());
  const bad = structuredClone(saved);
  bad.pendingInterstellarTrade.destinationStationId = 'missing';
  assert.throws(() => t.restore(bad), TypeError);
  assert.deepEqual(t.serialize(), saved);
});

test('a batched interstellar journey matches fixed steps', () => {
  const a = setup();
  const b = setup();
  for (let i = 0; i < 600; i++) a.trader.fixedUpdate(1);
  b.trader.fixedUpdate(600);
  assert.deepEqual(a.trader.serialize(), b.trader.serialize());
  assert.deepEqual(a.market.serialize(), b.market.serialize());
});
