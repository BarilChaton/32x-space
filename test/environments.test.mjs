import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { ResourceManager } from '../src/engine/assets/resourceManager.js';
import {
  TransformComponent,
  VelocityComponent,
} from '../src/engine/ecs/components.js';
import {
  ReferenceFrameComponent,
  ReferenceFrameSystem,
} from '../src/engine/coordinates/referenceFrameSystem.js';
import {
  EnvironmentManager,
  ENVIRONMENT_STATES,
} from '../src/engine/environments/environmentManager.js';
import { TransitionManager } from '../src/engine/environments/transitionManager.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../src/engine/controllers/controllerOwnership.js';

function setup() {
  const world = new World();
  const resources = new ResourceManager();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const environments = new EnvironmentManager({
    world,
    resourceManager: resources,
    frames,
  });
  world.initialize();
  return { world, resources, frames, environments };
}

async function start(environments, id) {
  await environments.prepare(id);
  await environments.activate(id);
}

test('concurrent and nested environments own resources, entities and active systems', async () => {
  const { world, resources, environments } = setup();
  let updates = 0;
  let disposed = 0;
  let entity;
  environments.register('parent', {
    prepare(scope) {
      entity = scope.ownEntity(world.createEntity('local'));
      scope.acquire({ dispose: () => disposed++ });
      scope.addSystem({ fixedUpdate: () => updates++ });
    },
  });
  environments.register('child', { parent: 'parent' });
  environments.register('other');
  await start(environments, 'parent');
  await start(environments, 'child');
  await start(environments, 'other');
  world.fixedUpdate(1);
  assert.equal(updates, 1);
  environments.suspend('parent');
  world.fixedUpdate(1);
  assert.equal(updates, 1);
  await environments.activate('parent');
  assert.throws(() => environments.unload('parent'), /children/);
  environments.unload('parent', { children: true });
  assert.equal(disposed, 1);
  assert.equal(world.entities.has(entity), false);
  assert.equal(environments.get('other').state, ENVIRONMENT_STATES.ACTIVE);
  assert.equal(resources.getStats().resources, 0);
  environments.dispose();
  world.dispose();
  resources.dispose();
});

test('transfers the same entities and their world pose and velocities repeatedly', async () => {
  const { world, frames, resources, environments } = setup();
  const transition = new TransitionManager(environments);
  let player;
  let ship;
  environments.register('a', {
    prepare(scope) {
      ship = scope.ownEntity(world.createEntity('ship'), { persistent: true });
      player = scope.ownEntity(world.createEntity('player'), {
        persistent: true,
      });

      world.addComponent(
        ship,
        new TransformComponent({ position: new THREE.Vector3(5, 2, 1) }),
      );
      world.addComponent(
        player,
        new TransformComponent({ position: new THREE.Vector3(6, 2, 1) }),
      );
      world.addComponent(
        ship,
        new VelocityComponent(new THREE.Vector3(1, 2, 3)),
      );
      frames.attach(player, ship);
    },
  });
  let destinationFrame;
  environments.register('b', {
    prepare(scope) {
      destinationFrame = scope.ownEntity(
        world.createEntity('destination frame'),
      );
      world.addComponent(
        destinationFrame,
        new TransformComponent({
          position: new THREE.Vector3(20, 1, -3),
          rotation: new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            1,
          ),
        }),
      );
    },
  });
  await start(environments, 'a');
  const shipTransform = world.getComponent(ship, TransformComponent);
  const playerTransform = world.getComponent(player, TransformComponent);
  const before = shipTransform.position.clone();
  const playerBefore = playerTransform.position.clone();
  await transition.transition({
    source: 'a',
    destination: 'b',
    entities: [ship, player],
  });
  environments.transfer([ship, player], 'b', { frame: destinationFrame });
  assert.ok(shipTransform.position.distanceTo(before) < 1e-10);
  assert.ok(playerTransform.position.distanceTo(playerBefore) < 1e-10);
  assert.deepEqual(
    world.getComponent(ship, VelocityComponent).velocity.toArray(),
    [1, 2, 3],
  );
  assert.equal(
    world.getComponent(player, ReferenceFrameComponent).parent,
    ship,
  );
  assert.throws(() => environments.unload('b'), /persistent/);
  for (let i = 0; i < 5; i++) {
    environments.transfer([ship, player], 'a', { frame: null });
    environments.transfer([ship, player], 'b', { frame: destinationFrame });
  }
  assert.equal(world.entities.size, 3);
  environments.transfer([ship, player], 'a', { frame: null });
  environments.unload('b');
  assert.equal(
    world.getComponent(player, ReferenceFrameComponent).parent,
    ship,
  );
  environments.dispose();
  assert.equal(world.entities.has(player), true);
  world.dispose();
  resources.dispose();
});

test('transferring an occupied ship preserves the pilot, seat and equipment', async () => {
  const { world, frames, resources, environments } = setup();
  const input = {
    contexts: new Map([
      ['walk', {}],
      ['flight', {}],
    ]),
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
  class Equipment {
    constructor() {
      this.cargo = ['tool'];
    }
  }
  let pilot;
  let ship;
  environments.register('hangar', {
    prepare(scope) {
      pilot = scope.ownEntity(world.createEntity(), { persistent: true });
      ship = scope.ownEntity(world.createEntity(), { persistent: true });
      world.addComponent(pilot, new TransformComponent());
      world.addComponent(pilot, new ControlTargetComponent());
      world.addComponent(pilot, new PlayerControllerComponent('walk'));
      world.addComponent(pilot, new Equipment());
      world.addComponent(ship, new TransformComponent());
      world.addComponent(ship, new ControlTargetComponent());
      world.addComponent(ship, new PilotSeatComponent({ context: 'flight' }));
      ownership.claimCharacter(pilot);
      ownership.enterVehicle(pilot, ship);
    },
  });
  environments.register('flight');
  await start(environments, 'hangar');
  const equipment = world.getComponent(pilot, Equipment);
  await new TransitionManager(environments).transition({
    source: 'hangar',
    destination: 'flight',
    entities: [pilot, ship],
  });
  environments.unload('hangar');
  assert.equal(world.getComponent(pilot, Equipment), equipment);
  assert.equal(world.getComponent(ship, PilotSeatComponent).occupant, pilot);
  assert.equal(
    world.getComponent(pilot, PlayerControllerComponent).target,
    ship,
  );
  assert.equal(world.getComponent(ship, ControlTargetComponent).owner, pilot);
  assert.equal(input.activeContext, 'flight');
  assert.equal(world.entities.size, 2);
  environments.dispose();
  world.dispose();
  resources.dispose();
});

test('failed transitions leave source playable and permit retry', async () => {
  const { world, resources, environments } = setup();
  let player;
  let attempts = 0;
  let cleanup = 0;
  environments.register('source', {
    prepare(scope) {
      player = scope.ownEntity(world.createEntity(), { persistent: true });
    },
  });
  environments.register('target', {
    prepare(scope) {
      scope.defer(() => cleanup++);
      if (++attempts === 1) throw new Error('generation failed');
    },
  });
  await start(environments, 'source');
  const transitions = new TransitionManager(environments);
  await assert.rejects(
    transitions.transition({
      source: 'source',
      destination: 'target',
      entities: [player],
    }),
    /generation failed/,
  );
  assert.equal(cleanup, 1);
  assert.equal(environments.get('target').state, ENVIRONMENT_STATES.FAILED);
  assert.equal(environments.get('source').state, ENVIRONMENT_STATES.ACTIVE);
  assert.equal(world.entities.has(player), true);
  await transitions.transition({
    source: 'source',
    destination: 'target',
    entities: [player],
  });
  assert.equal(environments.entityOwners.get(player).record.id, 'target');
  environments.dispose();
  world.dispose();
  resources.dispose();
});

test('unloading during activation cancels it and rejects late scope mutations', async () => {
  const { world, resources, environments } = setup();
  let finish;
  let cleanup = 0;
  environments.register('slow', {
    prepare(scope) {
      scope.defer(() => cleanup++);
    },
    async activate(scope) {
      await new Promise((resolve) => {
        finish = resolve;
      });
      scope.assertCurrent();
    },
  });
  await environments.prepare('slow');
  const pending = environments.activate('slow');
  await Promise.resolve();
  environments.unload('slow');
  await assert.rejects(pending, { name: 'AbortError' });
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(cleanup, 1);
  assert.equal(environments.get('slow').state, ENVIRONMENT_STATES.UNLOADED);
  environments.dispose();
  world.dispose();
  resources.dispose();
});

test('recursive unload checks all children before unloading any', async () => {
  const { world, resources, environments } = setup();
  environments.register('root');
  environments.register('first', { parent: 'root' });
  environments.register('second', {
    parent: 'root',
    prepare(scope) {
      scope.ownEntity(world.createEntity(), { persistent: true });
    },
  });
  for (const id of ['root', 'first', 'second']) await start(environments, id);
  assert.throws(
    () => environments.unload('root', { children: true }),
    /persistent/,
  );
  assert.equal(environments.get('first').state, ENVIRONMENT_STATES.ACTIVE);
  environments.dispose();
  world.dispose();
  resources.dispose();
});

test('cancellation cleans partial work and releases a late lease without publishing', async () => {
  const { world, resources, environments } = setup();
  let finish;
  let release = 0;
  let partial;
  environments.register('slow', {
    async prepare(scope) {
      partial = scope.ownEntity(world.createEntity());
      await scope.retainLease(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      scope.ownEntity(world.createEntity());
    },
  });
  const controller = new AbortController();
  const pending = environments.prepare('slow', { signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(world.entities.has(partial), false);
  assert.equal(environments.get('slow').state, ENVIRONMENT_STATES.UNLOADED);
  finish({ release: () => release++ });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(release, 1);
  assert.equal(world.entities.size, 0);
  environments.dispose();
  world.dispose();
  resources.dispose();
});
