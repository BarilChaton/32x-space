import * as THREE from 'three';
import {
  EnvironmentManager,
  ENVIRONMENT_STATES,
} from '../engine/environments/environmentManager.js';
import { TransitionManager } from '../engine/environments/transitionManager.js';
import { TransformComponent } from '../engine/ecs/components.js';
import { CHUNK_STATES } from '../engine/streaming/chunkManager.js';
import { CharacterComponent } from '../engine/controllers/characterSystem.js';
import { ReferenceFrameComponent } from '../engine/coordinates/referenceFrameSystem.js';
import {
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../engine/controllers/controllerOwnership.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../engine/controllers/flightSystem.js';
import { collectThreeResources } from '../engine/assets/resourceManager.js';
import { createUniverseManifest } from '../engine/persistence/saveManager.js';
import {
  createProceduralObjectId,
  WorldDeltaStore,
} from '../engine/persistence/worldPersistence.js';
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
const PERSISTENCE_SEED = 'environment-demo';
const TEST_BEACON_ID = createProceduralObjectId({
  generatorId: 'environment-demo.beacon',
  generatorVersion: '1',
  seed: PERSISTENCE_SEED,
  path: { location: 'local-space', object: 'test-beacon', index: 0 },
});

/** Seamless technical route layered on the existing walking and flight demo. */
export class EnvironmentDemo {
  constructor(engine, hud, physics, debug, persistenceControls = null) {
    this.engine = engine;
    this.world = engine.world;
    this.physics = physics;
    this.debug = debug;
    this.persistenceControls = persistenceControls;
    this.worldDeltas = new WorldDeltaStore();
    this.manifest = null;
    this.testBeacon = null;
    this.testBeaconEdits = 0;
    this.persistenceStatus = '';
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
    this.bindPersistenceControls();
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
        const testBeacon = new THREE.Mesh(
          new THREE.OctahedronGeometry(3, 0),
          new THREE.MeshStandardMaterial({
            color: 0xffc857,
            flatShading: true,
            emissive: 0x332008,
          }),
        );
        testBeacon.name = 'Persistent test beacon';
        testBeacon.position.set(18, 12, -95);
        this.engine.scene.add(testBeacon);
        for (const resource of collectThreeResources(testBeacon))
          scope.acquire(resource);
        scope.defer(() => {
          this.engine.scene.remove(testBeacon);
          if (this.testBeacon === testBeacon) this.testBeacon = null;
        });
        this.testBeacon = testBeacon;
        this.applyTestBeaconDelta();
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
    await this.refreshSaveSlots();
    this.updateDebug();
  }

  bindPersistenceControls() {
    const controls = this.persistenceControls;
    if (!controls) return;
    controls.save?.addEventListener(
      'click',
      (this.handleSave = () =>
        this.saveSelectedSlot().catch((error) =>
          this.setPersistenceStatus(`SAVE FAILED: ${error.message}`),
        )),
    );
    controls.load?.addEventListener(
      'click',
      (this.handleLoad = () =>
        this.loadSelectedSlot().catch((error) =>
          this.setPersistenceStatus(`LOAD FAILED: ${error.message}`),
        )),
    );
    controls.modify?.addEventListener(
      'click',
      (this.handleModify = () => this.modifyTestBeacon()),
    );
    controls.reload?.addEventListener(
      'click',
      (this.handleReload = async () => {
        try {
          await this.saveSelectedSlot();
          globalThis.location?.reload();
        } catch (error) {
          this.setPersistenceStatus(`RELOAD SAVE FAILED: ${error.message}`);
        }
      }),
    );
    controls.slot?.addEventListener(
      'change',
      (this.handleSlotChange = () => {
        this.engine.saveManager?.stopAutosave();
        this.slotExists = false;
      }),
    );
  }

  autosaveOptions() {
    return {
      intervalMs: 30_000,
      capture: () => this.captureSaveState(),
      onError: (error) =>
        this.setPersistenceStatus(`AUTOSAVE FAILED: ${error.message}`),
    };
  }

  async refreshSaveSlots() {
    const manager = this.engine.saveManager;
    const select = this.persistenceControls?.slot;
    if (!select) return;
    if (!manager) {
      this.setPersistenceStatus('SAVE SLOTS REQUIRE THE ELECTRON APPLICATION.');
      return;
    }
    const existing = new Set((await manager.list()).map(({ id }) => id));
    const selected = select.value || 'slot-1';
    for (const option of select.options) {
      option.textContent = `${option.value.toUpperCase()}${existing.has(option.value) ? ' / SAVED' : ' / EMPTY'}`;
    }
    if ([...select.options].some((option) => option.value === selected)) {
      select.value = selected;
    }
    this.slotExists = existing.has(select.value);
    if (!this.persistenceStatus) {
      this.setPersistenceStatus(
        'SAVES INCLUDE PILOT, SHIP, OWNERSHIP AND TEST-OBJECT CHANGES.',
      );
    }
  }

  createManifest() {
    return createUniverseManifest({
      universeId: 'phase-11-environment-demo',
      masterSeed: PERSISTENCE_SEED,
      generatorVersions: {
        'environment-demo.beacon': '1',
        'environment-demo.terrain': '1',
      },
      configuration: { demo: 'environment', persistenceTest: true },
    });
  }

  captureSaveState() {
    if (this.transition) {
      throw new Error(
        'Wait for the current environment transition before saving.',
      );
    }
    return {
      manifest: this.manifest ?? this.createManifest(),
      world: this.engine.serialization.serializeWorld(this.world),
      coordinates: this.engine.serialization.serializeCoordinates(
        this.engine.coordinates,
      ),
      gameState: { environment: this.current },
      worldDeltas: this.worldDeltas.serialize(),
    };
  }

  async saveSelectedSlot() {
    const manager = this.engine.saveManager;
    if (!manager)
      throw new Error('Persistent saves are available in Electron only.');
    const saveId = this.persistenceControls?.slot?.value ?? 'slot-1';
    const slots = await manager.list();
    const options = this.captureSaveState();
    const document = slots.some((slot) => slot.id === saveId)
      ? await manager.update(saveId, options)
      : await manager.create(saveId, options);
    this.manifest = document.manifest;
    this.slotExists = true;
    manager.startAutosave(saveId, this.autosaveOptions());
    this.setPersistenceStatus(
      `SAVED ${saveId.toUpperCase()} / ${document.updatedAt}`,
    );
    await this.refreshSaveSlots();
    return document;
  }

  async loadSelectedSlot() {
    const manager = this.engine.saveManager;
    if (!manager)
      throw new Error('Persistent saves are available in Electron only.');
    const saveId = this.persistenceControls?.slot?.value ?? 'slot-1';
    const wasEnabled = this.base.enabled;
    const wasCharacterEnabled = this.characterSystem.enabled;
    this.engine.pauseSimulation();
    this.base.enabled = false;
    this.characterSystem.enabled = false;
    try {
      const result = await manager.load(saveId, { restore: false });
      if (result.save.coordinates) {
        this.engine.serialization.restoreCoordinates(
          this.engine.coordinates,
          result.save.coordinates,
        );
      }
      this.engine.serialization.restoreWorld(this.world, result.save.world);
      this.worldDeltas.restore(result.save.worldDeltas);
      this.manifest = result.save.manifest;
      this.base.playerTransform = this.world.getComponent(
        this.base.player,
        TransformComponent,
      );
      this.base.character = this.world.getComponent(
        this.base.player,
        CharacterComponent,
      );
      this.base.shipTransform = this.world.getComponent(
        this.base.shipEntity,
        TransformComponent,
      );
      this.base.seat = this.world.getComponent(
        this.base.shipEntity,
        PilotSeatComponent,
      );
      this.base.shipState = this.world.getComponent(
        this.base.shipEntity,
        SpaceshipStateComponent,
      );
      this.base.frames.sync();
      this.base.ownership.restoreOwnership(this.base.player);
      await this.restoreEnvironment(result.save.gameState?.environment);
      this.restoreRuntimeResources();
      this.applyTestBeaconDelta();
      this.base.lastTarget = null;
      this.base.flightCamera.initialized = false;
      this.slotExists = true;
      manager.startAutosave(saveId, this.autosaveOptions());
      const recovered = result.recoveredFromBackup ? ' / RECOVERED BACKUP' : '';
      const migrated = result.migratedFrom ? ' / MIGRATED' : '';
      this.setPersistenceStatus(
        `LOADED ${saveId.toUpperCase()}${recovered}${migrated}`,
      );
      await this.refreshSaveSlots();
    } finally {
      this.base.enabled = wasEnabled;
      this.characterSystem.enabled = wasCharacterEnabled;
      if (!this.disposed) this.engine.resumeSimulation();
    }
  }

  async restoreEnvironment(destination = this.current) {
    if (![SPACE, HANGAR, TERRAIN].includes(destination)) {
      throw new Error(`Saved environment is unsupported: ${destination}`);
    }
    if (destination === this.current) return;
    const source = this.current;
    await this.transitions.transition({
      source,
      destination,
      entities: this.persistent,
      frame: null,
      signal: this.abort.signal,
    });
    this.current = destination;
    if (source !== SPACE) this.environments.unload(source);
  }

  restoreRuntimeResources() {
    const ship = this.base.shipEntity;
    const collision = this.world.getComponent(ship, VehicleCollisionComponent);
    if (collision && !this.physics.colliders.has(ship)) {
      this.physics.createBox(
        ship,
        collision.halfExtents,
        this.base.shipTransform,
      );
    }
    const controller = this.world.getComponent(
      this.base.player,
      PlayerControllerComponent,
    );
    if (
      controller.seat === null &&
      !this.characterSystem.registered.has(this.base.player)
    ) {
      const character = this.base.character;
      this.physics.createCharacter(this.base.player, {
        ...character.config,
        halfHeight: character.crouched
          ? character.config.crouchingHalfHeight
          : character.config.standingHalfHeight,
      });
      this.characterSystem.registered.add(this.base.player);
    }
    this.physics.syncColliderPoses();
    for (const entity of [this.base.player, ship, this.base.exitEntity]) {
      if (this.world.entities.has(entity)) {
        this.engine.renderSystem?.resetInterpolation(entity);
      }
    }
  }

  modifyTestBeacon() {
    const previous = this.worldDeltas.get(TEST_BEACON_ID);
    this.testBeaconEdits = (previous?.edits ?? 0) + 1;
    this.worldDeltas.set(TEST_BEACON_ID, {
      color: this.testBeaconEdits % 2 ? 0x27a9b5 : 0xffc857,
      edits: this.testBeaconEdits,
    });
    this.applyTestBeaconDelta();
    this.setPersistenceStatus(
      `TEST BEACON MODIFIED ${this.testBeaconEdits} TIME(S); SAVE TO KEEP IT.`,
    );
  }

  applyTestBeaconDelta() {
    if (!this.testBeacon) return;
    const delta = this.worldDeltas.get(TEST_BEACON_ID);
    if (!delta) return;
    this.testBeacon.material.color.setHex(delta.color);
    this.testBeacon.material.emissive.setHex(delta.color);
    this.testBeaconEdits = delta.edits;
  }

  setPersistenceStatus(message) {
    this.persistenceStatus = message;
    if (this.persistenceControls?.status) {
      this.persistenceControls.status.textContent = message;
    }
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
    this.engine.saveManager?.stopAutosave(
      this.persistenceControls?.slot?.value ?? 'slot-1',
    );
    const controls = this.persistenceControls;
    controls?.save?.removeEventListener('click', this.handleSave);
    controls?.load?.removeEventListener('click', this.handleLoad);
    controls?.modify?.removeEventListener('click', this.handleModify);
    controls?.reload?.removeEventListener('click', this.handleReload);
    controls?.slot?.removeEventListener('change', this.handleSlotChange);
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
