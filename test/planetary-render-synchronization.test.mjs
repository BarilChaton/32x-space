import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { PlanetaryExplorationDemo } from '../src/demos/planetaryExplorationDemo.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';

test('moving terrain uses the same interpolated pose as ship and planet-frame character, including after a rebase', () => {
  const world = new World();
  const renderSystem = world.addSystem(new RenderSystem(new THREE.Scene()));
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const planet = world.createEntity('planet');
  const planetTransform = world.addComponent(planet, new TransformComponent());
  const ship = world.createEntity('ship');
  const shipTransform = world.addComponent(
    ship,
    new TransformComponent({ position: new THREE.Vector3(0, 1000, 0) }),
  );
  const player = world.createEntity('character');
  world.addComponent(
    player,
    new TransformComponent({ position: new THREE.Vector3(10, 1000, 0) }),
  );
  world.initialize();
  frames.attach(player, planet);
  const floating = new FloatingOriginSystem(world, { frames, renderSystem });
  const camera = new THREE.PerspectiveCamera();
  const group = new THREE.Group();
  const demo = {
    engine: { world, renderSystem, camera },
    planetEntity: planet,
    activeBodyId: 'planet',
    terrain: { selectedBody: { id: 'planet' }, group },
    getBodyPosition: () => planetTransform.position.clone(),
  };
  demo.getRenderBodyPosition = (id, alpha) =>
    PlanetaryExplorationDemo.prototype.getRenderBodyPosition.call(
      demo,
      id,
      alpha,
    );
  const terrain = {
    group,
    selectedBody: { id: 'planet' },
    exploration: { getBodyPosition: demo.getRenderBodyPosition },
  };
  renderSystem.fixedUpdate();
  planetTransform.position.x += 100;
  shipTransform.position.x += 100;
  frames.sync();
  for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
    PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, alpha);
    const shipPose = renderSystem.getInterpolatedTransform(ship, alpha);
    const playerPose = renderSystem.getInterpolatedTransform(player, alpha);
    assert.ok(
      shipPose.position
        .clone()
        .sub(group.position)
        .distanceTo(new THREE.Vector3(0, 1000, 0)) < 1e-8,
    );
    assert.ok(
      playerPose.position
        .clone()
        .sub(group.position)
        .distanceTo(new THREE.Vector3(10, 1000, 0)) < 1e-8,
    );
    camera.position.copy(playerPose.position);
    camera.updateMatrixWorld();
    assert.ok(
      PlanetaryExplorationDemo.prototype.getObserverPosition
        .call(demo, 'planet')
        .distanceTo(new THREE.Vector3(10, 1000, 0)) < 1e-8,
    );
  }
  floating.rebase(new THREE.Vector3(1000, 0, 0));
  PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, 0.5);
  assert.ok(
    renderSystem
      .getInterpolatedTransform(ship, 0.5)
      .position.clone()
      .sub(group.position)
      .distanceTo(new THREE.Vector3(0, 1000, 0)) < 1e-8,
  );
  floating.dispose();
  world.dispose();
});

test('rotating terrain shares the interpolated planet pose with ship and character', () => {
  const world = new World();
  const renderSystem = world.addSystem(new RenderSystem(new THREE.Scene()));
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const planet = world.createEntity('planet');
  const transform = world.addComponent(planet, new TransformComponent());
  const entities = [
    new THREE.Vector3(1000, 0, 0),
    new THREE.Vector3(1000, 5, 0),
  ].map((position) => {
    const entity = world.createEntity();
    world.addComponent(entity, new TransformComponent({ position }));
    return entity;
  });
  world.initialize();
  for (const entity of entities) frames.attach(entity, planet);
  const group = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  const demo = {
    engine: { world, renderSystem, camera },
    terrain: { selectedBody: { id: 'planet' }, group },
  };
  const terrain = {
    group,
    selectedBody: { id: 'planet' },
    exploration: {
      getBodyPosition: (_id, alpha) =>
        renderSystem.getInterpolatedTransform(planet, alpha).position,
      getBodyRotation: (_id, alpha) =>
        renderSystem.getInterpolatedTransform(planet, alpha).rotation,
    },
  };
  renderSystem.fixedUpdate();
  transform.position.set(100, 25, -50);
  transform.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.3);
  frames.sync();
  for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
    PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, alpha);
    for (const [index, entity] of entities.entries()) {
      const position = renderSystem
        .getInterpolatedTransform(entity, alpha)
        .position.sub(group.position)
        .applyQuaternion(group.quaternion.clone().invert());
      assert.ok(
        position.distanceTo(new THREE.Vector3(1000, index * 5, 0)) < 1e-8,
      );
      camera.position.copy(
        renderSystem.getInterpolatedTransform(entity, alpha).position,
      );
      camera.updateMatrixWorld();
      assert.ok(
        PlanetaryExplorationDemo.prototype.getObserverPosition
          .call(demo, 'planet')
          .distanceTo(position) < 1e-8,
      );
    }
  }
  const floating = new FloatingOriginSystem(world, { frames, renderSystem });
  floating.rebase(new THREE.Vector3(3000, 0, 0));
  PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, 0.5);
  const relative = renderSystem
    .getInterpolatedTransform(entities[0], 0.5)
    .position.sub(group.position)
    .applyQuaternion(group.quaternion.clone().invert());
  assert.ok(relative.distanceTo(new THREE.Vector3(1000, 0, 0)) < 1e-8);
  floating.dispose();
  world.dispose();
});
