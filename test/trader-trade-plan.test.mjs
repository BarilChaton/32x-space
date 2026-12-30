import test from 'node:test';
import assert from 'node:assert/strict';

import { StationMarket } from '../src/game/economy/stationMarket.js';
import { StationTradeRoute } from '../src/game/economy/stationTradeRoute.js';

test('a route trader can preview an interstellar trade without changing state', () => {
  const universe = {
    settledSystemIds: ['home', 'nearby'],
    stations: [
      { id: 'source', systemId: 'home' },
      { id: 'local', systemId: 'home' },
      { id: 'remote', systemId: 'nearby' },
    ],
    query: {
      findByIdentifier: (id) =>
        ['home', 'nearby'].includes(id) ? { id } : null,
      calculateInterstellarDistance: (from, to) =>
        from === to ? 0 : 5,
    },
  };

  const market = new StationMarket({
    initialStockForStation: (stationId) => ({
      iron: stationId === 'remote' ? 1 : 200,
    }),
  });

  const trader = new StationTradeRoute(
    market,
    {
      systemId: 'home',
      sourceStationId: 'source',
      destinationStationId: 'local',
    },
    {
      universe,
      getReservations: () => {
        throw new Error('Planning should not access docking bays');
      },
    },
  );

  const traderBefore = structuredClone(trader.serialize());
  const marketBefore = structuredClone(market.serialize());

  const plan = trader.planNextTrade({ jumpRangeLy: 12 });

  assert.equal(plan?.kind, 'interstellar');
  assert.equal(plan.destinationSystemId, 'nearby');
  assert.equal(plan.destinationStationId, 'remote');
  assert.deepEqual(trader.serialize(), traderBefore);
  assert.deepEqual(market.serialize(), marketBefore);
  assert.equal(market.stations.has('remote'), false);

  assert.throws(
    () =>
      trader.planNextTrade({
        jumpRangeLy: 12,
        jumpDurationSeconds: 0,
      }),
    /Invalid trader jump configuration/,
  );

  assert.deepEqual(trader.serialize(), traderBefore);
  assert.deepEqual(market.serialize(), marketBefore);
});