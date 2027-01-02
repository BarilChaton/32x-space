import * as THREE from 'three';
import { SegmentedPosition } from '../../engine/coordinates/astronomicalCoordinates.js';
import {
  PersistentEntityComponent,
  TransformComponent,
} from '../../engine/ecs/components.js';
import { PhysicsSystem } from '../../engine/physics/physicsSystem.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../../engine/controllers/flightSystem.js';
import { RadialGravityComponent } from '../../engine/controllers/radialGravity.js';
import { UniverseGenerator } from '../universe/universeGenerator.js';
import {
  createPlanetTerrainDescriptor,
  supportsSolidTerrain,
  terrainReliefBound,
} from './planetaryTerrain.js';
import { PlanetaryTerrainColliderManager } from './planetaryTerrainColliderManager.js';
import { ColliderWireframe } from '../../engine/debug/colliderWireframe.js';
import {
  evaluateTerrainCollision,
  isTerrainCollisionDetailReady,
} from './terrainCollisionActivation.js';
import { validateCatalogueRockAssets } from './planetaryCatalogueRocks.js';
import { PlanetaryFloraColliders } from './planetaryFloraColliders.js';
import {
  PlanetaryFlightDynamicsSystem,
  surfaceVelocity,
} from './planetaryFlightDynamics.js';
import { PlanetaryLandingSystem } from './planetaryLandingSystem.js';
import { ReferenceFrameComponent } from '../../engine/coordinates/referenceFrameSystem.js';
import {
  PlanetaryReferenceFrame,
  planetaryRotation,
  toPlanetLocal,
} from './planetaryReferenceFrame.js';
import { SectorNavigationDemo } from '../../demos/sectorNavigationDemo.js';
import { PlanetaryTerrainDemo } from '../../demos/planetaryTerrainDemo.js';
import { PlanetaryShipSurface } from '../../demos/planetaryShipSurface.js';
import {
  capturePlanetaryFlight,
  capturePlanetarySurface,
  restorePlanetarySurface,
  validatePlanetaryExplorationSave,
  validatePlanetaryFlight,
  validatePlanetarySurface,
} from '../../demos/planetaryExplorationPersistence.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../travel/propulsionState.js';
import { DebugMenu } from '../debug/debugMenu.js';
import { TrafficSimulation } from '../simulation/trafficSimulation.js';
import { TrafficVisuals } from '../simulation/trafficVisuals.js';
import { StationTradeRouteVisual } from '../simulation/stationTradeRouteVisual.js';
import { ProductionFacility } from '../economy/productionFacility.js';
import { SuitInventory } from '../resources/suitInventory.js';
import { FACILITY_TYPES } from '../resources/productionRecipes.js';
import { StarterStationVisual } from '../stations/starterStationVisual.js';
import {
  initializeSettledStations,
  selectStartingStation,
  STARTING_SYSTEM_VERSION,
} from '../stations/stationGenerator.js';
import { StationVisuals } from '../stations/stationVisuals.js';
import { getStationDestination } from '../stations/stationPositions.js';
import { StationDockingSystem } from '../stations/stationDockingSystem.js';
import {
  COMPACT_STATION_LAYOUT_VERSION,
  generateExteriorBays,
  StationPortReservations,
} from '../stations/stationLayout.js';
import { isStationInteriorPosition } from '../stations/stationInterior.js';
import { StationStorage } from '../stations/stationStorage.js';
import { StationFacilities } from '../stations/stationFacilities.js';
import { StationMarket } from '../economy/stationMarket.js';
import { MarketProduction } from '../economy/marketProduction.js';
import { GeneratedMarketProduction } from '../economy/generatedMarketProduction.js';
import { MarketConsumption } from '../economy/marketConsumption.js';
import { MarketTrader } from '../economy/marketTrader.js';
import {
  selectStationTradeRoute,
  StationTradeRoute,
} from '../economy/stationTradeRoute.js';
import { StationTradeFleet } from '../economy/stationTradeFleet.js';
import { buildExpandedPopulationFleet } from '../economy/expandedTraderPopulation.js';
import { generateStationInitialStock } from '../economy/stationInitialStock.js';
import { debugTeleport } from '../debug/debugControls.js';
import {
  FLORA_APPEARANCE_VERSION,
  savedFloraAppearanceVersion,
} from './planetaryFlora.js';
import { validateCatalogueFloraAssets } from './planetaryFloraRenderer.js';
import { AsteroidFieldRenderer } from '../universe/asteroidFieldRenderer.js';
import { AsteroidFieldColliders } from '../universe/asteroidFieldColliders.js';
import { waitForStableStart } from '../ui/startupReadiness.js';

/** Composes interplanetary travel with the existing streamed planetary terrain. */
export class PlanetaryExplorationEnvironment {
  static async create(engine, elements, options = {}) {
    const demo = new this(engine, elements, options);
    try {
      await demo.initialize();
      return demo;
    } catch (error) {
      demo.dispose();
      throw error;
    }
  }

  constructor(engine, elements, options = {}) {
    this.engine = engine;
    this.elements = elements;
    this.options = options;
    this.floraAppearanceVersion = savedFloraAppearanceVersion({
      floraAppearanceVersion:
        options.floraAppearanceVersion === undefined
          ? FLORA_APPEARANCE_VERSION
          : options.floraAppearanceVersion,
    });
    this.homeStationOverride = options.homeStationId ?? null;

    if (
      this.homeStationOverride !== null &&
      (typeof this.homeStationOverride !== 'string' ||
        !this.homeStationOverride)
    ) {
      throw new TypeError('Invalid home station ID');
    }
    // Older saves and the current startup path use the starter station.
    this.stationStartMode = options.stationStartMode ?? 'legacy';

    if (!['legacy', 'generated'].includes(this.stationStartMode)) {
      throw new TypeError('Unsupported station start mode');
    }
    // Loads pass the saved rule; anything else is a new game.
    this.startingSystemVersion =
      options.startingSystemVersion ?? STARTING_SYSTEM_VERSION;
    this.suitInventory = new SuitInventory();
    this.stationStorage = new StationStorage();
    this.stationMarket = this.createStationMarket();
    this.stationPortReservations = new Map();
    this.shipCargo = new SuitInventory({
      slots: 32,
      stackSize: 25,
    });
    this.travel = null;
    this.terrain = null;
    this.physics = null;
    this.dynamics = null;
    this.planetEntity = null;
    this.colliders = null;
    this.activeBodyId = null;
    this.activeSystemId = null;
    this.gravity = null;
    this.gravityBodyId = null;
    this.error = null;
    this.disposed = false;
  }

  async initialize() {
    const seed = this.options.seed ?? createSeed();

    // Keep the original design seed so existing tool appearances
    // remain unchanged when this feature is introduced.
    this.playerMultiTool = {
      version: 1,
      id: `starting-tool:${String(seed)}`,
      seed: String(seed),
      stats: {
        miningRangeMetres: 8,
        miningSeconds: 2,
      },
    };

    const generator = new UniverseGenerator(this.options.universeConfig);
    const universe = generator.generate(seed, undefined, {
      planetaryTerrainVersion: this.options.planetaryTerrainVersion,
      surfacePlacementVersion: this.options.surfacePlacementVersion,
      stationGeneratorVersion: this.options.stationGeneratorVersion,
      assetCatalogueVersion: this.options.assetCatalogueVersion,
      solarSystemVersion: this.options.solarSystemVersion,
    });
    validateCatalogueFloraAssets(universe.assetCatalogue);
    validateCatalogueRockAssets(universe.assetCatalogue);
    const startingLocation = initializeSettledStations(universe, generator, {
      includeStarter: this.stationStartMode === 'legacy',
      startingSystemVersion: this.startingSystemVersion,
    });

    const { systemId: initialSystemId, bodyId: initialBodyId } =
      startingLocation;
    // Debug only. Derived by the starting rule, so never saved; null for
    // saves whose rule did not verify a patch.
    this.startingFloraPatch = startingLocation.floraPatch
      ? { ...startingLocation.floraPatch, systemId: initialSystemId }
      : null;

    if (this.stationStartMode === 'generated') {
      const selected = this.homeStationOverride
        ? universe.stations.find(
            (station) =>
              station.id === this.homeStationOverride &&
              station.systemId === initialSystemId,
          )
        : selectStartingStation(universe.stations, startingLocation);

      if (!selected) {
        throw new Error('Generated home station is unavailable');
      }

      this.homeStationOverride = selected.id;
    }

    this.travel = await SectorNavigationDemo.create(this.engine, {
      ...this.options,
      seed,
      universe,
      initialSystemId,

      // New universes generate their player ship from their own seed.
      shipSeed: this.options.shipSeed ?? `${seed}:player-ship`,
      shipFamily: this.options.shipFamily ?? null,
      shipDesign: this.options.shipDesign ?? null,

      cruiseConfig: {
        arrivalSafetyDistance: 50_000,
        terrainClearanceMetres: 10_000,
        ...this.options.cruiseConfig,
      },
    });
    this.travel.simulationRate = 1;
    this.travel.cruise.getDepartureSurface = (entity) =>
      this.getCruiseDepartureSurface(entity);
    this.travel.cruise.onExit = (entity, destinationId) =>
      this.queueCruiseExit(entity, destinationId);
    this.travel.cruise.getDepartureVelocity = (entity) =>
      entity === this.travel.flight.entity && this.cruiseHold
        ? this.cruiseHoldVelocity?.clone()
        : null;
    this.travel.astronomicalSync.isCarried = () => this.cruiseHold === true;
    this.travel.cruise.onStationArrival = (entity, velocity) => {
      if (entity === this.travel.flight.entity) {
        this.dynamics.frameDrift.copy(velocity);
      }
    };
    this.traffic = new TrafficSimulation(universe, {
      generateSolarSystem: (system) =>
        generator.generateSolarSystem(universe, system),
    });
    this.trafficVisuals = new TrafficVisuals(this);
    if (this.travel.cruise.config.proximityEnabled) {
      const reliefByPresentation = new WeakMap();
      this.travel.cruise.getSafetyBodies = (delta) => {
        const current = this.travel.currentPresentation?.presentation;
        const bodies = this.travel.getCruiseSafetyBodies(delta);
        if (!current) return bodies;
        let relief = reliefByPresentation.get(current);
        if (!relief) {
          relief = new Map();
          for (const body of [
            ...current.solarSystem.planets,
            ...current.solarSystem.moons,
          ]) {
            if (!supportsSolidTerrain(body)) continue;
            relief.set(
              body.id,
              terrainReliefBound(
                createPlanetTerrainDescriptor(body, {
                  isMoon: Boolean(body.parentPlanetId),
                  version:
                    this.travel.universe.generatorVersions?.planetaryTerrain,
                }),
              ),
            );
          }
          reliefByPresentation.set(current, relief);
        }
        return bodies.map((body) => ({
          ...body,
          safetyRadiusMetres: body.radiusMetres + (relief.get(body.id) ?? 0),
        }));
      };
    }

    this.physics = await PhysicsSystem.create({
      onStepError: (error, context) => {
        console.error('Physics step failed:', error, context);
        this.error =
          context.count === 1
            ? 'Physics fault detected; collision world recovery attempted.'
            : 'Repeated physics fault; simulation stopped.';
      },
    });
    const flight = this.travel.flight;
    Object.assign(flight.settings, this.options.flightInput);
    this.engine.world.removeSystem(flight.flightSystem);
    this.bodyMotionSystem = this.engine.world.addSystem({
      fixedUpdate: (delta) => {
        this.applyCruiseExit(delta);
        this.updateCruiseHold();
        this.updateBodyMotion(delta);
        this.carryCruiseHold(delta);
        this.stationVisuals?.updateColliders();
        this.updateStationVelocityAssist(delta);
        this.updateAsteroidColliders(delta);
      },
    });
    this.engine.world.addSystem(this.physics);
    flight.flightSystem.physics = this.physics;
    this.travel.floatingOrigin.physics = this.physics;
    const shipTransform = this.engine.world.getComponent(
      flight.entity,
      TransformComponent,
    );
    const collision = this.engine.world.getComponent(
      flight.entity,
      VehicleCollisionComponent,
    );
    if (collision) {
      collision.maxSweepStep = 100;
      this.physics.createBox(
        flight.entity,
        collision.halfExtents,
        shipTransform,
      );
    }

    this.terrain = new PlanetaryTerrainDemo(this.engine, this.elements, {
      seed,
      universe,
      floraAppearanceVersion: this.floraAppearanceVersion,
      exploration: {
        suitInventory: this.suitInventory,
        getSystemId: () => this.travel.navigation.currentSystemId,
        getBodyPosition: (bodyId, alpha) =>
          this.getRenderBodyPosition(bodyId, alpha),
        getBodyRotation: (bodyId, alpha) =>
          this.getRenderBodyRotation(bodyId, alpha),
        getSimulationTime: () => this.travel.currentPresentation.elapsed,
        getObserverPosition: (bodyId) => this.getObserverPosition(bodyId),
        prepareRenderCover: (leaves) => this.prepareSurfaceRenderCover(leaves),
        getPerformanceTimingSources: () => ({
          physics: this.physics,
          collisionOwner: this,
        }),
        getPerformanceSnapshot: () => {
          const flight = this.travel.flight;
          const player = this.engine.world.getComponent(
            flight.player,
            TransformComponent,
          );
          const ship = this.engine.world.getComponent(
            flight.entity,
            TransformComponent,
          );
          return {
            onFoot: this.surface?.onFoot ?? false,
            shipDistanceMetres:
              player && ship
                ? Number(player.position.distanceTo(ship.position).toFixed(1))
                : null,
            shipInteractionTargeted:
              this.surface?.interactions?.currentTarget === flight.entity,
            floraColliders: this.floraColliders?.active.size ?? 0,
            terrainColliders: this.colliders?.active.size ?? 0,
            terrainCollision: this.terrainCollisionStatus ?? null,
            physicsColliders: this.physics?.colliders.size ?? 0,
            collisionError: this.error,
            physicsError: this.physics?.lastStepError?.message ?? null,
            physicsStatus: this.physics?.fatalStepError
              ? 'stopped'
              : this.physics?.stepFaultCount
                ? this.physics.successfulStepsSinceFault > 0
                  ? 'operating-after-rebuild'
                  : 'rebuilt-awaiting-step'
                : 'operating',
            successfulPhysicsStepsSinceFault:
              this.physics?.successfulStepsSinceFault ?? 0,
            selectedBodyId: this.terrain?.selectedBody?.id ?? null,
            planetFrameBodyId: this.planetFrameBodyId ?? null,
            externalMovement: flight.externalMovement,
            firstPhysicsFault: this.physics?.firstStepFault ?? null,
            lastPhysicsFault: this.physics?.lastStepFault ?? null,
          };
        },
      },
    });
    this.activeSystemId = this.travel.navigation.currentSystemId;
    this.activeBodyId = this.terrain.selectedBody?.id ?? null;
    this.stationLayoutVersion =
      this.options.stationLayoutVersion ?? COMPACT_STATION_LAYOUT_VERSION;

    if (this.activeBodyId !== initialBodyId) {
      throw new Error(
        'Starter station body does not match the initial terrain.',
      );
    }
    this.starterStation =
      this.stationStartMode === 'legacy'
        ? new StarterStationVisual(this, {
            systemId: initialSystemId,
            bodyId: this.terrain.selectedBody.id,
            seed,
            // The starter station has its own layout history, which ends at 4.
            layoutVersion: Math.min(this.stationLayoutVersion, 4),
          })
        : null;
    this.stationVisuals = new StationVisuals(this.engine.scene, universe, this);
    this.stationVisuals.setActiveSystem(
      initialSystemId,
      this.travel.currentPresentation?.solarSystem,
    );
    this.initializeStarterStationProduction();
    this.stationTradeRouteVisual = new StationTradeRouteVisual(this, {
      safetyMarginMetres: this.options.routeSafetyMarginMetres,
    });
    this.secondStationTradeRouteVisual = new StationTradeRouteVisual(this, {
      safetyMarginMetres: this.options.routeSafetyMarginMetres,
      getTrader: () => this.secondStationTradeRoute,
    });
    this.rebuildPopulationTradeVisuals();
    if (!this.options.startAtSystemArrival) this.placeShipNearBody();
    this.engine.world.addComponent(
      flight.entity,
      new SpaceshipStateComponent({ state: SpaceshipStateComponent.IN_FLIGHT }),
    );
    this.dynamics = new PlanetaryFlightDynamicsSystem({
      ...this.options.flightAssistance,
      entity: flight.entity,
      physics: this.physics,
      getBody: () => this.getDynamicsBody(),
    });
    this.shipFrame = new PlanetaryReferenceFrame({
      ...this.options.planetFrame,
      world: this.engine.world,
      frames: flight.frames,
      entity: flight.entity,
      dynamics: this.dynamics,
    });
    this.travel.onSystemTransfer = () => {
      this.asteroidColliders?.setSystem(null);
      this.releasePlanetFrame();
      this.frameBodyId = null;
      this.frameBodyPosition = null;
      this.frameBodyElapsed = null;
      this.dynamics.gravityVelocity.set(0, 0, 0);
      this.dynamics.frameDrift.set(0, 0, 0);
      this.resetStationVelocityAssist();
      this.cruiseExit = null;
      this.cruiseHold = null;
    };
    this.initialFrameCapture = true;
    this.flightPreparation = this.engine.world.addSystem({
      fixedUpdate: () => {
        this.dynamics.prepareFlight();

        // The station contains relatively thin beams. Use smaller
        // movement samples while its proximity assist is active.
        if (this.stationAssistActive) {
          const collision = this.engine.world.getComponent(
            flight.entity,
            VehicleCollisionComponent,
          );

          if (collision) {
            collision.maxSweepStep = Math.min(collision.maxSweepStep, 2);
          }
        }
      },
    });
    this.landing = this.engine.world.addSystem(
      new PlanetaryLandingSystem({
        ...this.options.landingAssist,
        entity: flight.entity,
        physics: this.physics,
        getBody: () => this.getDynamicsBody(),
        hasCoverage: (position, margin) =>
          this.colliders?.covers(position, margin) ?? false,
        dynamics: this.dynamics,
      }),
    );
    this.engine.world.addSystem(flight.flightSystem);
    this.engine.world.addSystem(this.dynamics);
    this.stationDocking = this.engine.world.addSystem(
      new StationDockingSystem(this),
    );
    this.frameCommitSystem = this.engine.world.addSystem({
      fixedUpdate: () => this.shipFrame.commit(),
    });
    const controlledForTravel = () =>
      !this.stationDocking?.busy &&
      (this.engine.world.getComponent(flight.entity, SpaceshipStateComponent)
        ?.state ?? SpaceshipStateComponent.IN_FLIGHT) ===
        SpaceshipStateComponent.IN_FLIGHT
        ? flight.entity
        : null;
    this.travel.cruise.getControlledEntity = () =>
      this.travel.jump.pending ? null : controlledForTravel();
    this.travel.jump.getControlledEntity = controlledForTravel;
    this.travel.hud.getTravelStatus = () => {
      const status = this.travel.getTravelStatus();
      const state =
        this.engine.world.getComponent(flight.entity, SpaceshipStateComponent)
          ?.state ?? SpaceshipStateComponent.IN_FLIGHT;
      const body = this.getDynamicsBody();
      const transform = this.engine.world.getComponent(
        flight.entity,
        TransformComponent,
      );
      const shipFlight = this.engine.world.getComponent(
        flight.entity,
        SpaceshipFlightComponent,
      );
      const telemetry = this.getFlightTelemetry(transform, shipFlight, body);
      const operationalWarning =
        this.stationDocking?.message ??
        this.landing.message ??
        (this.error
          ? 'TERRAIN COLLISION STREAM FAILED - CHECK SETTINGS'
          : null);
      const alignmentWarning =
        this.travel.jump.pending?.phase === 'alignment' ? status.warning : null;
      return {
        ...status,
        velocity: [
          PROPULSION_STATES.CONVENTIONAL,
          PROPULSION_STATES.COOLDOWN,
        ].includes(status.state)
          ? telemetry.displayedSpeed
          : status.velocity,
        velocityReference: [
          PROPULSION_STATES.CONVENTIONAL,
          PROPULSION_STATES.COOLDOWN,
        ].includes(status.state)
          ? telemetry.velocityReference
          : 'DRIVE',
        state:
          state === SpaceshipStateComponent.IN_FLIGHT ? status.state : state,
        warning:
          alignmentWarning && operationalWarning
            ? `${alignmentWarning} / ${operationalWarning}`
            : (operationalWarning ?? status.warning),
      };
    };
    this.travel.hud.root.querySelector('.navigation-hud__hint').textContent +=
      ' / L LAND / T TAKE OFF OR UNDOCK / K CANCEL DOCK';
    flight.getSpeedStatus = () => {
      const propulsion = this.engine.world.getComponent(
        flight.entity,
        PropulsionStateComponent,
      );
      const shipFlight = this.engine.world.getComponent(
        flight.entity,
        SpaceshipFlightComponent,
      );
      if (
        ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
          propulsion.state,
        )
      ) {
        return { velocity: shipFlight.speed, velocityReference: 'DRIVE' };
      }
      const telemetry = this.getFlightTelemetry(
        this.engine.world.getComponent(flight.entity, TransformComponent),
        shipFlight,
        this.getDynamicsBody(),
      );
      return {
        velocity: telemetry.displayedSpeed,
        velocityReference: telemetry.velocityReference,
      };
    };
    this.asteroidFields = new AsteroidFieldRenderer(
      this.engine.scene,
      this.travel.floatingOrigin,
    );
    this.asteroidColliders = new AsteroidFieldColliders({
      world: this.engine.world,
      physics: this.physics,
    });
    this.system = this.engine.world.addSystem({
      fixedUpdate: (delta) => {
        this.updateCollisionCover(delta);
        this.updateRockColliders(delta);
        this.updateFloraColliders(delta);
        this.traffic.update(delta);
      },
      update: (delta, _input, alpha) => {
        this.updateExploration();
        this.updateColliderView(alpha);
        const record = this.travel.currentPresentation;
        this.asteroidFields.setSystem(record?.solarSystem ?? null);
        if (record) {
          record.presentation.fieldRenderBodyPosition = (bodyId) =>
            this.getRenderBodyPosition(bodyId, alpha);
          const observer = this.surface?.onFoot ? flight.player : flight.entity;
          this.asteroidFields.update(
            this.engine.renderSystem.getInterpolatedTransform(observer, alpha)
              .position,
            record.elapsed,
            (field) =>
              field.parentId
                ? this.getRenderBodyPosition(field.parentId, alpha)
                : this.travel.floatingOrigin.origin.clone().negate(),
          );
        }
        this.trafficVisuals.update(delta);
        this.starterStation?.update(alpha);
        this.stationVisuals.update(
          alpha,
          (bodyId, frameAlpha) =>
            this.getRenderBodyPosition(bodyId, frameAlpha),
          this.stationDocking,
          (frameAlpha) =>
            this.engine.renderSystem.getInterpolatedTransform(
              flight.entity,
              frameAlpha,
            ),
        );
        this.stationTradeRouteVisual.update(alpha);
        this.secondStationTradeRouteVisual.update(alpha);
        for (const visual of this.populationTradeRouteVisuals) {
          visual.update(alpha);
        }
      },
    });
    this.surface = new PlanetaryShipSurface(this);
    this.debugMenu = new DebugMenu(this);
    this.previousObserver = this.travel.floatingOrigin.getObserverPosition;
    this.travel.floatingOrigin.getObserverPosition = () =>
      this.engine.world.getComponent(
        this.surface.onFoot ? flight.player : flight.entity,
        TransformComponent,
      ).position;
    // Publish coordinates after cruise, frame motion and conventional integration.
    this.engine.world.removeSystem(this.travel.astronomicalSync);
    this.engine.world.addSystem(this.travel.astronomicalSync);
    if (
      this.stationStartMode === 'generated' &&
      this.options.spawnAtHomeStation === true
    ) {
      debugTeleport(this, {
        kind: 'station',
        id: this.homeStationId,
        label: 'home station',
      });
    }
  }

  /**
   * Creates markets with role-based stock for generated stations.
   * Existing saved inventories are restored separately.
   */
  createStationMarket() {
    return new StationMarket({
      initialStockForStation: (stationId) => {
        const universe = this.travel?.universe;

        // Preserve the starter station's existing starting stock.
        if (
          stationId === this.starterStation?.id ||
          stationId.startsWith('starter-station:')
        ) {
          return null;
        }

        const station = universe?.stations?.find(
          (item) => item.id === stationId,
        );

        // Keep the existing default for unknown stations or roles.
        if (
          !station ||
          !['mining', 'refinery', 'industrial'].includes(station.role)
        ) {
          return null;
        }

        return generateStationInitialStock(
          universe.seed,
          station.id,
          station.role,
        );
      },
    });
  }

  /**
   * Station currently used for the initial production and storage services.
   * Legacy games use the original starter station.
   */
  get homeStationId() {
    return this.homeStationOverride ?? this.starterStation.id;
  }

  /** Keeps station production in the world, independent of loaded system environments. */
  initializeStarterStationProduction() {
    this.generatedStationFacilities = new StationFacilities(
      this.stationStorage,
      this.homeStationId,
    );
    this.marketProduction = new MarketProduction(
      this.stationMarket,
      this.homeStationId,
    );
    this.marketConsumption = new MarketConsumption(
      this.stationMarket,
      this.homeStationId,
    );
    this.marketTrader = new MarketTrader(
      this.stationMarket,
      this.homeStationId,
      { intervalSeconds: this.options.traderIntervalSeconds },
    );
    this.stationTradeRoute = this.createStationTradeRoute(this.stationMarket);
    this.secondStationTradeRoute = this.createSecondStationTradeRoute(
      this.stationMarket,
      this.stationTradeRoute,
    );
    this.populationTradeFleet = buildExpandedPopulationFleet({
      universe: this.travel.universe,
      market: this.stationMarket,
      getReservations: (stationId) =>
        this.getStationPortReservations(stationId),
      reservedLegacyCounts: this.populationReservedLegacyCounts(),
      travelSeconds: this.options.routeTravelSeconds,
      intervalSeconds: this.options.routeTradeIntervalSeconds,
    });
    this.generatedMarketProduction = new GeneratedMarketProduction(
      this.stationMarket,
      this.travel.universe.stations,
      this.homeStationId,
    );
    this.productionFacility = new ProductionFacility({
      id: `${this.homeStationId}:refinery`,
      type: FACILITY_TYPES.REFINERY,
      inventory: this.stationStorage.forStation(this.homeStationId),
    });
    this.productionFacilities = [
      this.productionFacility,
      new ProductionFacility({
        id: `${this.homeStationId}:component-factory`,
        type: FACILITY_TYPES.COMPONENT_FACTORY,
        inventory: this.productionFacility.storage,
      }),
    ];
    // The facility's update method is simulation logic, not a render hook.
    this.productionSystem = this.engine.world.addSystem({
      fixedUpdate: (delta) => {
        for (const facility of this.productionFacilities) {
          facility.fixedUpdate(delta);
        }
        this.generatedStationFacilities.fixedUpdate(delta);

        this.marketProduction.fixedUpdate(delta);
        this.generatedMarketProduction.fixedUpdate(delta);
        this.marketConsumption.fixedUpdate(delta);
        this.marketTrader.fixedUpdate(delta);
        this.stationTradeRoute?.fixedUpdate(delta);
        this.secondStationTradeRoute?.fixedUpdate(delta);
        this.populationTradeFleet.fixedUpdate(delta);
      },
    });
  }

  marketProductionForStation(stationId) {
    return stationId === this.homeStationId
      ? this.marketProduction
      : this.generatedMarketProduction.forStation(stationId);
  }

  populationReservedLegacyCounts() {
    const route = selectStationTradeRoute(
      this.travel.universe,
      this.homeStationId,
    );

    return route ? { [route.systemId]: 2 } : {};
  }

  rebuildPopulationTradeVisuals() {
    for (const visual of this.populationTradeRouteVisuals ?? []) {
      visual.dispose();
    }

    this.populationTradeRouteVisuals = this.populationTradeFleet.traders.map(
      (trader) =>
        new StationTradeRouteVisual(this, {
          safetyMarginMetres: this.options.routeSafetyMarginMetres,
          getTrader: () => trader,
        }),
    );
  }

  /** Keeps bay ownership independent of the currently loaded station visuals. */
  getStationPortReservations(stationId) {
    if (stationId === this.starterStation?.id) {
      return this.starterStation.portReservations;
    }
    let reservations = this.stationPortReservations.get(stationId);
    if (!reservations) {
      const station = this.travel.universe.stations.find(
        (item) => item.id === stationId,
      );
      if (!station) throw new RangeError(`Unknown station: ${stationId}`);
      const system = this.travel.universe.query.findByIdentifier(
        station.systemId,
      );
      if (!system)
        throw new RangeError(`Unknown station system: ${station.systemId}`);
      reservations = new StationPortReservations(
        generateExteriorBays({
          seed: system.seed,
          stationId,
          layoutVersion: this.stationLayoutVersion,
        }),
      );
      this.stationPortReservations.set(stationId, reservations);
    }
    return reservations;
  }

  /** Creates the single background route against the current universe's stable IDs. */
  createStationTradeRoute(market, saved = null) {
    const universe = this.travel?.universe;

    const route =
      saved == null
        ? selectStationTradeRoute(universe, this.homeStationId)
        : saved.route;

    if (saved != null) {
      const validSystem =
        typeof route?.systemId === 'string' &&
        universe?.settledSystemIds?.includes(route.systemId);

      const source = universe?.stations?.find(
        (station) => station.id === route?.sourceStationId,
      );

      const destination = universe?.stations?.find(
        (station) => station.id === route?.destinationStationId,
      );

      if (
        !validSystem ||
        !source ||
        !destination ||
        source.id === destination.id ||
        (saved.phase === 'buying' || saved.phase === 'returning'
          ? source.systemId !== route.systemId
          : destination.systemId !== route.systemId) ||
        (saved.dockingPhase === 'travel' &&
          source.systemId !== destination.systemId)
      ) {
        throw new TypeError('Saved station trade route is unavailable');
      }
    }
    if (!route) {
      if (saved != null)
        throw new TypeError('Saved station trade route is unavailable');
      return null;
    }
    if (
      saved != null &&
      [route.sourceStationId, route.destinationStationId].some(
        (id) => !market.stations.has(id),
      )
    ) {
      throw new TypeError('Saved station trade route markets are unavailable');
    }
    const trader = new StationTradeRoute(market, route, {
      travelSeconds: this.options.routeTravelSeconds,
      intervalSeconds: this.options.routeTradeIntervalSeconds,
      getReservations: (stationId) =>
        this.getStationPortReservations(stationId),
      chooseProfitableGoods: true,
      getStations: () => this.travel.universe.stations,
      universe: this.travel.universe,
      interstellarEnabled: true,
    });
    trader.restore(saved, { reserve: false });
    // Enable the new selection behavior for saves created before this setting.
    if (saved != null && !Object.hasOwn(saved, 'chooseProfitableGoods')) {
      trader.chooseProfitableGoods = true;
    }
    return trader;
  }

  /** Creates or restores the second trader on its own route. */
  createSecondStationTradeRoute(market, firstTrader, saved = null) {
    if (!firstTrader) {
      if (saved != null) {
        throw new TypeError('Saved second trader has no available route');
      }
      return null;
    }

    const universe = this.travel?.universe;
    const route = saved == null ? firstTrader.route : saved.route;

    if (saved != null) {
      const validSystem =
        typeof route?.systemId === 'string' &&
        universe?.settledSystemIds?.includes(route.systemId);

      const source = universe?.stations?.find(
        (station) => station.id === route?.sourceStationId,
      );

      const destination = universe?.stations?.find(
        (station) => station.id === route?.destinationStationId,
      );

      if (
        !validSystem ||
        !source ||
        !destination ||
        source.id === destination.id ||
        (saved.phase === 'buying' || saved.phase === 'returning'
          ? source.systemId !== route.systemId
          : destination.systemId !== route.systemId) ||
        (saved.dockingPhase === 'travel' &&
          source.systemId !== destination.systemId)
      ) {
        throw new TypeError('Saved second trader route is unavailable');
      }

      if (
        !market.stations.has(route.sourceStationId) ||
        !market.stations.has(route.destinationStationId)
      ) {
        throw new TypeError('Saved second trader markets are unavailable');
      }
    }

    const trader = new StationTradeRoute(market, route, {
      travelSeconds: this.options.routeTravelSeconds,
      intervalSeconds: this.options.routeTradeIntervalSeconds,
      getReservations: (stationId) =>
        this.getStationPortReservations(stationId),
      traderId: 'second-route-trader',
      chooseProfitableGoods: true,
      getStations: () => this.travel.universe.stations,
      universe: this.travel.universe,
      interstellarEnabled: true,
    });

    trader.restore(saved, { reserve: false });

    return trader;
  }

  /** Returns the facilities belonging to the selected stable station ID. */
  facilitiesForStation(stationId) {
    return stationId === this.homeStationId
      ? this.productionFacilities
      : this.generatedStationFacilities.forStation(stationId);
  }

  /** Reports conventional velocities in stellar axes, independently of render-origin shifts. */
  getFlightTelemetry(transform, flight, body) {
    const attached = this.shipFrame.parent !== null;
    const relativeVelocity = surfaceVelocity(
      transform,
      flight,
      this.dynamics.gravityVelocity,
      this.dynamics.frameDrift,
    );
    const state = this.engine.world.getComponent(
      this.travel.flight.entity,
      SpaceshipStateComponent,
    )?.state;
    if (state && state !== SpaceshipStateComponent.IN_FLIGHT) {
      relativeVelocity.copy(this.landing.velocity);
    }
    const orbitalVelocity =
      body && this.orbitalVelocity
        ? this.orbitalVelocity.clone()
        : new THREE.Vector3();
    const frameVelocity =
      body && this.frameVelocity
        ? this.frameVelocity.clone()
        : new THREE.Vector3();
    const systemVelocity = relativeVelocity
      .clone()
      .add(attached ? frameVelocity : new THREE.Vector3());
    const planetCenterVelocity = systemVelocity.clone().sub(orbitalVelocity);
    const planetSurfaceVelocity = systemVelocity.clone().sub(frameVelocity);
    const nearPlanet =
      body &&
      (attached ||
        transform.position.distanceTo(body.position) <
          body.descriptor.radiusMetres * this.shipFrame.enterRadius);
    return {
      systemVelocity,
      orbitalVelocity,
      planetCenterVelocity,
      planetSurfaceVelocity,
      displayedSpeed: (nearPlanet
        ? planetSurfaceVelocity
        : systemVelocity
      ).length(),
      velocityReference: nearPlanet
        ? `SURFACE ${body.name ?? body.id}`
        : 'SYSTEM',
      activeFrame: attached ? body.id : 'SYSTEM',
    };
  }

  placeShipNearBody() {
    const record = this.travel.currentPresentation;
    const presentation = record.presentation;
    const destination = presentation.destination(
      this.terrain.selectedBody.id,
      record.elapsed,
    );
    if (!destination) throw new Error('Initial planetary body is unavailable.');
    const star = presentation.destination(
      record.solarSystem.stars[0].id,
      record.elapsed,
    );
    if (!star) throw new Error('Initial stellar position is unavailable.');
    const towardStar = star.position
      .relativeTo(destination.position)
      .normalize();
    const directions = [
      towardStar,
      towardStar.clone().negate(),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1),
    ];
    const safetyBodies = presentation.safetyBodies(
      record.elapsed,
      record.elapsed,
    );
    for (const direction of directions) {
      if (direction.lengthSq() === 0) continue;
      const elevation = this.terrain.heightSampler(
        toPlanetLocal(direction, {
          rotation: planetaryRotation(this.terrain.selectedBody, record.elapsed)
            .rotation,
        }).toArray(),
      );
      const distance =
        destination.radiusMetres + Math.max(0, elevation) + 100_000;
      const astronomicalPosition = destination.position
        .clone()
        .addMeters(direction.clone().multiplyScalar(distance));
      const clear = safetyBodies.every(
        (body) =>
          body.id === destination.id ||
          astronomicalPosition.distanceTo(body.position) >
            body.radiusMetres + 10_000,
      );
      if (!clear) continue;
      const rotation = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, -1),
        direction.clone().negate(),
      );
      this.travel.applyArrival(this.travel.flight.entity, {
        position: astronomicalPosition.toVector3(),
        astronomicalPosition,
        rotation,
      });
      this.travel.floatingOrigin.rebaseObserver(
        this.engine.world.getComponent(
          this.travel.flight.entity,
          TransformComponent,
        ).position,
      );
      this.travel.cruise.setDestination(
        this.travel.flight.entity,
        destination.id,
      );
      this.travel.updateLocalTargeting();
      this.frameBodyId = destination.id;
      this.frameBodyPosition = destination.position.clone();
      return;
    }
    throw new Error('Unable to find a safe initial planetary approach.');
  }

  getBodyPosition(bodyId) {
    const record = this.travel?.currentPresentation;
    if (!record?.presentation.bodies.has(bodyId)) return null;
    return record.presentation.renderPosition(bodyId, record.elapsed);
  }

  getRenderBodyPosition(bodyId, alpha = 1) {
    if (this.planetEntity !== null && bodyId === this.activeBodyId) {
      return this.engine.renderSystem.getInterpolatedTransform(
        this.planetEntity,
        alpha,
      ).position;
    }
    return this.getBodyPosition(bodyId);
  }

  getRenderBodyRotation(bodyId, alpha = 1) {
    if (this.planetEntity !== null && bodyId === this.activeBodyId) {
      return this.engine.renderSystem.getInterpolatedTransform(
        this.planetEntity,
        alpha,
      ).rotation;
    }
    const record = this.travel.currentPresentation;
    const body = record.solarSystem.planets
      .concat(record.solarSystem.moons)
      .find((candidate) => candidate.id === bodyId);
    if (!body) return null;
    return planetaryRotation(body, record.elapsed).rotation;
  }

  resetStationVelocityAssist() {
    this.stationAssistActive = false;
    this.stationAssistId = null;
    this.stationExitVelocity = null;
    if (this.dynamics) {
      this.dynamics.brakeReference = null;
      this.dynamics.holdDrift = false;
    }
  }

  /**
   * Streams stellar-belt rock colliders around the ship in conventional flight.
   * Cruise, jumps, docking and planet frames clear them; see
   * AsteroidFieldColliders for why planetary-ring rocks stay visual-only.
   */
  updateAsteroidColliders(delta) {
    const colliders = this.asteroidColliders;
    if (!colliders) return;
    const record = this.travel?.currentPresentation;
    const world = this.engine.world;
    const ship = this.travel.flight.entity;
    const flight = world.getComponent(ship, SpaceshipFlightComponent);
    const propulsion = world.getComponent(ship, PropulsionStateComponent);
    const collision = world.getComponent(ship, VehicleCollisionComponent);
    colliders.setSystem(record?.solarSystem ?? null);
    if (
      !record ||
      !flight ||
      !collision ||
      !this.physics.colliders.has(ship) ||
      flight.externalMovement ||
      this.stationDocking?.busy ||
      this.shipFrame?.parent !== null ||
      (propulsion &&
        ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
          propulsion.state,
        ))
    ) {
      colliders.clear();
      return;
    }
    const speed =
      Math.hypot(flight.speed, flight.strafeVelocity.length()) +
      (this.dynamics?.frameDrift.length() ?? 0);
    colliders.update({
      entity: ship,
      halfExtents: collision.halfExtents,
      time: record.elapsed,
      speed,
      delta,
      centerForField: () => this.travel.floatingOrigin.origin.clone().negate(),
    });
  }

  updateStationVelocityAssist(delta) {
    const record = this.travel?.currentPresentation;
    if (
      this.stationDocking?.busy ||
      !record ||
      !this.dynamics ||
      !this.shipFrame ||
      !Number.isFinite(delta) ||
      delta <= 0
    ) {
      this.resetStationVelocityAssist();
      return;
    }
    const world = this.engine.world;
    const ship = this.travel.flight.entity;
    const transform = world.getComponent(ship, TransformComponent);
    const flight = world.getComponent(ship, SpaceshipFlightComponent);
    const state = world.getComponent(ship, SpaceshipStateComponent);
    const propulsion = world.getComponent(ship, PropulsionStateComponent);
    if (
      !transform ||
      !flight ||
      flight.externalMovement ||
      flight.motionLocked ||
      state?.state !== SpaceshipStateComponent.IN_FLIGHT ||
      propulsion?.state !== PROPULSION_STATES.CONVENTIONAL
    ) {
      this.resetStationVelocityAssist();
      return;
    }
    const time = record.elapsed;
    const previousTime = time - delta * this.travel.simulationRate;
    const enterDistance = 2_000;
    const exitDistance = 3_000;
    const maximumAcceleration = 80;
    const frameVelocity =
      this.shipFrame.parent !== null && this.frameVelocity
        ? this.frameVelocity
        : new THREE.Vector3();
    let nearest = null;
    for (const station of this.travel.universe.stations ?? []) {
      if (station.systemId !== this.travel.navigation.currentSystemId) continue;
      const destination = getStationDestination(record, station, time);
      const parent = record.presentation.destination(station.bodyId, time);
      const bodyPosition = this.getBodyPosition(station.bodyId);
      if (!destination || !parent || !bodyPosition) continue;
      const stationPosition = bodyPosition.add(
        destination.position.relativeTo(parent.position),
      );
      const distance = transform.position.distanceTo(stationPosition);
      const limit =
        station.id === this.stationAssistId ? exitDistance : enterDistance;
      if (distance > limit) continue;
      if (!nearest || distance < nearest.distance) {
        nearest = { station, destination, distance };
      }
    }
    if (!nearest) {
      const baseVelocity = frameVelocity
        .clone()
        .add(this.dynamics.gravityVelocity);
      if (this.stationAssistActive) {
        // Fade the braking reference in inertial axes across later frame changes.
        this.stationExitVelocity = this.dynamics.frameDrift
          .clone()
          .add(baseVelocity);
      }
      this.stationAssistActive = false;
      this.stationAssistId = null;
      this.dynamics.holdDrift = false;
      if (this.stationExitVelocity) {
        const change = baseVelocity.clone().sub(this.stationExitVelocity);
        const length = change.length();
        const maximumChange = maximumAcceleration * delta;
        if (length <= maximumChange) {
          this.stationExitVelocity = null;
          this.dynamics.brakeReference = null;
        } else {
          this.stationExitVelocity.addScaledVector(
            change,
            maximumChange / length,
          );
          this.dynamics.brakeReference = this.stationExitVelocity
            .clone()
            .sub(baseVelocity);
        }
      }
      return;
    }
    const previous = getStationDestination(
      record,
      nearest.station,
      previousTime,
    );
    if (!previous) {
      this.resetStationVelocityAssist();
      return;
    }
    this.stationAssistActive = true;
    this.dynamics.holdDrift = true;
    this.stationAssistId = nearest.station.id;
    this.stationExitVelocity = null;
    const stationVelocity = nearest.destination.position
      .relativeTo(previous.position)
      .divideScalar(delta);
    const targetDrift = stationVelocity
      .sub(frameVelocity)
      .sub(this.dynamics.gravityVelocity);
    const correction = targetDrift.sub(this.dynamics.frameDrift);
    const correctionLength = correction.length();
    if (correctionLength >= 0.001) {
      const maximumChange = maximumAcceleration * delta;
      this.dynamics.frameDrift.addScaledVector(
        correction,
        Math.min(1, maximumChange / correctionLength),
      );
    }
    this.dynamics.brakeReference = this.dynamics.frameDrift.clone();
  }

  /** Records that cruise released the ship, for the next fixed motion step. */
  queueCruiseExit(entity, destinationId) {
    if (entity === this.travel.flight.entity) {
      this.cruiseExit = { destinationId };
    }
  }

  /** Matches the ship to the body it left cruise beside, before frame capture. */
  applyCruiseExit(delta) {
    const exit = this.cruiseExit;
    this.cruiseExit = null;
    const record = this.travel.currentPresentation;
    if (!exit || !record || this.shipFrame.parent !== null || delta <= 0) {
      return;
    }
    const world = this.engine.world;
    const ship = this.travel.flight.entity;
    if (world.getComponent(ship, SpaceshipFlightComponent).externalMovement) {
      return;
    }
    const velocity = this.cruiseReferenceVelocity(delta, exit.destinationId);
    if (velocity) this.dynamics.frameDrift.copy(velocity);
  }

  /**
   * Velocity of the body a cruise ship should co-move with: the destination if
   * given, otherwise the nearest planet or moon inside the frame entry radius.
   */
  cruiseReferenceVelocity(delta, destinationId = null) {
    const record = this.travel.currentPresentation;
    if (!record?.solarSystem || delta <= 0) return null;
    const transform = this.engine.world.getComponent(
      this.travel.flight.entity,
      TransformComponent,
    );
    let reference = null;
    for (const body of record.solarSystem.planets.concat(
      record.solarSystem.moons,
    )) {
      const position = this.getBodyPosition(body.id);
      const current = record.presentation.destination(body.id, record.elapsed);
      if (!position || !current) continue;
      const offset = transform.position.clone().sub(position);
      const radii = offset.length() / current.radiusMetres;
      const targeted = body.id === destinationId;
      const near = radii <= this.shipFrame.enterRadius;
      if (targeted || (near && (!reference || radii < reference.radii))) {
        reference = { body, current, offset, radii, near };
        if (targeted) break;
      }
    }
    if (!reference) return null;
    const { body, current, offset, near } = reference;
    const rate = this.travel.simulationRate;
    const previous = record.presentation.destination(
      body.id,
      record.elapsed - delta * rate,
    );
    const velocity = current.position
      .relativeTo(previous.position)
      .divideScalar(delta);
    if (near && supportsSolidTerrain(body)) {
      velocity.add(
        planetaryRotation(body, record.elapsed)
          .angularVelocity.multiplyScalar(rate)
          .cross(offset),
      );
    }
    return velocity;
  }

  /**
   * Keeps a charging cruise ship in its planet frame. Decided when charging
   * starts, so a station-relative departure is left as it is.
   */
  updateCruiseHold() {
    const holding = this.travel.cruise?.isHoldingDeparture(
      this.travel.flight.entity,
    );
    this.cruiseHold = holding
      ? (this.cruiseHold ?? !this.stationAssistActive)
      : null;
  }

  /** Records the departure velocity, moving ships that have no planet frame. */
  carryCruiseHold(delta) {
    if (!this.cruiseHold) return;
    if (this.shipFrame.parent !== null) {
      this.cruiseHoldVelocity = this.frameVelocity.clone();
      return;
    }
    this.cruiseHoldVelocity = this.cruiseReferenceVelocity(delta);
    if (this.cruiseHoldVelocity) {
      this.engine.world
        .getComponent(this.travel.flight.entity, TransformComponent)
        .position.addScaledVector(this.cruiseHoldVelocity, delta);
    }
  }

  updateBodyMotion(delta) {
    const record = this.travel.currentPresentation;
    const bodyId = this.terrain?.selectedBody?.id;
    const body =
      bodyId && record?.presentation.destination(bodyId, record.elapsed);
    if (!body) {
      this.starterStation?.clearColliders();
      this.releasePlanetFrame();
      this.frameBodyId = null;
      this.frameBodyPosition = null;
      this.frameBodyElapsed = null;
      return;
    }
    const ship = this.engine.world.getComponent(
      this.travel.flight.entity,
      TransformComponent,
    );
    const flight = this.engine.world.getComponent(
      this.travel.flight.entity,
      SpaceshipFlightComponent,
    );
    const position = this.getBodyPosition(bodyId);
    const rotation = planetaryRotation(
      this.terrain.selectedBody,
      record.elapsed,
    );
    const previousTime = record.elapsed - delta * this.travel.simulationRate;
    const previousBodyPosition =
      this.frameBodyId === bodyId && this.frameBodyPosition
        ? this.frameBodyPosition
        : record.presentation.destination(bodyId, previousTime).position;
    const bodyDisplacement = body.position.relativeTo(previousBodyPosition);
    const linearVelocity = bodyDisplacement.clone().divideScalar(delta);
    const angularVelocity = rotation.angularVelocity.multiplyScalar(
      this.travel.simulationRate,
    );
    this.orbitalVelocity = linearVelocity.clone();
    this.frameVelocity = linearVelocity
      .clone()
      .add(angularVelocity.clone().cross(ship.position.clone().sub(position)));
    if (this.planetEntity !== null && this.planetFrameBodyId !== bodyId) {
      this.releasePlanetFrame();
    }
    this.frameBodyId = bodyId;
    this.frameBodyPosition = body.position.clone();
    this.frameBodyElapsed = record.elapsed;
    const previousPosition = position.clone().sub(bodyDisplacement);
    const distance = ship.position.distanceTo(
      this.planetEntity === null
        ? previousPosition
        : this.engine.world.getComponent(this.planetEntity, TransformComponent)
            .position,
    );
    // A charging cruise ship stays with its departure frame.
    const released = flight.externalMovement && !this.cruiseHold;
    const frameDistance =
      body.radiusMetres *
      (this.shipFrame.parent === null
        ? this.shipFrame.enterRadius
        : this.shipFrame.exitRadius);
    if (this.planetEntity === null && distance < frameDistance && !released) {
      this.planetEntity = this.engine.world.createEntity(
        `Planet frame ${bodyId}`,
      );
      this.engine.world.addComponent(
        this.planetEntity,
        new TransformComponent({
          position: previousPosition,
          rotation: planetaryRotation(this.terrain.selectedBody, previousTime)
            .rotation,
        }),
      );
      this.engine.world.addComponent(
        this.planetEntity,
        this.getDynamicsBody().gravity,
      );
      this.planetFrameBodyId = bodyId;
    }
    if (this.planetEntity !== null) {
      const planet = this.engine.world.getComponent(
        this.planetEntity,
        TransformComponent,
      );
      const frameVelocity = linearVelocity
        .clone()
        .add(
          angularVelocity
            .clone()
            .cross(ship.position.clone().sub(planet.position)),
        );
      // Change velocity bases before carrying the ship through this step's frame motion.
      if (released || distance > frameDistance) {
        if (released) this.shipFrame.commit();
        this.shipFrame.setParent(null, frameVelocity);
      } else if (this.shipFrame.parent === null) {
        this.shipFrame.setParent(this.planetEntity, frameVelocity, {
          initial: this.initialFrameCapture,
        });
      }
      const deltaRotation = rotation.rotation
        .clone()
        .multiply(planet.rotation.clone().invert());
      planet.position.copy(position);
      planet.rotation.copy(rotation.rotation);
      if (this.shipFrame.parent !== null) {
        this.dynamics.gravityVelocity.applyQuaternion(deltaRotation);
        this.dynamics.frameDrift.applyQuaternion(deltaRotation);
      }
      this.travel.flight.frames.sync();
      this.frameVelocity = linearVelocity
        .clone()
        .add(
          angularVelocity.clone().cross(ship.position.clone().sub(position)),
        );
      this.initialFrameCapture = false;
    }

    this.starterStation?.updateColliders();
  }

  getObserverPosition(bodyId) {
    const bodyPosition =
      this.terrain?.selectedBody?.id === bodyId
        ? this.terrain.group.position
        : this.getBodyPosition(bodyId);
    if (!bodyPosition) return this.engine.camera.position;
    return this.engine.camera
      .getWorldPosition(new THREE.Vector3())
      .sub(bodyPosition)
      .applyQuaternion(this.terrain.group.quaternion.clone().invert());
  }

  getDynamicsBody() {
    if (!this.terrain?.descriptor || !this.terrain.selectedBody) return null;
    const position =
      this.planetEntity !== null
        ? this.engine.world.getComponent(this.planetEntity, TransformComponent)
            .position
        : this.getBodyPosition(this.terrain.selectedBody.id);
    if (!position) return null;
    if (this.gravityBodyId !== this.terrain.selectedBody.id) {
      this.gravityBodyId = this.terrain.selectedBody.id;
      this.gravity = new RadialGravityComponent({
        radiusMetres: this.terrain.descriptor.radiusMetres,
        surfaceGravityMS2: this.terrain.descriptor.surfaceGravityMS2,
      });
    }

    return {
      id: this.terrain.selectedBody.id,
      name: this.terrain.selectedBody.name,
      position,
      rotation:
        this.planetEntity !== null
          ? this.engine.world.getComponent(
              this.planetEntity,
              TransformComponent,
            ).rotation
          : planetaryRotation(
              this.terrain.selectedBody,
              this.travel.currentPresentation.elapsed,
            ).rotation,
      descriptor: this.terrain.descriptor,
      gravity: this.gravity,
      heightSampler: this.terrain.heightSampler,
    };
  }

  getCruiseDepartureSurface(entity) {
    const body = this.getDynamicsBody();
    const transform = this.engine.world.getComponent(
      entity,
      TransformComponent,
    );
    if (!body || !transform) return null;
    const up = transform.position.clone().sub(body.position);
    const distance = up.length();
    if (distance === 0) {
      return { id: body.id, altitude: -body.descriptor.radiusMetres, up };
    }
    up.divideScalar(distance);
    const height = body.heightSampler(toPlanetLocal(up, body).toArray());
    if (!Number.isFinite(height)) {
      throw new RangeError('Cruise departure terrain height must be finite.');
    }
    const altitude = distance - body.descriptor.radiusMetres - height;
    return {
      id: body.id,
      altitude,
      up,
      nearSurface: altitude <= this.dynamics.assistAltitudeMetres,
    };
  }

  restorePlayerMultiTool(data) {
    // Older saves have no separate tool identity. Keep the starting
    // identity created from their saved universe seed.
    if (data == null) return;

    if (
      data.version !== 1 ||
      typeof data.id !== 'string' ||
      data.id.length === 0 ||
      typeof data.seed !== 'string' ||
      data.seed.length === 0
    ) {
      throw new TypeError('Invalid saved multi-tool');
    }

    // Saves made before tool stats were added use the original values.
    const stats =
      data.stats === undefined
        ? {
            miningRangeMetres: 8,
            miningSeconds: 2,
          }
        : data.stats;

    if (
      !stats ||
      !Number.isFinite(stats.miningRangeMetres) ||
      stats.miningRangeMetres < 0.5 ||
      stats.miningRangeMetres > 32 ||
      !Number.isFinite(stats.miningSeconds) ||
      stats.miningSeconds < 0.25 ||
      stats.miningSeconds > 30
    ) {
      throw new TypeError('Invalid saved multi-tool stats');
    }

    const restored = {
      version: 1,
      id: data.id,
      seed: data.seed,
      stats: {
        miningRangeMetres: stats.miningRangeMetres,
        miningSeconds: stats.miningSeconds,
      },
    };

    if (restored.seed !== this.playerMultiTool.seed) {
      this.surface.replaceMultiTool(restored.seed);
    }

    this.playerMultiTool = restored;
  }

  /** Captures stable exploration state; generated terrain and runtime frames are rebuilt. */
  captureSaveState() {
    if (this.stationDocking?.busy && this.stationDocking.mode !== 'docked') {
      throw new Error('Wait for docking or undocking to finish before saving.');
    }
    if (this.travel.jump.pending) {
      throw new Error('Wait for interstellar travel to finish before saving.');
    }
    const state = this.engine.world.getComponent(
      this.travel.flight.entity,
      SpaceshipStateComponent,
    )?.state;
    let planetaryExploration;
    if (state === SpaceshipStateComponent.LANDED) {
      planetaryExploration = capturePlanetarySurface(this);
    } else if (state === SpaceshipStateComponent.IN_FLIGHT) {
      planetaryExploration = capturePlanetaryFlight(this);
    } else {
      throw new Error('Wait for landing or takeoff to finish before saving.');
    }
    const gameState = this.travel.saveGameState({
      planetaryExploration,
      traffic: this.traffic.serialize(),

      playerShip: {
        version: 1,
        design: { ...this.travel.flight.shipDesign },
      },
    });
    gameState.stationLayoutVersion = this.stationLayoutVersion;
    gameState.floraAppearanceVersion = this.floraAppearanceVersion;
    gameState.stationStartMode = this.stationStartMode;
    gameState.startingSystemVersion = this.startingSystemVersion;
    gameState.homeStationId = this.homeStationId;
    gameState.suitInventory = this.suitInventory.serialize();
    gameState.shipCargo = this.shipCargo.serialize();
    gameState.stationStorage = this.stationStorage.serialize();
    gameState.stationMarket = this.stationMarket.serialize();
    gameState.marketProduction = this.marketProduction.serialize();
    gameState.generatedMarketProduction = this.generatedMarketProduction.serialize();
    gameState.marketConsumption = this.marketConsumption.serialize();
    gameState.marketTrader = this.marketTrader.serialize();
    gameState.stationTradeRoute = this.stationTradeRoute?.serialize() ?? null;
    gameState.secondStationTradeRoute =
      this.secondStationTradeRoute?.serialize() ?? null;
    gameState.populationTradeFleet = this.populationTradeFleet.serialize();
    gameState.starterStationFacilities = {
      version: 1,
      facilities: this.productionFacilities.map((facility) => ({
        id: facility.id,
        type: facility.type,
        job: facility.serializeJob(),
      })),
    };
    gameState.generatedStationFacilities =
      this.generatedStationFacilities.serialize();
    gameState.playerMultiTool = {
      ...this.playerMultiTool,
      stats: { ...this.playerMultiTool.stats },
    };
    if (
      this.shipFrame.parent !== null &&
      Number.isFinite(this.frameBodyElapsed)
    ) {
      gameState.travel.solarTimeSeconds = this.frameBodyElapsed;
    }
    return {
      manifest: this.travel.universe.manifest,
      world: { entities: [] },
      gameState,
      worldDeltas: [],
    };
  }

  /** Restores station inventory before reconnecting its production jobs. */
  restoreStationState(gameState) {
    const restoredMarket = this.createStationMarket();
    restoredMarket.restore(gameState.stationMarket ?? null);

    const savedGeneratedProduction = gameState.generatedMarketProduction ?? null;
    if (
      savedGeneratedProduction !== null &&
      (
        gameState.stationMarket == null ||
        !Array.isArray(savedGeneratedProduction.stations) ||
        savedGeneratedProduction.stations.some(
          (entry) => !restoredMarket.stations.has(entry?.stationId),
        )
      )
    ) {
      throw new TypeError('Saved generated production requires its saved station markets');
    }

    const restoredMarketProduction = new MarketProduction(
      restoredMarket,
      this.homeStationId,
    );

    restoredMarketProduction.restore(
      gameState.stationMarket == null
        ? null
        : (gameState.marketProduction ?? null),
    );
    const restoredMarketConsumption = new MarketConsumption(
      restoredMarket,
      this.homeStationId,
    );
    restoredMarketConsumption.restore(
      gameState.stationMarket == null
        ? null
        : (gameState.marketConsumption ?? null),
    );
    const restoredMarketTrader = new MarketTrader(
      restoredMarket,
      this.homeStationId,
      { intervalSeconds: this.options.traderIntervalSeconds },
    );
    restoredMarketTrader.restore(
      gameState.stationMarket == null ? null : (gameState.marketTrader ?? null),
    );
    if (
      gameState.stationTradeRoute != null &&
      gameState.stationMarket == null
    ) {
      throw new TypeError('Saved station trade route requires station markets');
    }
    const restoredStationTradeRoute = this.createStationTradeRoute(
      restoredMarket,
      gameState.stationTradeRoute ?? null,
    );

    if (
      gameState.secondStationTradeRoute != null &&
      gameState.stationMarket == null
    ) {
      throw new TypeError('Saved second trader requires station markets');
    }

    const restoredSecondStationTradeRoute = this.createSecondStationTradeRoute(
      restoredMarket,
      restoredStationTradeRoute,
      gameState.secondStationTradeRoute ?? null,
    );

    if (
      gameState.populationTradeFleet?.traders?.length > 0 &&
      gameState.stationMarket == null
    ) {
      throw new TypeError('Saved trader population requires station markets');
    }

    const restoredPopulationTradeFleet = buildExpandedPopulationFleet({
      universe: this.travel.universe,
      market: restoredMarket,
      getReservations: (stationId) =>
        this.getStationPortReservations(stationId),
      reservedLegacyCounts: this.populationReservedLegacyCounts(),
      saved: gameState.populationTradeFleet ?? null,
      travelSeconds: this.options.routeTravelSeconds,
      intervalSeconds: this.options.routeTradeIntervalSeconds,
    });
    const restoredGeneratedMarketProduction = new GeneratedMarketProduction(
      restoredMarket,
      this.travel.universe.stations,
      this.homeStationId,
      savedGeneratedProduction,
    );

    let jobs;
    const saved = gameState.starterStationFacilities;
    if (saved == null) {
      jobs = this.productionFacilities.map((facility, index) =>
        index === 0 ? (gameState.starterStationProduction ?? null) : null,
      );
    } else {
      if (
        saved.version !== 1 ||
        !Array.isArray(saved.facilities) ||
        saved.facilities.length !== this.productionFacilities.length
      ) {
        throw new TypeError('Invalid starter station facilities save');
      }
      jobs = this.productionFacilities.map((facility) => {
        const matches = saved.facilities.filter(
          (entry) => entry?.id === facility.id,
        );
        if (
          matches.length !== 1 ||
          matches[0].type !== facility.type ||
          !matches[0].job
        ) {
          throw new TypeError('Invalid starter station facility save');
        }
        return matches[0].job;
      });
    }
    // Validate all jobs before replacing station state.
    this.productionFacilities.forEach((facility, index) => {
      new ProductionFacility({
        id: facility.id,
        type: facility.type,
      }).restoreJob(jobs[index]);
    });
    const restoredStorage = new StationStorage();
    restoredStorage.restore(gameState.stationStorage ?? null);
    const restoredFacilities = new StationFacilities(
      restoredStorage,
      this.homeStationId,
    );
    restoredFacilities.restore(gameState.generatedStationFacilities ?? null);
    const previousFleet = new StationTradeFleet(
      [
        this.stationTradeRoute,
        this.secondStationTradeRoute,
        ...this.populationTradeFleet.traders,
      ].filter(Boolean),
    );

    const restoredFleet = new StationTradeFleet(
      [
        restoredStationTradeRoute,
        restoredSecondStationTradeRoute,
        ...restoredPopulationTradeFleet.traders,
      ].filter(Boolean),
    );

    StationTradeFleet.replaceReservations(previousFleet, restoredFleet);
    this.stationStorage = restoredStorage;
    this.generatedStationFacilities = restoredFacilities;
    this.stationMarket = restoredMarket;
    this.marketProduction = restoredMarketProduction;
    this.generatedMarketProduction = restoredGeneratedMarketProduction;
    this.marketConsumption = restoredMarketConsumption;
    this.marketTrader = restoredMarketTrader;
    this.stationTradeRoute = restoredStationTradeRoute;
    this.secondStationTradeRoute = restoredSecondStationTradeRoute;
    this.populationTradeFleet = restoredPopulationTradeFleet;

    if (this.populationTradeRouteVisuals) {
      this.rebuildPopulationTradeVisuals();
    }
    const inventory = this.stationStorage.forStation(this.homeStationId);
    this.productionFacilities.forEach((facility, index) => {
      facility.setInventory(inventory);
      facility.restoreJob(jobs[index]);
    });
  }

  /** Restores the saved planet and local poses while fixed-step simulation is paused. */
  async restoreSurfaceGameState(gameState) {
    const saved = validatePlanetarySurface(gameState?.planetaryExploration);
    const time = gameState?.travel?.solarTimeSeconds;
    if (!Number.isFinite(time) || time < 0) {
      throw new TypeError('Saved planetary simulation time is invalid.');
    }
    if (!(await this.travel.restoreGameState(gameState))) {
      throw new Error('Saved navigation does not match this universe.');
    }
    this.traffic.restore(gameState.traffic);
    this.suitInventory.restore(gameState.suitInventory ?? null);
    this.shipCargo.restore(gameState.shipCargo ?? null);
    this.restoreStationState(gameState);
    this.restorePlayerMultiTool(gameState.playerMultiTool);
    this.terrain.clearRockStream();
    if (
      this.travel.navigation.currentSystemId !==
      gameState.navigation.currentSystemId
    ) {
      throw new Error('The saved star system is unavailable.');
    }
    this.resetStationVelocityAssist();
    this.releasePlanetFrame();
    this.activeSystemId = this.travel.navigation.currentSystemId;
    this.terrain.selectSystem(this.activeSystemId);
    if (!this.terrain.bodyById.has(saved.bodyId)) {
      throw new Error('The saved planet is unavailable.');
    }
    if (this.terrain.selectedBody?.id !== saved.bodyId) {
      this.terrain.selectBody(saved.bodyId);
    }
    this.activeBodyId = saved.bodyId;
    const record = this.travel.currentPresentation;
    const destination = record.presentation.destination(saved.bodyId, time);
    if (!destination)
      throw new Error('The saved planet position is unavailable.');
    const rotation = planetaryRotation(
      this.terrain.selectedBody,
      time,
    ).rotation;
    const offset = new THREE.Vector3(...saved.ship.position).applyQuaternion(
      rotation,
    );
    const astronomicalPosition = destination.position.clone().addMeters(offset);
    const shipRotation = rotation
      .clone()
      .multiply(new THREE.Quaternion(...saved.ship.rotation))
      .normalize();
    const flight = this.travel.flight;
    this.travel.applyArrival(flight.entity, {
      position: astronomicalPosition.toVector3(),
      astronomicalPosition,
      rotation: shipRotation,
    });
    this.travel.floatingOrigin.rebaseObserver(
      this.engine.world.getComponent(flight.entity, TransformComponent)
        .position,
    );
    const position = this.getBodyPosition(saved.bodyId);
    const body = this.getDynamicsBody();
    this.planetEntity = this.engine.world.createEntity(
      `Planet frame ${saved.bodyId}`,
    );
    this.engine.world.addComponent(
      this.planetEntity,
      new TransformComponent({ position, rotation }),
    );
    this.engine.world.addComponent(this.planetEntity, body.gravity);
    this.planetFrameBodyId = saved.bodyId;
    this.frameBodyId = saved.bodyId;
    this.frameBodyPosition = destination.position.clone();
    this.frameBodyElapsed = time;
    this.shipFrame.setParent(this.planetEntity, new THREE.Vector3(), {
      initial: true,
    });
    this.initialFrameCapture = false;
    this.restoringSurface = true;
    restorePlanetarySurface(this, saved);
    this.travel.astronomicalSync.synchronize(astronomicalPosition);
    await this.waitForRestoredSurface();
    this.restoringSurface = false;
  }

  /** Restores flight or docking in its saved system or moving planet frame. */
  async restoreFlightGameState(gameState) {
    const saved = validatePlanetaryFlight(gameState?.planetaryExploration);
    const time = gameState?.travel?.solarTimeSeconds;
    if (!Number.isFinite(time) || time < 0) {
      throw new TypeError('Saved planetary simulation time is invalid.');
    }
    if (
      saved.systemId !== gameState?.navigation?.currentSystemId ||
      !(await this.travel.restoreGameState(gameState)) ||
      this.travel.navigation.currentSystemId !== saved.systemId
    ) {
      throw new Error('Saved navigation does not match this universe.');
    }
    this.traffic.restore(gameState.traffic);
    this.suitInventory.restore(gameState.suitInventory ?? null);
    this.shipCargo.restore(gameState.shipCargo ?? null);
    this.restoreStationState(gameState);
    this.restorePlayerMultiTool(gameState.playerMultiTool);
    this.terrain.clearRockStream();
    this.resetStationVelocityAssist();
    this.releasePlanetFrame();
    this.frameBodyId = null;
    this.frameBodyPosition = null;
    this.frameBodyElapsed = null;
    this.activeSystemId = saved.systemId;
    this.terrain.selectSystem(saved.systemId);
    this.stationVisuals?.setActiveSystem(
      saved.systemId,
      this.travel.currentPresentation.solarSystem,
    );
    if (
      saved.selectedBodyId &&
      !this.terrain.bodyById.has(saved.selectedBodyId)
    ) {
      throw new Error('The saved planetary selection is unavailable.');
    }
    if (
      saved.selectedBodyId &&
      this.terrain.selectedBody?.id !== saved.selectedBodyId
    ) {
      this.terrain.selectBody(saved.selectedBodyId);
    }
    this.activeBodyId = saved.selectedBodyId;
    const flight = this.travel.flight;
    const ship = flight.entity;
    const player = flight.player;
    const world = this.engine.world;
    if (
      world.getComponent(ship, PersistentEntityComponent)?.id !==
        saved.shipId ||
      world.getComponent(player, PersistentEntityComponent)?.id !==
        saved.playerId
    ) {
      throw new Error('Saved pilot or ship does not match this universe.');
    }

    let astronomicalPosition;
    let rotation;
    let body = null;
    let dock = saved.docking;
    let dockStation = null;
    if (dock) {
      const station =
        this.starterStation?.id === dock.stationId
          ? this.starterStation
          : this.stationVisuals?.visuals.find(
              (visual) => visual.id === dock.stationId,
            );
      if (
        !station ||
        station.systemId !== saved.systemId ||
        station.bodyId !== dock.bodyId ||
        !this.stationDocking.getPort(station, dock.portId)?.operational ||
        (station === this.starterStation &&
          saved.selectedBodyId !== station.bodyId) ||
        (dock.version === 2 &&
          station.interior?.version !== dock.interiorVersion)
      ) {
        throw new Error('The saved station or docking port is unavailable.');
      }
      dockStation = station;
      if (dock.version === 2) {
        const rotation = station.group.quaternion;
        const toSystemPose = (pose) => ({
          position: new THREE.Vector3(...pose.position)
            .applyQuaternion(rotation)
            .toArray(),
          rotation: rotation
            .clone()
            .multiply(new THREE.Quaternion(...pose.rotation))
            .toArray(),
        });
        dock = {
          ...dock,
          ship: toSystemPose(dock.ship),
          player: toSystemPose(dock.player),
        };
      }
      if (station !== this.starterStation) {
        const collision = world.getComponent(ship, VehicleCollisionComponent);
        if (!collision) {
          throw new Error('Saved ship collision bounds are unavailable.');
        }
        const expected = new THREE.Vector3(
          ...this.stationDocking.getPort(station, dock.portId).position,
        )
          .add(new THREE.Vector3(0, collision.halfExtents.y + 2, 0))
          .applyQuaternion(station.group.quaternion);
        if (
          expected.distanceTo(new THREE.Vector3(...dock.ship.position)) >
            0.01 ||
          station.group.quaternion.angleTo(
            new THREE.Quaternion(...dock.ship.rotation),
          ) > 0.001
        ) {
          throw new Error('Saved docking position is unsafe.');
        }
      }
    }
    if (saved.referenceFrame.type === 'planet') {
      body = this.getDynamicsBody();
      if (!body || body.id !== saved.referenceFrame.bodyId) {
        throw new Error('The saved planetary reference frame is unavailable.');
      }
      const destination =
        this.travel.currentPresentation.presentation.destination(body.id, time);
      if (!destination) {
        throw new Error('The saved planet position is unavailable.');
      }
      const planetRotation = planetaryRotation(
        this.terrain.selectedBody,
        time,
      ).rotation;
      const localPosition = new THREE.Vector3(...saved.position.planetLocal);
      astronomicalPosition = destination.position
        .clone()
        .addMeters(localPosition.clone().applyQuaternion(planetRotation));
      rotation = planetRotation
        .clone()
        .multiply(new THREE.Quaternion(...saved.rotation))
        .normalize();
    } else {
      astronomicalPosition = SegmentedPosition.fromJSON(
        saved.position.astronomical,
      );
      if (
        astronomicalPosition.segmentSize !== this.engine.coordinates.segmentSize
      ) {
        throw new TypeError(
          'Saved astronomical position uses an incompatible coordinate scale.',
        );
      }
      rotation = new THREE.Quaternion(...saved.rotation).normalize();
    }
    if (dock) {
      const destination =
        this.travel.currentPresentation.presentation.destination(
          dock.bodyId,
          time,
        );
      const offset = dockStation.getOffsetAt(time);
      if (!destination || !offset) {
        throw new Error('The saved station position is unavailable.');
      }
      astronomicalPosition = destination.position
        .clone()
        .addMeters(
          offset.clone().add(new THREE.Vector3(...dock.ship.position)),
        );
      rotation = new THREE.Quaternion(...dock.ship.rotation).normalize();
    }
    const transformPosition = astronomicalPosition.toVector3();
    this.travel.applyArrival(ship, {
      position: transformPosition,
      astronomicalPosition,
      rotation,
    });
    this.travel.floatingOrigin.rebaseObserver(
      world.getComponent(ship, TransformComponent).position,
    );

    const shipFlight = world.getComponent(ship, SpaceshipFlightComponent);
    const shipState = world.getComponent(ship, SpaceshipStateComponent);
    shipState.state = SpaceshipStateComponent.IN_FLIGHT;
    shipFlight.motionLocked = false;
    shipFlight.externalMovement = false;
    shipFlight.speed = saved.velocity.speed;
    shipFlight.strafeVelocity.fromArray(saved.velocity.strafe ?? [0, 0]);
    Object.assign(shipFlight.controls, {
      pitch: 0,
      yaw: 0,
      roll: 0,
      strafeX: 0,
      strafeY: 0,
      thrust: 0,
      brake: 0,
      boost: false,
    });
    flight.settings = { ...saved.inputSettings };
    flight.camera.mode = saved.camera.mode;
    flight.camera.look.yaw = saved.camera.look.yaw;
    flight.camera.look.pitch = saved.camera.look.pitch;
    flight.camera.initialized = false;
    flight.ownership.restoreOwnership(player);
    if (
      saved.pilot.device !== 'gamepad' ||
      (this.engine.input.gamepads?.pads?.size ?? 0) > 0
    ) {
      this.engine.input.activeDevice = saved.pilot.device;
    }
    this.dynamics.gravityVelocity.fromArray(saved.velocity.gravity);
    this.dynamics.frameDrift.fromArray(saved.velocity.drift);
    this.dynamics.bodyId = saved.selectedBodyId;
    this.frameVelocity = new THREE.Vector3(...saved.velocity.frame);
    this.orbitalVelocity = new THREE.Vector3(...saved.velocity.orbital);
    this.landing.anchor = null;
    this.landing.stateComponent = shipState;
    this.landing.velocity.set(0, 0, 0);

    this.initialFrameCapture = false;
    if (body) {
      const destination =
        this.travel.currentPresentation.presentation.destination(body.id, time);
      const planetRotation = planetaryRotation(
        this.terrain.selectedBody,
        time,
      ).rotation;
      this.frameBodyId = body.id;
      this.frameBodyPosition = destination.position.clone();
      this.frameBodyElapsed = time;
      this.planetEntity = world.createEntity(`Planet frame ${body.id}`);
      world.addComponent(
        this.planetEntity,
        new TransformComponent({
          position: this.getBodyPosition(body.id),
          rotation: planetRotation,
        }),
      );
      world.addComponent(this.planetEntity, body.gravity);
      this.planetFrameBodyId = body.id;
      this.shipFrame.setParent(this.planetEntity, this.frameVelocity, {
        initial: true,
      });
      this.dynamics.gravityVelocity.applyQuaternion(planetRotation);
      this.dynamics.frameDrift.applyQuaternion(planetRotation);
      const localShipPosition = new THREE.Vector3(
        ...saved.position.planetLocal,
      );
      const collision = world.getComponent(ship, VehicleCollisionComponent);

      const distanceFromCentre = localShipPosition.length();

      const direction = localShipPosition.clone().normalize();

      const terrainHeight = this.terrain.heightSampler(direction.toArray());

      const localClearance =
        distanceFromCentre - body.descriptor.radiusMetres - terrainHeight;

      const safelyAboveTerrain =
        collision &&
        Number.isFinite(terrainHeight) &&
        Number.isFinite(localClearance) &&
        localClearance > collision.halfExtents.length() + 20_000;

      if (
        !dock &&
        localShipPosition.length() <= body.descriptor.radiusMetres * 8 &&
        !safelyAboveTerrain
      ) {
        this.restoringSurface = true;
        try {
          await this.waitForRestoredSurface();
        } finally {
          this.restoringSurface = false;
        }
        if (
          !this.physics.boxClear(
            ship,
            world.getComponent(ship, TransformComponent).position,
            world.getComponent(ship, TransformComponent).rotation,
            collision.halfExtents,
          )
        ) {
          throw new Error('Saved ship position is obstructed by terrain.');
        }
      }
    }
    this.physics.setPose(
      ship,
      world.getComponent(ship, TransformComponent).position,
      world.getComponent(ship, TransformComponent).rotation,
    );
    if (dock) {
      if (dockStation === this.starterStation)
        this.starterStation.updateColliders();
      else this.stationVisuals.updateColliders();
      this.physics.fixedUpdate(1 / 60);
      if (
        (dockStation === this.starterStation &&
          this.starterStation.colliderEntities.size !==
            this.starterStation.solidParts.length) ||
        (dockStation !== this.starterStation &&
          dockStation.colliderEntities.size !==
            dockStation.solidParts.length) ||
        !this.physics.boxClear(
          ship,
          world.getComponent(ship, TransformComponent).position,
          world.getComponent(ship, TransformComponent).rotation,
          world.getComponent(ship, VehicleCollisionComponent).halfExtents,
        )
      ) {
        throw new Error(
          'Saved docking position is obstructed or station collision cover is incomplete.',
        );
      }
      const centre = this.getBodyPosition(dock.bodyId)
        .clone()
        .add(dockStation.getOffsetAt(time));
      const playerPose = {
        position: centre.add(new THREE.Vector3(...dock.player.position)),
        rotation: new THREE.Quaternion(...dock.player.rotation).normalize(),
      };
      if (dock.onFoot) {
        const character = this.surface.character;
        const halfHeight = dock.crouched
          ? character.config.crouchingHalfHeight
          : character.config.standingHalfHeight;
        if (dockStation !== this.starterStation) {
          const inverse = dockStation.group.quaternion.clone().invert();
          const local = new THREE.Vector3(
            ...dock.player.position,
          ).applyQuaternion(inverse);
          const up = new THREE.Vector3(0, 1, 0)
            .applyQuaternion(playerPose.rotation)
            .applyQuaternion(inverse);
          if (
            !isStationInteriorPosition(
              dockStation.interior,
              local.toArray(),
              halfHeight,
              character.config.radius,
            ) ||
            up.y < 0.999
          ) {
            throw new Error(
              'Saved player position is outside the station interior.',
            );
          }
        }
        if (
          !this.physics.capsuleClear(
            player,
            playerPose.position,
            playerPose.rotation,
            halfHeight,
            character.config.radius,
          )
        ) {
          throw new Error(
            'Saved player position is obstructed inside the station.',
          );
        }
      }
      this.stationDocking.restoreDocked(
        new THREE.Vector3(...dock.ship.position),
        dockStation,
        dock.portId,
      );
      if (dock.onFoot) {
        this.surface.exitToStation(playerPose.position, playerPose.rotation);
      }
      flight.frames.teleport(player, playerPose);
      this.surface.character.pitch = dock.pitch;
      this.surface.character.crouched = dock.crouched;
      this.surface.character.velocity.set(0, 0, 0);
    }
    this.engine.renderSystem.resetInterpolation(ship);
    this.engine.renderSystem.resetInterpolation(player);
  }

  async restorePlanetaryExplorationGameState(gameState) {
    if (
      savedFloraAppearanceVersion(gameState) !== this.floraAppearanceVersion
    ) {
      throw new Error(
        'Saved flora appearance version does not match the environment.',
      );
    }
    const saved = validatePlanetaryExplorationSave(
      gameState?.planetaryExploration,
    );
    if (saved.version === 1) {
      await this.restoreSurfaceGameState(gameState);
    } else {
      await this.restoreFlightGameState(gameState);
    }
  }

  async waitForRestoredSurface() {
    try {
      const body = this.getDynamicsBody();
      const world = this.engine.world;

      const ship = world.getComponent(
        this.travel.flight.entity,
        TransformComponent,
      );

      const player = world.getComponent(
        this.travel.flight.player,
        TransformComponent,
      );

      const onFoot = this.surface.onFoot;
      const observer = onFoot ? player : ship;

      const distanceFromCentre =
        body && observer ? observer.position.distanceTo(body.position) : null;

      console.log('Terrain restore diagnostic', {
        onFoot,
        shipState: world.getComponent(
          this.travel.flight.entity,
          SpaceshipStateComponent,
        )?.state,
        bodyId: body?.id ?? null,
        radiusMetres: body?.descriptor?.radiusMetres ?? null,
        distanceFromCentre,
        altitudeAboveRadius:
          body && distanceFromCentre !== null
            ? distanceFromCentre - body.descriptor.radiusMetres
            : null,
        reliefBound: body ? terrainReliefBound(body.descriptor) : null,
      });
    } catch (error) {
      console.error('Unable to collect restore diagnostic:', error);
    }

    const deadline = performance.now() + 90_000;
    for (;;) {
      if (this.disposed) throw new Error('Surface loading was cancelled.');
      const diagnostics = this.terrain.getDiagnostics();
      if (
        this.terrain.targetKey &&
        this.terrain.targetKey === this.terrain.pendingTargetKey &&
        diagnostics.maximumVertexSpacingMetres !== null &&
        diagnostics.maximumVertexSpacingMetres <=
          this.terrain.config.targetVertexSpacingMetres * 1.5
      ) {
        this.updateCollisionCover();
        if (this.error) throw new Error(this.error);
        const body = this.getDynamicsBody();
        const observer = this.engine.world.getComponent(
          this.surface.onFoot
            ? this.travel.flight.player
            : this.travel.flight.entity,
          TransformComponent,
        );
        const local = toPlanetLocal(
          observer.position.clone().sub(body.position),
          body,
        );
        const margin = this.surface.onFoot
          ? this.surface.character.config.radius +
            this.surface.character.config.stepWidth
          : this.engine.world
              .getComponent(
                this.travel.flight.entity,
                VehicleCollisionComponent,
              )
              .halfExtents.length();
        if (this.colliders?.covers(local, margin)) {
          this.physics.fixedUpdate(1 / 60);
          if (this.surface.onFoot) {
            const character = this.surface.character;
            const halfHeight = character.crouched
              ? character.config.crouchingHalfHeight
              : character.config.standingHalfHeight;
            const player = this.travel.flight.player;
            const clear = (position, excluded) =>
              this.physics.capsuleClear(
                player,
                position,
                observer.rotation,
                halfHeight,
                character.config.radius,
                excluded,
              );
            if (!clear(observer.position)) {
              const terrainEntities = new Set(
                [...this.colliders.active.values()].map(({ entity }) => entity),
              );
              if (!clear(observer.position, terrainEntities)) {
                throw new Error('Saved character position is obstructed.');
              }
              const up = local
                .clone()
                .normalize()
                .applyQuaternion(body.rotation);
              const maxLift =
                character.config.stepHeight +
                character.config.snapDistance +
                character.config.offset * 2;
              let safePosition = null;
              for (
                let lift = character.config.offset;
                lift <= maxLift;
                lift += character.config.offset
              ) {
                const candidate = observer.position
                  .clone()
                  .addScaledVector(up, lift);
                if (clear(candidate)) {
                  safePosition = candidate;
                  break;
                }
              }
              if (!safePosition) {
                throw new Error('Saved character position is obstructed.');
              }
              this.travel.flight.frames.teleport(player, {
                position: safePosition,
              });
              this.engine.renderSystem.resetInterpolation(player);
            }
          }
          return;
        }
      }
      const failed = this.terrain.chunkManager
        .getStats()
        .chunks.find((chunk) => chunk.error);
      if (failed) throw failed.error;
      if (performance.now() > deadline)
        throw new Error(
          `Surface terrain preparation timed out (LOD ${diagnostics.nearestDepth ?? '--'}, requested ${diagnostics.requestedDepth ?? '--'}, spacing ${diagnostics.maximumVertexSpacingMetres ?? '--'} m, target ${this.terrain.targetKey === this.terrain.pendingTargetKey ? 'ready' : 'pending'}).`,
        );
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }

  /**
   * Resolves when a new game is ready to show. Finer terrain and distant
   * surface maps keep streaming afterwards.
   */
  async waitForNewGameReady() {
    const ready = await waitForStableStart(
      () => this.disposed || this.prepareStartTerrain(),
    );
    if (!ready) console.warn('Showing the game before loading has settled.');
  }

  /** Requires a visible surface and collision cover only for a nearby body. */
  prepareStartTerrain() {
    const body = this.getDynamicsBody();
    if (!body) return true;
    const ship = this.engine.world.getComponent(
      this.travel.flight.entity,
      TransformComponent,
    );
    if (
      ship.position.distanceTo(body.position) >
      body.descriptor.radiusMetres * 8
    ) {
      return true;
    }
    if (!this.terrain.currentVisibleLeaves.length) return false;
    this.updateCollisionCover();
    return true;
  }

  refreshSystem() {
    const systemId = this.travel.navigation.currentSystemId;
    if (systemId !== this.activeSystemId) {
      this.activeSystemId = systemId;
      this.releasePlanetFrame();
      this.terrain.selectSystem(systemId);
      this.activeBodyId = this.terrain.selectedBody?.id ?? null;
    }
    const record = this.travel.currentPresentation;
    if (record?.system.id === systemId) {
      this.stationVisuals.setActiveSystem(systemId, record.solarSystem);
    } else {
      this.stationVisuals.clear();
    }
  }

  updateExploration() {
    this.refreshSystem();
    const record = this.travel.currentPresentation;
    if (!record || !this.terrain.selectedBody) return;
    const ship = this.engine.world.getComponent(
      this.travel.flight.entity,
      TransformComponent,
    );
    const propulsion = this.engine.world.getComponent(
      this.travel.flight.entity,
      PropulsionStateComponent,
    );
    const targeted = record.solarSystem.planets
      .concat(record.solarSystem.moons)
      .find(
        (body) =>
          body.id === propulsion.destinationId && supportsSolidTerrain(body),
      );
    let nearest = null;
    let nearestDistance = Infinity;
    for (const body of record.solarSystem.planets.concat(
      record.solarSystem.moons,
    )) {
      if (!supportsSolidTerrain(body)) continue;
      const position = this.getBodyPosition(body.id);
      if (!position) continue;
      const distance = position.distanceTo(ship.position);
      if (distance < nearestDistance) {
        nearest = body;
        nearestDistance = distance;
      }
    }
    const landedBody = this.landing?.anchor?.bodyId;
    const nextBody = landedBody
      ? this.terrain.selectedBody
      : nearest && nearestDistance <= nearest.radiusKm * 1_000 * 20
        ? nearest
        : (targeted ?? this.terrain.selectedBody);
    if (nextBody && nextBody.id !== this.activeBodyId) {
      this.releasePlanetFrame();
      this.activeBodyId = nextBody.id;
      this.terrain.selectBody(nextBody.id);
    }
    const body = this.getDynamicsBody();
    if (!body) return;
    const distance = ship.position.distanceTo(body.position);
    const closeRange = body.descriptor.radiusMetres * 8;
    const mesh = record.presentation.meshes.get(body.id);
    const point = record.presentation.points.get(body.id);
    const terrainVisible =
      distance < closeRange && this.terrain.currentVisibleLeaves.length > 0;
    // The debug collider view replaces the terrain, which keeps streaming.
    this.terrain.terrainGroup.visible = terrainVisible && !this.colliderView;
    if (terrainVisible) {
      if (mesh) mesh.visible = false;
      if (point) point.visible = false;
    }
    // Orbital time must match flight time: frame handoffs inherit orbital velocity.
    this.travel.simulationRate = 1;
  }

  /** Debug only: outline physics colliders instead of drawing the terrain. */
  setColliderView(enabled) {
    if (enabled && !this.colliderView) {
      this.colliderView = new ColliderWireframe(this.engine.scene);
    } else if (!enabled && this.colliderView) {
      this.colliderView.dispose();
      this.colliderView = null;
    }
  }

  updateColliderView(alpha) {
    if (!this.colliderView || !this.physics) return;
    const bodyId = this.terrain.selectedBody?.id;
    const body = this.getDynamicsBody();
    const rendered = body && this.getRenderBodyPosition(bodyId, alpha);
    this.colliderView.update(
      this.physics.getDebugLines(),
      rendered ? rendered.clone().sub(body.position) : null,
    );
  }

  updateCollisionCover(delta) {
    const configKey = `${this.terrain.config.collisionRegionRadiusMetres}:${this.terrain.config.collisionResolution}`;
    if (this.collisionConfigKey !== configKey) {
      if (!this.surface?.onFoot) {
        this.collisionConfigKey = configKey;
        this.releaseCollisionCover();
      }
    }
    const body = this.getDynamicsBody();
    if (!body || !this.terrain.currentVisibleLeaves.length) return;
    const observer = this.engine.world.getComponent(
      this.surface?.onFoot
        ? this.travel.flight.player
        : this.travel.flight.entity,
      TransformComponent,
    );
    const relative = toPlanetLocal(
      observer.position.clone().sub(body.position),
      body,
    );
    const required = this.isTerrainCollisionRequired(body, relative, delta);
    if (
      !required ||
      relative.length() > body.descriptor.radiusMetres * 8
    ) {
      this.releaseCollisionCover();
      return;
    }
    if (!this.planetEntity) return;
    const waitingForDetail =
      !this.colliders &&
      !this.terrainCollisionStatus.forced &&
      !isTerrainCollisionDetailReady(
        this.terrain.currentVisibleLeaves,
        relative,
        body.descriptor.radiusMetres,
        this.terrain.config,
      );
    this.terrainCollisionStatus.waitingForDetail = waitingForDetail;
    if (waitingForDetail) return;
    if (!this.colliders) {
      this.colliders = new PlanetaryTerrainColliderManager({
        world: this.engine.world,
        physics: this.physics,
        planetEntity: this.planetEntity,
        radiusMetres: body.descriptor.radiusMetres,
        regionRadiusMetres: this.terrain.config.collisionRegionRadiusMetres,
        collisionResolution: this.terrain.config.collisionResolution,
      });
    }
    try {
      this.colliders.update(
        this.terrain.currentVisibleLeaves,
        relative,
        (id) => this.terrain.meshes.get(id),
        {
          canReplace: (replacement) =>
            this.restoringSurface ||
            (this.surface?.canReplace(replacement) ?? true),
        },
      );
      this.error = null;
    } catch (error) {
      if (this.error !== error.message) {
        console.error('Planetary flight collision streaming failed:', error);
      }
      this.error = error.message;
    }
  }

  /**
   * Colliders are only needed near the ground. Visible terrain streaming does
   * not depend on this decision.
   */
  isTerrainCollisionRequired(body, relative, delta) {
    const world = this.engine.world;
    const ship = this.travel.flight.entity;
    const distance = relative.length();
    const direction = relative.clone().divideScalar(distance || 1);
    const altitude =
      distance -
      body.descriptor.radiusMetres -
      body.heightSampler(direction.toArray());
    const propulsion = world.getComponent(ship, PropulsionStateComponent);
    // Cruise moves the ship itself and stops well above the terrain, so its
    // drive speed must not pull activation forward.
    const cruising =
      propulsion &&
      ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
        propulsion.state,
      );

    let speed = 0;
    if (!cruising) {
      const flight = world.getComponent(ship, SpaceshipFlightComponent);
      if (flight) {
        const velocity = toPlanetLocal(
          surfaceVelocity(
            world.getComponent(ship, TransformComponent),
            flight,
            this.dynamics.gravityVelocity,
            this.dynamics.frameDrift,
          ),
          body,
        );
        speed = Math.max(0, -velocity.dot(direction));
      }
      const previous = this.terrainApproachSample;
      if (delta > 0 && previous?.bodyId === body.id) {
        // Sampling surface altitude also detects closing on rising terrain.
        speed = Math.max(speed, (previous.altitude - altitude) / delta);
      }
    }
    this.terrainApproachSample = cruising
      ? null
      : { bodyId: body.id, altitude };
    const landingState = world.getComponent(
      ship,
      SpaceshipStateComponent,
    )?.state;
    const forced = Boolean(
      this.restoringSurface ||
      (this.surface?.onFoot && !this.surface.stationOnFoot) ||
      (landingState &&
        landingState !== SpaceshipStateComponent.IN_FLIGHT &&
        !this.stationDocking?.busy),
    );
    const decision = evaluateTerrainCollision({
      clearanceMetres: altitude,
      speedMetresPerSecond: speed,
      surfaceDetailDistanceMetres:
        this.terrain.config.surfaceDetailDistanceMetres,
      active: Boolean(this.colliders),
      forced,
    });
    this.terrainCollisionStatus = {
      active: decision.required,
      forced,
      altitudeMetres: Math.round(altitude),
      clearanceMetres: Math.round(altitude),
      speedMetresPerSecond: Math.round(speed),
      activationClearanceMetres: Math.round(decision.activationClearanceMetres),
      releaseClearanceMetres: Math.round(decision.releaseClearanceMetres),
    };
    return decision.required;
  }

  prepareSurfaceRenderCover(leaves) {
    if (this.restoringSurface) return true;

    if (!this.surface?.onFoot || this.surface.stationOnFoot) {
      return true;
    }
    if (!this.colliders || !this.planetEntity) return false;
    const body = this.getDynamicsBody();
    const player = this.engine.world.getComponent(
      this.travel.flight.player,
      TransformComponent,
    );
    if (!body) return false;
    return this.colliders.update(
      leaves,
      toPlanetLocal(player.position.clone().sub(body.position), body),
      (id) => this.terrain.meshes.get(id),
      { canReplace: (replacement) => this.surface.canReplace(replacement) },
    );
  }

  releaseCollisionCover() {
    this.colliders?.dispose();
    this.colliders = null;
  }

  updateFloraColliders(delta) {
    const stream = this.terrain?.floraStream;
    if (
      !this.physics ||
      this.planetEntity === null ||
      !stream ||
      !this.surface?.onFoot ||
      this.surface.stationOnFoot ||
      this.terrain.selectedBody?.id !== this.planetFrameBodyId
    ) {
      this.clearFloraColliders();
      return;
    }
    if (this.floraColliders && this.floraColliders.stream !== stream) {
      this.clearFloraColliders();
    }
    if (!this.floraColliders) {
      const patch = this.startingFloraPatch;
      this.floraColliders = new PlanetaryFloraColliders({
        world: this.engine.world,
        physics: this.physics,
        planetEntity: this.planetEntity,
        stream,
        patch:
          patch?.systemId === this.activeSystemId &&
          patch.bodyId === this.planetFrameBodyId
            ? patch
            : null,
      });
    }
    const world = this.engine.world;
    const shipEntity = this.travel.flight.entity;
    const player = world.getComponent(
      this.travel.flight.player,
      TransformComponent,
    );
    const ship = world.getComponent(shipEntity, TransformComponent);
    const collision = world.getComponent(shipEntity, VehicleCollisionComponent);
    if (!player || !ship || !collision) {
      this.clearFloraColliders();
      return;
    }
    const config = this.surface.character.config;
    this.floraColliders.update(
      delta,
      player,
      ship,
      config.standingHalfHeight + config.radius + config.offset,
      collision.halfExtents.length() + 3,
    );
  }

  clearFloraColliders() {
    this.floraColliders?.dispose();
    this.floraColliders = null;
  }

  updateRockColliders(delta) {
    const world = this.engine.world;
    const regions = this.terrain?.rockStream?.regions;

    if (
      !this.physics ||
      this.planetEntity === null ||
      !regions ||
      this.terrain?.selectedBody?.id !== this.planetFrameBodyId
    ) {
      this.clearRockColliders();
      return;
    }

    this.rockColliderElapsed =
      (this.rockColliderElapsed ?? 0) + Math.max(0, delta);

    // Updating five times per second avoids rebuilding the list every frame.
    if (this.rockColliderElapsed < 0.2) return;
    this.rockColliderElapsed = 0;

    const planet = world.getComponent(this.planetEntity, TransformComponent);

    const ship = world.getComponent(
      this.travel.flight.entity,
      TransformComponent,
    );

    if (!planet || !ship) {
      this.clearRockColliders();
      return;
    }

    const player = this.surface?.onFoot
      ? world.getComponent(this.travel.flight.player, TransformComponent)
      : null;

    const inversePlanetRotation = planet.rotation.clone().invert();

    const toLocal = (position) =>
      position
        .clone()
        .sub(planet.position)
        .applyQuaternion(inversePlanetRotation);

    const shipLocal = toLocal(ship.position);
    const playerLocal = player ? toLocal(player.position) : null;

    const observerLocal = playerLocal ?? shipLocal;
    const activeDistance = 100;
    const activeDistanceSquared = activeDistance * activeDistance;

    const matrix = new THREE.Matrix4();
    const localOffset = new THREE.Vector3();
    const localRotation = new THREE.Quaternion();
    const rockScale = new THREE.Vector3();

    const candidates = [];

    for (const [regionKey, rocks] of regions) {
      // Regions are wider than a single rock, so use a larger
      // preliminary distance before checking individual instances.
      if (rocks.position.distanceToSquared(observerLocal) > 200 * 200) {
        continue;
      }

      for (let index = 0; index < rocks.count; index += 1) {
        const rock = rocks.userData.rockResources?.[index];

        if (rock?.id && this.suitInventory.isRockDepleted(rock.id)) {
          continue;
        }

        rocks.getMatrixAt(index, matrix);
        matrix.decompose(localOffset, localRotation, rockScale);

        // Only create collision for larger rocks.
        if (rockScale.x < 0.8) continue;

        const localPosition = rocks.position.clone().add(localOffset);
        const distanceSquared = localPosition.distanceToSquared(observerLocal);

        if (distanceSquared > activeDistanceSquared) continue;

        candidates.push({
          key: `${regionKey}/${index}`,
          localPosition,
          localRotation: localRotation.clone(),
          halfExtents: rockScale.clone().multiplyScalar(0.7),
          distanceSquared,
        });
      }
    }

    candidates.sort((a, b) => a.distanceSquared - b.distanceSquared);

    // Keep the number of active colliders bounded.
    const nearby = candidates.slice(0, 256);
    const desired = new Set(nearby.map((rock) => rock.key));

    if (!this.rockColliders) {
      this.rockColliders = new Map();
    }

    for (const [key, entity] of this.rockColliders) {
      if (desired.has(key)) continue;

      this.physics.removeCollider(entity);
      world.destroyEntity(entity);
      this.rockColliders.delete(key);
    }

    for (const rock of nearby) {
      if (this.rockColliders.has(rock.key)) continue;

      const rockRadius = rock.halfExtents.length();

      // Do not create a solid collider around an actor that is
      // already overlapping the visible rock.
      if (rock.localPosition.distanceTo(shipLocal) < rockRadius + 12) {
        continue;
      }

      if (
        playerLocal &&
        rock.localPosition.distanceTo(playerLocal) < rockRadius + 1
      ) {
        continue;
      }

      const entity = world.createEntity(`Rock collider ${rock.key}`);

      const worldPosition = rock.localPosition
        .clone()
        .applyQuaternion(planet.rotation)
        .add(planet.position);

      const worldRotation = planet.rotation
        .clone()
        .multiply(rock.localRotation);

      const transform = world.addComponent(
        entity,
        new TransformComponent({
          position: worldPosition,
          rotation: worldRotation,
        }),
      );

      world.addComponent(
        entity,
        new ReferenceFrameComponent(
          this.planetEntity,
          rock.localPosition,
          rock.localRotation,
        ),
      );

      try {
        this.physics.createBox(entity, rock.halfExtents, transform);
        this.rockColliders.set(rock.key, entity);
      } catch (error) {
        world.destroyEntity(entity);
        throw error;
      }
    }
  }

  removeMinedRockCollider(mesh, instanceId) {
    const regions = this.terrain?.rockStream?.regions;

    if (!regions || !this.rockColliders) return;

    for (const [regionKey, rocks] of regions) {
      if (rocks !== mesh) continue;

      const key = `${regionKey}/${instanceId}`;
      const entity = this.rockColliders.get(key);

      if (entity !== undefined) {
        this.physics.removeCollider(entity);
        this.engine.world.destroyEntity(entity);
        this.rockColliders.delete(key);
      }

      return;
    }
  }

  clearRockColliders() {
    if (!this.rockColliders) return;

    const world = this.engine.world;

    for (const entity of this.rockColliders.values()) {
      this.physics?.removeCollider(entity);
      world.destroyEntity(entity);
    }

    this.rockColliders.clear();
    this.rockColliderElapsed = 0;
  }

  releasePlanetFrame() {
    this.clearFloraColliders();
    this.clearRockColliders();
    this.releaseCollisionCover();
    if (this.planetEntity !== null) {
      this.shipFrame?.setParent(
        null,
        this.frameVelocity ?? new THREE.Vector3(),
      );
      this.engine.world.destroyEntity(this.planetEntity);
      this.planetEntity = null;
      this.planetFrameBodyId = null;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.debugMenu?.dispose();
    this.setColliderView(false);
    if (this.surface) {
      this.travel.floatingOrigin.getObserverPosition = this.previousObserver;
      this.surface.dispose();
    }
    if (this.system) this.engine.world.removeSystem(this.system);
    if (this.landing) this.engine.world.removeSystem(this.landing);
    if (this.dynamics) this.engine.world.removeSystem(this.dynamics);
    if (this.frameCommitSystem)
      this.engine.world.removeSystem(this.frameCommitSystem);
    if (this.flightPreparation)
      this.engine.world.removeSystem(this.flightPreparation);
    if (this.bodyMotionSystem)
      this.engine.world.removeSystem(this.bodyMotionSystem);
    if (this.stationDocking) {
      this.engine.world.removeSystem(this.stationDocking);
    }
    if (this.productionSystem) {
      this.engine.world.removeSystem(this.productionSystem);
    }
    this.releasePlanetFrame();
    this.asteroidColliders?.dispose();
    this.asteroidFields?.dispose();
    this.terrain?.dispose();
    this.stationVisuals?.dispose();
    this.starterStation?.dispose();
    if (this.physics) {
      this.physics.removeCollider(this.travel.flight.entity);
      this.engine.world.removeSystem(this.physics);
      this.physics.dispose();
    }
    this.starterStation?.dispose();
    this.trafficVisuals?.dispose();
    this.stationTradeRouteVisual?.dispose();
    this.secondStationTradeRouteVisual?.dispose();
    for (const visual of this.populationTradeRouteVisuals ?? []) {
      visual.dispose();
    }
    this.travel?.dispose();
  }
}

function createSeed() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const values = new Uint32Array(4);
  globalThis.crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16)).join('-');
}
