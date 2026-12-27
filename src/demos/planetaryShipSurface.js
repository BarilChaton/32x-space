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

const CONTEXT = 'demo.planetary-walk';

/** Connects the existing pilot, ship, and planet-local character controller. */
export class PlanetaryShipSurface {
  constructor(demo) {
    this.demo = demo;
    this.world = demo.engine.world;
    this.input = demo.engine.input;
    this.flight = demo.travel.flight;
    this.player = this.flight.player;
    this.ship = this.flight.entity;
    this.physics = demo.physics;
    this.boardingRaycaster = new THREE.Raycaster();
    this.rockRaycaster = new THREE.Raycaster();
    this.rockRaycaster.far = 8;
    this.rockInspectElapsed = 0;
    this.rockInspection = null;
    this.screenCentre = new THREE.Vector2(0, 0);
    this.controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    this.previousContext = this.controller.characterContext;
    this.input.registerContext(CONTEXT, {
      ...CHARACTER_BINDINGS,
      releaseMouse: [{ type: 'key', code: 'Escape' }],
    });
    this.controller.characterContext = CONTEXT;
    this.character = this.world.addComponent(
      this.player,
      new CharacterComponent(),
    );
    this.characterSystem = this.world.addSystem(
      new CharacterSystem(this.physics, {
        filterMovement: (context) => {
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

    const shipCollision = this.world.getComponent(
      this.ship,
      VehicleCollisionComponent,
    );

    const boardingDistance = shipCollision
      ? Math.max(18, shipCollision.halfExtents.length() + 8)
      : 18;

    this.world.addComponent(
      this.ship,
      new InteractionComponent({
        prompt: 'ENTER SHIP',
        mode: 'proximity',
        distance: boardingDistance,
        available: (_world, _ship, actor) =>
          actor === this.player &&
          this.onFoot &&
          this.shipState() === SpaceshipStateComponent.LANDED &&
          !this.pending &&
          this.isLookingAtShip(),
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
      fixedUpdate: (_delta, input) => this.fixedUpdate(input),
      update: (delta) => {
        this.updateRockInspection(delta);
        this.updateHud();
      },
    });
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
    const renderer = this.world.getComponent(
      this.ship,
      MeshRendererComponent,
    );

    if (!renderer?.object) return false;

    const camera = this.demo.engine.camera;

    camera.updateMatrixWorld(true);
    renderer.object.updateWorldMatrix(true, true);

    this.boardingRaycaster.setFromCamera(this.screenCentre, camera);

    return this.boardingRaycaster.intersectObject(
      renderer.object,
      true,
    ).length > 0;
  }

  fixedUpdate(input) {
    if (
      input?.getAction('interact').pressed &&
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
    this.flight.ownership.enterVehicle(this.player, this.ship);
    this.characterSystem.remove(this.player);
    this.flight.camera.initialized = false;
    this.demo.landing.notify('PILOT SEAT');
  }

  canReplace(replacement) {
    return (
      !this.onFoot ||
      isSurfaceReplacementSafe({
        world: this.world,
        player: this.player,
        character: this.character,
        physics: this.physics,
        replacement,
      })
    );
  }

  updateRockInspection(delta) {
    if (!this.onFoot || this.demo.travel.mapOpen) {
      this.rockInspection = null;
      return;
    }

    this.rockInspectElapsed += Math.max(0, delta);

    // Check four times per second rather than every frame.
    if (this.rockInspectElapsed < 0.25) return;

    this.rockInspectElapsed = 0;
    this.rockInspection = null;

    const regions = this.demo.terrain?.rockStream?.regions;
    if (!regions) return;

    const camera = this.demo.engine.camera;
    camera.updateMatrixWorld(true);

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

    const hits = this.rockRaycaster.intersectObjects(
      candidates,
      false,
    );

    const hit = hits[0];

    if (hit && Number.isInteger(hit.instanceId)) {
      this.rockInspection =
        hit.object.userData.rockResources?.[hit.instanceId] ?? null;
    }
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
      this.hud.textContent = `SHIP ${Math.round(relative.length())} M / ${bearing}${this.prompt ? '  [E / WEST] ENTER SHIP' : ''}`;
      if (this.rockInspection) {
        this.hud.textContent +=
          ` / ROCK: ${this.rockInspection.resource.toUpperCase()}` +
          ` / EST. ${this.rockInspection.estimatedUnits} UNITS`;
      }
    } else {
      this.hud.textContent =
        this.shipState() === SpaceshipStateComponent.LANDED
          ? this.pending
            ? 'PREPARING SAFE EXIT...'
            : '[E / WEST] EXIT SHIP'
          : '';
    }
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
    this.hud.remove();
  }
}
