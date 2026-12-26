import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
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
