import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import { cubeSphereDirection } from '../src/engine/procedural/cubeSphere.js';
import { generateSphericalTerrainChunk } from '../src/engine/procedural/sphericalTerrain.js';
import {
  createSphericalQuadtree,
  subdivideSphericalNode,
} from '../src/engine/streaming/sphericalQuadtree.js';
import {
  createPlanetTerrainDescriptor,
  samplePlanetarySurface,
} from '../src/game/planets/planetaryTerrain.js';
import { PlanetaryTerrainColliderManager } from '../src/game/planets/planetaryTerrainColliderManager.js';
import { PlanetarySurfaceSpawner } from '../src/game/planets/planetarySurfaceSpawner.js';
import {
  CharacterComponent,
  CharacterSystem,
} from '../src/engine/controllers/characterSystem.js';
import { ControlTargetComponent } from '../src/engine/controllers/controllerOwnership.js';
import { RadialGravityComponent } from '../src/engine/controllers/radialGravity.js';
import { PlanetarySurfaceMovementGuard } from '../src/game/planets/planetarySurfaceMovementGuard.js';
import {
  isSurfaceReplacementSafe,
  PlanetarySurfaceSession,
} from '../src/demos/planetarySurfaceSession.js';
import { PlanetaryShipSurface } from '../src/demos/planetaryShipSurface.js';
import { ColliderWireframe } from '../src/engine/debug/colliderWireframe.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { isTerrainCollisionDetailReady } from '../src/game/planets/terrainCollisionActivation.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
} from '../src/engine/controllers/flightSystem.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../src/game/travel/propulsionState.js';

const descriptor = createPlanetTerrainDescriptor({
  id: 'collision-test',
  seed: 812,
  classification: 'rocky',
  radiusKm: 10,
  surfaceGravityMS2: 9.81,
  proceduralSeeds: { terrain: 912 },
});

async function mesh(node) {
  const generated = await generateSphericalTerrainChunk(
    {
      ...node,
      radiusMetres: descriptor.radiusMetres,
      profile: descriptor.profile,
      resolution: 8,
      skirtDepthMetres: 0,
    },
    { yieldControl: async () => {} },
  );
  return {
    originalPositions: generated.positions,
    originalIndices: generated.indices,
    localOrigin: generated.localOrigin,
    resolution: 8,
  };
}

async function fixture(leaves, options = {}) {
  const sources = new Map(
    await Promise.all(leaves.map(async (node) => [node.id, await mesh(node)])),
  );
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const physics = world.addSystem(await PhysicsSystem.create());
  const planet = world.createEntity('planet');
  const parent = world.addComponent(planet, new TransformComponent());
  const observer = new THREE.Vector3(0, 0, descriptor.radiusMetres);
  parent.position.copy(observer).negate();
  world.initialize();
  const manager = new PlanetaryTerrainColliderManager({
    world,
    physics,
    planetEntity: planet,
    radiusMetres: descriptor.radiusMetres,
    regionRadiusMetres: 100,
    ...options,
  });
  return { sources, world, frames, physics, planet, parent, observer, manager };
}

function step(f) {
  f.world.fixedUpdate(1 / 60);
}

function probe(f, direction, radius = descriptor.radiusMetres) {
  const unit = direction.clone().normalize();
  const origin = unit
    .clone()
    .multiplyScalar(radius + 500)
    .add(f.parent.position);
  return f.physics.physics.castRay(
    new RAPIER.Ray(origin, unit.negate()),
    1000,
    true,
  );
}

function close(f) {
  f.manager.dispose();
  f.world.dispose();
}

test('colliders reuse terrain vertices and raycast the generated surface; disposal removes them', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(leaves);
  assert.equal(
    f.manager.update(leaves, f.observer, (id) => f.sources.get(id)),
    true,
  );
  assert.ok(f.manager.active.size > 0);
  for (const [id, value] of f.manager.active) {
    const source = f.sources.get(id);
    assert.deepEqual(
      value.positions,
      Float32Array.from(source.originalPositions),
    );
    assert.deepEqual(value.indices, source.originalIndices);
    assert.deepEqual(value.localOrigin, source.localOrigin);
  }
  step(f);
  const hit = probe(f, new THREE.Vector3(0, 0, 1));
  assert.ok(hit);
  const surface = samplePlanetarySurface(descriptor, [0, 0, 1]);
  assert.ok(
    Math.abs(hit.timeOfImpact - (500 - surface.elevationMetres)) < 0.01,
  );
  f.manager.dispose();
  assert.equal(f.physics.colliders.size, 0);
  assert.equal(f.world.entities.size, 1);
  f.world.dispose();
});

test('collider coverage retains support across nearby visual LOD changes', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(leaves);
  let sourceReads = 0;
  const getChunk = (id) => {
    sourceReads += 1;
    return f.sources.get(id);
  };
  assert.equal(f.manager.update(leaves, f.observer, getChunk), true);
  const originalEntities = [...f.manager.active.values()].map(
    (value) => value.entity,
  );
  const readsAfterPublish = sourceReads;
  const nearbyObserver = f.observer.clone().add(new THREE.Vector3(0, 0.1, 0));
  const visualRefinement = leaves.flatMap(subdivideSphericalNode);
  assert.equal(
    f.manager.update(visualRefinement, nearbyObserver, () => null),
    true,
  );
  assert.equal(sourceReads, readsAfterPublish);
  assert.deepEqual(
    [...f.manager.active.values()].map((value) => value.entity),
    originalEntities,
  );
  assert.equal(f.manager.covers(nearbyObserver), true);
  close(f);
});

test('a stationary observer replaces a cover built before terrain refined', async () => {
  const roots = createSphericalQuadtree(descriptor.planetId);
  const fine = roots
    .flatMap(subdivideSphericalNode)
    .flatMap(subdivideSphericalNode);
  const f = await fixture([...roots, ...fine]);
  const getChunk = (id) => f.sources.get(id);
  f.manager.update(roots, f.observer, getChunk);
  assert.equal(f.manager.update(fine, f.observer, getChunk), true);
  assert.ok(
    [...f.manager.active.keys()].every((id) =>
      fine.some((node) => node.id === id),
    ),
  );
  assert.equal(f.physics.colliders.size, f.manager.active.size);
  close(f);
});

test('collision cover can refine during a high jump without losing landing support', async () => {
  const roots = createSphericalQuadtree(descriptor.planetId);
  const fine = roots.flatMap(subdivideSphericalNode);
  const f = await fixture([...roots, ...fine]);
  const getChunk = (id) => f.sources.get(id);
  f.manager.update(roots, f.observer, getChunk);
  step(f);
  const hit = probe(f, new THREE.Vector3(0, 0, 1));
  assert.ok(hit);
  const player = f.world.createEntity('airborne player');
  const transform = f.world.addComponent(
    player,
    new TransformComponent({
      position: new THREE.Vector3(0, 0, 530 - hit.timeOfImpact),
      rotation: new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0, 1),
      ),
    }),
  );
  const character = new CharacterComponent({ slopeAngle: 1.5 });
  let safetyChecks = 0;
  const canReplace = (replacement) => {
    safetyChecks += 1;
    return isSurfaceReplacementSafe({
      world: f.world,
      player,
      character,
      physics: f.physics,
      replacement,
      planetEntity: f.planet,
    });
  };
  assert.equal(canReplace(f.manager.active), true);
  assert.equal(
    PlanetaryShipSurface.prototype.canReplace.call(
      {
        onFoot: true,
        stationOnFoot: false,
        world: f.world,
        player,
        character,
        physics: f.physics,
        demo: { planetEntity: f.planet },
      },
      f.manager.active,
    ),
    true,
  );
  assert.equal(
    PlanetarySurfaceSession.prototype.isReplacementSafe.call(
      {
        world: f.world,
        player,
        character,
        physics: f.physics,
        planet: f.planet,
      },
      f.manager.active,
    ),
    true,
  );
  assert.equal(canReplace(new Map()), false);
  character.grounded = true;
  assert.equal(canReplace(f.manager.active), false);
  character.grounded = false;
  const moved = f.observer.clone().add(new THREE.Vector3(60, 0, 0));
  assert.equal(f.manager.update(fine, moved, getChunk, { canReplace }), true);
  const checksAfterHandoff = safetyChecks;
  assert.equal(f.manager.update(fine, moved, getChunk, { canReplace }), true);
  assert.equal(safetyChecks, checksAfterHandoff);
  step(f);
  assert.ok(probe(f, new THREE.Vector3(0, 0, 1)));
  transform.position.set(0, 0, 500 - hit.timeOfImpact);
  assert.equal(canReplace(f.manager.active), false);
  close(f);
});

test('LOD handoff waits for every replacement and releases old colliders', async () => {
  const roots = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(roots);
  f.manager.update(roots, f.observer, (id) => f.sources.get(id));
  step(f);
  const previous = [...f.manager.active.values()].map((value) => value.entity);
  const fine = roots.flatMap(subdivideSphericalNode);
  const movedObserver = f.observer.clone().add(new THREE.Vector3(60, 0, 0));
  assert.equal(
    f.manager.update(fine, movedObserver, () => null),
    false,
  );
  assert.deepEqual(
    [...f.manager.active.values()].map((value) => value.entity),
    previous,
  );
  assert.ok(probe(f, new THREE.Vector3(0, 0, 1)));
  for (const node of fine) f.sources.set(node.id, await mesh(node));
  assert.equal(
    f.manager.update(fine, movedObserver, (id) => f.sources.get(id), {
      canReplace: () => false,
    }),
    false,
  );
  assert.deepEqual(
    [...f.manager.active.values()].map((value) => value.entity),
    previous,
  );
  assert.equal(f.physics.colliders.size, previous.length);
  const create = f.physics.createTrimesh.bind(f.physics);
  f.physics.createTrimesh = () => {
    throw new Error('injected collider failure');
  };
  assert.throws(
    () => f.manager.update(fine, movedObserver, (id) => f.sources.get(id)),
    /injected collider failure/,
  );
  assert.deepEqual(
    [...f.manager.active.values()].map((value) => value.entity),
    previous,
  );
  assert.equal(f.physics.colliders.size, previous.length);
  f.physics.createTrimesh = create;
  assert.equal(
    f.manager.update(fine, movedObserver, (id) => f.sources.get(id)),
    true,
  );
  assert.ok(previous.every((entity) => !f.world.entities.has(entity)));
  assert.equal(f.physics.colliders.size, f.manager.active.size);
  step(f);
  assert.ok(probe(f, new THREE.Vector3(0, 0, 1)));
  close(f);
});

test('partial cover handoffs reuse unchanged colliders and roll back only new ones', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId).flatMap(
    subdivideSphericalNode,
  );
  const split = leaves.find((node) => node.face === 'positive-z');
  const children = subdivideSphericalNode(split);
  const nextLeaves = leaves.flatMap((node) =>
    node === split ? children : [node],
  );
  const f = await fixture([...leaves, ...children]);
  const getChunk = (id) => f.sources.get(id);
  assert.equal(f.manager.update(leaves, f.observer, getChunk), true);
  const original = new Map(f.manager.active);
  assert.ok(original.has(split.id));
  const moved = f.observer.clone().add(new THREE.Vector3(60, 0, 0));
  let retained = [];
  assert.equal(
    f.manager.update(nextLeaves, moved, getChunk, {
      canReplace: (replacement) => {
        retained = [...replacement].filter(
          ([id, entry]) => original.get(id) === entry,
        );
        assert.ok(retained.length > 0);
        assert.ok([...replacement.keys()].some((id) => !original.has(id)));
        return false;
      },
    }),
    false,
  );
  assert.deepEqual(f.manager.active, original);
  assert.equal(f.physics.colliders.size, original.size);
  const [changedId, changedEntry] = retained.shift();
  f.sources.set(changedId, { ...f.sources.get(changedId) });
  assert.equal(f.manager.update(nextLeaves, moved, getChunk), true);
  assert.notEqual(f.manager.active.get(changedId), changedEntry);
  assert.ok(!f.world.entities.has(changedEntry.entity));
  for (const [id, entry] of retained) {
    assert.equal(f.manager.active.get(id), entry);
    assert.ok(f.world.entities.has(entry.entity));
  }
  assert.ok(!f.world.entities.has(original.get(split.id).entity));
  assert.equal(f.physics.colliders.size, f.manager.active.size);
  close(f);
});

test('neighboring terrain colliders meet at a cube-face boundary', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId).flatMap(
    subdivideSphericalNode,
  );
  const f = await fixture(leaves);
  const edge = new THREE.Vector3(...cubeSphereDirection('positive-z', 1, 0));
  f.observer.copy(edge).multiplyScalar(descriptor.radiusMetres);
  f.parent.position.copy(f.observer).negate();
  f.manager.update(leaves, f.observer, (id) => f.sources.get(id));
  assert.ok(f.manager.active.size < leaves.length);
  step(f);
  const distances = [-1e-6, 1e-6].map((offset) => {
    const direction = new THREE.Vector3(1 + offset, 0, 1).normalize();
    const hit = probe(f, direction);
    assert.ok(hit, `missing collision near face boundary ${offset}`);
    return hit.timeOfImpact;
  });
  assert.ok(Math.abs(distances[0] - distances[1]) < 0.1);
  close(f);
});

test('mixed LOD colliders remain continuous across a stitched chunk boundary', async () => {
  const children = createSphericalQuadtree(descriptor.planetId).flatMap(
    subdivideSphericalNode,
  );
  const split = children.find(
    (node) => node.face === 'positive-z' && node.x === 0 && node.y === 0,
  );
  const leaves = children.flatMap((node) =>
    node === split ? subdivideSphericalNode(node) : [node],
  );
  const f = await fixture(leaves);
  const boundary = new THREE.Vector3(
    ...cubeSphereDirection('positive-z', 0, -0.5),
  );
  f.observer.copy(boundary).multiplyScalar(descriptor.radiusMetres);
  f.parent.position.copy(f.observer).negate();
  f.manager.update(leaves, f.observer, (id) => f.sources.get(id));
  step(f);
  const distances = [-1e-6, 1e-6].map((u) => {
    const direction = new THREE.Vector3(
      ...cubeSphereDirection('positive-z', u, -0.5),
    );
    const hit = probe(f, direction);
    assert.ok(hit, `missing collision near LOD boundary ${u}`);
    return hit.timeOfImpact;
  });
  assert.ok(Math.abs(distances[0] - distances[1]) < 0.1);
  close(f);
});

test('planet-frame motion and floating-origin rebase retain collision queries', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(leaves);
  f.manager.update(leaves, f.observer, (id) => f.sources.get(id));
  step(f);
  const before = probe(f, new THREE.Vector3(0, 0, 1));
  assert.ok(before);
  const floating = new FloatingOriginSystem(f.world, {
    automatic: false,
    frames: f.frames,
    physics: f.physics,
  });
  floating.rebase(new THREE.Vector3(20, -40, 100));
  step(f);
  const after = probe(f, new THREE.Vector3(0, 0, 1));
  assert.ok(after);
  assert.ok(Math.abs(before.timeOfImpact - after.timeOfImpact) < 0.01);
  f.parent.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 3);
  step(f);
  const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(
    f.parent.rotation,
  );
  assert.ok(probe(f, direction));
  floating.dispose();
  close(f);
});

test('independent collision resolution enforces its conservative error bound', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(leaves, {
    collisionResolution: 4,
    maxDeviationMetres: 0.001,
  });
  assert.throws(
    () => f.manager.update(leaves, f.observer, (id) => f.sources.get(id)),
    /exceeds/,
  );
  assert.equal(f.physics.colliders.size, 0);
  f.manager.maxDeviationMetres = 100_000;
  f.manager.update(leaves, f.observer, (id) => f.sources.get(id));
  assert.ok(
    [...f.manager.active.values()].every((value) => value.resolution === 4),
  );
  close(f);
});

test('surface spawn waits for collision readiness and returns a grounded, clear capsule', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(leaves);
  const config = new CharacterComponent().config;
  const spawner = new PlanetarySurfaceSpawner({
    world: f.world,
    physics: f.physics,
    planetEntity: f.planet,
    descriptor,
    characterConfig: config,
    colliders: f.manager,
    maxSlopeRadians: 1.5,
    prepare: async () => false,
  });
  const request = { planetId: descriptor.planetId, direction: [0, 0, 1] };
  await assert.rejects(spawner.findSpawn(request), /not ready/);
  await assert.rejects(
    spawner.findSpawn({ ...request, planetId: 'other' }),
    /does not match/,
  );
  const previousSlope = spawner.maxSlopeRadians;
  spawner.maxSlopeRadians = 0;
  await assert.rejects(spawner.findSpawn(request), /too steep/);
  spawner.maxSlopeRadians = previousSlope;
  assert.equal(f.physics.colliders.size, 0);
  f.manager.update(leaves, f.observer, (id) => f.sources.get(id));
  step(f);
  spawner.prepare = async () => true;
  const before = f.world.entities.size;
  const spawn = await spawner.findSpawn(request);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(spawn.rotation);
  assert.ok(up.distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-10);
  assert.ok(
    f.physics.capsuleClear(
      -1,
      spawn.position,
      spawn.rotation,
      config.standingHalfHeight,
      config.radius,
    ),
  );
  assert.equal(f.world.entities.size, before);
  const obstacle = f.world.createEntity('Spawn obstruction');
  const obstacleTransform = f.world.addComponent(
    obstacle,
    new TransformComponent({
      position: spawn.position.clone().addScaledVector(up, 0.8),
    }),
  );
  f.physics.createBox(
    obstacle,
    new THREE.Vector3(2, 2, 0.2),
    obstacleTransform,
  );
  step(f);
  await assert.rejects(spawner.findSpawn(request), /clearance/);
  assert.equal(f.world.entities.size, before + 1);
  f.world.destroyEntity(obstacle);
  close(f);
});

test('collision coverage reports only the safely published local footprint', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(leaves);
  assert.equal(f.manager.covers(f.observer), false);
  f.manager.update(leaves, f.observer, (id) => f.sources.get(id));
  assert.equal(f.manager.covers(f.observer, 1), true);
  const outside = f.observer
    .clone()
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.02);
  assert.equal(f.manager.covers(outside, 1), false);
  assert.equal(
    f.manager.update(
      leaves.flatMap(subdivideSphericalNode),
      outside,
      () => null,
    ),
    false,
  );
  assert.equal(f.manager.covers(f.observer), true);
  assert.equal(f.manager.covers(outside), false);
  close(f);
});

test('surface movement stops at unprepared coverage and resumes after publication', async () => {
  const leaves = createSphericalQuadtree(descriptor.planetId);
  const f = await fixture(leaves, { regionRadiusMetres: 3 });
  f.world.addComponent(
    f.planet,
    new RadialGravityComponent({
      radiusMetres: descriptor.radiusMetres,
      surfaceGravityMS2: descriptor.surfaceGravityMS2,
    }),
  );
  f.manager.update(leaves, f.observer, (id) => f.sources.get(id));
  step(f);
  const character = new CharacterComponent({ slopeAngle: 1.5 });
  const spawner = new PlanetarySurfaceSpawner({
    world: f.world,
    physics: f.physics,
    planetEntity: f.planet,
    descriptor,
    characterConfig: character.config,
    colliders: f.manager,
    maxSlopeRadians: 1.5,
    prepare: async () => true,
  });
  const spawn = await spawner.findSpawn({
    planetId: descriptor.planetId,
    direction: [0, 0, 1],
  });
  const player = f.world.createEntity('player');
  const transform = f.world.addComponent(
    player,
    new TransformComponent({
      position: spawn.position,
      rotation: spawn.rotation,
    }),
  );
  f.world.addComponent(player, character);
  f.world.addComponent(player, new ControlTargetComponent()).owner = player;
  f.frames.attach(player, f.planet);
  const guard = new PlanetarySurfaceMovementGuard({
    world: f.world,
    planetEntity: f.planet,
    colliders: f.manager,
  });
  f.world.addSystem(
    new CharacterSystem(f.physics, {
      filterMovement: (context) => guard.filterMovement(context),
    }),
  );
  const input = {
    getAction(name) {
      return name === 'forward'
        ? { value: 1, held: true, pressed: false }
        : { value: 0, held: false, pressed: false };
    },
  };
  for (let i = 0; i < 180; i++) f.world.fixedUpdate(1 / 60, input);
  const blocked = transform.position.clone();
  for (let i = 0; i < 30; i++) f.world.fixedUpdate(1 / 60, input);
  assert.ok(transform.position.distanceTo(blocked) < 0.05);
  f.manager.coverageDirection = null;
  character.velocity.set(0, 0, -50);
  f.world.fixedUpdate(1 / 60, input);
  assert.ok(character.velocity.length() < 1e-8);
  assert.ok(transform.position.distanceTo(blocked) < 0.05);
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
    transform.rotation,
  );
  const nextObserver = transform.position
    .clone()
    .sub(f.parent.position)
    .addScaledVector(forward, 2);
  f.manager.update(leaves, nextObserver, (id) => f.sources.get(id));
  for (let i = 0; i < 30; i++) f.world.fixedUpdate(1 / 60, input);
  assert.ok(transform.position.distanceTo(blocked) > 0.5);
  close(f);
});

test('physics reports a trapped Rapier step and stops after a repeated fault', async () => {
  const errors = [];
  const physics = await PhysicsSystem.create({
    onStepError: (error, context) => errors.push({ error, context }),
  });
  const world = new World();
  world.addSystem(physics);
  world.initialize();
  const ship = world.createEntity();
  const transform = new TransformComponent();
  transform.position.set(5, 6, 7);
  world.addComponent(ship, transform);
  physics.createBox(ship, new THREE.Vector3(1, 1, 2), transform);
  const terrain = world.createEntity();
  world.addComponent(terrain, new TransformComponent());
  physics.createTrimesh(
    terrain,
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
    new Uint32Array([0, 1, 2]),
    world.getComponent(terrain, TransformComponent),
  );
  physics.removeCollider(terrain);
  const trapped = physics.physics;
  const firstError = new WebAssembly.RuntimeError('unreachable');
  trapped.step = () => { throw firstError; };

  assert.doesNotThrow(() => physics.fixedUpdate(1 / 60));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error, firstError);
  assert.equal(errors[0].context.stack, firstError.stack);
  assert.equal(errors[0].context.phase, 'step');
  assert.deepEqual(errors[0].context.kinds, { box: 1 });
  assert.deepEqual(errors[0].context.samples[0].position, [5, 6, 7]);
  assert.equal(errors[0].context.recovery.status, 'rebuilt-awaiting-step');
  assert.ok(errors[0].context.recovery.durationMs >= 0);
  assert.equal(physics.successfulStepsSinceFault, 0);
  assert.deepEqual(
    errors[0].context.recentColliderChanges.map(({ action, kind }) => [action, kind]),
    [['create', 'box'], ['create', 'trimesh'], ['remove', 'trimesh']],
  );
  assert.notEqual(physics.physics, trapped);
  assert.deepEqual([...physics.colliders.keys()], [ship]);
  const translation = physics.colliders.get(ship).translation();
  assert.deepEqual([translation.x, translation.y, translation.z], [5, 6, 7]);
  assert.doesNotThrow(() => physics.fixedUpdate(1 / 60));
  assert.equal(errors.length, 1);
  assert.equal(physics.successfulStepsSinceFault, 1);
  const secondError = new WebAssembly.RuntimeError('second fault');
  let attempts = 0;
  physics.physics.step = () => {
    attempts += 1;
    throw secondError;
  };
  assert.throws(() => physics.fixedUpdate(1 / 60), (error) => error === secondError);
  assert.throws(() => physics.fixedUpdate(1 / 60), (error) => error === secondError);
  assert.equal(attempts, 1);
  assert.equal(errors.length, 2);
  assert.equal(physics.firstStepFault.message, 'unreachable');
  assert.equal(physics.lastStepFault.message, 'second fault');
  assert.equal(physics.lastStepFault.recovery.status, 'not-attempted-repeated-fault');
  assert.equal(physics.successfulStepsSinceFault, 0);
  physics.dispose();
});

test('physics preserves the complete original stack and reports failed recovery', async () => {
  const physics = await PhysicsSystem.create({ onStepError() {} });
  const world = new World();
  world.addSystem(physics);
  world.initialize();
  const original = new WebAssembly.RuntimeError('unreachable');
  original.stack = `original stack\n${'wasm frame\n'.repeat(1500)}`;
  physics.physics.step = () => { throw original; };
  const recovery = new Error('rebuild failed');
  physics.recoverFromStepError = () => { throw recovery; };
  assert.throws(() => physics.fixedUpdate(1 / 60), (error) => error === recovery);
  assert.equal(physics.firstStepFault.stack, original.stack);
  assert.equal(physics.lastStepError, original);
  assert.equal(physics.firstStepFault.recovery.status, 'failed');
  assert.equal(physics.firstStepFault.recovery.stack, recovery.stack);
  assert.throws(() => physics.fixedUpdate(1 / 60), (error) => error === recovery);
  assert.equal(physics.stepFaultCount, 1);
  physics.dispose();
});

test('collider wireframe follows physics colliders as they appear and vanish', async () => {
  const physics = await PhysicsSystem.create();
  const world = new World();
  world.addSystem(physics);
  world.initialize();
  const scene = new THREE.Scene();
  const view = new ColliderWireframe(scene);
  const entity = world.createEntity('box');
  const transform = world.addComponent(entity, new TransformComponent());
  const drawn = () => view.lines.geometry.drawRange.count;

  view.update(physics.getDebugLines());
  assert.equal(drawn(), 0);
  physics.createBox(entity, new THREE.Vector3(1, 1, 1), transform);
  physics.fixedUpdate(1 / 60);
  view.update(physics.getDebugLines(), new THREE.Vector3(1, 2, 3));
  assert.ok(drawn() > 0);
  assert.deepEqual(view.lines.position.toArray(), [1, 2, 3]);
  physics.removeCollider(entity);
  view.update(physics.getDebugLines());
  assert.equal(drawn(), 0);

  view.dispose();
  assert.equal(scene.children.length, 0);
  physics.dispose();
});

test('initial flight collision waits for the finest resident surface leaf', () => {
  const roots = createSphericalQuadtree('detail');
  const position = new THREE.Vector3(0, 0, 10_050);
  const config = {
    chunkResolution: 16,
    targetVertexSpacingMetres: 2,
    maxSubdivisionDepth: 22,
  };
  const ready = (leaves) =>
    isTerrainCollisionDetailReady(leaves, position, 10_000, config);
  assert.equal(ready(roots), false);
  const root = roots.find((node) => node.face === 'positive-z');
  assert.equal(
    ready([{ ...root, level: 10, x: 512, y: 512 }]),
    true,
  );
  assert.equal(ready([]), false);
  assert.equal(
    isTerrainCollisionDetailReady(roots, position, 10_000, {
      ...config,
      maxSubdivisionDepth: 0,
    }),
    true,
    'respects the configured subdivision limit',
  );
});

test('terrain collision waits for the approach and releases with hysteresis', () => {
  const ship = new TransformComponent();
  const flight = { speed: 0, strafeVelocity: new THREE.Vector2() };
  const state = { state: SpaceshipStateComponent.IN_FLIGHT };
  const propulsion = { state: PROPULSION_STATES.CONVENTIONAL };
  const demo = Object.assign(
    Object.create(PlanetaryExplorationEnvironment.prototype),
    {
      engine: {
        world: {
          getComponent: (_, type) =>
            type === SpaceshipFlightComponent
              ? flight
              : type === SpaceshipStateComponent
                ? state
                : type === PropulsionStateComponent
                  ? propulsion
                  : ship,
        },
      },
      travel: { flight: { entity: 1 } },
      terrain: {
        terrainReliefMetres: 2_000,
        config: { surfaceDetailDistanceMetres: 64 },
      },
      dynamics: {
        gravityVelocity: new THREE.Vector3(),
        frameDrift: new THREE.Vector3(),
      },
      colliders: null,
    },
  );
  const radius = 100_000;
  const body = {
    id: 'body',
    descriptor: { radiusMetres: radius },
    heightSampler: () => 500,
  };
  const required = (clearance, delta) => {
    const relative = new THREE.Vector3(0, radius + 500 + clearance, 0);
    const result = demo.isTerrainCollisionRequired(body, relative, delta);
    demo.colliders = result ? {} : null;
    return result;
  };

  assert.equal(required(20_000), false);
  assert.equal(required(1_000), false, 'global relief does not activate early');
  assert.equal(required(64), true);
  assert.equal(required(90), true, 'retained inside the release band');
  assert.equal(required(100), false);
  assert.equal(required(90), false, 'not recreated inside the band');

  flight.speed = 4_000;
  assert.equal(required(20_000), false, 'tangential speed is not descent');
  ship.rotation.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  assert.equal(required(20_000), true, 'fast flight activates earlier');
  ship.rotation.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  assert.equal(required(40_000), false, 'outward speed is not descent');
  propulsion.state = PROPULSION_STATES.CRUISE_ACCELERATION;
  assert.equal(required(20_000), false, 'cruise drive speed is ignored');
  propulsion.state = PROPULSION_STATES.CONVENTIONAL;

  flight.speed = 0;
  required(40_000, 1);
  assert.equal(required(30_000, 1), true, 'measured closing rate counts');
  demo.colliders = null;
  body.id = 'other-body';
  assert.equal(required(1_000, 1), false, 'body changes reset measured descent');
  demo.terrainApproachSample = { bodyId: body.id, altitude: 1_000 };
  assert.equal(required(500, 1), true, 'rising terrain activates preparation');
  demo.colliders = null;
  demo.terrainApproachSample = null;
  body.heightSampler = () => 10_000;
  assert.equal(
    demo.isTerrainCollisionRequired(
      body,
      new THREE.Vector3(0, radius + 10_050, 0),
    ),
    true,
    'high terrain uses its local surface altitude',
  );
  body.heightSampler = () => 500;

  demo.colliders = null;
  demo.terrainApproachSample = null;
  state.state = SpaceshipStateComponent.TAKING_OFF;
  assert.equal(required(20_000), true);
  state.state = SpaceshipStateComponent.IN_FLIGHT;
  demo.colliders = null;
  demo.surface = { onFoot: true };
  assert.equal(required(20_000), true);
});
