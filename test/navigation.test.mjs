import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  AstronomicalCoordinateSystem,
  SegmentedPosition,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { InputManager } from '../src/engine/input/inputManager.js';
import { World } from '../src/engine/ecs/world.js';
import { NavigableStarfield } from '../src/engine/rendering/navigableStarfield.js';
import {
  NavigationHud,
  projectNavigationMarker,
} from '../src/game/navigation/navigationHud.js';
import { NavigationState } from '../src/game/navigation/navigationState.js';
import { LocalSystemMap } from '../src/game/navigation/localSystemMap.js';
import { SectorNavigationDemo } from '../src/demos/sectorNavigationDemo.js';
import { SectorMap } from '../src/game/navigation/sectorMap.js';
import { CruiseDriveSystem } from '../src/game/travel/cruiseDriveSystem.js';
import { JumpDriveSystem } from '../src/game/travel/jumpDriveSystem.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../src/game/travel/propulsionState.js';
import {
  calculateStarDirection,
  StarTargetingSystem,
} from '../src/game/navigation/starTargetingSystem.js';
import { UniverseQuery } from '../src/game/universe/universeQuery.js';
import { createBrowserWindow } from '../test-support/browserWindow.mjs';

test('navigation speed readout identifies surface and system velocity references', () => {
  const travel = { velocity: 8, velocityReference: 'SURFACE planet' };
  const hud = {
    getTravelStatus: () => travel,
    travelReadout: {},
    debugReadout: {},
    scaleReadout: {},
    navigation: { currentSystem: { name: 'home' } },
  };
  NavigationHud.prototype.updateTravelReadout.call(hud);
  assert.match(
    hud.travelReadout.textContent,
    /VELOCITY 8.0 M\/S \/ SURFACE planet/,
  );
  travel.velocity = 40_436;
  travel.velocityReference = 'SYSTEM';
  NavigationHud.prototype.updateTravelReadout.call(hud);
  assert.match(
    hud.travelReadout.textContent,
    /VELOCITY 40436.0 M\/S \/ SYSTEM/,
  );
  travel.cruiseSpeed = 20_000;
  travel.cruiseInfluenceName = 'Untargeted Moon';
  travel.cruiseLockName = 'Target Planet';
  NavigationHud.prototype.updateTravelReadout.call(hud);
  assert.match(
    hud.travelReadout.textContent,
    /CRUISE 20000.0 M\/S \/ INFLUENCE Untargeted Moon/,
  );
  assert.match(hud.travelReadout.textContent, /CRUISE LOCK Target Planet/);
  travel.warning = 'ALIGN SHIP TO TARGET';
  NavigationHud.prototype.updateTravelReadout.call(hud);
  assert.match(hud.travelReadout.textContent, /WARNING ALIGN SHIP TO TARGET/);
});

function createUniverse() {
  const systems = [
    system('home', [0, 0, 0], ['G']),
    system('forward', [0, 0, -4], ['K', 'M']),
    system('nearby-angle', [-0.5, 0, -4], ['F']),
    system('far', [0, 0, -10], ['A']),
  ];
  const universe = {
    universeId: 'navigation-test-universe',
    masterSeed: 'navigation-test-seed',
    generatorVersions: {
      universe: '1',
      sector: '1',
      stars: '1',
      solarSystems: '1',
    },
    configuration: { starSystemCount: systems.length },
    systems,
    config: { baselineJumpRangeLy: 5, sectorDiameterLy: 20 },
  };
  universe.query = new UniverseQuery(universe);
  return universe;
}

function system(id, positionLy, classifications) {
  return {
    id,
    name: id.toUpperCase(),
    positionLy,
    stars: classifications.map((spectralClassification, index) => ({
      id: `${id}:star-${index}`,
      color: '#fff4c2',
      luminositySolar: 1 + index,
      spectralClassification,
    })),
    starCount: classifications.length,
  };
}

test('astronomical star directions follow frame rotation and ignore local floating-origin shifts', () => {
  const universe = createUniverse();
  const coordinates = new AstronomicalCoordinateSystem();
  const expected = new THREE.Vector3(0, 0, -1);
  const direction = calculateStarDirection(
    coordinates,
    universe,
    'home',
    'forward',
  );
  assert.ok(direction.distanceTo(expected) < 1e-10);

  coordinates.setFramePose('sector', {
    rotation: new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI / 2,
    ),
  });
  const rotated = calculateStarDirection(
    coordinates,
    universe,
    'home',
    'forward',
  );
  assert.ok(rotated.distanceTo(new THREE.Vector3(-1, 0, 0)) < 1e-10);

  const world = new World();
  const entity = world.createEntity();
  const transform = world.addComponent(
    entity,
    new TransformComponent({
      position: new THREE.Vector3(500, 300, -200),
    }),
  );
  const origin = new FloatingOriginSystem(world, { automatic: false });
  origin.rebase(new THREE.Vector3(400, 200, -100));
  assert.deepEqual(transform.position.toArray(), [100, 100, -100]);
  assert.deepEqual(
    calculateStarDirection(coordinates, universe, 'home', 'forward').toArray(),
    rotated.toArray(),
  );
  origin.dispose();
  world.dispose();
});

test('targeting uses angular tolerance, hysteresis, and ship orientation', () => {
  const universe = createUniverse();
  const navigation = new NavigationState(universe);
  const coordinates = new AstronomicalCoordinateSystem();
  const targeting = new StarTargetingSystem(universe, coordinates, navigation, {
    toleranceDegrees: 2,
    hysteresisDegrees: 1,
  });
  const aligned = new THREE.Quaternion();
  assert.equal(targeting.update(aligned).id, 'forward');
  assert.equal(targeting.directions.has('far'), false);
  assert.ok(targeting.getAngle('far', aligned) < 1e-10);

  const withinHysteresis = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    THREE.MathUtils.degToRad(2.5),
  );
  assert.equal(targeting.update(withinHysteresis).id, 'forward');
  const outsideHysteresis = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    THREE.MathUtils.degToRad(3.2),
  );
  assert.equal(targeting.update(outsideHysteresis), null);
});

test('HUD markers use camera FOV and viewport projection, with bounded offscreen arrows', () => {
  const direction = new THREE.Vector3(
    Math.sin(THREE.MathUtils.degToRad(20)),
    0,
    -Math.cos(THREE.MathUtils.degToRad(20)),
  );
  const wideCamera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
  const largeViewport = projectNavigationMarker(
    direction,
    wideCamera,
    1600,
    900,
  );
  const smallViewport = projectNavigationMarker(
    direction,
    wideCamera,
    800,
    450,
  );
  assert.equal(largeViewport.onScreen, true);
  assert.ok(Math.abs(largeViewport.x / 1600 - smallViewport.x / 800) < 1e-10);
  assert.ok(Math.abs(largeViewport.y / 900 - smallViewport.y / 450) < 1e-10);

  const narrowCamera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1000);
  const narrowProjection = projectNavigationMarker(
    direction,
    narrowCamera,
    1600,
    900,
  );
  assert.ok(narrowProjection.x > largeViewport.x);
  const offscreen = projectNavigationMarker(
    new THREE.Vector3(1, 0.2, -0.01).normalize(),
    wideCamera,
    800,
    450,
  );
  assert.equal(offscreen.onScreen, false);
  assert.ok(offscreen.x >= 1 && offscreen.x <= 799);
  assert.ok(offscreen.y >= 1 && offscreen.y <= 449);
});

test('navigation confirmation, range, discovery, and destinations share stable system IDs', () => {
  const universe = createUniverse();
  const navigation = new NavigationState(universe);
  navigation.setCandidate('forward');
  assert.equal(navigation.confirmCandidate().id, 'forward');
  assert.equal(navigation.destinationId, 'forward');
  assert.equal(navigation.isWithinJumpRange('forward'), true);
  assert.equal(navigation.isWithinJumpRange('far'), false);
  navigation.setCurrentSystem('forward');
  assert.equal(navigation.isDiscovered('forward'), true);
  assert.equal(navigation.destinationId, null);
  assert.throws(
    () => navigation.setDestination('decorative-star'),
    /Unknown star system/,
  );
  navigation.clearDestination();
  assert.equal(navigation.destination, null);
});

test('binary and trinary stellar systems each have one navigable starfield point', () => {
  const universe = createUniverse();
  const scene = new THREE.Scene();
  const coordinates = new AstronomicalCoordinateSystem();
  const starfield = new NavigableStarfield({
    scene,
    universe,
    directionForSystem: (fromId, toId) =>
      calculateStarDirection(coordinates, universe, fromId, toId),
    decorativeStarCount: 8,
  });
  starfield.setCurrentSystem('home');
  assert.equal(starfield.systemIds.length, universe.systems.length - 1);
  assert.equal(starfield.systemIds.filter((id) => id === 'forward').length, 1);
  assert.equal(starfield.points.geometry.getAttribute('position').count, 3);
  assert.equal(starfield.decoration.userData.selectable, false);
  const oldDecoration = starfield.decoration;
  let decorationGeometryDisposed = false;
  oldDecoration.geometry.addEventListener(
    'dispose',
    () => (decorationGeometryDisposed = true),
  );
  starfield.setRadius(25_000);
  assert.equal(starfield.radius, 25_000);
  assert.equal(decorationGeometryDisposed, true);
  assert.ok(
    Math.abs(
      Math.hypot(
        starfield.decoration.geometry.getAttribute('position').getX(0),
        starfield.decoration.geometry.getAttribute('position').getY(0),
        starfield.decoration.geometry.getAttribute('position').getZ(0),
      ) - 25_000,
    ) < 0.01,
  );
  starfield.setCurrentSystem('forward');
  assert.equal(starfield.systemIds.length, universe.systems.length - 1);
  assert.equal(starfield.systemIds.includes('home'), true);
  const geometry = starfield.geometry;
  const material = starfield.material;
  let geometryDisposed = false;
  let materialDisposed = false;
  geometry.addEventListener('dispose', () => (geometryDisposed = true));
  material.addEventListener('dispose', () => (materialDisposed = true));
  starfield.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(geometryDisposed, true);
  assert.equal(materialDisposed, true);
});

test('navigation state persists in gameState and safely rejects invalid identifiers', () => {
  const universe = createUniverse();
  const navigation = new NavigationState(universe);
  navigation.setCurrentSystem('forward');
  navigation.setDestination('far');
  navigation.setCandidate('nearby-angle');
  const saveState = navigation.toGameState({ unrelated: { retained: true } });
  assert.equal(saveState.unrelated.retained, true);

  const restored = new NavigationState(universe);
  assert.equal(restored.restoreGameState(saveState), true);
  assert.equal(restored.currentSystemId, 'forward');
  assert.equal(restored.destinationId, 'far');
  assert.deepEqual([...restored.discoveredIds].sort(), ['forward', 'home']);
  assert.equal(restored.candidateId, null);

  const solarGeneratorUpgrade = JSON.parse(JSON.stringify(saveState));
  universe.generatorVersions.solarSystems = '2';
  assert.equal(restored.restoreGameState(solarGeneratorUpgrade), true);
  universe.generatorVersions.sector = '2';
  assert.equal(restored.restoreGameState(solarGeneratorUpgrade), false);
  universe.generatorVersions.sector = '1';

  saveState.navigation.destinationId = 'outdated-system';
  saveState.navigation.currentSystemId = 'outdated-current';
  saveState.navigation.discoveredSystemIds.push('removed-system');
  assert.equal(restored.restoreGameState(saveState), true);
  assert.equal(restored.currentSystemId, 'home');
  assert.equal(restored.destinationId, null);
  assert.deepEqual([...restored.discoveredIds].sort(), ['forward', 'home']);
  assert.equal(
    restored.restoreGameState({ navigation: { version: 1 } }),
    false,
  );
  const mismatchedUniverse = createUniverse();
  mismatchedUniverse.configuration.starSystemCount += 1;
  assert.equal(
    new NavigationState(mismatchedUniverse).restoreGameState(saveState),
    false,
  );
});

test('input context switching clears flight actions and held map controls release normally', () => {
  const previousWindow = globalThis.window;
  globalThis.window = createBrowserWindow();
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const input = new InputManager(canvas, {
    gamepad: { getGamepads: () => [] },
  });
  input.registerContext('flight', {
    thrust: [{ type: 'key', code: 'KeyW' }],
  });
  input.registerContext('map', {
    mapNext: [{ type: 'key', code: 'ArrowRight' }],
  });
  input.activateContext('flight');
  const keyDown = new Event('keydown');
  Object.defineProperty(keyDown, 'code', { value: 'KeyW' });
  window.dispatchEvent(keyDown);
  input.beginStep();
  assert.equal(input.getAction('thrust').held, true);
  input.activateContext('map');
  assert.equal(input.getAction('thrust').held, false);
  const mapKeyDown = new Event('keydown');
  Object.defineProperty(mapKeyDown, 'code', { value: 'ArrowRight' });
  window.dispatchEvent(mapKeyDown);
  input.beginStep();
  assert.equal(input.getAction('mapNext').held, true);
  input.activateContext('flight');
  const mapKeyUp = new Event('keyup');
  Object.defineProperty(mapKeyUp, 'code', { value: 'ArrowRight' });
  window.dispatchEvent(mapKeyUp);
  input.activateContext('map');
  input.beginStep();
  assert.equal(input.getAction('mapNext').held, false);
  const keyUp = new Event('keyup');
  Object.defineProperty(keyUp, 'code', { value: 'KeyW' });
  window.dispatchEvent(keyUp);
  input.endStep();
  input.beginStep();
  assert.equal(input.getAction('mapNext').released, false);
  input.dispose();
  globalThis.window = previousWindow;
});

test('decorative stars cannot be confirmed as destinations', () => {
  const navigation = new NavigationState(createUniverse());
  assert.throws(
    () => navigation.setCandidate('decorative-1'),
    /Unknown star system/,
  );
  assert.equal(navigation.confirmCandidate(), null);
});

test('local markers show only the selected destination outside cruise', () => {
  const previousDocument = globalThis.document;
  const container = { append() {} };
  globalThis.document = {
    createElement: () => ({
      dataset: {},
      style: {},
      classList: { toggle() {} },
      remove() {},
    }),
  };
  try {
    const targets = [
      {
        id: 'target',
        name: 'Target',
        kind: 'STATION',
        direction: new THREE.Vector3(0, 0, 1),
        distanceMetres: 5,
      },
      {
        id: 'other',
        name: 'Other',
        kind: 'STAR',
        primary: true,
        direction: new THREE.Vector3(0, 0, -1),
        distanceMetres: 10,
      },
    ];
    const hud = {
      getLocalTargets: () => targets,
      localMarkers: new Map(),
      root: {
        clientWidth: 800,
        clientHeight: 600,
        querySelector: () => container,
      },
    };
    const camera = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 1000);
    const update = (state, id) =>
      NavigationHud.prototype.updateLocalMarkers.call(hud, camera, {
        state,
        localDestination: id ? { id } : null,
      });
    update('Conventional flight', 'target');
    assert.equal(hud.localMarkers.get('target').hidden, false);
    assert.equal(hud.localMarkers.get('other').hidden, true);
    update('Cruise travel', 'target');
    assert.equal(hud.localMarkers.get('other').hidden, false);
    update('Cooldown', null);
    assert.equal(hud.localMarkers.get('target').hidden, true);
    targets.splice(0, 1);
    update('Cruise travel', null);
    assert.equal(hud.localMarkers.has('target'), false);
  } finally {
    globalThis.document = previousDocument;
  }
});

test('interstellar markers yield to a selected local target outside cruise', () => {
  const destination = { id: 'destination', name: 'Destination', stars: [] };
  const candidate = { id: 'candidate', name: 'Candidate', stars: [] };
  let travel = { state: 'Conventional flight', localDestination: null };
  const calls = [];
  const hud = {
    navigation: {
      destination,
      candidate,
      distanceTo: () => 1,
      isDiscovered: () => true,
      isWithinJumpRange: () => true,
    },
    getTravelStatus: () => travel,
    readout: {},
    device: {},
    candidateMarker: 'candidate',
    destinationMarker: 'destination',
    updateTravelReadout() {},
    updateLocalMarkers() {},
    positionMarker: (marker, system) =>
      calls.push([marker, system?.id ?? null]),
  };
  const update = () =>
    NavigationHud.prototype.update.call(
      hud,
      'keyboard',
      {},
      { getAngle: () => 0 },
      {},
    );
  update();
  assert.deepEqual(calls.splice(0), [
    ['candidate', null],
    ['destination', 'destination'],
  ]);
  travel = {
    state: 'Conventional flight',
    localDestination: { id: 'station' },
  };
  update();
  assert.deepEqual(calls.splice(0), [
    ['candidate', null],
    ['destination', null],
  ]);
  travel.state = 'Cruise travel';
  update();
  assert.deepEqual(calls, [
    ['candidate', 'candidate'],
    ['destination', 'destination'],
  ]);
});

test('local map selects shared targets in 3D and schematic views and refreshes on system change', () => {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => ({}) };
  try {
    const star = { id: 'star', name: 'Star' };
    const station = {
      id: 'station',
      name: 'Station',
      systemId: 'home',
      bodyId: 'star',
    };
    const record = {
      system: { id: 'home' },
      solarSystem: { stars: [star], planets: [], moons: [] },
      elapsed: 0,
    };
    let activeRecord = record;
    const selections = [];
    const noop = () => {};
    const map = Object.assign(Object.create(LocalSystemMap.prototype), {
      universe: { stations: [station] },
      getRecord: () => activeRecord,
      getStationDestination: () => ({ positionAu: [0.8, 0, 0] }),
      getSelectedDestinationId: () => null,
      getShipPositionAu: () => null,
      setLocalDestination: (id) => (selections.push(id), true),
      clearLocalDestination: () => (selections.push(null), true),
      bodyList: { replaceChildren: noop, append: noop, value: '' },
      destinationText: {},
      orbitPaths: new Map(),
      context: {
        fillRect: noop,
        beginPath: noop,
        arc: noop,
        fill: noop,
        stroke: noop,
        strokeRect: noop,
        fillText: noop,
      },
      canvas: {
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 800,
          height: 600,
        }),
        setAttribute: noop,
      },
      root: {
        querySelector: () => ({
          getBoundingClientRect: () => ({ bottom: 60 }),
        }),
      },
      yaw: 0,
      pitch: 0,
      zoom: 1,
      pan: { x: 0, y: 0 },
      viewMode: '3d',
    });
    map.setRecord(record);
    map.draw(800, 600);
    const point = map.projected.find((entry) => entry.system.id === station.id);
    assert.ok(point);
    map.selectAt(point.x, point.y);
    assert.equal(selections.at(-1), 'station');
    let actions = { mapPrevious: true, mapConfirm: true };
    map.fixedUpdate(0, {
      getAction: (name) => ({ value: 0, pressed: !!actions[name] }),
    });
    assert.equal(selections.at(-1), 'star');
    map.toggleView();
    map.draw(800, 600);
    const row = map.projected.find((entry) => entry.system.id === 'station');
    map.selectAt(row.x, row.y);
    assert.equal(selections.at(-1), 'station');
    actions = { mapPrevious: true, mapConfirm: true };
    map.fixedUpdate(0, {
      getAction: (name) => ({ value: 0, pressed: !!actions[name] }),
    });
    assert.equal(selections.at(-1), 'star');
    actions = { mapNext: true, mapConfirm: true };
    map.fixedUpdate(0, {
      getAction: (name) => ({ value: 0, pressed: !!actions[name] }),
    });
    assert.equal(selections.at(-1), 'station');
    assert.match(map.destinationText.textContent, /STATION CRUISE UNAVAILABLE/);
    map.buttonClick({
      target: { closest: () => ({ dataset: { action: 'clear' } }) },
    });
    assert.equal(selections.at(-1), null);
    assert.equal(map.selectedId, null);
    map.fixedUpdate(0, {
      getAction: (name) => ({ value: 0, pressed: name === 'mapClear' }),
    });
    assert.equal(map.destinationText.textContent, 'TARGET CLEARED');
    activeRecord = {
      system: { id: 'away' },
      solarSystem: { stars: [{ id: 'other' }], planets: [], moons: [] },
      elapsed: 0,
    };
    map.draw(800, 600);
    assert.deepEqual(
      map.bodies.map(({ body }) => body.id),
      ['other'],
    );
    assert.equal(map.selectedId, 'other');
    assert.equal(
      map.projected.some((entry) => entry.system.id === 'station'),
      false,
    );
  } finally {
    globalThis.document = previousDocument;
  }
});

test('system entry clears old local targets without clearing interstellar targets', () => {
  const drive = { destinationId: 'old-station', destinationName: 'Station' };
  const demo = {
    navigation: { currentSystemId: 'away', setCandidate() {} },
    observedCurrentSystemId: 'home',
    world: { getComponent: () => drive },
    flight: { entity: 1 },
    getCruiseDestination: (id) => (id === 'old-station' ? { id } : null),
    localMapDestinationId: 'old-station',
    targeting: { refresh() {} },
    starfield: { setCurrentSystem() {} },
    systemEnvironments: new Map(),
  };
  SectorNavigationDemo.prototype.syncCurrentSystem.call(demo);
  assert.equal(drive.destinationId, null);
  assert.equal(demo.localMapDestinationId, null);
  drive.destinationId = 'interstellar';
  demo.navigation.currentSystemId = 'next';
  SectorNavigationDemo.prototype.syncCurrentSystem.call(demo);
  assert.equal(drive.destinationId, 'interstellar');
});

function localTargetFixture() {
  const universe = createUniverse();
  const navigation = new NavigationState(universe);
  const coordinates = new AstronomicalCoordinateSystem();
  const world = new World();
  const entity = world.createEntity('ship');
  world.addComponent(entity, new TransformComponent());
  const drive = world.addComponent(entity, new PropulsionStateComponent());
  const planet = { id: 'planet', name: 'Planet' };
  const station = { id: 'station', name: 'Station' };
  const destinations = new Map(
    [planet, station].map((body) => [
      body.id,
      {
        ...body,
        frameId: 'stellar',
        position: new SegmentedPosition([0, 0, -1000]),
        radiusMetres: 0,
      },
    ]),
  );
  const cruise = new CruiseDriveSystem({
    coordinates,
    getDestination: (id) => destinations.get(id) ?? null,
  });
  cruise.initialize(world);
  const jump = new JumpDriveSystem({
    navigation,
    transitions: { transition: async () => {} },
    prepareDestination: async () => 'destination',
    sourceEnvironmentForSystem: () => 'source',
    entitiesForTransfer: () => [entity],
    getDepartureDistanceMetres: () => 1_000_000,
    getAlignmentAngle: () => 0,
    config: { jumpRangeLy: 5, minimumSafeDepartureDistanceMetres: 1 },
  });
  jump.initialize(world);
  let localCandidate = planet;
  const demo = Object.assign(Object.create(SectorNavigationDemo.prototype), {
    world,
    flight: { entity },
    navigation,
    cruise,
    jump,
    targeting: new StarTargetingSystem(universe, coordinates, navigation),
    currentPresentation: {
      elapsed: 0,
      localTargeting: {
        update: () => localCandidate,
        solarSystem: { planets: [planet], moons: [], stars: [] },
      },
    },
    getCruiseDestination: (id) => destinations.get(id) ?? null,
    syncCurrentSystem() {},
    mapOpen: false,
  });
  const tick = (action = '') =>
    demo.fixedUpdate(0.1, {
      getAction: (name) => ({ pressed: name === action, value: 0 }),
    });
  return {
    world,
    entity,
    drive,
    navigation,
    demo,
    jump,
    planet,
    station,
    tick,
    aimAtLocal: (body) => {
      localCandidate = body;
    },
  };
}

test('alignment keeps the selected destination while charging and arrival reject retargeting', () => {
  const { demo, drive, navigation, jump, entity, world, tick } =
    localTargetFixture();
  navigation.setDestination('forward');
  jump.getAlignmentAngle = () => 1;
  assert.equal(jump.engage(entity), true);
  tick();
  assert.equal(drive.destinationId, 'forward');
  jump.fixedUpdate(0.1);
  assert.equal(drive.warning, 'ALIGN SHIP TO TARGET');

  jump.getAlignmentAngle = () => 0;
  jump.fixedUpdate(0.1);
  navigation.setCandidate('nearby-angle');
  for (const state of [
    PROPULSION_STATES.JUMP_CHARGING,
    PROPULSION_STATES.JUMP_TRANSIT,
    PROPULSION_STATES.JUMP_ARRIVAL,
  ]) {
    drive.state = state;
    tick('confirmTarget');
    tick('clearTarget');
    tick('sectorMap');
    demo.clearTargetRequested = true;
    tick();
    assert.equal(demo.clearTargetRequested, false);
    assert.equal(demo.clearTarget(), false);
    assert.equal(navigation.destinationId, 'forward');
    assert.equal(navigation.candidateId, 'nearby-angle');
    assert.equal(demo.mapOpen, false);
  }
  jump.cancel(entity);
  world.dispose();
});

test('clearing a selected station persists while aimed at a planet and allows a star jump', () => {
  const fixture = localTargetFixture();
  const { demo, drive, navigation, station, tick, jump, entity, world } =
    fixture;
  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    selectedId: station.id,
    setLocalDestination: (id) => demo.setLocalDestination(id),
    clearLocalDestination: () => demo.clearLocalDestination(),
    bodies: [{ body: station, kind: 'STATION' }],
    destinationText: {},
    bodyList: {},
  });
  map.confirmSelection();
  tick();
  assert.equal(drive.destinationId, station.id);
  map.clearSelection();
  assert.equal(drive.destinationId, null);
  tick();
  assert.equal(drive.destinationId, null);
  tick('confirmTarget');
  assert.equal(navigation.destinationId, 'forward');
  assert.equal(drive.destinationId, null);
  assert.equal(jump.engage(entity), true);
  assert.equal(drive.destinationId, 'forward');
  jump.cancel(entity);
  world.dispose();
});

test('direct and map star selection release local station targets without interrupting cruise', () => {
  const { demo, drive, navigation, station, tick, jump, entity, world } =
    localTargetFixture();
  demo.setLocalDestination(station.id);
  tick('confirmTarget');
  assert.equal(navigation.destinationId, 'forward');
  assert.equal(drive.destinationId, null);
  assert.equal(jump.engage(entity), true);
  jump.cancel(entity);

  demo.setLocalDestination(station.id);
  const map = Object.assign(Object.create(SectorMap.prototype), {
    navigation,
    onDestinationSelected: () => demo.selectInterstellarDestination(),
    selectedId: 'forward',
    projected: [
      { system: navigation.systemsById.get('forward'), x: 20, y: 30 },
    ],
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
  });
  map.selectAt(20, 30);
  assert.equal(drive.destinationId, null);

  demo.setLocalDestination(station.id);
  drive.state = PROPULSION_STATES.CRUISE_TRAVEL;
  map.confirmSelection();
  assert.equal(drive.destinationId, station.id);
  assert.equal(drive.state, PROPULSION_STATES.CRUISE_TRAVEL);
  assert.equal(demo.clearTarget(), false);
  assert.equal(drive.destinationId, station.id);
  drive.state = PROPULSION_STATES.COOLDOWN;
  tick();
  assert.equal(drive.destinationId, null);
  assert.equal(navigation.destinationId, 'forward');
  world.dispose();
});

test('HUD mouse clear is applied on the next flight step', () => {
  const { demo, drive, station, tick, world } = localTargetFixture();
  const previousDocument = globalThis.document;
  const button = new EventTarget();
  let blurred = false;
  button.blur = () => {
    blurred = true;
  };
  const root = {
    querySelector: (selector) =>
      selector === '.navigation-hud__clear' ? button : {},
    remove() {},
  };
  globalThis.document = { createElement: () => root };
  try {
    new NavigationHud({
      container: { append() {} },
      universe: demo.navigation.universe,
      navigation: demo.navigation,
      coordinates: {},
      onClearTarget: () => {
        demo.clearTargetRequested = true;
      },
    });
    demo.setLocalDestination(station.id);
    const click = new Event('click');
    Object.defineProperty(click, 'detail', { value: 1 });
    button.dispatchEvent(click);
    tick();
    assert.equal(drive.destinationId, null);
    assert.equal(blurred, true);
  } finally {
    globalThis.document = previousDocument;
    world.dispose();
  }
});

test('local planetary targeting resumes after aiming away from a cleared target', () => {
  const { drive, planet, tick, aimAtLocal, world } = localTargetFixture();
  tick();
  assert.equal(drive.destinationId, planet.id);
  tick('clearTarget');
  tick();
  assert.equal(drive.destinationId, null);
  aimAtLocal(null);
  tick();
  aimAtLocal(planet);
  tick();
  assert.equal(drive.destinationId, planet.id);
  world.dispose();
});
