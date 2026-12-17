import * as THREE from 'three';
import {
  EnvironmentManager,
  ENVIRONMENT_STATES,
} from '../engine/environmentManager.js';
import { TransitionManager } from '../engine/transitionManager.js';
import { TransformComponent } from '../engine/components.js';
import { CHUNK_STATES } from '../engine/chunkManager.js';
import { ReferenceFrameComponent } from '../engine/referenceFrameSystem.js';
import { PlayerControllerComponent } from '../engine/controllerOwnership.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../engine/flightSystem.js';
import { collectThreeResources } from '../engine/resourceManager.js';
import { IntegratedDemo } from './integratedDemo.js';
import { EnvironmentTerrain } from './environmentTerrain.js';

const SPACE = 'local space';
const HANGAR = 'hangar';
const TERRAIN = 'terrain';
const TERRAIN_PRELOAD = -110;
const TERRAIN_ENTRY = -175;
const TERRAIN_EXIT = -155;
const HANGAR_PRELOAD = -60;
const HANGAR_ENTRY = -32;
const HANGAR_EXIT = -40;
const TERRAIN_PAD = new THREE.Vector3(0, 0.65, -260);
const HANGAR_PAD = new THREE.Vector3(0, 0.65, 0);

/** Seamless technical route layered on the existing walking and flight demo. */
export class EnvironmentDemo {
  constructor(engine, hud, physics, debug) {
    this.engine = engine;
    this.world = engine.world;
    this.physics = physics;
    this.debug = debug;
    this.base = new IntegratedDemo(engine, hud, physics);
    this.characterSystem = this.base.characterSystem;
    this.environments = new EnvironmentManager({
      world: this.world,
      resourceManager: engine.resourceManager,
      frames: this.base.frames,
    });
    this.transitions = new TransitionManager(this.environments);
    this.abort = new AbortController();
    this.current = HANGAR;
    this.transition = null;
    this.terrain = null;
    this.disposed = false;
    this.failure = null;
    this.notice = null;
    this.lifting = false;
    this.initialHangar = true;
    this.initialHangarEntities = this.base.entities.filter(
      (id) =>
        ![
          this.base.player,
          this.base.shipEntity,
          this.base.exitEntity,
        ].includes(id),
    );
    this.persistent = [
      this.base.shipEntity,
      this.base.player,
      this.base.exitEntity,
    ];
    this.world.getComponent(
      this.base.shipEntity,
      SpaceshipFlightComponent,
    ).config.braking = 120;
    const fixedUpdate = this.base.fixedUpdate.bind(this.base);
    this.base.fixedUpdate = (delta, input) => {
      fixedUpdate(delta, input);
      this.updateTakeoff(delta);
      this.configureLanding();
    };
    this.registerEnvironments();
    this.system = {
      fixedUpdate: () => this.updateRoute(),
      update: () => this.updateDebug(),
    };
  }

  get enabled() {
    return this.base.enabled;
  }
  set enabled(value) {
    this.base.enabled = value;
  }

  registerEnvironments() {
    this.environments.register(SPACE, {
      prepare: (scope) => {
        for (const material of Object.values(this.base.materials))
          scope.acquire(material);
        const beacon = new THREE.Group();
        const pillar = new THREE.Mesh(
          new THREE.BoxGeometry(3, 36, 3),
          new THREE.MeshBasicMaterial({ color: 0xffc857 }),
        );
        pillar.position.set(0, 18, TERRAIN_PAD.z);
        beacon.add(pillar);
        const home = new THREE.Mesh(
          new THREE.BoxGeometry(3, 36, 3),
          new THREE.MeshBasicMaterial({ color: 0x27a9b5 }),
        );
        home.position.set(0, 28, 0);
        beacon.add(home);
        const pad = new THREE.Mesh(
          new THREE.RingGeometry(5, 6, 16),
          new THREE.MeshBasicMaterial({
            color: 0xffc857,
            side: THREE.DoubleSide,
          }),
        );
        pad.rotation.x = -Math.PI / 2;
        pad.position.set(0, 0.04, TERRAIN_PAD.z);
        beacon.add(pad);
        this.engine.scene.add(beacon);
        for (const resource of collectThreeResources(beacon))
          scope.acquire(resource);
        scope.defer(() => this.engine.scene.remove(beacon));
        this.terrainGate = this.createGate(
          scope,
          'Terrain readiness barrier',
          -185,
        );
        this.hangarGate = this.createGate(
          scope,
          'Hangar readiness barrier',
          -23,
        );
      },
    });
    this.environments.register(HANGAR, {
      parent: SPACE,
      prepare: (scope) => {
        let entities;
        if (this.initialHangar) {
          entities = this.initialHangarEntities;
          this.initialHangar = false;
        } else {
          const first = this.base.entities.length;
          this.base.createHangar();
          entities = this.base.entities.slice(first);
        }
        for (const entity of entities) scope.ownEntity(entity);
        const decorations = this.base.hangarDecorations;
        for (const resource of collectThreeResources(decorations))
          scope.acquire(resource);
        scope.defer(() => {
          decorations.removeFromParent();
          const removed = new Set(entities);
          this.base.entities = this.base.entities.filter(
            (entity) => !removed.has(entity),
          );
        });
      },
    });
    this.environments.register(TERRAIN, {
      parent: SPACE,
      prepare: async (scope, signal) => {
        const terrain = new EnvironmentTerrain(
          this.engine,
          this.physics,
          () => {
            const controller = this.world.getComponent(
              this.base.player,
              PlayerControllerComponent,
            );
            return controller.target === this.base.shipEntity
              ? this.base.shipTransform.position
              : this.base.playerTransform.position;
          },
        );
        this.terrain = terrain;
        scope.defer(() => {
          terrain.dispose();
          if (this.terrain === terrain) this.terrain = null;
        });
        await terrain.waitUntilReady(signal);
        scope.assertCurrent();
      },
    });
  }

  createGate(scope, name, z) {
    const entity = scope.ownEntity(this.world.createEntity(name));
    const transform = this.world.addComponent(
      entity,
      new TransformComponent({
        position: new THREE.Vector3(0, 0, z),
      }),
    );
    return { entity, transform };
  }

  setGate(gate, blocked) {
    const present = this.physics.colliders.has(gate.entity);
    if (blocked && !present) {
      this.physics.createBox(
        gate.entity,
        new THREE.Vector3(100000, 100000, 0.5),
        gate.transform,
      );
    } else if (!blocked && present) {
      this.physics.removeCollider(gate.entity);
    }
  }

  async initialize() {
    await this.environments.prepare(SPACE, { signal: this.abort.signal });
    await this.environments.activate(SPACE, { signal: this.abort.signal });
    await this.environments.prepare(HANGAR, { signal: this.abort.signal });
    await this.environments.activate(HANGAR, { signal: this.abort.signal });
    for (const entity of this.persistent) {
      this.environments
        .get(HANGAR)
        .scope.ownEntity(entity, { persistent: true });
    }
    this.setGate(this.terrainGate, true);
    this.world.addSystem(this.system);
    this.updateDebug();
  }

  preload(id) {
    const record = this.environments.get(id);
    if (record.state !== ENVIRONMENT_STATES.UNLOADED || this.failure) return;
    this.environments
      .prepare(id, { signal: this.abort.signal })
      .then(() => this.environments.activate(id, { signal: this.abort.signal }))
      .catch((error) => {
        if (
          error.name === 'AbortError' &&
          (this.disposed ||
            this.environments.get(id).state === ENVIRONMENT_STATES.UNLOADED)
        )
          return;
        this.failure = `${id}: ${error.message}`;
        console.error(`Environment ${id} could not be prepared:`, error);
      });
  }

  moveTo(destination) {
    if (this.transition || this.disposed) return;
    const source = this.current;
    this.transition = `${source} -> ${destination}`;
    this.transitions
      .transition({
        source,
        destination,
        entities: this.persistent,
        frame: null,
        signal: this.abort.signal,
      })
      .then(() => {
        if (this.disposed) return;
        this.current = destination;
        if (source !== SPACE) this.environments.unload(source);
      })
      .catch((error) => {
        if (error.name === 'AbortError' && this.disposed) return;
        this.failure = `transition: ${error.message}`;
        console.error('Environment transition failed:', error);
      })
      .finally(() => {
        this.transition = null;
      });
  }

  configureLanding() {
    const ship = this.base.shipTransform.position;
    const flight = this.world.getComponent(
      this.base.shipEntity,
      SpaceshipFlightComponent,
    );
    if (!flight.landingRequested) return;
    if (
      this.current === TERRAIN &&
      this.terrain?.isReady() &&
      ship.y >= 0.55 &&
      ship.y <= 12 &&
      flight.speed <= 50
    ) {
      this.base.shipState.landingPosition = new THREE.Vector3(
        ship.x,
        0.65,
        ship.z,
      );
      this.base.shipState.landingRadius = 35;
      this.notice = null;
    } else if (
      this.current === HANGAR &&
      ship.distanceTo(HANGAR_PAD) <= 12 &&
      flight.speed <= 50
    ) {
      this.base.shipState.landingPosition = HANGAR_PAD.clone();
      this.base.shipState.landingRadius = 30;
      this.notice = null;
    } else {
      flight.landingRequested = false;
      this.notice = 'BRAKE AND LAND LOW OVER TERRAIN OR NEAR HANGAR PAD';
    }
  }

  updateTakeoff(delta) {
    const flight = this.world.getComponent(
      this.base.shipEntity,
      SpaceshipFlightComponent,
    );
    const state = this.base.shipState;
    if (
      state.state === SpaceshipStateComponent.LANDED &&
      flight.controls.thrust > 0
    ) {
      state.state = SpaceshipStateComponent.TAKING_OFF;
      this.lifting = true;
    }
    if (!this.lifting) return;
    const requestedThrust = flight.controls.thrust;
    const requestedBrake = flight.controls.brake;
    flight.controls.thrust = 0;
    flight.controls.brake = 1;
    flight.controls.pitch = 0;
    flight.controls.yaw = 0;
    flight.controls.roll = 0;
    const transform = this.base.shipTransform;
    const candidate = transform.position.clone();
    candidate.y = Math.min(4, candidate.y + delta * 3);
    const collision = this.world.getComponent(
      this.base.shipEntity,
      VehicleCollisionComponent,
    );
    if (
      !this.physics.boxClear(
        this.base.shipEntity,
        candidate,
        transform.rotation,
        collision.halfExtents,
      )
    ) {
      this.lifting = false;
      state.state = SpaceshipStateComponent.LANDED;
      this.notice = 'TAKEOFF BLOCKED';
      return;
    }
    transform.position.copy(candidate);
    if (candidate.y >= 4) {
      this.lifting = false;
      flight.controls.thrust = requestedThrust;
      flight.controls.brake = requestedBrake;
      this.notice = null;
    }
  }

  updateRoute() {
    if (this.disposed) return;
    const ship = this.base.shipTransform.position;
    const piloting =
      this.world.getComponent(this.base.player, PlayerControllerComponent)
        .target === this.base.shipEntity;
    if (piloting) {
      if (this.current === HANGAR && ship.z < HANGAR_EXIT) this.moveTo(SPACE);
      if (this.current === SPACE && ship.z < TERRAIN_PRELOAD)
        this.preload(TERRAIN);
      if (this.current === SPACE && ship.z > HANGAR_PRELOAD)
        this.preload(HANGAR);
      if (
        this.current === SPACE &&
        ship.z < TERRAIN_ENTRY &&
        this.environments.get(TERRAIN).state === ENVIRONMENT_STATES.ACTIVE &&
        this.terrain?.isReady()
      )
        this.moveTo(TERRAIN);
      if (this.current === TERRAIN && ship.z > TERRAIN_EXIT) this.moveTo(SPACE);
      if (
        this.current === SPACE &&
        ship.z > HANGAR_ENTRY &&
        this.environments.get(HANGAR).state === ENVIRONMENT_STATES.ACTIVE
      )
        this.moveTo(HANGAR);
    }
    if (
      this.current === SPACE &&
      ship.z > TERRAIN_PRELOAD + 20 &&
      !this.transition &&
      this.environments.get(TERRAIN).state !== ENVIRONMENT_STATES.UNLOADED
    ) {
      this.environments.unload(TERRAIN);
      if (this.failure?.startsWith(`${TERRAIN}:`)) this.failure = null;
    }
    if (
      this.current === SPACE &&
      ship.z < HANGAR_PRELOAD - 20 &&
      !this.transition &&
      this.environments.get(HANGAR).state !== ENVIRONMENT_STATES.UNLOADED
    ) {
      this.environments.unload(HANGAR);
      if (this.failure?.startsWith(`${HANGAR}:`)) this.failure = null;
    }
    const terrainReady =
      this.environments.get(TERRAIN).state === ENVIRONMENT_STATES.ACTIVE &&
      this.terrain?.isReady();
    this.setGate(this.terrainGate, !terrainReady && this.current !== TERRAIN);
    this.setGate(
      this.hangarGate,
      this.environments.get(HANGAR).state !== ENVIRONMENT_STATES.ACTIVE,
    );
  }

  updateDebug() {
    if (!this.debug || this.disposed) return;
    const stats = this.environments.getStats();
    const frame = this.world.getComponent(
      this.base.player,
      ReferenceFrameComponent,
    );
    const frameName = frame
      ? (this.world.getEntityName(frame.parent) ?? String(frame.parent))
      : 'world';
    const preparing = stats.environments.find(
      (entry) => entry.state === ENVIRONMENT_STATES.PREPARING,
    );
    const chunks = this.terrain
      ? [...this.terrain.manager.chunks.values()]
          .filter((chunk) => chunk.state === CHUNK_STATES.ACTIVE)
          .map((chunk) => chunk.id)
      : [];
    const chunkLines = [];
    for (let index = 0; index < chunks.length; index += 6) {
      chunkLines.push(`  ${chunks.slice(index, index + 6).join(' ')}`);
    }
    this.debug.textContent = [
      `CURRENT ${this.current}`,
      ...stats.environments.map(
        (entry) =>
          `${entry.id.toUpperCase()} ${entry.state} / PARENT ${entry.parent ?? '-'}`,
      ),
      `PLAYER FRAME ${frameName}`,
      `TRANSITION ${this.transition ?? (preparing ? `preparing ${preparing.id}` : 'none')}`,
      `SHIP X ${this.base.shipTransform.position.x.toFixed(0)} Z ${this.base.shipTransform.position.z.toFixed(0)}`,
      `BEACON DISTANCE ${Math.round(this.base.shipTransform.position.distanceTo(TERRAIN_PAD))}`,
      `TERRAIN CHUNKS ${chunks.length}`,
      ...chunkLines,
      `RESOURCES ${stats.resources.resources} / REFERENCES ${stats.resources.references}`,
      `FPS ${this.engine.fpsCounter.fps ?? '--'}`,
      this.failure || this.terrain?.error
        ? `ERROR ${this.failure ?? this.terrain.error.message}`
        : '',
      this.notice ? `NOTICE ${this.notice}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    if (this.world.systems.includes(this.system))
      this.world.removeSystem(this.system);
    if (this.environments.get(SPACE).state === ENVIRONMENT_STATES.ACTIVE) {
      const owner = this.environments.entityOwners.get(this.base.shipEntity);
      if (owner && owner.record.id !== SPACE)
        this.environments.transfer(this.persistent, SPACE, { frame: null });
    }
    for (const id of [TERRAIN, HANGAR]) this.environments.unload(id);
    this.base.dispose();
    this.environments.unload(SPACE);
    this.environments.dispose();
    if (this.debug) this.debug.textContent = '';
  }
}
