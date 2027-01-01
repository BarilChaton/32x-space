import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import { StationMarket } from '../src/game/economy/stationMarket.js';
import { StationTradeRoute } from '../src/game/economy/stationTradeRoute.js';
import { ROUTE_DOCKING_SECONDS } from '../src/game/economy/stationTradeRoute.js';
import {
  generateExteriorBays,
  StationPortReservations,
} from '../src/game/stations/stationLayout.js';
import {
  DEFAULT_HOLDING_ALTITUDE_METRES,
  DEFAULT_ROUTE_SAFETY_MARGIN_METRES,
  StationTradeRouteVisual,
} from '../src/game/simulation/stationTradeRouteVisual.js';
import {
  planStationTradeRoute,
  sampleStationTradeRoute,
  stationRouteIsClear,
  StationTradeRoutePathError,
} from '../src/game/simulation/stationTradeRoutePath.js';
import { authoredShip } from '../test-support/shipExterior.mjs';
import { generateGameShipDesign } from '../src/game/ships/gameShip.js';
import enlargedPhantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };

const route = {
  systemId: 'settled',
  sourceStationId: 'source',
  destinationStationId: 'destination',
};
const RADIUS = 1_000_000;

function setup({ sharedBody = false, assetCatalogue = [], traderId = null } = {}) {
  const bodies = new Map([
    ['planet-a', new THREE.Vector3()],
    ['planet-b', new THREE.Vector3(5e9, 0, 0)],
  ]);
  const radii = new Map([
    ['planet-a', RADIUS],
    ['planet-b', RADIUS],
  ]);
  const station = (id, bodyId, offset) => ({
    id,
    bodyId,
    offset,
    group: new THREE.Group(),
    solidParts: [],
  });
  const stations = [
    station('source', 'planet-a', new THREE.Vector3(0, RADIUS + 100_000, 0)),
    station(
      'destination',
      sharedBody ? 'planet-a' : 'planet-b',
      new THREE.Vector3(0, (sharedBody ? -1 : 1) * (RADIUS + 100_000), 0),
    ),
  ];
  for (const item of stations) {
    item.group.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      item.offset.clone().normalize(),
    );
  }
  const market = new StationMarket();
  const reservations = new Map(
    stations.map((item) => [
      item.id,
      new StationPortReservations(
        generateExteriorBays({ seed: 'seed', stationId: item.id }),
      ),
    ]),
  );
  const demo = {
    engine: { scene: new THREE.Scene() },
    travel: {
      universe: { seed: 'seed', assetCatalogue },
      navigation: { currentSystemId: 'settled' },
      currentPresentation: {
        system: { id: 'settled' },
        presentation: {
          group: new THREE.Group(),
          safetyBodies: () =>
            [...radii].map(([id, radiusMetres]) => ({
              id,
              radiusMetres,
              position: { toVector3: () => bodies.get(id).clone() },
            })),
        },
      },
    },
    starterStation: stations[0],
    stationVisuals: { visuals: [stations[1]] },
    stationTradeRoute: new StationTradeRoute(market, route, {
      travelSeconds: 100,
      intervalSeconds: 10,
      traderId,
      getReservations: (stationId) => reservations.get(stationId),
    }),
    getRenderBodyPosition: (bodyId) => bodies.get(bodyId)?.clone() ?? null,
  };
  const visual = new StationTradeRouteVisual(demo);
  for (const item of stations) {
    item.bays = [
      ...demo.stationTradeRoute.getReservations(item.id).ports.values(),
    ];
  }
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
        new THREE.Vector3(
          0,
          DEFAULT_HOLDING_ALTITUDE_METRES,
          0,
        ).applyQuaternion(stations[index].group.quaternion),
      );
  return { demo, market, bodies, radii, stations, visual, frame, holding };
}

for (const enlarged of [false, true])
test(`${enlarged ? 'larger ship: ' : ''}authored AI haulers fit their reserved docking envelope and reproduce the dock pose after reload`, () => {
  const asset = authoredShip('hauler');
  if (enlarged) {
    asset.document = structuredClone(enlargedPhantom);
    asset.version = '2';
  }
  let id;
  for (let i = 0; i < 100; i++) {
    const candidate = `authored-trader-${i}`;
    if (generateGameShipDesign(`seed:${candidate}`, { family: 'hauler', assetCatalogue: [asset] }).exterior) {
      id = candidate;
      break;
    }
  }
  assert.ok(id);
  const f = setup({ assetCatalogue: [asset], traderId: id });
  const trader = f.demo.stationTradeRoute;
  trader.dockingPhase = 'docked';
  trader.bayId = f.stations[0].bays[0].id;
  const reservations = trader.getReservations(f.stations[0].id);
  assert.equal(reservations.reserve(trader.bayId, id, [24, 12, 24]), true);
  f.frame();
  assert.equal(f.visual.model.children.length, asset.document.parts.length);
  const bounds = new THREE.Box3().setFromObject(f.visual.model);
  const size = bounds.getSize(new THREE.Vector3());
  assert.ok(size.x < 24 && size.y < 12 && size.z < 24);
  const expectedPad = new THREE.Vector3(...f.stations[0].bays[0].position)
    .applyQuaternion(f.stations[0].group.quaternion).add(f.stations[0].group.position);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(f.stations[0].group.quaternion);
  assert.ok(bounds.getCenter(new THREE.Vector3()).sub(expectedPad).dot(up) > 0);
  const position = f.visual.model.position.clone();
  let disposed = 0;
  f.visual.model.traverse((mesh) => mesh.geometry?.addEventListener('dispose', () => disposed++));
  f.visual.clear();
  assert.equal(disposed, asset.document.parts.length);
  f.frame();
  assertNear(f.visual.model.position, position);
  assert.equal(reservations.owner(trader.bayId), id);
  f.visual.dispose();
});

test('larger ship AI docking reports undersized and obstructed ports instead of displaying unsafe entry', () => {
  const f = setup();
  const trader = f.demo.stationTradeRoute;
  trader.dockingPhase = 'docked';
  const station = f.stations[0];
  const bay = station.bays[0];
  trader.bayId = bay.id;
  const maxSize = bay.maxSize;
  const warnings = [];
  const warn = console.warn;
  try {
    console.warn = (message) => warnings.push(message);
    bay.maxSize = [1, 1, 1];
    f.frame();
    f.frame();
    assert.equal(f.visual.model.visible, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /PORT SIZE LIMIT/);
    bay.maxSize = maxSize;
    station.solidParts.push({
      position: new THREE.Vector3(...bay.position).add(new THREE.Vector3(0, 35, 0)),
      halfExtents: new THREE.Vector3(40, 1, 40),
    });
    f.frame();
    assert.equal(f.visual.model.visible, false);
    assert.match(warnings[1], /SHAFT BLOCKED/);
    station.solidParts.pop();
    f.frame();
    assert.equal(f.visual.model.visible, true);
  } finally {
    console.warn = warn;
    f.visual.dispose();
  }
});

function assertNear(actual, expected) {
  assert.ok(
    actual.distanceTo(expected) < 1e-3,
    `${actual.toArray()} != ${expected.toArray()}`,
  );
}

function startTravel(trader) {
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS);
  trader.fixedUpdate(trader.serviceRemaining);
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS);
}

test('phase and travel progress place the ship between the moving stations', () => {
  const { demo, bodies, visual, frame, holding } = setup();
  const trader = demo.stationTradeRoute;
  frame();
  assertNear(visual.model.position, holding(0));
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS / 2);
  frame();
  assert.notDeepEqual(visual.model.position.toArray(), holding(0).toArray());
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS / 2);
  frame();
  const bay = demo.starterStation.bays.find((item) => item.id === trader.bayId);
  const bounds = new THREE.Box3().setFromObject(visual.model);
  assert.ok(
    Math.abs(
      bounds.min.y -
        (demo.starterStation.group.position.y + bay.position[1] + 0.1),
    ) < 1e-3,
  );
  trader.fixedUpdate(trader.serviceRemaining);
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS);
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
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS);
  trader.fixedUpdate(trader.serviceRemaining);
  assert.equal(trader.dockingPhase, 'docked');
  demo.stationTradeRoute.market.forStation('destination').credits = 10_000;
  trader.fixedUpdate(10);
  trader.fixedUpdate(ROUTE_DOCKING_SECONDS);
  assert.equal(trader.phase, 'returning');
  trader.fixedUpdate(100 - 1e-6);
  frame();
  assertNear(visual.model.position, holding(0));
});

test('stations on one body are joined by a path that stays outside it', () => {
  const { demo, bodies, visual, frame } = setup({ sharedBody: true });
  startTravel(demo.stationTradeRoute);
  for (let step = 0; step < 10; step += 1) {
    demo.stationTradeRoute.fixedUpdate(9);
    frame();
    assert.ok(
      visual.model.position.distanceTo(bodies.get('planet-a')) >=
        RADIUS + DEFAULT_HOLDING_ALTITUDE_METRES - 1e-3,
    );
  }
});

function assertSegmentsClear(points, obstacles) {
  for (let index = 1; index < points.length; index += 1) {
    const segment = new THREE.Line3(points[index - 1], points[index]);
    for (const obstacle of obstacles) {
      const closest = segment.closestPointToPoint(
        obstacle.centre,
        true,
        new THREE.Vector3(),
      );
      assert.ok(closest.distanceTo(obstacle.centre) >= obstacle.radius - 1e-6);
    }
  }
}

test('complete same-body and different-body paths clear every spherical obstacle', () => {
  const obstacles = [
    { id: 'planet', centre: new THREE.Vector3(), radius: 120 },
    { id: 'moon', centre: new THREE.Vector3(500, 0, 0), radius: 100 },
    { id: 'star', centre: new THREE.Vector3(1000, 0, 0), radius: 150 },
  ];
  for (const [start, end] of [
    [new THREE.Vector3(-150, 0, 0), new THREE.Vector3(150, 0, 0)],
    [new THREE.Vector3(-150, 0, 0), new THREE.Vector3(1200, 0, 0)],
    [new THREE.Vector3(1200, 0, 0), new THREE.Vector3(-150, 0, 0)],
  ]) {
    const path = planStationTradeRoute(start, end, obstacles);
    assert.ok(path.length > 2);
    assert.deepEqual(path, planStationTradeRoute(start, end, obstacles));
    assertNear(path[0], start);
    assertNear(path.at(-1), end);
    assertSegmentsClear(path, obstacles);
    assert.equal(stationRouteIsClear(path, obstacles), true);
    for (let index = 0; index <= 100; index += 1) {
      const sample = sampleStationTradeRoute(path, index / 100);
      for (const obstacle of obstacles) {
        assert.ok(
          sample.position.distanceTo(obstacle.centre) >= obstacle.radius,
        );
      }
    }
  }
});

test('off-axis stations near their hosts have a clear detour at interplanetary scale', () => {
  const obstacles = [
    { centre: new THREE.Vector3(), radius: 1_000_000 },
    { centre: new THREE.Vector3(1e9, 0, 0), radius: 2_000_000 },
  ];
  const start = new THREE.Vector3(-56_767, -401_313, 1_001_062);
  const end = new THREE.Vector3(1_001_349_290, -895_048, -1_337_275);
  const path = planStationTradeRoute(start, end, obstacles);
  assertSegmentsClear(path, obstacles);
});

test('moving bodies replan the route and the nose follows its actual travel segment', () => {
  const { demo, bodies, radii, visual, frame } = setup();
  bodies.set('moon', new THREE.Vector3(2.5e9, 1e9, 0));
  radii.set('moon', 100_000_000);
  const trader = demo.stationTradeRoute;
  startTravel(trader);
  trader.fixedUpdate(50);
  frame();
  const before = visual.model.position.clone();
  bodies.get('moon').set(before.x, before.y, before.z);
  frame();
  assert.ok(
    visual.model.position.distanceTo(bodies.get('moon')) >=
      radii.get('moon') + DEFAULT_ROUTE_SAFETY_MARGIN_METRES,
  );
  assert.ok(visual.model.position.distanceTo(before) > radii.get('moon'));
  trader.elapsedSeconds = 40;
  frame();
  const position = visual.model.position.clone();
  const nose = new THREE.Vector3(0, 0, -1).applyQuaternion(
    visual.model.quaternion,
  );
  trader.elapsedSeconds += 0.01;
  frame();
  const actualDirection = visual.model.position
    .clone()
    .sub(position)
    .normalize();
  assert.ok(nose.dot(actualDirection) > 0.99999);
});

test('celestial obstacles use physical radii and rendered positions after rebasing', () => {
  const orbit = (semiMajorAxisAu, periodSeconds) => ({
    semiMajorAxisAu,
    periodSeconds,
    eccentricity: 0,
    inclinationRad: 0,
    ascendingNodeRad: 0,
    argumentOfPeriapsisRad: 0,
    meanAnomalyAtEpochRad: 0,
  });
  const solarSystem = {
    systemId: 'rendered',
    stars: [{ id: 'star', radiusSolar: 1 }],
    planets: [{ id: 'planet', radiusKm: 6371, orbit: orbit(1, 1_000_000) }],
    moons: [
      {
        id: 'moon',
        radiusKm: 1737,
        parentPlanetId: 'planet',
        orbit: orbit(0.002, 10_000),
      },
    ],
    rings: [],
    asteroidBelts: [],
  };
  const scene = new THREE.Scene();
  const presentation = new InterstellarSystemEnvironment({
    scene,
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
  });
  const record = { system: { id: 'rendered' }, presentation, elapsed: 100 };
  presentation.group.position.set(-50_000_000, 20_000_000, 7_000_000);
  const demo = {
    engine: { scene },
    travel: { currentPresentation: record },
    activeBodyId: 'planet',
    planetEntity: 123,
    getRenderBodyPosition: (id) =>
      presentation
        .renderPosition(id, record.elapsed)
        .add(new THREE.Vector3(300, 400, 500)),
  };
  const visual = new StationTradeRouteVisual(demo, {
    safetyMarginMetres: 4321,
  });
  try {
    const obstacles = visual.getObstacles(0.5);
    for (const [id, physicalRadius] of [
      ['star', 695_700_000],
      ['planet', 6_371_000],
      ['moon', 1_737_000],
    ]) {
      const obstacle = obstacles.find((item) => item.id === id);
      assert.equal(obstacle.radius, physicalRadius + 4321);
      const expected = presentation.renderPosition(id, record.elapsed);
      if (id === 'planet') expected.add(new THREE.Vector3(300, 400, 500));
      assertNear(obstacle.centre, expected);
    }
    record.elapsed += 200;
    const movedMoon = visual
      .getObstacles(0.5)
      .find((item) => item.id === 'moon');
    assert.ok(
      movedMoon.centre.distanceTo(
        obstacles.find((item) => item.id === 'moon').centre,
      ) > 1000,
    );
  } finally {
    visual.dispose();
    presentation.dispose();
  }
});

test('docking departure and arrival remain clear of moving station host bodies', () => {
  const { demo, bodies, radii, visual, frame } = setup();
  const trader = demo.stationTradeRoute;
  const assertClear = () => {
    bodies.get('planet-a').x += 20;
    bodies.get('planet-b').z += 15;
    frame();
    assert.equal(visual.model.visible, true);
    for (const [id, radius] of radii) {
      assert.ok(
        visual.model.position.distanceTo(bodies.get(id)) >=
          radius + DEFAULT_ROUTE_SAFETY_MARGIN_METRES,
      );
    }
  };
  for (let tick = 0; tick < 30; tick += 1) {
    trader.fixedUpdate(1);
    assertClear();
  }
  trader.fixedUpdate(trader.serviceRemaining);
  for (let tick = 0; tick < 30; tick += 1) {
    trader.fixedUpdate(1);
    assertClear();
  }
  trader.fixedUpdate(trader.travelSeconds);
  for (let tick = 0; tick < 30; tick += 1) {
    trader.fixedUpdate(1);
    assertClear();
  }
});

test('unsafe endpoints are reported instead of displaying an intersecting route', () => {
  assert.throws(
    () =>
      planStationTradeRoute(new THREE.Vector3(), new THREE.Vector3(100, 0, 0), [
        { centre: new THREE.Vector3(), radius: 10 },
      ]),
    StationTradeRoutePathError,
  );
  const { visual, frame } = setup();
  visual.safetyMarginMetres = 200_000;
  const warnings = [];
  const originalWarn = console.warn;
  try {
    console.warn = (message) => warnings.push(message);
    frame();
    frame();
    assert.equal(visual.model.visible, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /safety margin/);
    visual.safetyMarginMetres = 20_000;
    frame();
    assert.equal(visual.model.visible, true);
  } finally {
    console.warn = originalWarn;
  }
});

test('a celestial obstruction in the docking corridor hides the unsafe visual', () => {
  const { demo, bodies, radii, visual, frame } = setup();
  visual.safetyMarginMetres = 0;
  bodies.set('obstruction', new THREE.Vector3(0, RADIUS + 100_280, 0));
  radii.set('obstruction', 10);
  demo.stationTradeRoute.fixedUpdate(1);
  const warnings = [];
  const originalWarn = console.warn;
  try {
    console.warn = (message) => warnings.push(message);
    frame();
    assert.equal(visual.model.visible, false);
    assert.match(warnings[0], /docking path/);
    bodies.get('obstruction').x = 100_000;
    frame();
    assert.equal(visual.model.visible, true);
  } finally {
    console.warn = originalWarn;
  }
});

test('loading during an obstructed travel leg reproduces the same route pose', () => {
  const original = setup();
  const loaded = setup();
  for (const context of [original, loaded]) {
    context.bodies.set('moon', new THREE.Vector3(2.5e9, RADIUS + 100_500, 0));
    context.radii.set('moon', 100_000_000);
  }
  startTravel(original.demo.stationTradeRoute);
  original.demo.stationTradeRoute.fixedUpdate(37);
  original.frame();
  const saved = structuredClone({
    trader: original.demo.stationTradeRoute.serialize(),
    market: original.market.serialize(),
  });
  loaded.market.restore(saved.market);
  loaded.demo.stationTradeRoute.restore(saved.trader);
  loaded.frame();
  assertNear(loaded.visual.model.position, original.visual.model.position);
  assert.ok(
    loaded.visual.model.quaternion.angleTo(original.visual.model.quaternion) <
      1e-6,
  );
  assert.deepEqual(loaded.demo.stationTradeRoute.serialize(), saved.trader);
  assert.deepEqual(loaded.market.serialize(), saved.market);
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
  const replacement = new StationTradeRoute(loaded.market, route, {
    getReservations: loaded.demo.stationTradeRoute.getReservations,
  });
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

test('a trader is hidden during a jump and reappears afterwards', () => {
  const { demo, visual, frame } = setup();

  try {
    frame();
    assert.ok(visual.model);
    assert.equal(visual.model.visible, true);

    // Represent a jump in progress without advancing the simulation.
    demo.stationTradeRoute.traderJump = {
      jump: { destinationSystemId: 'another-system' },
    };

    frame();
    assert.equal(visual.model, null);

    demo.stationTradeRoute.traderJump.jump = null;

    frame();
    assert.ok(visual.model);
    assert.equal(visual.model.visible, true);
  } finally {
    visual.dispose();
  }
});

test('arrival at a station renders even when the origin is in another system', () => {
  const { demo, visual, frame } = setup();
  try {
    demo.stationTradeRoute.route.sourceStationId = 'other-system-station';
    demo.stationTradeRoute.phase = 'selling';
    demo.stationTradeRoute.dockingPhase = 'waiting';
    frame();
    assert.ok(visual.model);
    assert.equal(visual.model.visible, true);
  } finally { visual.dispose(); }
});
