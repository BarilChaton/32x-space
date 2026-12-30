import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import {
  AngularVelocityComponent,
  PersistentEntityComponent,
  TransformComponent,
  VelocityComponent,
} from '../src/engine/ecs/components.js';
import {
  AstronomicalCoordinateSystem,
  AstronomicalPositionComponent,
  SegmentedPosition,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import { CharacterComponent } from '../src/engine/controllers/characterSystem.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../src/engine/controllers/flightSystem.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
import { createDefaultSerializationRegistry } from '../src/engine/persistence/serializationRegistry.js';
import {
  createUniverseManifest,
  SAVE_SCHEMA_ID,
  SaveManager,
} from '../src/engine/persistence/saveManager.js';
import {
  createProceduralObjectId,
  WorldDeltaStore,
} from '../src/engine/persistence/worldPersistence.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { World } from '../src/engine/ecs/world.js';
import { generateTerrain } from '../src/engine/procedural/terrain.js';
import { createSaveStorage } from '../src/main/saveStorage.js';

function createOwnershipWorld() {
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const input = {
    contexts: new Map([
      ['walk', {}],
      ['flight', {}],
    ]),
    activeContext: null,
    activateContext(name) {
      this.activeContext = name;
    },
    deactivateContext() {
      this.activeContext = null;
    },
  };
  const ownership = world.addSystem(
    new ControllerOwnership(world, input, frames),
  );
  const player = world.createEntity('pilot');
  world.addComponent(player, new PersistentEntityComponent('player'));
  world.addComponent(
    player,
    new TransformComponent({
      position: new THREE.Vector3(1, 2, 3),
      rotation: new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        0.4,
      ),
    }),
  );
  world.addComponent(
    player,
    new CharacterComponent({ gravity: new THREE.Vector3(0, -9.8, 0) }),
  );
  world.addComponent(player, new PlayerControllerComponent('walk'));
  world.addComponent(player, new ControlTargetComponent());
  world.addComponent(player, new VelocityComponent(new THREE.Vector3(1, 0, 0)));
  world.addComponent(
    player,
    new AngularVelocityComponent(new THREE.Vector3(0.1, 0.2, 0.3)),
  );
  world.addComponent(
    player,
    new AstronomicalPositionComponent(
      SegmentedPosition.from([1, 0, 0], 'ly').addMeters([0.25, 2, -3]),
      'stellar',
    ),
  );

  const ship = world.createEntity('ship');
  world.addComponent(ship, new PersistentEntityComponent('ship'));
  world.addComponent(
    ship,
    new TransformComponent({ position: new THREE.Vector3(4, 5, 6) }),
  );
  world.addComponent(
    ship,
    new SpaceshipFlightComponent({
      acceleration: 30,
      autoBank: 0.2,
    }),
  );
  world.addComponent(
    ship,
    new SpaceshipStateComponent({
      state: SpaceshipStateComponent.IN_FLIGHT,
      landingPosition: new THREE.Vector3(0, 1, 0),
    }),
  );
  world.addComponent(ship, new VehicleCollisionComponent());
  world.addComponent(ship, new ControlTargetComponent());
  world.addComponent(ship, new PilotSeatComponent({ context: 'flight' }));
  world.initialize();
  ownership.claimCharacter(player);
  ownership.enterVehicle(player, ship);
  return { world, player, ship, frames, ownership, input };
}

function manifest() {
  return createUniverseManifest({
    universeId: 'test-universe',
    masterSeed: 'seed-1',
    generatorVersions: { terrain: '1' },
    configuration: { scale: 1 },
  });
}

function memoryStorage() {
  const saves = new Map();
  const backups = new Map();
  return {
    saves,
    backups,
    async list() {
      return [...saves.keys()].map((id) => ({ id }));
    },
    async read(id) {
      if (!saves.has(id)) throw new Error(`Missing save: ${id}`);
      const value = saves.get(id);
      if (typeof value === 'string') return JSON.parse(value);
      return structuredClone(value);
    },
    async readBackup(id) {
      if (!backups.has(id)) throw new Error(`Missing backup: ${id}`);
      return structuredClone(backups.get(id));
    },
    async write(id, document) {
      saves.set(id, structuredClone(document));
    },
    async backup(id) {
      backups.set(id, await this.read(id));
      return true;
    },
  };
}

test('persistent component round trips preserve stable identity, frames and ownership', () => {
  const fixture = createOwnershipWorld();
  const registry = createDefaultSerializationRegistry();
  const snapshot = registry.serializeWorld(fixture.world);
  const savedPlayer = snapshot.entities.find(
    (entity) => entity.id === 'player',
  );
  assert.ok(
    savedPlayer.components.some(
      (entry) => entry.type === 'astronomical-position',
    ),
  );
  assert.ok(
    !savedPlayer.components.some((entry) => entry.type.includes('render')),
  );

  const runtimePlayerId = fixture.player;
  const runtimeShipId = fixture.ship;
  const position = fixture.world.getComponent(
    fixture.player,
    TransformComponent,
  );
  position.position.set(100, 200, 300);
  fixture.ownership.exitVehicle(fixture.player);
  const mapping = registry.restoreWorld(fixture.world, snapshot);

  assert.equal(mapping.get('player'), runtimePlayerId);
  assert.equal(mapping.get('ship'), runtimeShipId);
  assert.equal(fixture.world.entities.size, 2);
  const player = fixture.world.getComponent(
    runtimePlayerId,
    TransformComponent,
  );
  assert.deepEqual(player.position.toArray(), [4, 5.8, 5]);
  assert.equal(
    fixture.world
      .getComponent(runtimePlayerId, AstronomicalPositionComponent)
      .position.equals(
        SegmentedPosition.from([1, 0, 0], 'ly').addMeters([0.25, 2, -3]),
      ),
    true,
  );
  const frame = fixture.world.getComponent(
    runtimePlayerId,
    ReferenceFrameComponent,
  );
  assert.equal(frame.parent, runtimeShipId);
  const seat = fixture.world.getComponent(runtimeShipId, PilotSeatComponent);
  assert.equal(seat.occupant, runtimePlayerId);
  assert.equal(
    fixture.world.getComponent(runtimeShipId, ControlTargetComponent).owner,
    runtimePlayerId,
  );
  fixture.ownership.restoreOwnership(runtimePlayerId);
  assert.equal(fixture.input.activeContext, 'flight');
  assert.equal(
    fixture.world.getComponent(runtimePlayerId, PlayerControllerComponent)
      .target,
    runtimeShipId,
  );
  assert.deepEqual(
    fixture.world
      .getComponent(runtimePlayerId, VelocityComponent)
      .velocity.toArray(),
    [1, 0, 0],
  );
  assert.deepEqual(
    fixture.world
      .getComponent(runtimePlayerId, AngularVelocityComponent)
      .velocity.toArray(),
    [0.1, 0.2, 0.3],
  );
  fixture.world.dispose();
});

test('flight strafe velocity round trips and older component saves default to rest', () => {
  const fixture = createOwnershipWorld();
  const registry = createDefaultSerializationRegistry();
  const flight = fixture.world.getComponent(
    fixture.ship,
    SpaceshipFlightComponent,
  );
  flight.strafeVelocity.set(12, -8);
  const snapshot = registry.serializeWorld(fixture.world);
  const saved = snapshot.entities
    .find((entity) => entity.id === 'ship')
    .components.find((component) => component.type === 'spaceship-flight').data;
  assert.deepEqual(saved.strafeVelocity, [12, -8]);
  registry.restoreWorld(fixture.world, snapshot);
  assert.deepEqual(
    fixture.world
      .getComponent(fixture.ship, SpaceshipFlightComponent)
      .strafeVelocity.toArray(),
    [12, -8],
  );
  delete saved.strafeVelocity;
  registry.restoreWorld(fixture.world, snapshot);
  assert.deepEqual(
    fixture.world
      .getComponent(fixture.ship, SpaceshipFlightComponent)
      .strafeVelocity.toArray(),
    [0, 0],
  );
  saved.strafeVelocity = [1, null];
  assert.throws(
    () => registry.restoreWorld(fixture.world, snapshot),
    /finite/i,
  );
  fixture.world.dispose();
});

test('restoring stable IDs in another world does not depend on runtime entity numbers', () => {
  const source = createOwnershipWorld();
  const registry = createDefaultSerializationRegistry();
  const snapshot = registry.serializeWorld(source.world);
  const target = new World();
  target.createEntity('unrelated runtime entity');
  const mapping = registry.restoreWorld(target, snapshot);
  assert.notEqual(mapping.get('player'), source.player);
  assert.notEqual(mapping.get('ship'), source.ship);
  assert.equal(target.entities.size, 3);
  assert.equal(
    target.getComponent(mapping.get('player'), ReferenceFrameComponent).parent,
    mapping.get('ship'),
  );
  target.dispose();
  source.world.dispose();
});

test('astronomical frame trees round trip without flattening segmented positions', () => {
  const registry = createDefaultSerializationRegistry();
  const source = new AstronomicalCoordinateSystem();
  source.registerFrame('saved-star', {
    parent: 'stellar',
    position: [1, 0, 0],
    unit: 'ly',
  });
  source.setFramePose('stellar', {
    position: [2, 0, 0],
    unit: 'ly',
  });
  const snapshot = registry.serializeCoordinates(source);
  const restored = new AstronomicalCoordinateSystem({ standardFrames: false });
  registry.restoreCoordinates(restored, snapshot);
  const expected = source.toUniverse(
    SegmentedPosition.from([0.125, 0, 0]),
    'saved-star',
  );
  const actual = restored.toUniverse(
    SegmentedPosition.from([0.125, 0, 0]),
    'saved-star',
  );
  assert.ok(actual.equals(expected));
  assert.equal(restored.frames.get('saved-star').parent, 'stellar');
});

test('save documents retain floating-origin bookkeeping without applying a second shift', async () => {
  const registry = createDefaultSerializationRegistry();
  const sourceWorld = new World();
  const sourceOrigin = sourceWorld.addSystem(
    new FloatingOriginSystem(sourceWorld, { automatic: false }),
  );
  sourceOrigin.rebase(new THREE.Vector3(10_000, 0, 0));
  const storage = memoryStorage();
  const writer = new SaveManager({
    storage,
    serializationRegistry: registry,
    world: sourceWorld,
    floatingOrigin: sourceOrigin,
  });
  await writer.create('origin-slot', {
    manifest: manifest(),
    world: { entities: [] },
  });

  const targetWorld = new World();
  const targetOrigin = targetWorld.addSystem(
    new FloatingOriginSystem(targetWorld, { automatic: false }),
  );
  const reader = new SaveManager({
    storage,
    serializationRegistry: registry,
    world: targetWorld,
    floatingOrigin: targetOrigin,
  });
  await reader.load('origin-slot');
  assert.deepEqual(targetOrigin.origin.toArray(), [10_000, 0, 0]);
  assert.equal(targetOrigin.shiftCount, 1);
  reader.dispose();
  writer.dispose();
  targetWorld.dispose();
  sourceWorld.dispose();
});

test('procedural identifiers and deltas are order-independent and restore separately', () => {
  const identity = {
    generatorId: 'terrain.rock',
    generatorVersion: '4',
    seed: 'universe-8',
    path: { sector: 3, cell: [2, -1, 9] },
  };
  const id = createProceduralObjectId(identity);
  assert.equal(
    id,
    createProceduralObjectId({
      ...identity,
      path: { cell: [2, -1, 9], sector: 3 },
    }),
  );
  const store = new WorldDeltaStore();
  store.set(id, { removed: true, resource: 'ore' });
  const restored = new WorldDeltaStore(store.serialize());
  assert.equal(restored.get(id).removed, true);
  assert.equal(
    restored.apply(id, { generated: true }, (base, delta) => ({
      ...base,
      ...delta,
    })).resource,
    'ore',
  );
  assert.deepEqual(
    restored.apply(`${id}:other`, { generated: true }, (base) => base),
    {
      generated: true,
    },
  );
  assert.throws(() => store.set(id, { invalid: Number.NaN }), /JSON data/);
});

test('procedural content regenerates deterministically before applying saved deltas', async () => {
  const parameters = {
    seed: 'save-round-trip',
    chunkX: -2,
    chunkZ: 5,
    size: 12,
    segments: 4,
    decorationCount: 3,
  };
  const [first, second] = await Promise.all([
    generateTerrain(parameters, { yieldControl: () => Promise.resolve() }),
    generateTerrain(parameters, { yieldControl: () => Promise.resolve() }),
  ]);
  assert.deepEqual([...first.positions], [...second.positions]);
  assert.deepEqual([...first.indices], [...second.indices]);
  const store = new WorldDeltaStore();
  const objectId = createProceduralObjectId({
    generatorId: 'terrain.decoration',
    generatorVersion: '1',
    seed: parameters.seed,
    path: { chunk: [-2, 5], item: 1 },
  });
  store.set(objectId, { removed: true });
  const loaded = new WorldDeltaStore(store.serialize());
  const generated = { removed: false, position: [1, 2, 3] };
  assert.deepEqual(
    loaded.apply(objectId, generated, (base, delta) => ({ ...base, ...delta })),
    { removed: true, position: [1, 2, 3] },
  );
});

test('save manager validates, updates, lists and recovers a corrupted primary from backup', async () => {
  const storage = memoryStorage();
  const fixture = createOwnershipWorld();
  const serialization = createDefaultSerializationRegistry();
  const manager = new SaveManager({
    storage,
    serializationRegistry: serialization,
    world: fixture.world,
  });
  const deltas = new WorldDeltaStore();
  const snapshot = serialization.serializeWorld(fixture.world);
  await manager.create('slot-1', {
    manifest: manifest(),
    world: snapshot,
    worldDeltas: deltas,
  });
  assert.deepEqual(await manager.list(), [{ id: 'slot-1', updatedAt: null }]);
  await manager.backup('slot-1');
  const changed = structuredClone(snapshot);
  changed.entities[0].name = 'updated';
  await manager.update('slot-1', {
    manifest: manifest(),
    world: changed,
    worldDeltas: deltas,
  });
  storage.saves.set('slot-1', '{truncated');
  const recovered = await manager.load('slot-1', { restore: false });
  assert.equal(recovered.recoveredFromBackup, true);
  assert.notEqual(recovered.save.world.entities[0].name, 'updated');
  assert.equal(recovered.save.schema, SAVE_SCHEMA_ID);
  await assert.rejects(
    manager.create('../outside', { manifest: manifest() }),
    /Save IDs/,
  );
  manager.dispose();
  fixture.world.dispose();
});

test('save migrations advance one schema at a time and incompatible saves fail clearly', async () => {
  const storage = memoryStorage();
  const fixture = createOwnershipWorld();
  const registry = createDefaultSerializationRegistry();
  const manager = new SaveManager({
    storage,
    serializationRegistry: registry,
    world: fixture.world,
    schemaVersion: 3,
  });
  manager.registerMigration(1, (save) => ({ ...save, migratedOne: true }));
  manager.registerMigration(2, (save) => ({ ...save, migratedTwo: true }));
  const saved = await manager.create('slot-2', {
    manifest: manifest(),
    world: registry.serializeWorld(fixture.world),
  });
  saved.schemaVersion = 1;
  saved.manifest.saveFormatVersion = 1;
  storage.saves.set('slot-2', saved);
  const migrated = await manager.validate('slot-2');
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.manifest.saveFormatVersion, 3);
  assert.equal(migrated.migratedOne, true);
  assert.equal(migrated.migratedTwo, true);
  const future = { ...migrated, schemaVersion: 4 };
  await assert.rejects(manager.validate(future), /newer than supported/);
  manager.dispose();
  fixture.world.dispose();
});

test('atomic file storage preserves valid data and exposes recoverable backups', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), '32x-space-saves-'));
  try {
    const storage = createSaveStorage(directory);
    const fixture = createOwnershipWorld();
    const registry = createDefaultSerializationRegistry();
    const manager = new SaveManager({
      storage,
      serializationRegistry: registry,
      world: fixture.world,
    });
    await assert.rejects(storage.read('../escape'), /Invalid save identifier/);
    const original = await manager.create('slot-3', {
      manifest: manifest(),
      world: registry.serializeWorld(fixture.world),
    });
    await manager.update('slot-3', {
      manifest: original.manifest,
      world: { entities: [] },
    });
    await assert.rejects(
      storage.write('slot-3', { schema: 'invalid' }),
      /invalid save document/,
    );
    const primary = await storage.read('slot-3');
    assert.deepEqual(primary.world.entities, []);
    assert.ok(await storage.readBackup('slot-3'));
    const file = path.join(directory, 'saves', 'slot-3.json');
    await rm(file);
    const backupText = await readFile(
      path.join(directory, 'saves', 'slot-3.json.bak'),
      'utf8',
    );
    assert.equal(JSON.parse(backupText).saveId, 'slot-3');
    manager.dispose();
    fixture.world.dispose();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
