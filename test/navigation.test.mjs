import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  AstronomicalCoordinateSystem,
  AstronomicalPositionComponent,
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
import {
  LocalSystemMap,
  calculateLocalMapBodyScale,
  localMapRadiusAu,
  localMapSphereBlend,
} from '../src/game/navigation/localSystemMap.js';
import { LocalMapBodyVisuals } from '../src/game/navigation/localMapBodyVisuals.js';
import {
  LocalSystemOverview,
  createLocalSystemOverviewLayout,
  clampOverviewPan,
} from '../src/game/navigation/localSystemOverview.js';
import { PixelPlanetMaterial } from '../src/engine/rendering/pixelPlanetMaterial.js';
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

test('third-person flight HUD surfaces target, speed, propulsion, and warnings', () => {
  const travel = {
    velocity: 250_000,
    state: PROPULSION_STATES.CRUISE_TRAVEL,
    throttle: 0.65,
    warning: 'CRUISE AUTOMATIC EXIT: SAFETY APPROACH',
    jumpRangeLy: 5,
    progress: 0.4,
  };
  const hud = {
    root: { classList: { contains: () => true } },
    navigation: {
      candidate: null,
      destination: { id: 'target', name: 'Target', stars: [] },
      currentSystem: { name: 'Home' },
      distanceTo: () => 1.5,
      isDiscovered: () => true,
      isWithinJumpRange: () => true,
    },
    jumpRangeLy: 5,
    getTravelStatus: () => travel,
    readout: { textContent: '' },
    device: { textContent: '' },
    controls: { classList: { toggle: (name, value) => (hud.gamepad = value) } },
    speedPanel: { hidden: true },
    targetReadout: { hidden: true, textContent: '' },
    speedNumber: { textContent: '' },
    speedUnit: { textContent: '' },
    speedReference: { textContent: '' },
    propulsionReadout: { hidden: true, textContent: '' },
    throttlePointer: {
      getAttribute: () => null,
      setAttribute: (_name, value) => (hud.pointerTransform = value),
    },
    warningReadout: { hidden: true, textContent: '' },
    hint: { textContent: '' },
    updateTravelReadout: (_status, compact) => assert.equal(compact, true),
    positionMarker() {},
    updateLocalMarkers() {},
  };

  NavigationHud.prototype.update.call(
    hud,
    'gamepad',
    {},
    { getAngle: () => 0 },
    {},
  );

  assert.equal(hud.speedPanel.hidden, false);
  assert.equal(hud.speedNumber.textContent, '250000.0');
  assert.equal(hud.speedUnit.textContent, 'M/S');
  assert.match(hud.targetReadout.textContent, /DESTINATION Target \/ 1.50 LY/);
  assert.match(
    hud.propulsionReadout.textContent,
    /CRUISE TRAVEL \/ THROTTLE 65%/,
  );
  assert.equal(hud.pointerTransform, 'translate(387.6 31.1) rotate(-2.5)');
  assert.match(hud.warningReadout.textContent, /AUTOMATIC EXIT/);
  assert.equal(hud.gamepad, true);
  assert.match(hud.hint.textContent, /LEFT STICK/);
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
    createElement: () => {
      const classes = new Set();
      return {
        dataset: {},
        style: {},
        classes,
        classList: {
          toggle(name, enabled) {
            if (enabled) classes.add(name);
            else classes.delete(name);
          },
        },
        remove() {},
      };
    },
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
      {
        id: 'edge',
        name: 'Edge',
        kind: 'PLANET',
        direction: new THREE.Vector3(1, -0.5, -0.1),
        distanceMetres: 15,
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
    assert.equal(hud.localMarkers.get('edge').classes.has('is-right'), true);
    assert.equal(hud.localMarkers.get('edge').classes.has('is-low'), true);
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

test('local map overview orders planets and keeps every station with its own parent', () => {
  const system = {
    stars: [{ id: 'sun', radiusSolar: 1 }],
    planets: [
      { id: 'far', radiusKm: 60_000, orbit: { semiMajorAxisAu: 12 } },
      { id: 'near', radiusKm: 6_000, orbit: { semiMajorAxisAu: 1 } },
      { id: 'middle', radiusKm: 3_000, orbit: { semiMajorAxisAu: 5 } },
    ],
    moons: [
      { id: 'moon', parentPlanetId: 'near', radiusKm: 100 },
      { id: 'far-moon', parentPlanetId: 'far', radiusKm: 1_000 },
    ],
  };
  const stations = [
    { id: 'sun-port', bodyId: 'sun' },
    { id: 'planet-port', bodyId: 'near' },
    { id: 'moon-port', bodyId: 'moon' },
    { id: 'independent' },
    { id: 'unknown-parent', bodyId: 'missing' },
  ];
  const layout = createLocalSystemOverviewLayout(system, stations);
  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    system,
    bodies: stations.map((body) => ({ body, kind: 'STATION' })),
  });
  assert.deepEqual(
    map
      .schematicEntries()
      .filter(({ kind }) => kind === 'STATION')
      .map(({ body }) => body.id)
      .sort(),
    stations.map(({ id }) => id).sort(),
  );
  const entry = (id) => layout.entries.find(({ body }) => body.id === id);
  assert.deepEqual(
    layout.entries
      .filter(({ kind }) => kind === 'PLANET')
      .map(({ body }) => body.id),
    ['near', 'middle', 'far'],
  );
  assert.deepEqual(
    system.planets.map(({ id }) => id),
    ['far', 'near', 'middle'],
  );
  assert.ok(entry('sun').y < entry('near').y);
  assert.equal(entry('moon').y, entry('near').y);
  assert.ok(entry('moon').x > entry('near').x);
  for (const station of stations.slice(0, 3)) {
    assert.equal(entry(station.id).parentId, station.bodyId);
    assert.ok(
      layout.links.some(
        ({ from, to }) =>
          from.body.id === station.bodyId && to.body.id === station.id,
      ),
    );
  }
  assert.equal(entry('independent').parentId, null);
  assert.equal(entry('unknown-parent').parentId, null);
  assert.ok(
    layout.sections.some(({ label }) => label.startsWith('SYSTEM STATIONS')),
  );
  assert.equal(new Set(layout.entries.map(({ body }) => body.id)).size, 11);
  assert.ok(entry('far').radius > entry('near').radius);
  assert.ok(
    entry('moon').radius >= 10 && entry('moon').radius < entry('near').radius,
  );
  for (let index = 0; index < layout.entries.length; index += 1) {
    for (const other of layout.entries.slice(index + 1)) {
      const a = layout.entries[index].bounds;
      const b = other.bounds;
      assert.ok(
        a.right <= b.left ||
          b.right <= a.left ||
          a.bottom <= b.top ||
          b.bottom <= a.top,
        `${layout.entries[index].body.id} overlaps ${other.body.id}`,
      );
    }
  }
});

test('local map overview scrolls in both axes and reveals keyboard-selected objects without changing 3D controls', () => {
  const planets = Array.from({ length: 8 }, (_, index) => ({
    id: `planet-${index}`,
    orbit: { semiMajorAxisAu: index + 1 },
  }));
  const moons = Array.from({ length: 8 }, (_, index) => ({
    id: `moon-${index}`,
    parentPlanetId: 'planet-7',
    radiusKm: 1_000,
  }));
  const station = { id: 'last-port', bodyId: 'moon-7' };
  const overview = new LocalSystemOverview({
    system: { stars: [{ id: 'sun' }], planets, moons },
    stations: [station],
    workerFactory: null,
  });
  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    overview,
    viewMode: '2d',
    selectedId: station.id,
    bodyList: {},
    pan: { x: 0, y: 0 },
    yaw: 0.3,
    pitch: 0.4,
    zoom: 23,
    canvas: {
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 800,
        height: 400,
      }),
    },
    root: {
      querySelector: (selector) => ({
        getBoundingClientRect: () =>
          selector === '.navigation-map__panel'
            ? { left: 640, top: 100 }
            : { bottom: 60 },
      }),
    },
  });
  map.scrollSelectionIntoView();
  const viewport = map.schematicViewport(800, 400);
  const selected = overview.layout.entries.find(
    ({ body }) => body.id === station.id,
  );
  assert.ok(map.pan.x < 0 && map.pan.y < 0);
  assert.ok(selected.bounds.left + map.pan.x >= 0);
  assert.ok(selected.bounds.right + map.pan.x <= viewport.width);
  assert.ok(selected.bounds.top + map.pan.y >= 0);
  assert.ok(selected.bounds.bottom + map.pan.y <= viewport.height);
  map.stepSelection(1);
  assert.equal(map.selectedId, 'sun');
  map.fixedUpdate(1, {
    getAction: (name) => ({
      value: name === 'mapRotateX' || name === 'mapPanY' ? 1 : 0,
      pressed: false,
    }),
  });
  assert.equal(map.yaw, 0.3);
  assert.equal(map.pitch, 0.4);
  assert.equal(map.zoom, 23);
  const oldY = map.pan.y;
  const oldX = map.pan.x;
  map.wheel({ shiftKey: true, deltaY: 70, preventDefault() {} });
  assert.equal(map.pan.x, oldX - 70);
  assert.equal(map.pan.y, oldY);
  map.pan = { x: -1e8, y: -1e8 };
  clampOverviewPan(overview.layout, viewport, map.pan);
  assert.equal(map.pan.x, viewport.width - overview.layout.width);
  assert.equal(map.pan.y, viewport.height - overview.layout.height);
  overview.dispose();
});

test('local map overview and 3D view share pending textures and release only owned resources', async () => {
  const previousDocument = globalThis.document;
  const canvases = [];
  globalThis.document = {
    createElement: () => {
      const canvas = {
        getContext: () => ({
          createImageData: (width, height) => ({
            data: new Uint8ClampedArray(width * height * 4),
          }),
          putImageData: (pixels) => {
            canvas.pixels = pixels.data;
          },
        }),
      };
      canvases.push(canvas);
      return canvas;
    },
  };
  try {
    const handlers = new Map();
    const requests = [];
    let terminations = 0;
    const worker = {
      addEventListener: (name, callback) => handlers.set(name, callback),
      postMessage: (message) => requests.push(message),
      terminate: () => {
        terminations += 1;
      },
    };
    const body = { id: 'planet', seed: 7 };
    const system = { stars: [], planets: [body], moons: [] };
    const overview = new LocalSystemOverview({
      system,
      stations: [],
      workerFactory: () => worker,
    });
    assert.equal(overview.imageFor(body), null);
    assert.equal(overview.imageFor(body), null);
    assert.equal(requests.length, 1);
    const visuals = Object.assign(
      Object.create(LocalMapBodyVisuals.prototype),
      {
        materials: new Map(),
        stellarTimes: new Map(),
        surfaceTextures: new Map(),
        getSurfaceTexture: (item) => overview.textureFor(item),
        workers: {
          submit() {
            assert.fail('A shared texture must not be generated twice');
          },
          dispose() {},
        },
        geometry: { dispose() {} },
        placeholderMaterial: { dispose() {} },
        renderer: { dispose() {}, forceContextLoss() {} },
      },
    );
    visuals.materialFor(body);
    const texture = {
      width: 4,
      height: 2,
      data: new Uint8Array([
        ...Array.from({ length: 4 }, () => [64, 0, 0, 255]).flat(),
        ...Array.from({ length: 4 }, () => [0, 0, 128, 255]).flat(),
      ]),
      averageColor: [0.125, 0, 0.25],
    };
    handlers.get('message')({
      data: { kind: 'result', taskId: requests[0].taskId, result: texture },
    });
    await new Promise((accept) => setImmediate(accept));
    assert.equal(canvases.length, 1);
    assert.equal(overview.imageFor(body), canvases[0]);
    assert.equal(canvases[0].pixels[0], 0);
    assert.equal(canvases[0].pixels[2], 188);
    assert.equal(canvases[0].pixels[16], 137);
    const material = visuals.materialFor(body);
    assert.ok(material instanceof PixelPlanetMaterial);
    assert.equal(material.map.image.data, texture.data);
    const otherOverview = new LocalSystemOverview({
      system,
      stations: [],
      getSurfaceTexture: (item) => visuals.textureFor(item),
      workerFactory: () => {
        assert.fail('Completed 3D textures must be reused');
      },
    });
    otherOverview.imageFor(body);
    await new Promise((accept) => setImmediate(accept));
    assert.equal(canvases.length, 2);
    const giantOverview = new LocalSystemOverview({
      system,
      stations: [],
      workerFactory: null,
      getSurfaceTexture: () => Promise.resolve(texture),
    });
    giantOverview.imageFor({ id: 'ice', seed: 9, classification: 'iceGiant' });
    await new Promise((accept) => setImmediate(accept));
    assert.equal(canvases[2].pixels[2], 128);
    let released = false;
    material.map.addEventListener('dispose', () => {
      released = true;
    });
    overview.dispose();
    otherOverview.dispose();
    giantOverview.dispose();
    assert.equal(terminations, 1);
    assert.equal(canvases[0].width, 0);
    assert.equal(released, false);
    visuals.dispose();
    assert.equal(released, true);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('local map overview cancels pending worker generation on close', async () => {
  const requests = [];
  let terminations = 0;
  const worker = {
    addEventListener() {},
    postMessage: (message) => requests.push(message),
    terminate: () => {
      terminations += 1;
    },
  };
  const body = { id: 'moon', seed: 8 };
  const overview = new LocalSystemOverview({
    system: { stars: [], planets: [], moons: [] },
    stations: [],
    workerFactory: () => worker,
  });
  overview.imageFor(body);
  overview.imageFor(body);
  assert.equal(requests.length, 1);
  overview.dispose();
  await new Promise((accept) => setImmediate(accept));
  assert.equal(terminations, 1);
  assert.equal(overview.textures.size, 0);
  overview.dispose();
  assert.equal(terminations, 1);
});

test('local map spheres preserve radius ratios, overview dots and bounded focus zoom', () => {
  const planet = { id: 'planet', radiusKm: 6_000 };
  const moon = { id: 'moon', radiusKm: 1_500 };
  const giant = { id: 'giant', radiusKm: 60_000, classification: 'gasGiant' };
  assert.equal(localMapRadiusAu(planet) / localMapRadiusAu(moon), 4);
  assert.equal(localMapRadiusAu(giant) / localMapRadiusAu(planet), 10);
  assert.equal(localMapSphereBlend(2.5), 0);
  assert.equal(localMapSphereBlend(12), 1);
  assert.equal(localMapSphereBlend(7.5), 0.5);
  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    bodies: [
      { body: planet, kind: 'PLANET' },
      { body: moon, kind: 'MOON' },
    ],
    viewMode: '3d',
    zoom: 1,
    displayZoom: 1,
    pan: { x: 50, y: 10 },
  });
  map.focusSystem('moon');
  assert.deepEqual(map.pan, { x: 0, y: 0 });
  const pixelsPerAu = (600 * 0.4 * map.zoom) / map.extentAu();
  assert.equal(localMapSphereBlend(localMapRadiusAu(moon) * pixelsPerAu), 1);
  assert.ok(Math.abs(localMapRadiusAu(moon) * pixelsPerAu - 72) < 1e-8);
  map.setZoom(1e12);
  assert.ok(
    Math.abs(localMapRadiusAu(moon) * 600 * 0.4 * map.zoom - 228) < 1e-8,
  );
  map.viewMode = '2d';
  map.zoom = 17;
  map.scrollSelectionIntoView = () => {};
  map.focusSystem('planet');
  assert.equal(map.zoom, 17);
});

test('local map uses one radius scale that leaves clearance at moon periapsis', () => {
  const giant = { id: 'giant', radiusKm: 60_000 };
  const otherPlanet = { id: 'other', radiusKm: 6_000 };
  const moon = {
    id: 'moon',
    parentPlanetId: giant.id,
    radiusKm: 1_500,
    orbit: { semiMajorAxisAu: 0.001, eccentricity: 0.5 },
  };
  const system = { stars: [], planets: [giant, otherPlanet], moons: [moon] };
  const scale = calculateLocalMapBodyScale(system);
  assert.ok(scale > 0 && scale < 100);
  const combinedRadius =
    localMapRadiusAu(giant, scale) + localMapRadiusAu(moon, scale);
  const periapsis = moon.orbit.semiMajorAxisAu * (1 - moon.orbit.eccentricity);
  assert.ok(Math.abs(combinedRadius / periapsis - 0.6) < 1e-12);
  assert.equal(
    localMapRadiusAu(giant, scale) / localMapRadiusAu(otherPlanet, scale),
    10,
  );
  assert.equal(calculateLocalMapBodyScale(structuredClone(system)), scale);
});

test('local map includes solar radii in clearance and bounded star focus', () => {
  const star = { id: 'sun', radiusSolar: 1 };
  const planet = {
    id: 'planet',
    radiusKm: 6_000,
    orbit: { semiMajorAxisAu: 0.1, eccentricity: 0.2 },
  };
  const bodyScale = calculateLocalMapBodyScale({
    stars: [star],
    planets: [planet],
    moons: [],
  });
  assert.ok(bodyScale < 100);
  assert.ok(
    Math.abs(
      (localMapRadiusAu(star, bodyScale) +
        localMapRadiusAu(planet, bodyScale)) /
        0.08 -
        0.6,
    ) < 1e-12,
  );
  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    bodies: [{ body: star, kind: 'STAR' }],
    bodyScale,
    viewMode: '3d',
    zoom: 1,
    displayZoom: 1,
  });
  map.focusSystem(star.id);
  const radius = localMapRadiusAu(star, bodyScale);
  assert.ok(Math.abs(radius * map.zoom * 600 * 0.4 - 72) < 1e-8);
  map.setZoom(1e12);
  assert.ok(Math.abs(radius * map.zoom * 600 * 0.4 - 228) < 1e-8);
});

test('local map caches emissive star surfaces without requesting planet textures', () => {
  let submissions = 0;
  const visuals = Object.assign(Object.create(LocalMapBodyVisuals.prototype), {
    materials: new Map(),
    stellarTimes: new Map(),
    surfaceTextures: new Map(),
    workers: {
      submit() {
        submissions += 1;
      },
      dispose() {},
    },
    mesh: { quaternion: new THREE.Quaternion() },
    viewRotation: new THREE.Quaternion(),
    renderer: { render() {}, dispose() {}, forceContextLoss() {} },
    geometry: { dispose() {} },
    placeholderMaterial: { dispose() {} },
  });
  const star = { id: 'sun', seed: 1, color: '#ffaa55', radiusSolar: 1 };
  const options = { kind: 'STAR', yaw: 0, pitch: 0, elapsed: 12 };
  visuals.render(star, options);
  const material = visuals.mesh.material;
  assert.ok(material.color.equals(new THREE.Color(star.color)));
  assert.equal(visuals.stellarTimes.get(star.id).value, 12 * 0.015);
  visuals.render(star, { ...options, elapsed: 24 });
  assert.equal(visuals.mesh.material, material);
  assert.equal(visuals.stellarTimes.get(star.id).value, 24 * 0.015);
  assert.equal(submissions, 0);
  let released = false;
  material.addEventListener('dispose', () => {
    released = true;
  });
  visuals.dispose();
  assert.equal(released, true);
  assert.equal(visuals.stellarTimes.size, 0);
});

test('local map caches background materials and ignores results after disposal', async () => {
  let resolve;
  let submissions = 0;
  const visuals = Object.assign(Object.create(LocalMapBodyVisuals.prototype), {
    materials: new Map(),
    stellarTimes: new Map(),
    surfaceTextures: new Map(),
    getSurfaceTexture: () => null,
    disposed: false,
    workers: {
      submit: () => {
        submissions += 1;
        return {
          promise: new Promise((accept) => {
            resolve = accept;
          }),
        };
      },
    },
  });
  const body = { id: 'planet', seed: 1 };
  const fallback = visuals.materialFor(body);
  assert.equal(visuals.materialFor(body), fallback);
  assert.equal(submissions, 1);
  let releases = 0;
  fallback.addEventListener('dispose', () => {
    releases += 1;
  });
  const texture = {
    width: 4,
    height: 2,
    data: new Uint8Array(32).fill(255),
    averageColor: [1, 1, 1],
  };
  resolve(texture);
  await new Promise((accept) => setImmediate(accept));
  const textured = visuals.materialFor(body);
  assert.ok(textured instanceof PixelPlanetMaterial);
  assert.equal(textured.map.colorSpace, THREE.LinearSRGBColorSpace);
  assert.equal(submissions, 1);
  assert.equal(releases, 1);
  let textureReleases = 0;
  textured.map.addEventListener('dispose', () => {
    textureReleases += 1;
  });
  visuals.materialFor({ id: 'giant', seed: 2, classification: 'iceGiant' });
  Object.assign(visuals, {
    geometry: {
      dispose() {
        releases += 1;
      },
    },
    placeholderMaterial: {
      dispose() {
        releases += 1;
      },
    },
    renderer: {
      dispose() {
        releases += 1;
      },
      forceContextLoss() {},
    },
  });
  visuals.workers.dispose = () => {
    releases += 1;
  };
  visuals.dispose();
  resolve(texture);
  await new Promise((accept) => setImmediate(accept));
  assert.equal(visuals.materials.size, 0);
  assert.equal(textureReleases, 1);
  assert.equal(releases, 5);
  visuals.dispose();
  assert.equal(releases, 5);
});

test('local map selects the visible sphere surface rather than only its centre', () => {
  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800 }) },
    projected: [
      { system: { id: 'back' }, x: 400, y: 300, radius: 90 },
      { system: { id: 'front' }, x: 400, y: 300, radius: 70 },
    ],
    bodyList: {},
    confirmSelection() {},
  });
  map.selectAt(460, 300);
  assert.equal(map.selectedId, 'front');
  map.selectAt(480, 300);
  assert.equal(map.selectedId, 'back');
});

test('local map draws textured spheres at proportional sizes with selection rings', () => {
  const orbit = {
    semiMajorAxisAu: 0.001,
    eccentricity: 0,
    inclinationRad: 0,
    ascendingNodeRad: 0,
    argumentOfPeriapsisRad: 0,
    meanAnomalyAtEpochRad: 0,
    periodSeconds: 100,
  };
  const planet = { id: 'planet', radiusKm: 6_000, orbit };
  const star = { id: 'star', radiusSolar: 0.1 };
  const moon = {
    id: 'moon',
    parentPlanetId: 'planet',
    radiusKm: 1_500,
    orbit: { ...orbit, semiMajorAxisAu: 0.0001 },
  };
  const images = [];
  const arcs = [];
  const rendered = [];
  const noop = () => {};
  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    record: { elapsed: 0 },
    system: { stars: [star], planets: [planet], moons: [moon] },
    bodies: [
      { body: star, kind: 'STAR' },
      { body: planet, kind: 'PLANET' },
      { body: moon, kind: 'MOON' },
    ],
    orbitPaths: new Map(),
    context: {
      fillRect: noop,
      beginPath: noop,
      fill: noop,
      stroke: noop,
      arc: (...args) => arcs.push(args),
      drawImage: (...args) => images.push(args),
    },
    getStationDestination: () => null,
    getShipPositionAu: () => null,
    bodyVisuals: {
      render: (body) => {
        rendered.push(body.id);
        return body.id;
      },
    },
    viewMode: '3d',
    zoom: 100,
    displayZoom: 100,
    yaw: 0,
    pitch: 0,
    pan: { x: 0, y: 0 },
    selectedId: planet.id,
  });
  map.getRecord = () => map.record;
  map.draw(800, 600);
  assert.deepEqual(rendered, ['star', 'planet', 'moon']);
  assert.equal(images[1][3] / images[2][3], 4);
  const radius = map.projected[1].radius;
  assert.ok(arcs.some((arc) => arc[2] === radius + 3));
  assert.equal(map.context.globalAlpha, 1);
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
        save: noop,
        restore: noop,
        rect: noop,
        clip: noop,
        moveTo: noop,
        lineTo: noop,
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
    let visualReleases = 0;
    const oldOverview = map.overview;
    map.bodyVisuals = {
      dispose: () => {
        visualReleases += 1;
      },
    };
    activeRecord = {
      system: { id: 'away' },
      solarSystem: { stars: [{ id: 'other' }], planets: [], moons: [] },
      elapsed: 0,
    };
    map.draw(800, 600);
    assert.equal(visualReleases, 1);
    assert.equal(oldOverview.disposed, true);
    assert.equal(map.overview.disposed, false);
    assert.equal(map.bodyVisuals, null);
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
  world.addComponent(
    entity,
    new AstronomicalPositionComponent(new SegmentedPosition(), 'stellar'),
  );
  const drive = world.addComponent(entity, new PropulsionStateComponent());
  const planet = { id: 'planet', name: 'Planet' };
  const station = { id: 'station', name: 'Station' };
  const destinations = new Map(
    [planet, station].map((body) => [
      body.id,
      {
        ...body,
        kind: body.id === 'station' ? 'station' : 'planet',
        frameId: 'stellar',
        position: new SegmentedPosition([0, 0, -30_000_000]),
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
  let reticleTargets = [];
  const demo = Object.assign(Object.create(SectorNavigationDemo.prototype), {
    world,
    flight: { entity, enabled: true },
    universe,
    navigation,
    cruise,
    jump,
    metresPerLocalUnit: 1,
    targeting: new StarTargetingSystem(universe, coordinates, navigation),
    currentPresentation: {
      elapsed: 0,
      localTargeting: {
        bodies: [planet],
        toleranceRadians: THREE.MathUtils.degToRad(2),
        update: () => localCandidate,
        getTargets: () => reticleTargets,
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
    destinations,
    coordinates,
    tick,
    aimAtLocal: (body) => {
      localCandidate = body;
    },
    setReticleTargets: (targets) => {
      reticleTargets = targets;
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

test('looking at local bodies does not select or change a destination', () => {
  const { demo, drive, navigation, planet, station, tick, aimAtLocal, world } =
    localTargetFixture();
  tick();
  assert.equal(drive.destinationId, null);
  navigation.setDestination('forward');
  tick();
  assert.equal(navigation.destinationId, 'forward');
  assert.equal(drive.destinationId, null);
  demo.setLocalDestination(station.id);
  tick();
  assert.equal(drive.destinationId, station.id);
  demo.clearLocalDestination();
  aimAtLocal(null);
  tick();
  aimAtLocal(planet);
  tick();
  assert.equal(drive.destinationId, null);
  demo.setLocalDestination(planet.id);
  tick();
  assert.equal(drive.destinationId, planet.id);
  world.dispose();
});

test('clicking the reticle selects local targets or stars and clears empty space', () => {
  const {
    demo,
    drive,
    entity,
    navigation,
    planet,
    station,
    tick,
    world,
    setReticleTargets,
  } = localTargetFixture();
  const target = (id, distanceMetres) => ({
    id,
    distanceMetres,
    direction: new THREE.Vector3(0, 0, -1),
  });
  navigation.setDestination('forward');
  setReticleTargets([target(planet.id, 1000), target(station.id, 100)]);
  tick('selectTarget');
  assert.equal(drive.destinationId, station.id);
  assert.equal(navigation.destinationId, null);

  setReticleTargets([target(planet.id, 1000)]);
  tick('selectTarget');
  assert.equal(drive.destinationId, planet.id);

  setReticleTargets([]);
  tick('selectTarget');
  assert.equal(drive.destinationId, null);
  assert.equal(navigation.destinationId, 'forward');

  world.getComponent(entity, TransformComponent).rotation.setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI / 2,
  );
  tick('selectTarget');
  assert.equal(navigation.destinationId, null);
  assert.equal(drive.destinationId, null);

  demo.setLocalDestination(station.id);
  drive.state = PROPULSION_STATES.CRUISE_TRAVEL;
  world.getComponent(entity, TransformComponent).rotation.identity();
  setReticleTargets([target(planet.id, 1000)]);
  tick('selectTarget');
  assert.equal(drive.destinationId, station.id);
  assert.equal(drive.warning, 'CANCEL DRIVE BEFORE CHANGING TARGET');
  world.getComponent(entity, TransformComponent).rotation.setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI / 2,
  );
  setReticleTargets([]);
  tick('selectTarget');
  assert.equal(drive.destinationId, station.id);
  assert.equal(drive.warning, 'CANCEL DRIVE BEFORE CLEARING TARGET');
  world.dispose();
});

test('body target selection enforces the 10000 km surface limit for clicks and map', () => {
  const {
    demo,
    destinations,
    drive,
    navigation,
    planet,
    station,
    tick,
    world,
    setReticleTargets,
  } = localTargetFixture();
  const body = destinations.get(planet.id);
  body.radiusMetres = 6_000_000;
  assert.equal(demo.setLocalDestination(station.id), true);
  setReticleTargets([
    {
      id: planet.id,
      distanceMetres: 16_000_000,
      direction: new THREE.Vector3(0, 0, -1),
    },
  ]);
  body.position.copy(new SegmentedPosition([0, 0, -16_000_000]));
  tick('selectTarget');
  assert.equal(drive.destinationId, station.id);
  assert.equal(navigation.destinationId, null);
  assert.match(drive.warning, /WITHIN 10000 KM/);

  const map = Object.assign(Object.create(LocalSystemMap.prototype), {
    selectedId: planet.id,
    setLocalDestination: (id) => demo.setLocalDestination(id),
    bodies: [{ body: planet, kind: 'PLANET' }],
    destinationText: {},
  });
  map.confirmSelection();
  assert.equal(map.destinationText.textContent, 'DESTINATION UNAVAILABLE');
  assert.equal(drive.destinationId, station.id);

  for (const kind of ['star', 'planet', 'moon']) {
    body.kind = kind;
    body.position.copy(new SegmentedPosition([0, 0, -15_999_999]));
    assert.equal(demo.setLocalDestination(planet.id), false, kind);
    body.position.copy(new SegmentedPosition([0, 0, -16_000_001]));
    assert.equal(demo.setLocalDestination(planet.id), true, kind);
  }
  destinations.get(station.id).position.copy(new SegmentedPosition([0, 0, -1]));
  assert.equal(demo.setLocalDestination(station.id), true);
  world.dispose();
});

test('nearby body target clears after cruise even with the map open', () => {
  const { demo, destinations, drive, planet, tick, world } =
    localTargetFixture();
  const body = destinations.get(planet.id);
  body.radiusMetres = 6_000_000;
  body.position.copy(new SegmentedPosition([0, 0, -16_000_001]));
  assert.equal(demo.setLocalDestination(planet.id), true);
  drive.state = PROPULSION_STATES.CRUISE_TRAVEL;
  body.position.copy(new SegmentedPosition([0, 0, -16_000_000]));
  demo.mapOpen = true;
  demo.map = { fixedUpdate() {} };
  tick();
  assert.equal(drive.destinationId, planet.id);
  drive.state = PROPULSION_STATES.COOLDOWN;
  tick();
  assert.equal(drive.destinationId, null);
  assert.equal(drive.destinationName, null);
  assert.equal(demo.localMapDestinationId, null);
  assert.match(drive.warning, /TARGET CLEARED/);
  world.dispose();
});

test('body target distance is evaluated in the ship reference frame', () => {
  const { coordinates, demo, destinations, entity, planet, world } =
    localTargetFixture();
  const body = destinations.get(planet.id);
  body.radiusMetres = 6_000_000;
  body.position.copy(new SegmentedPosition([0, 0, -28_000_000]));
  coordinates.setFramePose('planetary', { position: [0, 0, -12_000_000] });
  world.getComponent(entity, AstronomicalPositionComponent).frameId =
    'planetary';
  assert.equal(demo.setLocalDestination(planet.id), false);
  body.position.addMeters([0, 0, -1]);
  assert.equal(demo.setLocalDestination(planet.id), true);
  world.dispose();
});

test('a rejected nearby body click does not cancel jump alignment', () => {
  const {
    destinations,
    drive,
    entity,
    jump,
    navigation,
    planet,
    tick,
    world,
    setReticleTargets,
  } = localTargetFixture();
  destinations.get(planet.id).position.copy(new SegmentedPosition([0, 0, -1]));
  setReticleTargets([
    {
      id: planet.id,
      distanceMetres: 1,
      direction: new THREE.Vector3(0, 0, -1),
    },
  ]);
  navigation.setDestination('forward');
  jump.getAlignmentAngle = () => 1;
  assert.equal(jump.engage(entity), true);
  tick('selectTarget');
  assert.equal(jump.pending.phase, 'alignment');
  assert.equal(drive.destinationId, 'forward');
  assert.equal(navigation.destinationId, 'forward');
  assert.match(drive.warning, /WITHIN 10000 KM/);
  jump.cancel(entity);
  world.dispose();
});

test('reticle selection accepts a body edge and protects jump alignment', () => {
  const {
    drive,
    entity,
    jump,
    navigation,
    planet,
    tick,
    world,
    setReticleTargets,
  } = localTargetFixture();
  planet.radiusKm = 0.1;
  setReticleTargets([
    {
      id: planet.id,
      distanceMetres: 200,
      direction: new THREE.Vector3(
        Math.sin(Math.PI / 9),
        0,
        -Math.cos(Math.PI / 9),
      ),
    },
  ]);
  navigation.setDestination('forward');
  jump.getAlignmentAngle = () => 1;
  assert.equal(jump.engage(entity), true);
  tick('selectTarget');
  assert.equal(jump.pending, null);
  assert.equal(drive.destinationId, planet.id);
  assert.equal(navigation.destinationId, null);
  world.dispose();
});

test('cruise arrival clears the map selection without automatic retargeting', () => {
  const {
    demo,
    drive,
    entity,
    navigation,
    planet,
    station,
    tick,
    aimAtLocal,
    world,
  } = localTargetFixture();
  const { cruise } = demo;
  cruise.onTargetArrival = (ship) => demo.handleCruiseTargetArrival(ship);
  demo.setLocalDestination(station.id);
  drive.state = PROPULSION_STATES.COOLDOWN;
  drive.warning = 'CRUISE AUTOMATIC EXIT: SAFETY APPROACH';
  cruise.clearArrivedDestination(entity, station.id);
  assert.equal(drive.destinationId, null);
  assert.equal(demo.localMapDestinationId, null);
  assert.equal(drive.warning, 'CRUISE AUTOMATIC EXIT: SAFETY APPROACH');
  assert.equal(navigation.destinationId, null);
  drive.state = PROPULSION_STATES.CONVENTIONAL;
  tick();
  assert.equal(drive.destinationId, null);
  aimAtLocal(null);
  tick();
  aimAtLocal(planet);
  tick();
  assert.equal(drive.destinationId, null);
  world.dispose();
});
