import * as THREE from 'three';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MeshRendererComponent,
  TransformComponent,
  VelocityComponent,
} from '../src/engine/ecs/components.js';
import { MovementSystem } from '../src/engine/ecs/movementSystem.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { World } from '../src/engine/ecs/world.js';

test('creates unique named and unnamed entities', () => {
  const world = new World();
  const namedEntity = world.createEntity('Pilot');
  const unnamedEntity = world.createEntity();

  assert.notEqual(namedEntity, unnamedEntity);
  assert.equal(world.getEntityName(namedEntity), 'Pilot');
  assert.equal(world.getEntityName(unnamedEntity), undefined);
  world.dispose();
});

test('destroys entities without reusing IDs', () => {
  const world = new World();
  const firstEntity = world.createEntity();
  const nextEntity = world.createEntity();

  assert.equal(world.destroyEntity(firstEntity), true);
  assert.equal(world.destroyEntity(firstEntity), false);
  assert.ok(world.createEntity() > nextEntity);
  world.dispose();
});

test('adds, retrieves, replaces, and removes components', () => {
  const world = new World();
  const entityId = world.createEntity();
  const firstTransform = new TransformComponent();
  const secondTransform = new TransformComponent();

  world.addComponent(entityId, firstTransform);
  assert.equal(
    world.getComponent(entityId, TransformComponent),
    firstTransform,
  );
  world.addComponent(entityId, secondTransform);
  assert.equal(
    world.getComponent(entityId, TransformComponent),
    secondTransform,
  );
  assert.equal(world.removeComponent(entityId, TransformComponent), true);
  assert.equal(world.removeComponent(entityId, TransformComponent), false);
  assert.equal(world.getComponent(entityId, TransformComponent), undefined);
  world.dispose();
});

test('queries entities that contain every requested component', () => {
  const world = new World();
  const movingEntity = world.createEntity();
  const stationaryEntity = world.createEntity();
  world.addComponent(movingEntity, new TransformComponent());
  world.addComponent(movingEntity, new VelocityComponent());
  world.addComponent(stationaryEntity, new TransformComponent());

  assert.deepEqual(world.query(TransformComponent, VelocityComponent), [
    movingEntity,
  ]);
  assert.deepEqual(world.query(TransformComponent), [
    movingEntity,
    stationaryEntity,
  ]);
  world.dispose();
});

test('initializes, updates, and disposes systems in lifecycle order', () => {
  const world = new World();
  const events = [];
  world.addSystem({
    initialize: () => events.push('initialize'),
    fixedUpdate: () => events.push('fixedUpdate'),
    update: () => events.push('update'),
    dispose: () => events.push('dispose'),
  });

  world.initialize();
  world.initialize();
  world.fixedUpdate(1 / 60);
  world.update(1 / 60);
  world.dispose();

  assert.deepEqual(events, ['initialize', 'fixedUpdate', 'update', 'dispose']);
});

test('movement applies velocity using the fixed timestep', () => {
  const world = new World();
  const entityId = world.createEntity();
  const transform = new TransformComponent();
  world.addComponent(entityId, transform);
  world.addComponent(
    entityId,
    new VelocityComponent(new THREE.Vector3(2, 0, -1)),
  );
  world.addSystem(new MovementSystem());
  world.initialize();
  world.fixedUpdate(0.5);

  assert.deepEqual(transform.position.toArray(), [1, 0, -0.5]);
  world.dispose();
});

test('removes destroyed render objects and preserves shared resources in use', () => {
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  let geometryDisposals = 0;
  let materialDisposals = 0;
  geometry.addEventListener('dispose', () => geometryDisposals++);
  material.addEventListener('dispose', () => materialDisposals++);

  for (let index = 0; index < 2; index += 1) {
    const entityId = world.createEntity();
    world.addComponent(entityId, new TransformComponent());
    world.addComponent(
      entityId,
      new MeshRendererComponent(new THREE.Mesh(geometry, material)),
    );
  }
  world.initialize();
  renderSystem.update();
  const [firstEntity] = world.query(TransformComponent, MeshRendererComponent);
  const secondEntity = world.query(
    TransformComponent,
    MeshRendererComponent,
  )[1];
  const secondObject = world.getComponent(
    secondEntity,
    MeshRendererComponent,
  ).object;

  const firstObject = world.getComponent(
    firstEntity,
    MeshRendererComponent,
  ).object;
  const firstTransform = world.getComponent(firstEntity, TransformComponent);
  firstTransform.position.set(3, 2, 1);
  renderSystem.update();
  assert.deepEqual(firstObject.position.toArray(), [3, 2, 1]);

  world.destroyEntity(firstEntity);
  assert.equal(scene.children.length, 1);
  assert.equal(scene.children[0], secondObject);
  assert.equal(geometryDisposals, 0);
  assert.equal(materialDisposals, 0);
  world.destroyEntity(secondEntity);
  assert.equal(geometryDisposals, 0);
  assert.equal(materialDisposals, 0);
  renderSystem.update();
  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
  world.dispose();
});
