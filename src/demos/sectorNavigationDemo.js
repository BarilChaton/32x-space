import * as THREE from 'three';
import { TransformComponent } from '../engine/ecs/components.js';
import { NavigableStarfield } from '../engine/rendering/navigableStarfield.js';
import { UniverseGenerator } from '../game/universe/universeGenerator.js';
import { FlightDemo } from './flightDemo.js';
import { NavigationState } from '../game/navigation/navigationState.js';
import { NavigationHud } from '../game/navigation/navigationHud.js';
import {
  calculateStarDirection,
  StarTargetingSystem,
} from '../game/navigation/starTargetingSystem.js';
import { SectorMap } from '../game/navigation/sectorMap.js';

const key = (code, scale = 1, modifiers = []) => ({
  type: 'key',
  code,
  scale,
  ...(modifiers.length ? { modifiers } : {}),
});
const button = (index, scale = 1) => ({ type: 'button', index, scale });
const axis = (index, scale = 1) => ({ type: 'axis', index, scale });

const MAP_BINDINGS = {
  mapRotateX: [axis(2), key('ArrowRight'), key('ArrowLeft', -1)],
  mapRotateY: [axis(3), key('ArrowDown'), key('ArrowUp', -1)],
  mapPanX: [
    axis(0),
    key('ArrowRight', 1, [key('ShiftLeft')]),
    key('ArrowLeft', -1, [key('ShiftLeft')]),
  ],
  mapPanY: [
    axis(1),
    key('ArrowDown', 1, [key('ShiftLeft')]),
    key('ArrowUp', -1, [key('ShiftLeft')]),
  ],
  mapZoom: [key('Equal'), key('Minus', -1), button(7), button(6, -1)],
  mapPrevious: [key('Comma'), button(14)],
  mapNext: [key('Period'), button(15)],
  mapConfirm: [key('Enter'), button(0)],
  mapClear: [key('KeyX'), button(2)],
  mapFocus: [key('KeyF'), button(10)],
  mapCurrent: [key('KeyC'), button(9)],
  mapDiscovered: [key('KeyD'), button(3)],
  mapRange: [key('KeyR'), button(4)],
  mapClose: [key('Escape'), button(1)],
};

/** Full generated-sector flight sample; interstellar travel is intentionally not implemented. */
export class SectorNavigationDemo {
  constructor(
    engine,
    { seed = createUniverseSeed(), toleranceDegrees = 2 } = {},
  ) {
    this.engine = engine;
    this.world = engine.world;
    this.universe = new UniverseGenerator().generate(seed);
    this.navigation = new NavigationState(this.universe);
    this.jumpRangeLy = this.universe.config.baselineJumpRangeLy;
    this.flight = new FlightDemo(
      engine,
      {
        speed: {},
        thrust: {},
        boost: {},
        device: {},
      },
      {
        includeTemporaryStarfield: false,
      },
    );
    this.starfield = new NavigableStarfield({
      scene: engine.scene,
      universe: this.universe,
      directionForSystem: (fromId, toId) =>
        calculateStarDirection(engine.coordinates, this.universe, fromId, toId),
      seed: `${seed}:decorative`,
    });
    this.starfield.setCurrentSystem(this.navigation.currentSystemId);
    this.observedCurrentSystemId = this.navigation.currentSystemId;
    this.targeting = new StarTargetingSystem(
      this.universe,
      engine.coordinates,
      this.navigation,
      { toleranceDegrees },
    );
    this.hud = new NavigationHud({
      container: document.querySelector('#game'),
      universe: this.universe,
      navigation: this.navigation,
      coordinates: engine.coordinates,
      jumpRangeLy: this.jumpRangeLy,
    });
    engine.input.registerContext('demo.sector-map', MAP_BINDINGS);
    this.map = null;
    this.mapOpen = false;
    this.system = this.world.addSystem({
      fixedUpdate: (delta, input) => this.fixedUpdate(delta, input),
      update: (_delta, input) => this.update(input),
    });
  }

  fixedUpdate(delta, input) {
    this.syncCurrentSystem();
    if (this.mapOpen) {
      this.map.fixedUpdate(delta, input);
      if (input.getAction('mapDiscovered').pressed)
        this.map.toggleFilter('discovered');
      if (input.getAction('mapRange').pressed) this.map.toggleFilter('range');
      return;
    }

    const actions = (name) => input.getAction(name);
    if (actions('sectorMap').pressed) {
      this.openMap();
      return;
    }
    if (actions('clearTarget').pressed) this.navigation.clearDestination();
    if (actions('confirmTarget').pressed) this.navigation.confirmCandidate();
    if (actions('debugNextSystem').pressed) this.debugNextSystem();

    const transform = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    );
    this.targeting.update(transform.rotation);
  }

  update(input) {
    this.syncCurrentSystem();
    const cameraPosition = this.engine.camera.getWorldPosition(
      new THREE.Vector3(),
    );
    this.starfield.update(cameraPosition);
    if (this.mapOpen) this.map.update();
    const shipTransform = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    );
    this.hud.update(
      input.activeDevice,
      this.engine.camera,
      this.targeting,
      shipTransform.rotation,
    );
  }

  openMap() {
    if (this.mapOpen) return;
    this.mapOpen = true;
    this.map = new SectorMap({
      universe: this.universe,
      navigation: this.navigation,
      onClose: () => this.closeMap(),
    });
    this.engine.input.activateContext('demo.sector-map');
    if (document.pointerLockElement === this.engine.input.canvas) {
      document.exitPointerLock();
    }
  }

  closeMap() {
    if (!this.mapOpen) return;
    this.mapOpen = false;
    this.map.dispose();
    this.map = null;
    if (this.engine.input.activeContext === 'demo.sector-map') {
      this.engine.input.activateContext('demo.flight');
    }
  }

  /** Debug-only relocation for verifying the generated directions from another system. */
  debugSetCurrentSystem(systemId) {
    const system = this.navigation.setCurrentSystem(systemId);
    const transform = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    );
    transform.teleport({
      position: new THREE.Vector3(),
      rotation: transform.rotation,
    });
    this.engine.renderSystem.resetInterpolation(this.flight.entity);
    this.flight.camera.initialized = false;
    this.syncCurrentSystem();
    return system;
  }

  syncCurrentSystem() {
    const systemId = this.navigation.currentSystemId;
    if (systemId === this.observedCurrentSystemId) return;
    this.observedCurrentSystemId = systemId;
    this.targeting.refresh();
    this.navigation.setCandidate(null);
    this.starfield.setCurrentSystem(systemId);
  }

  debugNextSystem() {
    const index = this.universe.systems.findIndex(
      (system) => system.id === this.navigation.currentSystemId,
    );
    const next =
      this.universe.systems[(index + 1) % this.universe.systems.length];
    return this.debugSetCurrentSystem(next.id);
  }

  dispose() {
    this.closeMap();
    this.world.removeSystem(this.system);
    this.engine.input.unregisterContext('demo.sector-map');
    this.hud.dispose();
    this.starfield.dispose();
    this.flight.dispose();
  }
}

function createUniverseSeed() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const values = new Uint32Array(4);
  globalThis.crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16)).join('-');
}
