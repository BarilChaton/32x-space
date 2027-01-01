import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import {
  CHARACTER_BINDINGS,
  CharacterComponent,
  CharacterSystem,
} from '../engine/controllers/characterSystem.js';
import { PlayerControllerComponent } from '../engine/controllers/controllerOwnership.js';
import {
  InteractionComponent,
  InteractionSystem,
} from '../engine/interactions/interactionSystem.js';
import {
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../engine/controllers/flightSystem.js';
import { PlanetarySurfaceSpawner } from '../game/planets/planetarySurfaceSpawner.js';
import { PlanetarySurfaceMovementGuard } from '../game/planets/planetarySurfaceMovementGuard.js';
import {
  toPlanetLocal,
  toPlanetWorld,
} from '../game/planets/planetaryReferenceFrame.js';
import { isSurfaceReplacementSafe } from './planetarySurfaceSession.js';
import { SuitToolHud } from './suitToolHud.js';
import { PlanetCompassHud } from './planetCompassHud.js';
import { SuitMultiTool } from './suitMultiTool.js';
import { getGood } from '../game/resources/goodsCatalogue.js';
import { MARKET_GOODS } from '../game/economy/stationMarketPrices.js';
import { stationConsolePosition } from '../game/stations/stationInteriorDetails.js';
import {
  facilityName,
  facilityRecipes,
  formatProductionFailure,
  StationStorageHud,
} from './stationStorageHud.js';

const CONTEXT = 'demo.planetary-walk';

export const PLANETARY_WALK_BINDINGS = {
  ...CHARACTER_BINDINGS,
  releaseMouse: [{ type: 'key', code: 'AltLeft' }],
  mine: [
    { type: 'mouse', button: 0 },
    { type: 'button', index: 7 },
  ],
  inventory: [
    { type: 'key', code: 'KeyI' },
    { type: 'button', index: 3 },
  ],
  transferToShip: [
    { type: 'key', code: 'KeyB' },
    { type: 'button', index: 4 },
  ],
  transferToSuit: [
    { type: 'key', code: 'KeyN' },
    { type: 'button', index: 5 },
  ],
  startRefinery: [
    { type: 'key', code: 'KeyR' },
    { type: 'button', index: 12 },
  ],
  cancelRefinery: [
    { type: 'key', code: 'KeyC' },
    { type: 'button', index: 13 },
  ],
  nextFacility: [
    { type: 'key', code: 'KeyQ' },
    { type: 'button', index: 14 },
  ],
  uiConfirm: [{ type: 'button', index: 0 }],
  uiBack: [{ type: 'button', index: 1 }],
  toggleMarket: [
    { type: 'key', code: 'KeyV' },
    { type: 'button', index: 8 },
  ],
  nextRecipe: [
    { type: 'key', code: 'KeyT' },
    { type: 'button', index: 15 },
  ],
};

/** Connects the existing pilot, ship, and planet-local character controller. */
export class PlanetaryShipSurface {
  constructor(demo) {
    this.demo = demo;
    this.world = demo.engine.world;
    this.input = demo.engine.input;
    this.flight = demo.travel.flight;
    this.previousWalkingMotion = this.flight.characterCamera.walkingMotion;
    this.flight.characterCamera.walkingMotion = true;
    this.player = this.flight.player;
    this.ship = this.flight.entity;
    this.physics = demo.physics;
    this.boardingRaycaster = new THREE.Raycaster();
    this.rockRaycaster = new THREE.Raycaster();
    this.rockRaycaster.far = 8;
    this.rockInspectElapsed = 0;
    this.rockInspection = null;
    this.rockHit = null;

    this.miningRockId = null;
    this.miningProgress = 0;

    this.stationOnFoot = false;
    this.stationBoardingDelay = 0;
    this.interactionSeatReady = false;
    this.stationStorageOpen = false;
    this.stationStorageId = null;
    this.stationStorageMessage = '';
    this.marketOpen = false;
    this.marketGoodIndex = 0;
    this.marketQuantityIndex = 0;
    this.stationFacilityIndex = 0;
    this.stationRecipeIndex = 0;

    this.inventoryVisible = false;
    this.miningMessage = '';
    this.miningMessageSeconds = 0;

    this.screenCentre = new THREE.Vector2(0, 0);
    this.controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    this.previousContext = this.controller.characterContext;
    this.input.registerContext(CONTEXT, PLANETARY_WALK_BINDINGS);
    this.controller.characterContext = CONTEXT;
    this.character = this.world.addComponent(
      this.player,
      new CharacterComponent(),
    );
    this.characterSystem = this.world.addSystem(
      new CharacterSystem(this.physics, {
        filterMovement: (context) => {
          if (this.stationOnFoot) {
            return context.movement;
          }
          if (!this.demo.planetEntity || !this.demo.colliders) {
            context.character.velocity.set(0, 0, 0);
            return new THREE.Vector3();
          }
          if (
            this.guardColliders !== this.demo.colliders ||
            this.guardPlanet !== this.demo.planetEntity
          ) {
            this.guardColliders = this.demo.colliders;
            this.guardPlanet = this.demo.planetEntity;
            this.guard = new PlanetarySurfaceMovementGuard({
              world: this.world,
              planetEntity: this.guardPlanet,
              colliders: this.guardColliders,
            });
          }
          return this.guard.filterMovement(context);
        },
      }),
    );
    this.unregisterRebase = demo.travel.floatingOrigin.registerParticipant(
      this.characterSystem,
    );
    this.hud = document.createElement('output');
    this.hud.className = 'planetary-walk-hud';
    this.hud.setAttribute('aria-live', 'polite');
    document.querySelector('.navigation-hud__rail').prepend(this.hud);
    this.hud.hidden = true;
    this.planetCompass = new PlanetCompassHud();

    this.suitToolHud = new SuitToolHud();
    this.stationStorageHud = new StationStorageHud();
    this.pendingStationAction = null;

    this.stationStorageHud.setActionHandler((action) => {
      if (this.stationStorageOpen) {
        this.pendingStationAction = action;
      }
    });
    this.suitMultiTool = new SuitMultiTool(
      demo.engine.scene,
      demo.engine.camera,
      demo.playerMultiTool.seed,
      demo.engine.renderer,
    );

    const shipCollision = this.world.getComponent(
      this.ship,
      VehicleCollisionComponent,
    );

    const boardingDistance = shipCollision
      ? Math.max(18, shipCollision.halfExtents.length() + 8)
      : 18;
    this.cargoTransferDistance = boardingDistance;

    this.world.addComponent(
      this.ship,
      new InteractionComponent({
        prompt: 'ENTER SHIP',
        mode: 'proximity',
        distance: boardingDistance,
        available: (_world, _ship, actor) =>
          actor === this.player &&
          this.onFoot &&
          (this.shipState() === SpaceshipStateComponent.LANDED ||
            (this.stationOnFoot &&
              this.demo.stationDocking?.mode === 'docked')) &&
          !this.pending &&
          !this.stationStorageOpen &&
          (this.stationOnFoot || this.isLookingAtShip()),
        interact: () => this.enter(),
      }),
    );
    this.interactions = this.world.addSystem(
      new InteractionSystem(this.world, demo.engine.camera, {
        getActor: () => this.player,
        proximityFromActor: true,
        onPrompt: (prompt) => {
          this.prompt = prompt;
        },
      }),
    );
    this.system = this.world.addSystem({
      fixedUpdate: (delta, input) => this.fixedUpdate(input, delta),
      update: (delta) => {
        this.updateRockInspection(this.miningRockId ? 0.25 : delta);
        this.updateHud();
        this.updatePlanetCompass();

        const stationId = this.stationStorageId;
        const facilities = this.stationStorageOpen
          ? this.demo.facilitiesForStation(stationId)
          : this.demo.productionFacilities;
        const stationInventory = this.stationStorageOpen
          ? this.demo.stationStorage.forStation(stationId)
          : null;

        this.stationStorageHud.update(
          this.stationStorageOpen,
          stationInventory,
          this.demo.shipCargo,
          this.stationStorageMessage,
          facilities[this.stationFacilityIndex],
          facilityRecipes(
            facilities[this.stationFacilityIndex],
          )[this.stationRecipeIndex],
          this.marketOpen
            ? {
              market: this.demo.stationMarket,
              stationId,
              goodId: Object.keys(MARKET_GOODS)[this.marketGoodIndex],
              quantity: [1, 10, 25][this.marketQuantityIndex],
            }
            : null,
          {
            facilities,
            facilityIndex: this.stationFacilityIndex,
            recipeIndex: this.stationRecipeIndex,
          },
        );

        this.stationStorageHud.updatePointer(
          this.stationStorageOpen,
          this.input,
          delta,
        );

        this.suitToolHud.update({
          visible:
            this.onFoot &&
            !this.demo.travel.mapOpen &&
            !this.stationStorageOpen,

          mining: Boolean(this.miningRockId),

          inventoryVisible: this.inventoryVisible,
          inventory: this.demo.suitInventory,

          cargo: this.demo.shipCargo,
          canTransferCargo: this.canTransferCargo(),
        });

        this.suitMultiTool.update({
          visible:
            this.onFoot &&
            !this.demo.travel.mapOpen &&
            !this.stationStorageOpen,
          mining:
            Boolean(this.miningRockId) &&
            this.miningRockId === this.rockInspection?.id,
          target: this.rockHit?.point ?? null,
          delta,
          walkingSpeed: this.character.speed,
          grounded: this.character.grounded,
        });

        if (this.miningRockId && this.rockHit && !this.sameFrameDebugged) {
          this.sameFrameDebugged = true;

          const camera = this.demo.engine.camera;
          camera.updateWorldMatrix(true, false);

          const cameraPosition = new THREE.Vector3();
          camera.getWorldPosition(cameraPosition);
        }
      },
    });
  }

  replaceMultiTool(seed) {
    this.suitMultiTool.dispose();

    this.suitMultiTool = new SuitMultiTool(
      this.demo.engine.scene,
      this.demo.engine.camera,
      seed,
      this.demo.engine.renderer,
    );
  }

  get miningSeconds() {
    return this.demo.playerMultiTool.stats.miningSeconds;
  }

  get onFoot() {
    return (
      this.controller.target === this.player && this.controller.seat === null
    );
  }

  shipState() {
    return this.world.getComponent(this.ship, SpaceshipStateComponent)?.state;
  }

  isLookingAtShip() {
    const renderer = this.world.getComponent(this.ship, MeshRendererComponent);

    if (!renderer?.object) return false;

    const camera = this.demo.engine.camera;

    camera.updateMatrixWorld(true);
    renderer.object.updateWorldMatrix(true, true);

    this.boardingRaycaster.setFromCamera(this.screenCentre, camera);

    return (
      this.boardingRaycaster.intersectObject(renderer.object, true).length > 0
    );
  }

  fixedUpdate(input, delta) {
    this.stationBoardingDelay = Math.max(0, this.stationBoardingDelay - delta);
    const wasSeatReady = this.interactionSeatReady;
    this.interactionSeatReady =
      this.controller.seat === this.ship &&
      (this.demo.stationDocking?.mode === 'docked' ||
        this.shipState() === SpaceshipStateComponent.LANDED);

    if (
      input?.getAction('interact').pressed &&
      wasSeatReady &&
      this.controller.seat === this.ship &&
      this.demo.stationDocking?.mode === 'docked' &&
      this.stationBoardingDelay === 0 &&
      !this.pending
    ) {
      this.requestStationExit();
      return;
    }

    if (this.updateStationStorage(input)) {
      return;
    }

    this.updateMining(input, delta);
    this.updateCargoTransfer(input);

    if (
      input?.getAction('interact').pressed &&
      wasSeatReady &&
      this.controller.seat === this.ship &&
      this.shipState() === SpaceshipStateComponent.LANDED &&
      !this.pending
    ) {
      this.pending = true;
      this.requestExit()
        .catch((error) => {
          console.error('Planetary ship exit failed:', error);
          if (!this.disposed)
            this.demo.landing.notify('EXIT FAILED - CHECK TERRAIN AND RETRY');
        })
        .finally(() => {
          this.pending = false;
        });
    }
  }

  canUseStationStorage() {
    const station = this.demo.stationDocking?.reservedStation;
    const record = this.demo.travel.currentPresentation;

    if (
      !this.stationOnFoot ||
      !this.onFoot ||
      !station ||
      !record ||
      this.demo.stationDocking?.mode !== 'docked' ||
      (this.stationStorageOpen && this.stationStorageId !== station.id) ||
      this.demo.travel.navigation.currentSystemId !== station.systemId ||
      (station === this.demo.starterStation &&
        (station.layout?.version < 4 ||
          !station.layout ||
          this.demo.activeBodyId !== station.bodyId)) ||
      (station !== this.demo.starterStation && !station.interior) ||
      this.demo.travel.mapOpen ||
      this.input.activeContext !== CONTEXT
    ) {
      return false;
    }

    const body = this.demo.getBodyPosition(station.bodyId);

    const offset = station.getOffsetAt(record.elapsed ?? 0);

    const player = this.world.getComponent(this.player, TransformComponent);

    if (!body || !offset || !player) {
      return false;
    }

    const local = station.interior
      ? new THREE.Vector3(...stationConsolePosition(station.interior))
          .applyQuaternion(station.group.quaternion)
      : station.dockingOffset.clone().add(new THREE.Vector3(-27, 0.525, 190));
    const terminal = body.clone().add(offset).add(local);

    return player.position.distanceTo(terminal) <= 3;
  }

  /**
   * Returns true while storage consumes the current input.
   */
  updateStationStorage(input) {
    const available = this.canUseStationStorage();

    if (this.stationStorageOpen) {
      if (
        input?.activeDevice === 'gamepad' &&
        input.getAction('uiConfirm').pressed
      ) {
        this.stationStorageHud?.activatePointer();
      }

      const queuedAction = this.pendingStationAction;
      this.pendingStationAction = null;

      const originalInput = input;

      // Feed a clicked button into the same action handling used
      // by the existing keyboard and controller shortcuts.
      if (input && queuedAction) {
        input = Object.create(originalInput);

        input.getAction = (action) => {
          const state = originalInput.getAction(action);

          return queuedAction === action
            ? { ...state, pressed: true }
            : state;
        };
      }

      if (
        !input ||
        !available ||
        input.getAction('inventory').pressed ||
        input.getAction('uiBack').pressed
      ) {
        this.stationStorageOpen = false;
        this.stationStorageId = null;
        this.marketOpen = false;
        this.stationStorageMessage = '';

        if (this.characterSystem) {
          this.characterSystem.enabled =
            this.previousCharacterEnabled ?? true;
        }

        if (originalInput?.mouseDelta) {
          originalInput.mouseDelta.x = 0;
          originalInput.mouseDelta.y = 0;
        }

        if (originalInput) {
          originalInput.hasMousePosition = false;
        }

        return true;
      }

      // Handle a facility or recipe selected from the lists.
      if (
        !this.marketOpen &&
        typeof queuedAction === 'string'
      ) {
        const match = /^(facility|recipe):(\d+)$/.exec(
          queuedAction,
        );

        if (match) {
          const index = Number(match[2]);
          const facilities = this.demo.facilitiesForStation(this.stationStorageId);

          if (
            match[1] === 'facility' &&
            index < facilities.length
          ) {
            this.stationFacilityIndex = index;

            // The new facility may have a different recipe list.
            this.stationRecipeIndex = 0;
            this.stationStorageMessage = '';
          } else if (match[1] === 'recipe') {
            const recipes = facilityRecipes(
              facilities[this.stationFacilityIndex],
            );

            if (index < recipes.length) {
              this.stationRecipeIndex = index;
              this.stationStorageMessage = '';
            }
          }

          return true;
        }
      }

      // Select a good from the market list.
      if (
        this.marketOpen &&
        typeof queuedAction === 'string' &&
        queuedAction.startsWith('market:')
      ) {
        const goodId = queuedAction.slice(
          'market:'.length,
        );

        const index = Object.keys(MARKET_GOODS).indexOf(
          goodId,
        );

        if (index >= 0) {
          this.marketGoodIndex = index;
          this.stationStorageMessage = '';
        }

        return true;
      }

      if (input.getAction('toggleMarket').pressed) {
        this.marketOpen = !this.marketOpen;
        this.stationStorageMessage = '';
        return true;
      }

      if (this.marketOpen) {
        const goodIds = Object.keys(MARKET_GOODS);
        const quantities = [1, 10, 25];

        if (input.getAction('nextFacility').pressed) {
          this.marketGoodIndex =
            (this.marketGoodIndex + goodIds.length - 1) %
            goodIds.length;

          this.stationStorageMessage = '';
        } else if (input.getAction('nextRecipe').pressed) {
          this.marketGoodIndex =
            (this.marketGoodIndex + 1) % goodIds.length;

          this.stationStorageMessage = '';
        } else if (input.getAction('startRefinery').pressed) {
          this.marketQuantityIndex =
            (this.marketQuantityIndex + 1) % quantities.length;

          this.stationStorageMessage = '';
        } else if (input.getAction('cancelRefinery').pressed) {
          this.marketQuantityIndex =
            (this.marketQuantityIndex + quantities.length - 1) %
            quantities.length;

          this.stationStorageMessage = '';
        } else if (
          input.getAction('transferToShip').pressed ||
          input.getAction('transferToSuit').pressed
        ) {
          const direction = input.getAction('transferToShip').pressed
            ? 'sell'
            : 'buy';

          const result = this.demo.stationMarket.trade(
            this.stationStorageId,
            this.demo.shipCargo,
            goodIds[this.marketGoodIndex],
            quantities[this.marketQuantityIndex],
            direction,
          );

          this.stationStorageMessage = result.success
            ? `${direction === 'buy' ? 'BOUGHT' : 'SOLD'} ` +
            `${result.quantity} FOR ${result.total} CREDITS`
            : `TRADE FAILED: ${result.reason
              .replaceAll('-', ' ')
              .toUpperCase()}`;
        }

        return true;
      }

      const station = this.demo.stationStorage.forStation(
        this.stationStorageId,
      );
      const facilities = this.demo.facilitiesForStation(this.stationStorageId);
      const facility = facilities[this.stationFacilityIndex];
      const recipes = facilityRecipes(facility);

      if (input.getAction('transferToShip').pressed) {
        // B / LB: ship cargo → station storage.
        const moved = this.demo.shipCargo.transferAllTo(station);

        this.stationStorageMessage = moved
          ? `TRANSFERRED ${moved} UNITS TO STATION`
          : 'NOTHING TRANSFERRED: SHIP EMPTY OR STATION FULL';
      } else if (input.getAction('transferToSuit').pressed) {
        // N / RB: station storage → ship cargo.
        const moved = station.transferAllTo(this.demo.shipCargo);

        this.stationStorageMessage = moved
          ? `TRANSFERRED ${moved} UNITS TO SHIP`
          : 'NOTHING TRANSFERRED: STATION EMPTY OR SHIP FULL';
      } else if (input.getAction('startRefinery').pressed) {
        const result = facility.start(recipes[this.stationRecipeIndex].id);
        this.stationStorageMessage = result.success
          ? `${facilityName(facility)} BATCH STARTED`
          : formatProductionFailure(result);
      } else if (input.getAction('cancelRefinery').pressed) {
        this.stationStorageMessage = facility.cancel()
          ? `${facilityName(facility)} BATCH CANCELLED`
          : `${facilityName(facility)} IS IDLE`;
      } else if (input.getAction('nextFacility').pressed) {
        this.stationFacilityIndex =
          (this.stationFacilityIndex + 1) % facilities.length;
        this.stationRecipeIndex = 0;
        this.stationStorageMessage = '';
      } else if (input.getAction('nextRecipe').pressed) {
        this.stationRecipeIndex = (this.stationRecipeIndex + 1) % recipes.length;
        this.stationStorageMessage = '';
      }

      return true;
    }

    if (available && input?.getAction('interact').pressed) {
      this.stationStorageId = this.demo.stationDocking.reservedStation.id;
      this.stationFacilityIndex = 0;
      this.stationRecipeIndex = 0;
      this.stationStorageOpen = true;
      this.stationStorageMessage = '';

      this.pendingStationAction = null;

      if (this.characterSystem) {
        this.previousCharacterEnabled =
          this.characterSystem.enabled;

        this.characterSystem.enabled = false;
      }

      this.character?.velocity?.set(0, 0, 0);

      if (
        typeof document !== 'undefined' &&
        document.pointerLockElement === input.canvas
      ) {
        document.exitPointerLock?.();
      }

      this.inventoryVisible = false;
      this.miningRockId = null;
      this.miningProgress = 0;

      return true;
    }

    return false;
  }

  requestStationExit() {
    const docking = this.demo.stationDocking;
    if (docking?.mode !== 'docked' || this.controller.seat !== this.ship) {
      this.demo.landing.notify('EXIT REQUIRES A DOCKED PILOT SEAT');
      return;
    }
    const station = docking.reservedStation;
    const record = this.demo.travel.currentPresentation;

    const body = station ? this.demo.getBodyPosition(station.bodyId) : null;

    const offset =
      station && record ? station.getOffsetAt(record.elapsed ?? 0) : null;

    if (
      !station ||
      !body ||
      !offset ||
      station.colliderEntities.size !== station.solidParts.length
    ) {
      this.demo.landing.notify('WAIT FOR STATION COLLIDERS');
      return;
    }

    const characterHeight =
      this.character.config.standingHalfHeight + this.character.config.radius;

    const port = docking.getPort(station, docking.reservedPortId);
    const rotation = station.group.quaternion.clone();
    const collision = this.world.getComponent(
      this.ship,
      VehicleCollisionComponent,
    );
    if (!port?.operational || !collision) {
      this.demo.landing.notify('STATION BAY UNAVAILABLE');
      return;
    }
    // Keep the exit outside the full supported ship footprint.
    const side = Math.max(
      18,
      collision.halfExtents.x + this.character.config.radius + 3,
    );
    const position = body
      .clone()
      .add(offset)
      .add(
        new THREE.Vector3(...port.position)
          .add(new THREE.Vector3(side, characterHeight + 0.1, 0))
          .applyQuaternion(rotation),
      );

    if (
      !this.physics.capsuleClear(
        this.player,
        position,
        rotation,
        this.character.config.standingHalfHeight,
        this.character.config.radius,
      )
    ) {
      this.demo.landing.notify('STATION EXIT BLOCKED');
      return;
    }

    try {
      this.exitToStation(position, rotation);

      this.character.velocity.set(0, 0, 0);
      this.character.pitch = 0;
      this.character.crouched = false;

      this.demo.landing.notify('STATION HANGAR');
    } catch (error) {
      console.error('Station exit failed:', error);

      this.demo.landing.notify('STATION EXIT FAILED');
    }
  }

  /** Shares the docked ship frame with the walking player and station colliders. */
  exitToStation(position, rotation) {
    const attached = [];
    try {
      const station = this.demo.stationDocking.reservedStation;
      for (const entity of station.colliderEntities.values()) {
        this.flight.frames.attach(entity, this.ship);
        attached.push(entity);
      }
      this.flight.ownership.exitVehicle(this.player, {
        position,
        frame: this.ship,
        isSafePosition: () => true,
      });
      this.flight.frames.teleport(this.player, { position, rotation });
      this.stationOnFoot = true;
    } catch (error) {
      for (const entity of attached) this.flight.frames.detach(entity);
      throw error;
    }
  }

  async requestExit() {
    const body = this.demo.getDynamicsBody();
    const manager = this.demo.colliders;
    const planet = this.demo.planetEntity;
    if (!body || !manager || !planet || this.demo.error) {
      this.demo.landing.notify('WAIT FOR TERRAIN COLLISION COVER');
      return;
    }
    const shipTransform = this.world.getComponent(
      this.ship,
      TransformComponent,
    );
    const local = shipTransform.position.clone().sub(body.position);
    const up = local.clone().normalize();
    const right = new THREE.Vector3(1, 0, 0)
      .applyQuaternion(shipTransform.rotation)
      .projectOnPlane(up)
      .normalize();
    const forward = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(shipTransform.rotation)
      .projectOnPlane(up)
      .normalize();

    const collision = this.world.getComponent(
      this.ship,
      VehicleCollisionComponent,
    );

    if (!collision) {
      this.demo.landing.notify('SHIP COLLISION BOUNDS UNAVAILABLE');
      return;
    }

    const clearance = this.character.config.radius + 3;
    const sideDistance = collision.halfExtents.x + clearance;
    const endDistance = collision.halfExtents.z + clearance;

    const offsets = [
      right.clone().multiplyScalar(sideDistance),
      right.clone().multiplyScalar(-sideDistance),
      forward.clone().multiplyScalar(endDistance),
      forward.clone().multiplyScalar(-endDistance),
    ];

    const spawner = new PlanetarySurfaceSpawner({
      world: this.world,
      physics: this.physics,
      planetEntity: planet,
      descriptor: body.descriptor,
      colliders: manager,
      characterConfig: this.character.config,
      prepare: async ({ direction }) => manager.covers(direction, 2),
    });
    let failure = 'NO SAFE EXIT - MOVE SHIP OR WAIT FOR TERRAIN';
    for (const offset of offsets) {
      if (
        this.disposed ||
        this.controller.seat !== this.ship ||
        this.shipState() !== SpaceshipStateComponent.LANDED ||
        this.demo.colliders !== manager ||
        this.demo.planetEntity !== planet
      )
        return;
      let spawn;
      try {
        spawn = await spawner.findSpawn({
          planetId: body.descriptor.planetId,
          direction: toPlanetLocal(local.clone().add(offset), body).normalize(),
        });
      } catch (error) {
        if (this.disposed) return;
        if (
          !/too steep|not ready|insufficient|no collision surface|differs too much|no stable terrain support/i.test(
            error.message,
          )
        ) {
          throw error;
        }
        failure = `EXIT UNAVAILABLE - ${error.message}`;
        continue;
      }
      if (
        this.disposed ||
        this.demo.planetEntity !== planet ||
        this.demo.colliders !== manager ||
        this.demo.getDynamicsBody()?.id !== body.id ||
        this.controller.seat !== this.ship ||
        this.shipState() !== SpaceshipStateComponent.LANDED
      )
        return;
      const currentBody = this.demo.getDynamicsBody();
      const position = toPlanetWorld(spawn.localPosition, currentBody);
      if (
        !manager.covers(spawn.localPosition, 2) ||
        !this.physics.capsuleClear(
          this.player,
          position,
          spawn.rotation,
          this.character.config.standingHalfHeight,
          this.character.config.radius,
        )
      ) {
        failure = 'EXIT BLOCKED - MOVE SHIP OR WAIT FOR TERRAIN';
        continue;
      }
      this.flight.ownership.exitVehicle(this.player, {
        position,
        frame: planet,
        isSafePosition: () => true,
      });
      this.world
        .getComponent(this.player, TransformComponent)
        .rotation.copy(spawn.rotation);
      this.flight.frames.teleport(this.player, {
        position,
        rotation: spawn.rotation,
      });
      this.character.pitch = 0;
      this.demo.landing.notify('ON FOOT');
      return;
    }
    if (!this.disposed) this.demo.landing.notify(failure.toUpperCase());
  }

  enter() {
    const stationBoarding = this.stationOnFoot;

    this.flight.ownership.enterVehicle(this.player, this.ship);

    if (stationBoarding) {
      const station = this.demo.stationDocking.reservedStation;
      for (const entity of station.colliderEntities.values()) {
        this.flight.frames.detach(entity);
      }

      this.stationOnFoot = false;

      // Prevent the same E press from immediately exiting again.
      this.stationBoardingDelay = 0.5;
    }

    this.characterSystem.remove(this.player);
    this.flight.camera.initialized = false;
    this.demo.landing.notify('PILOT SEAT');
  }

  canReplace(replacement) {
    return (
      !this.onFoot ||
      this.stationOnFoot ||
      isSurfaceReplacementSafe({
        world: this.world,
        player: this.player,
        character: this.character,
        physics: this.physics,
        replacement,
        planetEntity: this.demo.planetEntity,
      })
    );
  }

  updateRockInspection(delta) {
    if (!this.onFoot || this.demo.travel.mapOpen) {
      this.rockInspection = null;
      this.rockHit = null;
      return;
    }

    this.rockInspectElapsed += Math.max(0, delta);

    // Check four times per second rather than every frame.
    if (this.rockInspectElapsed < 0.25) return;

    this.rockInspectElapsed = 0;
    this.rockInspection = null;
    this.rockHit = null;

    const regions = this.demo.terrain?.rockStream?.regions;
    if (!regions) return;

    const camera = this.demo.engine.camera;
    camera.updateWorldMatrix(true, false);

    this.rockRaycaster.far = this.demo.playerMultiTool.stats.miningRangeMetres;
    this.rockRaycaster.setFromCamera(this.screenCentre, camera);

    const cameraPosition = this.rockRaycaster.ray.origin;
    const regionPosition = new THREE.Vector3();
    const candidates = [];

    for (const rocks of regions.values()) {
      rocks.updateWorldMatrix(true, false);
      rocks.getWorldPosition(regionPosition);

      // Regions can be wider than one rock.
      if (regionPosition.distanceTo(cameraPosition) <= 140) {
        candidates.push(rocks);
      }
    }

    const hits = this.rockRaycaster.intersectObjects(candidates, false);

    const hit = hits[0];
    if (hit && !this.rockRayDebugged) {
      this.rockRayDebugged = true;
    }

    if (hit && Number.isInteger(hit.instanceId)) {
      const rock = hit.object.userData.rockResources?.[hit.instanceId] ?? null;

      if (rock && rock.harvestable !== false && !this.demo.suitInventory.isRockDepleted(rock.id)) {
        this.rockInspection = rock;
        this.rockHit = {
          mesh: hit.object,
          instanceId: hit.instanceId,
          point: hit.point.clone(),
          rayOrigin: this.rockRaycaster.ray.origin.clone(),
        };
      }
    }
  }

  canTransferCargo() {
    if (
      !this.onFoot ||
      this.demo.travel.mapOpen ||
      this.input.activeContext !== CONTEXT ||
      this.shipState() !== SpaceshipStateComponent.LANDED
    ) {
      return false;
    }

    const ship = this.world.getComponent(this.ship, TransformComponent);

    const player = this.world.getComponent(this.player, TransformComponent);

    if (!ship || !player) return false;

    return (
      ship.position.distanceTo(player.position) <= this.cargoTransferDistance
    );
  }

  updateCargoTransfer(input) {
    if (!input || !this.canTransferCargo()) return;

    if (input.getAction('transferToShip').pressed) {
      const moved = this.demo.suitInventory.transferAllTo(this.demo.shipCargo);

      this.miningMessage = moved
        ? `TRANSFERRED ${moved} UNITS TO SHIP`
        : 'NOTHING TRANSFERRED TO SHIP';

      this.miningMessageSeconds = 3;
    }

    if (input.getAction('transferToSuit').pressed) {
      const moved = this.demo.shipCargo.transferAllTo(this.demo.suitInventory);

      this.miningMessage = moved
        ? `TRANSFERRED ${moved} UNITS TO SUIT`
        : 'NOTHING TRANSFERRED TO SUIT';

      this.miningMessageSeconds = 3;
    }
  }

  updateMining(input, delta) {
    const elapsed = Number.isFinite(delta) ? Math.max(0, delta) : 0;

    if (this.miningMessageSeconds > 0) {
      this.miningMessageSeconds = Math.max(
        0,
        this.miningMessageSeconds - elapsed,
      );

      if (this.miningMessageSeconds === 0) {
        this.miningMessage = '';
      }
    }

    if (
      !input ||
      !this.onFoot ||
      this.demo.travel.mapOpen ||
      this.input.activeContext !== CONTEXT
    ) {
      this.miningRockId = null;
      this.miningProgress = 0;
      this.inventoryVisible = false;
      return;
    }

    if (input.getAction('inventory').pressed) {
      this.inventoryVisible = !this.inventoryVisible;
    }

    if (!input.getAction('mine').held) {
      this.miningRockId = null;
      this.miningProgress = 0;
      return;
    }

    // Refresh the raycast while mining so progress follows the rock
    // currently under the crosshair.
    this.updateRockInspection(0.25);

    const rock = this.rockInspection;
    const hit = this.rockHit;

    if (!rock || !hit) {
      this.miningRockId = null;
      this.miningProgress = 0;
      return;
    }

    if (this.miningRockId !== rock.id) {
      this.miningRockId = rock.id;
      this.miningProgress = 0;
    }

    this.miningProgress += elapsed;

    if (this.miningProgress < this.miningSeconds) return;

    const result = this.demo.suitInventory.collectRock(
      rock.id,
      rock.resource,
      rock.estimatedUnits,
    );

    this.miningRockId = null;
    this.miningProgress = 0;

    if (!result.success) {
      this.miningMessage =
        result.reason === 'inventory-full'
          ? 'INVENTORY FULL'
          : 'ROCK ALREADY DEPLETED';

      this.miningMessageSeconds = 2;
      return;
    }

    // Hide the mined instance immediately. Terrain regeneration also
    // checks the saved depletion state and keeps it hidden.
    const matrix = new THREE.Matrix4();
    hit.mesh.getMatrixAt(hit.instanceId, matrix);

    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    matrix.decompose(position, rotation, scale);
    scale.set(0, 0, 0);
    matrix.compose(position, rotation, scale);

    hit.mesh.setMatrixAt(hit.instanceId, matrix);
    hit.mesh.instanceMatrix.needsUpdate = true;

    this.demo.removeMinedRockCollider(hit.mesh, hit.instanceId);

    this.miningMessage = `COLLECTED ${result.quantity} ${result.resource.toUpperCase()}`;
    this.miningMessageSeconds = 3;

    this.rockInspection = null;
    this.rockHit = null;
  }

  updatePlanetCompass() {
    const visible = Boolean(
      this.onFoot &&
      !this.stationOnFoot &&
      !this.inventoryVisible &&
      !this.stationStorageOpen &&
      !this.demo.travel.mapOpen &&
      !this.demo.debugMenu?.open
    );

    const player = this.world.getComponent(
      this.player,
      TransformComponent,
    );

    const ship = this.world.getComponent(
      this.ship,
      TransformComponent,
    );

    this.planetCompass.update({
      visible,
      camera: this.demo.engine.camera,
      playerPosition: player?.position,

      body: visible
        ? this.demo.getDynamicsBody()
        : null,

      markers: ship
        ? [
          {
            id: 'ship',
            label: 'SHIP',
            position: ship.position,
          },
        ]
        : [],
    });
  }

  updateHud() {
    if (this.onFoot) {
      const ship = this.world.getComponent(this.ship, TransformComponent);
      const player = this.world.getComponent(this.player, TransformComponent);
      const relative = ship.position.clone().sub(player.position);
      const local = relative
        .clone()
        .applyQuaternion(this.demo.engine.camera.quaternion.clone().invert());
      const bearing =
        local.z > 0
          ? 'BEHIND'
          : local.x < -2
            ? 'LEFT'
            : local.x > 2
              ? 'RIGHT'
              : 'AHEAD';
      this.hud.textContent = this.stationOnFoot
        ? `SHIP ${Math.round(relative.length())} M / ${bearing}${this.prompt ? '  [E / WEST] ENTER SHIP' : ''}`
        : this.prompt
          ? '[E / WEST] ENTER SHIP'
          : '';
      if (this.rockInspection) {
        this.hud.textContent +=
          ` / ROCK: ${getGood(this.rockInspection.resource).name.toUpperCase()}` +
          ` / EST. ${this.rockInspection.estimatedUnits} UNITS` +
          ' / HOLD LMB OR RT TO MINE';
      }

      if (this.miningRockId) {
        const percent = Math.min(
          100,
          Math.floor((this.miningProgress / this.miningSeconds) * 100),
        );

        this.hud.textContent += ` / MINING ${percent}%`;
      }

      if (this.miningMessage) {
        this.hud.textContent += ` / ${this.miningMessage}`;
      }

      if (!this.stationStorageOpen && this.canUseStationStorage()) {
        this.hud.textContent += ' / [E / WEST] STATION STORAGE';
      }

      if (this.stationOnFoot) {
        this.hud.textContent += ' / [I / Y] INVENTORY';
      }
      if (this.inventoryVisible) {
        const stats = this.demo.playerMultiTool.stats;

        this.hud.textContent +=
          ` / TOOL RANGE ${stats.miningRangeMetres} M` +
          ` / MINING TIME ${stats.miningSeconds} S`;
      }

      if (this.canTransferCargo()) {
        const used = this.demo.shipCargo.slots.filter(Boolean).length;
        const total = this.demo.shipCargo.slotCount;

        this.hud.textContent +=
          ` / SHIP CARGO ${used}/${total} SLOTS` +
          ' / [B / LB] TO SHIP' +
          ' / [N / RB] TO SUIT';
      }
    } else {
      this.hud.textContent =
        this.shipState() === SpaceshipStateComponent.LANDED ||
          this.demo.stationDocking?.mode === 'docked'
          ? this.pending
            ? 'PREPARING SAFE EXIT...'
            : '[E / WEST] EXIT SHIP'
          : '';
    }
    this.hud.textContent = this.hud.textContent.replace(
      /^\s*\/\s*/,
      '',
    );
    this.hud.hidden = !this.hud.textContent;
  }

  dispose() {
    this.disposed = true;
    this.world.removeSystem(this.system);
    this.world.removeSystem(this.interactions);
    this.world.removeComponent(this.ship, InteractionComponent);
    this.unregisterRebase();
    this.world.removeSystem(this.characterSystem);
    this.world.removeComponent(this.player, CharacterComponent);
    this.controller.characterContext = this.previousContext;
    this.input.unregisterContext(CONTEXT);
    this.suitToolHud.dispose();
    this.stationStorageHud.dispose();
    this.suitMultiTool.dispose();
    this.hud.remove();
    this.planetCompass.dispose();
    this.flight.characterCamera.walkingMotion = this.previousWalkingMotion;
  }
}
