import * as THREE from 'three';
import { Engine } from '../src/engine/core/engine.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { VehicleCollisionComponent } from '../src/engine/controllers/flightSystem.js';
import { GameEnvironment } from '../src/game/gameEnvironment.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
} from '../src/game/planets/planetaryTerrain.js';
import { PlanetarySurfaceSpawner } from '../src/game/planets/planetarySurfaceSpawner.js';

window.floraCollisionProbe = (async () => {
  const engine = new Engine({ canvas: document.querySelector('#canvas') });
  engine.start();
  engine.pauseSimulation();
  let game;
  try {
    game = await GameEnvironment.create(
      engine,
      {
        seedForm: document.querySelector('#seed-form'),
        seedInput: document.querySelector('#seed'),
        systemSelect: document.querySelector('#system'),
        bodySelect: document.querySelector('#body'),
        stats: document.querySelector('#stats'),
      },
      { seed: 'alpha', startAtSystemArrival: false },
    );
    const patch = game.startingFloraPatch;
    const body = game.travel.currentPresentation.solarSystem.planets.find(
      (item) => item.id === patch.bodyId,
    );
    const descriptor = createPlanetTerrainDescriptor(body, {
      version: game.travel.universe.generatorVersions.planetaryTerrain,
    });
    const height = createPlanetaryHeightSampler(descriptor);
    const shipDirection = new THREE.Vector3(...patch.landingDirection);
    const playerDirection = new THREE.Vector3(...patch.direction);
    const localPosition = (direction, offset) =>
      direction
        .clone()
        .multiplyScalar(
          descriptor.radiusMetres + height(direction.toArray()) + offset,
        )
        .toArray();
    const localRotation = (direction) =>
      new THREE.Quaternion()
        .setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction)
        .toArray();
    const universeId = game.travel.universe.universeId;
    const saved = game.travel.saveGameState({
      planetaryExploration: {
        version: 1,
        bodyId: body.id,
        shipId: `${universeId}:spaceship`,
        playerId: `${universeId}:player`,
        ship: {
          position: localPosition(shipDirection, 3.55),
          rotation: localRotation(shipDirection),
        },
        player: {
          position: localPosition(playerDirection, 1.5),
          rotation: localRotation(playerDirection),
        },
        onFoot: true,
        pitch: 0,
        crouched: false,
        camera: 'cockpit',
      },
    });
    await game.restoreSurfaceGameState(saved);
    engine.resumeSimulation();
    const treeId = 'positive-x/19/417890/244598';
    const groundId = 'positive-x/19/417888/244597';
    const findPlant = (id) => {
      for (const [regionKey, region] of game.terrain.floraStream?.regions ??
        []) {
        if (!region.group.visible || !region.chunk) continue;
        for (const { mesh, items } of region.chunk.batches) {
          const index = items.findIndex((item) => item.id === id);
          if (index < 0) continue;
          const matrix = new THREE.Matrix4();
          const base = new THREE.Vector3();
          const rotation = new THREE.Quaternion();
          const scale = new THREE.Vector3();
          mesh.getMatrixAt(index, matrix);
          matrix.decompose(base, rotation, scale);
          return {
            form: items[index].form,
            key: `${regionKey}/${id}`,
            region,
            mesh,
            base: base.add(region.group.position),
            rotation,
          };
        }
      }
      return null;
    };
    const findMultipartFlora = () => {
      for (const region of game.terrain.floraStream?.regions.values() ?? []) {
        if (!region.group.visible || !region.chunk) continue;
        const batch = region.chunk.batches.find(({ items }) =>
          items.some((item) => item.form === 'catalogue:flora-sprig@1'),
        );
        if (batch?.mesh.visible) return batch.mesh;
      }
      return null;
    };
    const findMultipartRock = () =>
      [...(game.terrain.rockStream?.regions.values() ?? [])].find(
        (mesh) => mesh.visible && mesh.geometry.hasAttribute('color'),
      );
    const deadline = performance.now() + 45000;
    while (performance.now() < deadline) {
      const tree = findPlant(treeId);
      if (
        tree &&
        findPlant(groundId) &&
        findMultipartFlora() &&
        findMultipartRock() &&
        game.floraColliders?.active.has(tree.key)
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    engine.pauseSimulation();
    const player = engine.world.getComponent(
      game.travel.flight.player,
      TransformComponent,
    );
    const planet = engine.world.getComponent(
      game.planetEntity,
      TransformComponent,
    );
    const tree = findPlant(treeId);
    const ground = findPlant(groundId);
    const treeEntry = tree && game.floraColliders?.active.get(tree.key);
    if (!treeEntry || !ground)
      throw new Error('Seeded flora did not stream with collision');
    const multipartFlora = findMultipartFlora();
    const multipartRock = findMultipartRock();
    if (!multipartFlora || !multipartRock)
      throw new Error('Multipart catalogue flora and rocks did not stream');
    const treeVisible =
      tree.region.group.visible &&
      tree.mesh.visible &&
      tree.region.group.parent === game.terrain.terrainGroup &&
      game.terrain.terrainGroup.visible &&
      game.terrain.group.visible;
    const spawner = new PlanetarySurfaceSpawner({
      world: engine.world,
      physics: game.physics,
      planetEntity: game.planetEntity,
      descriptor: game.terrain.descriptor,
      colliders: game.colliders,
      characterConfig: game.surface.character.config,
      prepare: async () => true,
    });
    const step = () => {
      engine.input.beginStep();
      engine.world.fixedUpdate(1 / 60, engine.input);
      engine.input.endStep();
    };
    const toLocal = (position) =>
      position
        .clone()
        .sub(planet.position)
        .applyQuaternion(planet.rotation.clone().invert());
    const walkThrough = async (target, checkCollision = false) => {
      const up = target.base.clone().normalize();
      const tangent = new THREE.Vector3(1, 0, 0)
        .applyQuaternion(target.rotation)
        .projectOnPlane(up)
        .normalize();
      const startDirection = target.base
        .clone()
        .addScaledVector(tangent, 3)
        .normalize();
      const spawn = await spawner.findSpawn({
        planetId: body.id,
        direction: startDirection,
      });
      const forward = tangent.clone().negate().applyQuaternion(planet.rotation);
      const worldUp = startDirection.clone().applyQuaternion(planet.rotation);
      const right = forward.clone().cross(worldUp).normalize();
      const facing = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(right, worldUp, forward.clone().negate()),
      );
      game.travel.flight.frames.teleport(game.travel.flight.player, {
        position: spawn.position,
        rotation: facing,
      });
      game.surface.character.lastFrame = undefined;
      game.surface.character.velocity.set(0, 0, 0);
      const start = toLocal(player.position);
      let hitTarget = false;
      let reprojected = false;
      window.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }),
      );
      for (let i = 0; i < 100; i++) {
        step();
        const controller = game.physics.controllers.get(
          game.travel.flight.player,
        );
        for (let j = 0; j < (controller?.numComputedCollisions() ?? 0); j++) {
          const handle = controller.computedCollision(j).collider?.handle;
          const owner = game.physics.colliderOwners.get(handle);
          if (
            checkCollision &&
            [...game.floraColliders.active.values()].some(
              (entry) =>
                entry.plantKey === target.key && entry.entity === owner,
            )
          )
            hitTarget = true;
        }
        if (hitTarget && !reprojected) {
          const cover = new Map(
            [...target.region.sources].map(([key, source]) => [
              key,
              source.value,
            ]),
          );
          const maxLevel = Math.max(
            ...[...cover.keys()].map((key) => Number(key.split('/')[1])),
          );
          if (
            !game.terrain.floraStream.projectRegion(
              target.region,
              cover,
              maxLevel,
            )
          )
            throw new Error('Unable to reproject the contacted flora region');
          reprojected = true;
        }
        if (i % 5 === 4) await new Promise(requestAnimationFrame);
      }
      window.dispatchEvent(
        new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }),
      );
      return {
        distance: toLocal(player.position).sub(start).dot(tangent.negate()),
        hitTarget,
        reprojected,
      };
    };
    const collider = game.physics.colliders.get(treeEntry.entity);
    const treeGroups = collider.collisionGroups();
    const characterGroups = game.physics.colliders
      .get(game.travel.flight.player)
      .collisionGroups();
    const expectedCentre = new THREE.Vector3(0, treeEntry.halfExtents.y, 0)
      .applyQuaternion(tree.rotation)
      .add(tree.base)
      .applyQuaternion(planet.rotation)
      .add(planet.position);
    const actualCentre = new THREE.Vector3().copy(collider.translation());
    const positionError = actualCentre.distanceTo(expectedCentre);
    const blocked = await walkThrough(tree, true);
    game.debugMenu.root
      .querySelector('[data-action="find-flora-collider"]')
      .click();
    const trunkHint = game.debugMenu.floraColliderStatus.textContent;
    const groundHasCollider = [...game.floraColliders.active.values()].some(
      (entry) => entry.plantKey === ground.key,
    );
    const passable = await walkThrough(ground);
    const activeBeforeUnload = game.floraColliders.active.size;
    const treeEntities = [...game.floraColliders.active.values()]
      .filter((entry) => entry.plantKey === tree.key)
      .map((entry) => entry.entity);
    tree.region.group.visible = false;
    step();
    const unloaded =
      ![...game.floraColliders.active.values()].some(
        (entry) => entry.plantKey === tree.key,
      ) && treeEntities.every((entity) => !game.physics.colliders.has(entity));
    tree.region.group.visible = true;
    game.floraColliders.elapsed = -100;
    const withoutTrunk = await walkThrough(tree);

    // The test teleports between probes; avoid triggering rebases during boarding setup.
    game.travel.floatingOrigin.automatic = false;
    game.floraColliders.elapsed = 0.2;
    game.floraColliders.scan = null;
    for (let i = 0; i < 30; i++) step();
    const shipEntity = game.travel.flight.entity;
    const ship = engine.world.getComponent(shipEntity, TransformComponent);
    const shipBounds = engine.world.getComponent(
      shipEntity,
      VehicleCollisionComponent,
    );
    const side = new THREE.Vector3(1, 0, 0)
      .applyQuaternion(ship.rotation)
      .multiplyScalar(shipBounds.halfExtents.x + 4);
    const exitDirection = toLocal(ship.position.clone().add(side)).normalize();
    const exit = await spawner.findSpawn({
      planetId: body.id,
      direction: exitDirection,
    });
    game.travel.flight.frames.teleport(game.travel.flight.player, {
      position: exit.position,
      rotation: exit.rotation,
    });
    game.surface.character.lastFrame = undefined;
    game.surface.character.velocity.set(0, 0, 0);
    step();
    engine.renderSystem.update(0, null, 1);
    engine.camera.position
      .copy(player.position)
      .addScaledVector(
        toLocal(player.position).normalize().applyQuaternion(planet.rotation),
        0.5,
      );
    engine.camera.lookAt(ship.position);
    engine.camera.updateMatrixWorld(true);
    game.surface.interactions.update();
    const boardingTarget =
      game.surface.interactions.currentTarget === shipEntity;
    const activeBeforeBoarding = game.floraColliders.active.size;
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }),
    );
    step();
    window.dispatchEvent(
      new KeyboardEvent('keyup', { code: 'KeyE', bubbles: true }),
    );
    const boarded = !game.surface.onFoot;
    step();
    const clearedOnBoarding = game.floraColliders === null;
    return {
      body: body.name,
      treeForm: tree.form,
      groundForm: ground.form,
      treeVisible,
      treeGroups,
      characterGroups,
      positionError,
      blocked,
      passable,
      groundHasCollider,
      trunkHint,
      activeBeforeUnload,
      unloaded,
      withoutTrunk,
      boardingTarget,
      activeBeforeBoarding,
      boarded,
      clearedOnBoarding,
      multipartFloraParts:
        multipartFlora.geometry.userData.floraCollisionParts.length,
      multipartRockVertices:
        multipartRock.geometry.getAttribute('position').count,
      multipartRockVertexColors: multipartRock.material.vertexColors,
    };
  } finally {
    game?.dispose();
    engine.dispose();
  }
})();
