import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import { StationTradeRoute } from '../src/game/economy/stationTradeRoute.js';
import {
  DEFAULT_HOLDING_ALTITUDE_METRES,
  StationTradeRouteVisual,
} from '../src/game/simulation/stationTradeRouteVisual.js';

const route = {
  systemId: 'settled',
  sourceStationId: 'source',
  destinationStationId: 'destination',
};
const RADIUS = 1_000_000;

function setup({ sharedBody = false } = {}) {
  const bodies = new Map([
    ['planet-a', new THREE.Vector3()],
    ['planet-b', new THREE.Vector3(5e9, 0, 0)],
  ]);
  const station = (id, bodyId, offset) => ({
    id,
    bodyId,
    offset,
    group: new THREE.Group(),
  });
  const stations = [
    station('source', 'planet-a', new THREE.Vector3(0, RADIUS, 0)),
    station(
      'destination',
      sharedBody ? 'planet-a' : 'planet-b',
      new THREE.Vector3(0, sharedBody ? -RADIUS : RADIUS, 0),
    ),
  ];
  const market = new StationMarket();
  const demo = {
    engine: { scene: new THREE.Scene() },
    travel: {
      universe: { seed: 'seed' },
      navigation: { currentSystemId: 'settled' },
      currentPresentation: { system: { id: 'settled' } },
    },
    starterStation: stations[0],
    stationVisuals: { visuals: [stations[1]] },
    stationTradeRoute: new StationTradeRoute(market, route, {
      travelSeconds: 100,
      intervalSeconds: 10,
    }),
    getRenderBodyPosition: (bodyId) => bodies.get(bodyId)?.clone() ?? null,
  };
  const visual = new StationTradeRouteVisual(demo);
  const frame = () => {
    for (const item of stations) {
      item.group.position.copy(bodies.get(item.bodyId)).add(item.offset);
    }
    visual.update(1);
  };
  const holding = (index) =>
    stations[index].group.position
      .clone()
      .add(
        stations[index].offset
          .clone()
          .setLength(DEFAULT_HOLDING_ALTITUDE_METRES),
      );
  return { demo, market, bodies, stations, visual, frame, holding };
}

function assertNear(actual, expected) {
  assert.ok(
    actual.distanceTo(expected) < 1e-3,
    `${actual.toArray()} != ${expected.toArray()}`,
  );
}

test('phase and travel progress place the ship between the moving stations', () => {
  const { demo, bodies, visual, frame, holding } = setup();
  const trader = demo.stationTradeRoute;
  frame();
  assertNear(visual.model.position, holding(0));
  trader.fixedUpdate(10);
  frame();
  assertNear(visual.model.position, holding(0));
  trader.fixedUpdate(50);
  bodies.get('planet-b').set(5e9, 0, 3e8);
  frame();
  assertNear(
    visual.model.position,
    holding(0).add(holding(1)).multiplyScalar(0.5),
  );
  const nose = new THREE.Vector3(0, 0, -1).applyQuaternion(
    visual.model.quaternion,
  );
  assert.ok(nose.dot(holding(1).sub(holding(0)).normalize()) > 0.999);

  demo.stationTradeRoute.market.forStation('destination').credits = 0;
  trader.fixedUpdate(50);
  frame();
  assert.equal(trader.phase, 'selling');
  assertNear(visual.model.position, holding(1));
  demo.stationTradeRoute.market.forStation('destination').credits = 10_000;
  trader.fixedUpdate(10);
  assert.equal(trader.phase, 'returning');
  trader.fixedUpdate(100 - 1e-6);
  frame();
  assertNear(visual.model.position, holding(0));
});

test('stations on one body are joined by an arc that stays outside it', () => {
  const { demo, bodies, visual, frame } = setup({ sharedBody: true });
  demo.stationTradeRoute.fixedUpdate(10);
  for (let step = 0; step < 10; step += 1) {
    demo.stationTradeRoute.fixedUpdate(9);
    frame();
    assert.ok(
      visual.model.position.distanceTo(bodies.get('planet-a')) >=
        RADIUS + DEFAULT_HOLDING_ALTITUDE_METRES - 1e-3,
    );
  }
});

test('a loaded route reproduces the pose without touching trader or markets', () => {
  const original = setup();
  original.demo.stationTradeRoute.fixedUpdate(45);
  original.frame();
  const saved = JSON.parse(
    JSON.stringify({
      market: original.market.serialize(),
      trader: original.demo.stationTradeRoute.serialize(),
    }),
  );
  const loaded = setup();
  loaded.frame();
  const model = loaded.visual.model;
  loaded.market.restore(saved.market);
  const replacement = new StationTradeRoute(loaded.market, route);
  replacement.restore(saved.trader);
  loaded.demo.stationTradeRoute = replacement;
  loaded.frame();
  loaded.frame();

  assert.strictEqual(loaded.visual.model, model);
  assert.equal(loaded.demo.engine.scene.children.length, 1);
  assertNear(model.position, original.visual.model.position);
  assert.ok(model.quaternion.angleTo(original.visual.model.quaternion) < 1e-6);
  assert.deepEqual(replacement.serialize(), saved.trader);
  assert.deepEqual(loaded.market.serialize(), saved.market);
});

test('leaving the system or disposing releases the ship; returning recreates it', () => {
  const { demo, visual, frame } = setup();
  const scene = demo.engine.scene;
  const watch = () => {
    const pending = new Set();
    visual.model.traverse((object) => {
      for (const resource of [object.geometry, object.material]) {
        if (!resource || pending.has(resource)) continue;
        pending.add(resource);
        resource.addEventListener('dispose', () => pending.delete(resource));
      }
    });
    assert.ok(pending.size > 0);
    return pending;
  };
  const shape = () =>
    visual.model.children.map((child) => [
      child.geometry.type,
      child.position.toArray(),
      child.material.color.getHex(),
    ]);

  frame();
  const design = shape();
  let pending = watch();
  demo.travel.navigation.currentSystemId = 'elsewhere';
  frame();
  assert.equal(scene.children.length, 0);
  assert.equal(pending.size, 0);

  demo.stationTradeRoute.fixedUpdate(30);
  demo.travel.navigation.currentSystemId = 'settled';
  frame();
  assert.equal(scene.children.length, 1);
  assert.deepEqual(shape(), design);

  pending = watch();
  visual.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(pending.size, 0);
});
