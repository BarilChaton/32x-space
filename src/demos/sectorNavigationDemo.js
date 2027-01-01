import * as THREE from 'three';
import {
  PersistentEntityComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import {
  AstronomicalPositionComponent,
  DISTANCE_UNITS,
  SegmentedPosition,
} from '../engine/coordinates/astronomicalCoordinates.js';
import { FloatingOriginSystem } from '../engine/coordinates/floatingOriginSystem.js';
import { ENVIRONMENT_STATES } from '../engine/environments/environmentManager.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
  isJumpControlLocked,
} from '../game/travel/propulsionState.js';
import { CruiseDriveSystem } from '../game/travel/cruiseDriveSystem.js';
import { JumpDriveSystem } from '../game/travel/jumpDriveSystem.js';
import { AstronomicalFlightSyncSystem } from '../game/travel/astronomicalFlightSyncSystem.js';
import {
  SpaceshipFlightComponent,
  VehicleCollisionComponent,
} from '../engine/controllers/flightSystem.js';
import { PlayerControllerComponent } from '../engine/controllers/controllerOwnership.js';
import { LocalCelestialTargetingSystem } from '../game/navigation/localCelestialTargetingSystem.js';
import { InterstellarSystemEnvironment } from './interstellarSystemEnvironment.js';
import { RetroTravelEffects } from './retroTravelEffects.js';
import { NavigableStarfield } from '../engine/rendering/navigableStarfield.js';
import { SectorNebulaBackground } from '../engine/rendering/sectorNebulaBackground.js';
import { generateSectorNebulae } from '../game/universe/sectorNebulae.js';
import { UniverseGenerator } from '../game/universe/universeGenerator.js';
import {
  FlightDemo,
  FLIGHT_DEMO_SHIP_DIMENSIONS_METRES,
} from './flightDemo.js';
import { NavigationState } from '../game/navigation/navigationState.js';
import { NavigationHud } from '../game/navigation/navigationHud.js';
import {
  calculateStarDirection,
  StarTargetingSystem,
} from '../game/navigation/starTargetingSystem.js';
import { SectorMap } from '../game/navigation/sectorMap.js';
import { LocalSystemMap } from '../game/navigation/localSystemMap.js';
import { getStationDestination } from '../game/stations/stationPositions.js';
import {
  apparentAngularDiameterRadians,
  celestialRadiusMetres,
  METRES_PER_AU,
  systemRenderFarPlane,
} from './celestialScale.js';

const key = (code, scale = 1, modifiers = []) => ({
  type: 'key',
  code,
  scale,
  ...(modifiers.length ? { modifiers } : {}),
});
const button = (index, scale = 1) => ({ type: 'button', index, scale });
const axis = (index, scale = 1) => ({ type: 'axis', index, scale });
const MINIMUM_BODY_TARGET_ALTITUDE_METRES = 10_000_000;
const BODY_TOO_CLOSE_WARNING = 'TARGET UNAVAILABLE: WITHIN 10000 KM OF SURFACE';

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
  mapView: [key('KeyT'), button(5)],
  mapClose: [key('Escape'), button(1)],
};

let demoInstance = 0;

/** Integrated procedural solar-system, cruise, and interstellar travel demo. */
export class SectorNavigationDemo {
  static async create(engine, options) {
    const demo = new SectorNavigationDemo(engine, options);
    try {
      await demo.initialize();
      return demo;
    } catch (error) {
      demo.dispose();
      throw error;
    }
  }

  constructor(
    engine,
    {
      seed = createUniverseSeed(),
      toleranceDegrees = 2,
      travelEffectIntensity = 1,
      reducedFlashing = false,
      universe = null,
      initialSystemId = null,
      cruiseConfig = {},
      arrivalConfig = {},
      shipSeed = 'ship-666',
      shipFamily = 'articulated-striker',
      shipDesign = null,
    } = {},
  ) {
    for (const [name, value] of Object.entries(arrivalConfig)) {
      if (!Number.isFinite(value) || value < 0) {
        throw new RangeError(
          `Arrival configuration ${name} must be nonnegative.`,
        );
      }
    }
    this.engine = engine;
    this.world = engine.world;
    this.generator = new UniverseGenerator();
    this.universe = universe ?? this.generator.generate(seed);
    this.navigation = new NavigationState(this.universe, {
      currentSystemId: initialSystemId ?? this.universe.systems[0]?.id,
    });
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
        shipSeed,
        shipFamily,
        shipDesign,
        assetCatalogue: this.universe.assetCatalogue,
        flightConfig: {
          maxSpeed: 20_000,
          boostSpeed: 50_000,
          acceleration: 15_000,
          deceleration: 10_000,
          braking: 30_000,
        },
      },
    );
    this.travelRootId = `travel:${this.universe.universeId}:${++demoInstance}`;
    this.initialStellarFrame = engine.coordinates.frames.get('stellar');
    this.previousStellarFrame = {
      position: this.initialStellarFrame.position.clone(),
      rotation: this.initialStellarFrame.rotation.clone(),
    };
    this.previousCameraFar = engine.camera.far;
    this.previousEnvironmentFrames = engine.environments.frames;
    engine.environments.frames = this.flight.frames;
    this.previousFloatingOrigin = engine.floatingOrigin;
    this.floatingOrigin = this.world.addSystem(
      new FloatingOriginSystem(this.world, {
        threshold: 1_000,
        gridSize: 1_000,
        frames: this.flight.frames,
        renderSystem: engine.renderSystem,
        getObserverPosition: () =>
          this.world.getComponent(this.flight.entity, TransformComponent)
            ?.position,
      }),
    );
    this.floatingOrigin.registerCamera(engine.camera);
    engine.setFloatingOrigin(this.floatingOrigin);
    this.systemEnvironments = new Map();
    this.environmentIds = new Map();
    this.simulationRate = 86_400;
    this.metresPerLocalUnit = 1;
    this.world.addComponent(
      this.flight.player,
      new PersistentEntityComponent(`${this.universe.universeId}:player`),
    );
    this.world.addComponent(
      this.flight.entity,
      new PersistentEntityComponent(`${this.universe.universeId}:spaceship`),
    );
    this.world.addComponent(
      this.flight.entity,
      new AstronomicalPositionComponent(
        SegmentedPosition.from([0, 0, 0.5], DISTANCE_UNITS.ASTRONOMICAL_UNITS, {
          segmentSize: engine.coordinates.segmentSize,
        }),
        'stellar',
      ),
    );
    this.world.addComponent(this.flight.entity, new PropulsionStateComponent());
    this.registerPropulsionCodec();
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
      getTravelStatus: () => this.getTravelStatus(),
      getLocalTargets: (camera) => this.getLocalTargets(camera),
      onClearTarget: () => {
        this.clearTargetRequested = true;
      },
    });
    this.effects = new RetroTravelEffects(engine.scene, {
      intensity: travelEffectIntensity,
      reducedFlashing,
    });
    this.astronomicalSync = this.world.addSystem(
      new AstronomicalFlightSyncSystem({
        entity: this.flight.entity,
        coordinates: engine.coordinates,
        floatingOrigin: this.floatingOrigin,
        metresPerLocalUnit: this.metresPerLocalUnit,
      }),
    );
    engine.input.registerContext('demo.sector-map', MAP_BINDINGS);
    this.map = null;
    this.mapOpen = false;
    this.system = this.world.addSystem({
      fixedUpdate: (delta, input) => this.fixedUpdate(delta, input),
      update: (delta, input) => this.update(delta, input),
    });
    this.cruise = this.world.addSystem(
      new CruiseDriveSystem({
        coordinates: engine.coordinates,
        getDestination: (id, delta = 0) => this.getCruiseDestination(id, delta),
        getSafetyBodies: (delta) => this.getCruiseSafetyBodies(delta),
        getControlledEntity: () =>
          this.jump?.pending ? null : this.flight.entity,
        onTargetArrival: (entity) => this.handleCruiseTargetArrival(entity),
        config: {
          acceleration: 500_000_000,
          deceleration: 500_000_000,
          maximumSpeed: 5_000_000_000,
          arrivalSafetyDistance: METRES_PER_AU * 0.03,
          steeringDegreesPerSecond: 8,
          metresPerLocalUnit: this.metresPerLocalUnit,
          ...cruiseConfig,
        },
      }),
    );
    const cruiseClearance =
      this.cruise.config.arrivalSafetyDistance +
      this.cruise.config.terrainClearanceMetres +
      this.cruise.config.atmosphereClearanceMetres;
    this.arrivalConfig = {
      minimumDistanceMetres: 0.5 * METRES_PER_AU,
      ...arrivalConfig,
      safetyDistanceMetres:
        Math.max(cruiseClearance, arrivalConfig.safetyDistanceMetres ?? 0) +
        this.world
          .getComponent(this.flight.entity, VehicleCollisionComponent)
          .halfExtents.length(),
    };
    this.jump = this.world.addSystem(
      new JumpDriveSystem({
        navigation: this.navigation,
        transitions: {
          transition: (options) => this.transitionToSystem(options),
        },
        config: {
          jumpRangeLy: this.jumpRangeLy,
          minimumSafeDepartureDistanceMetres: METRES_PER_AU * 0.02,
        },
        getControlledEntity: () => this.flight.entity,
        getAlignmentAngle: (entity, systemId) =>
          this.targeting.getAngle(
            systemId,
            this.world.getComponent(entity, TransformComponent).rotation,
          ),
        canStartCharging: () => !this.mapOpen,
        canContinueAlignment: (entity) => {
          const pilot = this.world.getComponent(
            this.flight.player,
            PlayerControllerComponent,
          );
          const flight = this.world.getComponent(
            entity,
            SpaceshipFlightComponent,
          );
          return (
            this.jump.getControlledEntity() === entity &&
            pilot?.seat === entity &&
            pilot.target === entity &&
            !flight.motionLocked &&
            !flight.externalMovement
          );
        },
        getDepartureDistanceMetres: () => this.getDepartureDistanceMetres(),
        prepareDestination: (system, { signal }) =>
          this.prepareDestination(system, signal),
        sourceEnvironmentForSystem: (systemId) =>
          this.environmentIds.get(systemId),
        entitiesForTransfer: () => [this.flight.player, this.flight.entity],
        getArrival: ({ destination }) => this.getArrival(destination),
        applyArrival: ({ entity, destination }) =>
          this.applyArrival(entity, this.getArrival(destination), {
            preserveSpeed: true,
          }),
        onCommit: ({ destination }) => this.commitSystemEntry(destination),
        releaseSource: (systemId) => this.releaseSourceEnvironment(systemId),
        cleanupDestination: (_systemId, environmentId) =>
          this.cleanupDestinationEnvironment(environmentId),
        onError: (error) => {
          this.travelError = error;
          console.error('Interstellar travel failed:', error);
        },
      }),
    );
    // Registered once, ahead of every later gameplay system that reads time.
    this.addSystemClock();
  }

  /**
   * Advances active star systems from a stable position in the World order.
   * Per-environment systems would be appended after flight and station motion
   * whenever a destination system is prepared by a jump.
   */
  addSystemClock() {
    this.systemClock = this.world.addSystem({
      fixedUpdate: (delta) => {
        for (const [systemId, record] of this.systemEnvironments) {
          const environment = this.engine.environments.get(
            this.environmentIds.get(systemId),
          );
          if (environment.state === ENVIRONMENT_STATES.ACTIVE) {
            record.elapsed += delta * this.simulationRate;
          }
        }
      },
    });
  }

  async initialize() {
    this.nebulaBackground = await SectorNebulaBackground.create(
      this.engine.scene,
      generateSectorNebulae(
        this.universe.masterSeed,
        this.universe.config.sectorDiameterLy,
      ),
    );
    const root = this.engine.environments.register(this.travelRootId);
    await this.engine.environments.prepare(root.id);
    await this.engine.environments.activate(root.id);
    const current = this.navigation.currentSystem;
    this.engine.coordinates.setFramePose('stellar', {
      position: current.positionLy,
      unit: DISTANCE_UNITS.LIGHT_YEARS,
    });
    const currentEnvironment = await this.prepareSystemEnvironment(
      current,
      true,
    );
    await this.engine.environments.activate(currentEnvironment);
    this.currentEnvironmentId = currentEnvironment;
    this.currentPresentation = this.systemEnvironments.get(current.id);
    this.currentPresentation.presentation.setVisible(true);
    this.setSystemRenderRange(current.id);
    this.applyArrival(this.flight.entity, this.getArrival(current));
    this.updateLocalTargeting();
  }

  registerPropulsionCodec() {
    if (this.engine.serialization.types.has(PropulsionStateComponent)) return;
    this.engine.serialization.register(
      'propulsion-state',
      PropulsionStateComponent,
      {
        serialize: (component) => component.serialize(),
        deserialize: (data) => {
          const component = new PropulsionStateComponent();
          if (!component.restoreGameState({ propulsion: data })) {
            throw new TypeError('Saved propulsion state is invalid.');
          }
          return component;
        },
      },
    );
  }

  async prepareSystemEnvironment(system, ownEntities = false, signal) {
    const environmentId = this.getEnvironmentId(system.id);
    this.environmentIds.set(system.id, environmentId);
    if (!this.engine.environments.environments.has(environmentId)) {
      let initialEntitiesOwned = false;
      this.engine.environments.register(environmentId, {
        parent: this.travelRootId,
        prepare: (scope, preparationSignal) => {
          scope.assertCurrent();
          if (preparationSignal.aborted) {
            throw new DOMException(
              'System preparation was cancelled.',
              'AbortError',
            );
          }
          const solarSystem = this.generator.generateSolarSystem(
            this.universe,
            system.id,
          );
          const presentation = new InterstellarSystemEnvironment({
            scene: this.engine.scene,
            solarSystem,
            coordinates: this.engine.coordinates,
            floatingOrigin: this.floatingOrigin,
            terrainVersion: this.universe.generatorVersions?.planetaryTerrain,
          });
          presentation.setVisible(false);
          const record = {
            system,
            solarSystem,
            presentation,
            elapsed: 0,
            localTargeting: null,
          };
          record.localTargeting = new LocalCelestialTargetingSystem(
            solarSystem,
            {
              positionForBody: (body, time) =>
                presentation.renderPosition(body.id, time),
            },
          );
          this.systemEnvironments.set(system.id, record);
          scope.defer(() => {
            presentation.dispose();
            if (this.systemEnvironments.get(system.id) === record) {
              this.systemEnvironments.delete(system.id);
            }
          });
          if (ownEntities && !initialEntitiesOwned) {
            scope.ownEntity(this.flight.player, { persistent: true });
            scope.ownEntity(this.flight.entity, { persistent: true });
            initialEntitiesOwned = true;
          }
          scope.addSystem({
            update: () => presentation.update(record.elapsed),
          });
        },
        activate: () => {
          const record = this.systemEnvironments.get(system.id);
          if (!record) {
            throw new Error(
              `System ${system.id} was activated before preparation.`,
            );
          }
          record.presentation.setVisible(true);
        },
      });
    }
    await this.engine.environments.prepare(environmentId, { signal });
    return environmentId;
  }

  getEnvironmentId(systemId) {
    return `${this.travelRootId}:${systemId}`;
  }

  async prepareDestination(system, signal) {
    return this.prepareSystemEnvironment(system, false, signal);
  }

  /** Transfers the existing crew and ship out of any source-local frame. */
  async transitionToSystem(options) {
    const result = await this.engine.transitions.transition({
      ...options,
      frame: null,
    });
    this.onSystemTransfer?.();
    return result;
  }

  getDepartureDistanceMetres() {
    const position = this.world.getComponent(
      this.flight.entity,
      AstronomicalPositionComponent,
    ).position;
    return position.distanceTo(
      new SegmentedPosition([0, 0, 0], {
        segmentSize: this.engine.coordinates.segmentSize,
      }),
    );
  }

  getArrival(system) {
    const record = this.systemEnvironments.get(system.id);
    if (!record)
      throw new Error(`Arrival system ${system.id} is not prepared.`);
    const position = record.presentation.safeArrivalPosition(
      record.elapsed,
      this.arrivalConfig,
    );
    const primaryStar = record.solarSystem.stars[0];
    const starPosition = record.presentation.destination(
      primaryStar.id,
      record.elapsed,
    );
    if (!starPosition) {
      throw new RangeError(`Missing arrival star position: ${primaryStar.id}`);
    }
    const towardStar = new THREE.Vector3(...starPosition.positionAu)
      .multiplyScalar(METRES_PER_AU)
      .sub(position)
      .normalize();
    const rotation = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, -1),
      towardStar,
    );
    const astronomicalPosition = SegmentedPosition.from(
      position.toArray().map((value) => value / METRES_PER_AU),
      DISTANCE_UNITS.ASTRONOMICAL_UNITS,
      { segmentSize: this.engine.coordinates.segmentSize },
    );
    return { position, rotation, astronomicalPosition };
  }

  applyArrival(entity, arrival, { preserveSpeed = false } = {}) {
    const transform = this.world.getComponent(entity, TransformComponent);
    transform.teleport({
      position: arrival.position.clone().sub(this.floatingOrigin.origin),
      rotation: arrival.rotation,
    });
    this.world
      .getComponent(entity, AstronomicalPositionComponent)
      .position.copy(arrival.astronomicalPosition);
    if (!preserveSpeed) {
      const flight = this.world.getComponent(entity, SpaceshipFlightComponent);
      flight.speed = 0;
      flight.strafeVelocity.set(0, 0);
    }
    this.astronomicalSync.synchronize(arrival.astronomicalPosition);
    this.engine.renderSystem.resetInterpolation(entity);
    this.flight.camera.initialized = false;
  }

  commitSystemEntry(system) {
    this.engine.coordinates.setFramePose('stellar', {
      position: system.positionLy,
      unit: DISTANCE_UNITS.LIGHT_YEARS,
    });
    this.syncCurrentSystem();
  }

  releaseSourceEnvironment(systemId) {
    const sourceId = this.environmentIds.get(systemId);
    if (
      sourceId &&
      sourceId !== this.currentEnvironmentId &&
      this.engine.environments.get(sourceId).state !== 'Unloaded'
    ) {
      this.engine.environments.unload(sourceId);
    }
  }

  cleanupDestinationEnvironment(environmentId) {
    if (!environmentId || environmentId === this.currentEnvironmentId) return;
    const record = this.engine.environments.get(environmentId);
    if (record.state !== 'Unloaded') {
      this.engine.environments.unload(environmentId);
    }
  }

  getCruiseDestination(id, delta = 0) {
    const record = this.currentPresentation;
    if (!record || !id) return null;
    const time = record.elapsed + delta * this.simulationRate;
    const body = record.presentation.destination(id, time);
    if (body) return body;
    const station = (this.universe.stations ?? []).find(
      (item) => item.id === id && item.systemId === record.system.id,
    );
    return station
      ? getStationDestination(record, station, time)
      : null;
  }

  getLocalTargets(camera) {
    return this.getLocalTargetsAtPosition(
      camera.getWorldPosition(new THREE.Vector3()),
    );
  }

  getLocalTargetsAtPosition(observer) {
    const record = this.currentPresentation;
    if (!record) return [];
    const targets = record.localTargeting.getTargets(observer, record.elapsed);
    for (const station of this.universe.stations ?? []) {
      if (station.systemId !== record.system.id) continue;
      const destination = getStationDestination(
        record,
        station,
        record.elapsed,
      );
      if (!destination) continue;
      const parent = record.presentation.destination(
        station.bodyId,
        record.elapsed,
      );
      const offset = destination.position.relativeTo(parent.position);
      const direction = record.presentation
        .renderPosition(station.bodyId, record.elapsed)
        .add(offset)
        .sub(observer);
      targets.push({
        id: station.id,
        name: station.name,
        kind: 'STATION',
        primary: false,
        distanceMetres: direction.length(),
        direction: direction.normalize(),
      });
    }
    return targets;
  }

  getReticleLocalTarget(transform) {
    const record = this.currentPresentation;
    if (!record) return null;
    const forward = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(transform.rotation)
      .normalize();
    const bodies = record.localTargeting.bodies;
    let nearest = null;
    for (const target of this.getLocalTargetsAtPosition(transform.position)) {
      if (target.distanceMetres <= 0) continue;
      const body = bodies.find((item) => item.id === target.id);
      const radius = celestialRadiusMetres(body) / this.metresPerLocalUnit;
      const angle = forward.angleTo(target.direction);
      const angularRadius = Math.asin(
        Math.min(1, radius / target.distanceMetres),
      );
      if (
        angle > Math.max(record.localTargeting.toleranceRadians, angularRadius)
      )
        continue;
      const distance = Math.max(0, target.distanceMetres - radius);
      if (!nearest || distance < nearest.distance) {
        nearest = { target, distance };
      }
    }
    return nearest?.target ?? null;
  }

  selectReticleTarget(transform) {
    const local = this.getReticleLocalTarget(transform);
    if (local) {
      if (this.setLocalDestination(local.id)) {
        this.navigation.clearDestination();
      } else {
        const drive = this.world.getComponent(
          this.flight.entity,
          PropulsionStateComponent,
        );
        if (
          isCruiseState(drive.state) &&
          drive.warning !== BODY_TOO_CLOSE_WARNING
        ) {
          drive.warning = 'CANCEL DRIVE BEFORE CHANGING TARGET';
        }
      }
    } else if (this.navigation.confirmCandidate()) {
      this.selectInterstellarDestination();
    } else {
      this.clearTarget();
    }
  }

  getCruiseSafetyBodies(delta) {
    const presentation = this.currentPresentation;
    if (!presentation) return [];
    const currentTime = presentation.elapsed;
    const nextTime = currentTime + delta * this.simulationRate;
    const bodies = presentation.presentation.safetyBodies(
      currentTime,
      nextTime,
    );
    for (const station of this.universe.stations ?? []) {
      if (station.systemId !== presentation.system.id) continue;
      const current = getStationDestination(presentation, station, currentTime);
      const next = getStationDestination(presentation, station, nextTime);
      if (current && next) {
        bodies.push({ ...current, nextPosition: next.position });
      }
    }
    return bodies;
  }

  updateLocalTargeting() {
    if (!this.currentPresentation) return null;
    const transform = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    );
    this.localCandidate = this.currentPresentation.localTargeting.update(
      transform.position,
      transform.rotation,
      this.currentPresentation.elapsed,
    );
    return this.localCandidate;
  }

  setLocalDestination(bodyId) {
    const destination = this.getCruiseDestination(bodyId);
    if (this.isBodyTooCloseToTarget(destination)) {
      this.world.getComponent(
        this.flight.entity,
        PropulsionStateComponent,
      ).warning = BODY_TOO_CLOSE_WARNING;
      return false;
    }
    if (this.jump?.pending?.phase === 'alignment' && destination) {
      this.jump.cancel(this.flight.entity);
    }
    const selected = this.cruise.setDestination(this.flight.entity, bodyId);
    if (selected) {
      this.localMapDestinationId = bodyId;
      this.pendingInterstellarHandoff = false;
    }
    return selected;
  }

  isBodyTooCloseToTarget(destination) {
    if (
      !destination ||
      !['star', 'planet', 'moon'].includes(destination.kind)
    )
      return false;
    const ship = this.world.getComponent(
      this.flight.entity,
      AstronomicalPositionComponent,
    );
    const bodyPosition = this.cruise.destinationPosition(
      destination,
      ship.frameId,
    );
    return (
      ship.position.distanceTo(bodyPosition) - destination.radiusMetres <=
      MINIMUM_BODY_TARGET_ALTITUDE_METRES
    );
  }

  clearNearbyBodyTarget() {
    const drive = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    if (!drive.destinationId || isCruiseState(drive.state)) return;
    if (
      !this.isBodyTooCloseToTarget(this.getCruiseDestination(drive.destinationId))
    )
      return;
    drive.destinationId = null;
    drive.destinationName = null;
    drive.warning =
      drive.warning ?? 'TARGET CLEARED: WITHIN 10000 KM OF SURFACE';
    this.localMapDestinationId = null;
  }

  handleCruiseTargetArrival(entity) {
    if (entity !== this.flight.entity) return;
    this.localMapDestinationId = null;
  }

  clearLocalDestination({ warnIfLocked = true } = {}) {
    const drive = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    if (
      ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
        drive.state,
      )
    ) {
      if (warnIfLocked) drive.warning = 'CANCEL DRIVE BEFORE CLEARING TARGET';
      return false;
    }
    if (
      drive.destinationId &&
      (drive.destinationId === this.localMapDestinationId ||
        this.getCruiseDestination(drive.destinationId))
    ) {
      drive.destinationId = null;
      drive.destinationName = null;
    }
    drive.warning = null;
    this.localMapDestinationId = null;
    return true;
  }

  clearTarget() {
    const drive = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    if (isJumpControlLocked(drive.state)) return false;
    if (this.jump?.pending?.phase === 'alignment') {
      this.jump.cancel(this.flight.entity);
    }
    if (!this.clearLocalDestination()) return false;
    this.navigation.clearDestination();
    this.pendingInterstellarHandoff = false;
    return true;
  }

  selectInterstellarDestination() {
    this.pendingInterstellarHandoff = !this.clearLocalDestination({
      warnIfLocked: false,
    });
  }

  getTravelStatus() {
    const propulsion = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    const flight = this.world.getComponent(
      this.flight.entity,
      SpaceshipFlightComponent,
    );
    const destination = this.cruise?.getDestination
      ? this.getCruiseDestination(propulsion.destinationId)
      : null;
    const astronomicalPosition = this.world.getComponent(
      this.flight.entity,
      AstronomicalPositionComponent,
    );
    const authoritative = astronomicalPosition.position.toVector3();
    const distanceMetres = destination
      ? astronomicalPosition.position.distanceTo(destination.position)
      : null;
    const radiusMetres = destination?.radiusMetres ?? null;
    const scaleDiagnostic = {
      shipLengthMetres: FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.length,
      shipWidthMetres: FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.width,
      shipHeightMetres: FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.height,
      bodyRadiusKm: radiusMetres === null ? null : radiusMetres / 1_000,
      distanceToCenterMetres: distanceMetres,
      altitudeMetres:
        distanceMetres === null ? null : distanceMetres - radiusMetres,
      angularDiameterDegrees:
        distanceMetres === null
          ? null
          : THREE.MathUtils.radToDeg(
              apparentAngularDiameterRadians(radiusMetres, distanceMetres),
            ),
      referenceFrame: astronomicalPosition.frameId,
    };
    const environmentStats = this.engine.environments.getStats();
    const activeCount = environmentStats.environments.filter(
      (environment) =>
        environment.state === 'Active' || environment.state === 'Suspended',
    ).length;
    const resources = environmentStats.resources;
    return {
      state: propulsion.state,
      throttle: this.flight.throttle,
      velocity: [
        PROPULSION_STATES.CONVENTIONAL,
        PROPULSION_STATES.COOLDOWN,
      ].includes(propulsion.state)
        ? Math.hypot(flight.speed, flight.strafeVelocity.length()) *
          this.metresPerLocalUnit
        : flight.speed,
      cruiseSpeed: isCruiseState(propulsion.state)
        ? propulsion.cruiseSpeed
        : null,
      cruiseInfluenceName: propulsion.cruiseInfluenceName,
      cruiseLockName: propulsion.cruiseLockName,
      destinationName:
        propulsion.destinationName ??
        this.navigation.destination?.name ??
        destination?.name ??
        null,
      distanceMetres,
      etaSeconds: isCruiseState(propulsion.state)
        ? this.cruise.getEstimatedArrivalSeconds(this.flight.entity)
        : this.navigation.destination
          ? null
          : null,
      progress: propulsion.progress,
      jumpRangeLy: propulsion.jumpRangeLy || this.jumpRangeLy,
      cooldownRemaining: propulsion.cooldownRemaining,
      warning: propulsion.warning ?? this.travelError?.message ?? null,
      destinationDistanceLy: this.navigation.destination
        ? this.navigation.distanceTo(this.navigation.destination.id)
        : null,
      localDestination: destination,
      scaleDiagnostic,
      currentSystemName: this.navigation.currentSystem.name,
      authoritativePosition: `${(authoritative.x / METRES_PER_AU).toFixed(3)}, ${(authoritative.y / METRES_PER_AU).toFixed(3)}, ${(authoritative.z / METRES_PER_AU).toFixed(3)} AU`,
      activeEnvironments: activeCount,
      resourceUsage: `${resources.resources} OBJECTS / ${resources.references} REFS`,
      fps: this.engine.fpsCounter.fps ?? '--',
    };
  }

  fixedUpdate(delta, input) {
    this.syncCurrentSystem();
    const propulsion = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    if (isJumpControlLocked(propulsion.state)) {
      this.clearTargetRequested = false;
      if (this.mapOpen) this.closeMap();
      return;
    }
    this.clearNearbyBodyTarget();
    if (this.pendingInterstellarHandoff) {
      if (!this.navigation.destinationId) {
        this.pendingInterstellarHandoff = false;
      } else if (this.clearLocalDestination({ warnIfLocked: false })) {
        this.pendingInterstellarHandoff = false;
      }
    }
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
    if (actions('clearTarget').pressed || this.clearTargetRequested) {
      this.clearTargetRequested = false;
      this.clearTarget();
    }
    if (actions('debugNextSystem').pressed) this.debugNextSystem();

    const transform = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    );
    this.targeting.update(transform.rotation);
    if (actions('selectTarget').pressed && this.flight.enabled) {
      this.selectReticleTarget(transform);
    }
    if (
      actions('confirmTarget').pressed &&
      this.navigation.confirmCandidate()
    ) {
      this.selectInterstellarDestination();
    }
    // Release the map selection if the drive has cleared or changed it.
    if (
      this.localMapDestinationId &&
      propulsion.destinationId !== this.localMapDestinationId
    ) {
      this.localMapDestinationId = null;
    }

    const localCandidate = this.updateLocalTargeting();
    if (
      isCruiseState(propulsion.state) &&
      localCandidate &&
      (this.currentPresentation.localTargeting.solarSystem.planets.includes(
        localCandidate,
      ) ||
        this.currentPresentation.localTargeting.solarSystem.moons.includes(
          localCandidate,
        ))
    ) {
      this.cruise.setAimLock(this.flight.entity, localCandidate.id);
    }
  }

  update(delta, input) {
    this.syncCurrentSystem();
    const cameraPosition = this.engine.camera.getWorldPosition(
      new THREE.Vector3(),
    );
    this.starfield.update(cameraPosition);
    this.nebulaBackground?.update(
      cameraPosition,
      new THREE.Vector3(...this.navigation.currentSystem.positionLy),
      this.engine.coordinates.getUniversePose('sector').rotation,
      this.starfield.radius * 0.96,
    );
    this.currentPresentation?.presentation.updateProjectedSizes(
      this.engine.camera,
      this.renderHeightPixels(),
    );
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
    const drive = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    this.effects.update(
      delta,
      drive,
      this.engine.camera,
      shipTransform.rotation,
      this.cruise.config,
    );
  }

  openMap() {
    if (this.mapOpen) return;
    const drive = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    if (isJumpControlLocked(drive.state)) return;
    this.mapOpen = true;
    this.map = new SectorMap({
      universe: this.universe,
      navigation: this.navigation,
      nebulae: this.nebulaBackground?.sectorClouds ?? [],
      onClose: () => this.closeMap(),
      onLocalMap: () => this.openLocalMap(),
      onDestinationSelected: () => this.selectInterstellarDestination(),
    });
    this.engine.input.activateContext('demo.sector-map');
    if (document.pointerLockElement === this.engine.input.canvas) {
      document.exitPointerLock();
    }
  }

  openLocalMap() {
    if (!this.mapOpen || !this.currentPresentation) return;

    this.map.dispose();

    this.map = new LocalSystemMap({
      universe: this.universe,
      navigation: this.navigation,
      terrainVersion: this.universe.generatorVersions?.planetaryTerrain,

      getRecord: () => this.currentPresentation,
      getStationDestination: (id) => this.getCruiseDestination(id),
      getSelectedDestinationId: () =>
        this.world.getComponent(this.flight.entity, PropulsionStateComponent)
          .destinationId,

      getShipPositionAu: () => {
        const position = this.world.getComponent(
          this.flight.entity,
          AstronomicalPositionComponent,
        );

        // Only display the marker when the position uses the stellar frame.
        if (!position || position.frameId !== 'stellar') return null;

        return position.position
          .toVector3()
          .divideScalar(METRES_PER_AU)
          .toArray();
      },

      setLocalDestination: (bodyId) => this.setLocalDestination(bodyId),
      clearLocalDestination: () => this.clearLocalDestination(),

      onSectorMap: () => {
        this.map.dispose();
        this.map = null;
        this.mapOpen = false;
        this.openMap();
      },

      onClose: () => this.closeMap(),
    });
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
    return this.debugRelocate(systemId);
  }

  async debugRelocate(systemId) {
    const system = this.navigation.systemsById.get(systemId);
    if (!system) throw new RangeError(`Unknown star system: ${systemId}`);
    if (
      this.jump.pending ||
      isJumpControlLocked(
        this.world.getComponent(this.flight.entity, PropulsionStateComponent)
          .state,
      )
    )
      return false;
    const sourceSystemId = this.navigation.currentSystemId;
    const sourceId = this.currentEnvironmentId;
    const destinationId = await this.prepareSystemEnvironment(system);
    await this.transitionToSystem({
      source: sourceId,
      destination: destinationId,
      entities: [this.flight.player, this.flight.entity],
    });
    const arrival = this.getArrival(system);
    this.applyArrival(this.flight.entity, arrival);
    this.navigation.setCurrentSystem(system.id);
    this.navigation.clearDestination();
    this.commitSystemEntry(system);
    this.releaseSourceEnvironment(sourceSystemId);
    return system;
  }

  syncCurrentSystem() {
    const systemId = this.navigation.currentSystemId;
    if (systemId === this.observedCurrentSystemId) return;
    const drive = this.world.getComponent(
      this.flight.entity,
      PropulsionStateComponent,
    );
    if (
      drive?.destinationId &&
      this.getCruiseDestination(drive.destinationId)
    ) {
      drive.destinationId = null;
      drive.destinationName = null;
    }
    this.localMapDestinationId = null;
    this.pendingInterstellarHandoff = false;
    this.observedCurrentSystemId = systemId;
    this.targeting.refresh();
    this.navigation.setCandidate(null);
    this.starfield.setCurrentSystem(systemId);
    const presentation = this.systemEnvironments.get(systemId);
    if (presentation) {
      presentation.presentation.setVisible(true);
      this.currentPresentation = presentation;
      this.currentEnvironmentId = this.environmentIds.get(systemId);
      this.setSystemRenderRange(systemId);
      this.localCandidate = null;
    }
  }

  setSystemRenderRange(systemId) {
    const record = this.systemEnvironments.get(systemId);
    if (!record) return;
    const farPlane = systemRenderFarPlane(record.solarSystem);
    this.engine.camera.far = farPlane;
    this.engine.camera.updateProjectionMatrix();
    this.starfield.setRadius(farPlane * 0.98);
    record.presentation.updateProjectedSizes(
      this.engine.camera,
      this.renderHeightPixels(),
    );
  }

  renderHeightPixels() {
    return this.engine.config.retro.enabled
      ? Math.max(1, this.engine.config.retro.internalHeight)
      : window.innerHeight;
  }

  debugNextSystem() {
    const index = this.universe.systems.findIndex(
      (system) => system.id === this.navigation.currentSystemId,
    );
    const next =
      this.universe.systems[(index + 1) % this.universe.systems.length];
    this.debugSetCurrentSystem(next.id).catch((error) => {
      this.travelError = error;
      console.error('Debug system relocation failed:', error);
    });
  }

  dispose() {
    this.closeMap();
    this.world.removeSystem(this.system);
    this.world.removeSystem(this.jump);
    this.world.removeSystem(this.systemClock);
    this.world.removeSystem(this.cruise);
    this.world.removeSystem(this.astronomicalSync);
    this.world.removeSystem(this.floatingOrigin);
    this.engine.input.unregisterContext('demo.sector-map');
    this.hud.dispose();
    this.starfield.dispose();
    this.nebulaBackground?.dispose();
    this.effects.dispose();
    this.flight.dispose();
    const root = this.engine.environments.environments.get(this.travelRootId);
    if (root && root.state !== 'Unloaded') {
      this.engine.environments.unload(this.travelRootId, { children: true });
    }
    this.engine.environments.frames = this.previousEnvironmentFrames;
    this.engine.floatingOrigin = this.previousFloatingOrigin;
    if (this.engine.saveManager) {
      this.engine.saveManager.floatingOrigin = this.previousFloatingOrigin;
    }
    this.engine.coordinates.setFramePose('stellar', {
      position: this.previousStellarFrame.position.toVector3(),
      unit: DISTANCE_UNITS.METRES,
      rotation: this.previousStellarFrame.rotation,
    });
    this.engine.camera.far = this.previousCameraFar;
    this.engine.camera.updateProjectionMatrix();
  }

  saveGameState(existing = {}) {
    let gameState = this.navigation.toGameState(existing);
    gameState = {
      ...gameState,
      travel: {
        version: 1,
        solarTimeSeconds: this.currentPresentation?.elapsed ?? 0,
      },
    };
    return this.world
      .getComponent(this.flight.entity, PropulsionStateComponent)
      .toGameState(gameState);
  }

  async restoreGameState(gameState) {
    if (this.jump.pending) {
      return false;
    }
    const restoredNavigation = new NavigationState(this.universe);
    if (!restoredNavigation.restoreGameState(gameState)) return false;
    if (
      gameState?.propulsion &&
      !new PropulsionStateComponent().restoreGameState(gameState)
    ) {
      return false;
    }
    this.cruise.recover(this.flight.entity);
    const destination = restoredNavigation.currentSystem;
    if (destination.id !== this.navigation.currentSystemId) {
      const sourceSystemId = this.navigation.currentSystemId;
      const sourceId = this.currentEnvironmentId;
      const destinationId = await this.prepareSystemEnvironment(destination);
      await this.transitionToSystem({
        source: sourceId,
        destination: destinationId,
        entities: [this.flight.player, this.flight.entity],
      });
      this.applyArrival(this.flight.entity, this.getArrival(destination));
      this.navigation.restoreGameState(gameState);
      this.commitSystemEntry(destination);
      this.releaseSourceEnvironment(sourceSystemId);
    } else {
      this.navigation.restoreGameState(gameState);
    }
    const time = gameState?.travel?.solarTimeSeconds;
    if (Number.isFinite(time) && time >= 0) {
      this.currentPresentation.elapsed = time;
      this.currentPresentation.presentation.update(time);
    }
    const propulsion = gameState?.propulsion;
    if (propulsion) {
      const drive = this.world.getComponent(
        this.flight.entity,
        PropulsionStateComponent,
      );
      drive.restoreGameState(gameState);
      if (
        drive.destinationId &&
        !this.navigation.systemsById.has(drive.destinationId) &&
        !this.getCruiseDestination(drive.destinationId)
      ) {
        drive.destinationId = null;
        drive.destinationName = null;
        drive.warning = 'SAVED DESTINATION NO LONGER EXISTS';
      }
      this.localMapDestinationId = this.getCruiseDestination(
        drive.destinationId,
      )
        ? drive.destinationId
        : null;
    }
    return true;
  }
}

function createUniverseSeed() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const values = new Uint32Array(4);
  globalThis.crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16)).join('-');
}

function isCruiseState(state) {
  return state.startsWith('Cruise');
}
