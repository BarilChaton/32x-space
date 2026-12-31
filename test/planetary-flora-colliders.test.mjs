import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { PhysicsSystem } from '../src/engine/physics/physicsSystem.js';
import { CharacterComponent } from '../src/engine/controllers/characterSystem.js';
import { PlanetaryFloraRenderer } from '../src/game/planets/planetaryFloraRenderer.js';
import { PlanetaryFloraColliders } from '../src/game/planets/planetaryFloraColliders.js';
import { loadAssetCatalogue } from '../src/game/assets/assetCatalogue.js';
import { PlanetaryExplorationEnvironment } from '../src/game/planets/planetaryExplorationEnvironment.js';
import { VehicleCollisionComponent } from '../src/engine/controllers/flightSystem.js';
import {
  EXPANDED_FLORA_FORMS,
  LEGACY_ALIEN_FORMS,
} from '../src/game/planets/planetaryFloraForms.js';
import { validateDocument } from '../src/game/editor/design.js';

const plant = (id, x, options = {}) => ({
  id,
  form: 'tree',
  direction: [0, 1, 0],
  yaw: Math.PI / 4,
  width: 0.8,
  size: 2,
  tint: 1,
  x,
  ...options,
});

async function fixture(
  plants,
  patch = null,
  catalogue = loadAssetCatalogue('1'),
) {
  const world = new World();
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const physics = world.addSystem(await PhysicsSystem.create());
  const planetEntity = world.createEntity('planet');
  const planet = world.addComponent(
    planetEntity,
    new TransformComponent({ position: new THREE.Vector3(0, -1000, 0) }),
  );
  const playerEntity = world.createEntity('player');
  const player = world.addComponent(
    playerEntity,
    new TransformComponent({ position: new THREE.Vector3(20, 0.9, 0) }),
  );
  const shipEntity = world.createEntity('ship');
  const ship = world.addComponent(
    shipEntity,
    new TransformComponent({ position: new THREE.Vector3(1000, 0, 0) }),
  );
  world.addComponent(shipEntity, new VehicleCollisionComponent());
  world.initialize();
  const renderer = new PlanetaryFloraRenderer(catalogue);
  const group = new THREE.Group();
  group.position.set(0, 1000, 0);
  const project = (item, point) => {
    point.set(item.x, 0, item.z ?? 0);
    return true;
  };
  const chunk = renderer.createProjectedChunk(group, plants, project);
  const region = { group, chunk, anchor: group.position.clone() };
  const stream = {
    radius: 1000,
    level: 4,
    regions: new Map([['region', region]]),
  };
  const manager = new PlanetaryFloraColliders({
    world,
    physics,
    planetEntity,
    stream,
    patch,
  });
  const update = (delta = 0.2) => manager.update(delta, player, ship, 0.92, 12);
  const close = () => {
    manager.dispose();
    renderer.disposeChunk(chunk);
    renderer.dispose();
    world.dispose();
  };
  return {
    world,
    frames,
    physics,
    planet,
    planetEntity,
    player,
    playerEntity,
    ship,
    shipEntity,
    renderer,
    group,
    chunk,
    region,
    stream,
    manager,
    project,
    update,
    close,
  };
}

test('projected normal and giant trunks block characters with their rendered scale and orientation', async () => {
  const f = await fixture([
    plant('normal', 0),
    plant('giant', 35, { giant: true }),
  ]);
  try {
    f.update();
    assert.equal(f.manager.active.size, 4);
    const normal = f.manager.active.get('region/normal');
    const giant = f.manager.active.get('region/giant');
    const matrix = new THREE.Matrix4();
    const base = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    normal.mesh.getMatrixAt(0, matrix);
    matrix.decompose(base, rotation, scale);
    assert.ok(normal.rotation.angleTo(rotation) < 1e-6);
    assert.ok(Math.abs(normal.halfExtents.y - scale.y * 0.9) < 1e-6);
    assert.ok(giant.halfExtents.y > normal.halfExtents.y);
    assert.ok(
      normal.position.distanceTo(
        new THREE.Vector3(0, normal.halfExtents.y, 0)
          .applyQuaternion(rotation)
          .add(base)
          .add(f.group.position),
      ) < 1e-6,
    );

    const config = new CharacterComponent().config;
    f.physics.createCharacter(f.playerEntity, {
      ...config,
      halfHeight: config.standingHalfHeight,
    });

    f.physics.setPose(f.playerEntity, f.player.position, f.player.rotation);
    f.world.fixedUpdate(1 / 60);
    const result = f.physics.moveCharacter(
      f.playerEntity,
      new THREE.Vector3(-25, 0, 0),
      new THREE.Vector3(0, 1, 0),
    );
    assert.ok(result.collisions > 0);
    assert.ok(result.movement.x > -21);
    f.player.position.set(60, 0.9, 0);
    f.physics.setPose(f.playerEntity, f.player.position, f.player.rotation);
    f.world.fixedUpdate(1 / 60);
    const giantResult = f.physics.moveCharacter(
      f.playerEntity,
      new THREE.Vector3(-30, 0, 0),
      new THREE.Vector3(0, 1, 0),
    );
    assert.ok(giantResult.collisions > 0);
    assert.ok(giantResult.movement.x > -30);
  } finally {
    f.close();
  }
});

test('exploration only owns colliders while on foot on the active planet', async () => {
  const f = await fixture([plant('tree', 0)]);
  const environment = Object.assign(
    Object.create(PlanetaryExplorationEnvironment.prototype),
    {
      engine: { world: f.world },
      physics: f.physics,
      planetEntity: f.planetEntity,
      planetFrameBodyId: 'body',
      activeSystemId: 'system',
      startingFloraPatch: null,
      terrain: { floraStream: f.stream, selectedBody: { id: 'body' } },
      surface: {
        onFoot: true,
        stationOnFoot: false,
        character: new CharacterComponent(),
      },
      travel: { flight: { player: f.playerEntity, entity: f.shipEntity } },
    },
  );
  try {
    environment.updateFloraColliders(0.2);
    assert.ok(environment.floraColliders.active.size > 0);
    environment.surface.onFoot = false;
    environment.updateFloraColliders(0);
    assert.equal(environment.floraColliders, null);
    assert.equal(f.physics.colliders.size, 0);
    environment.surface.onFoot = true;
    environment.updateFloraColliders(0.2);
    assert.ok(environment.floraColliders.active.size > 0);
    environment.terrain.selectedBody.id = 'other';
    environment.updateFloraColliders(0);
    assert.equal(environment.floraColliders, null);
    assert.equal(f.physics.colliders.size, 0);
    environment.terrain.selectedBody.id = 'body';
    environment.updateFloraColliders(0.2);
    environment.releasePlanetFrame();
    assert.equal(environment.floraColliders, null);
    assert.equal(f.physics.colliders.size, 0);
  } finally {
    environment.clearFloraColliders();
    f.close();
  }
});

test('trunks follow planet motion and floating-origin rebases', async () => {
  const f = await fixture([plant('tree', 0)]);
  const floating = new FloatingOriginSystem(f.world, {
    automatic: false,
    frames: f.frames,
    physics: f.physics,
  });
  try {
    f.update();
    f.world.fixedUpdate(1 / 60);
    const collider = f.manager.active.get('region/tree');
    const probe = () => {
      const transform = f.world.getComponent(
        collider.entity,
        TransformComponent,
      );
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(transform.rotation);
      const origin = transform.position.clone().addScaledVector(up, 10);
      return f.physics.physics.castRay(
        new RAPIER.Ray(origin, up.negate()),
        20,
        true,
      );
    };
    const before = probe();
    assert.ok(before);
    f.planet.position.add(new THREE.Vector3(40, 10, -5));
    f.planet.rotation.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.8);
    f.world.fixedUpdate(1 / 60);
    assert.ok(Math.abs(probe().timeOfImpact - before.timeOfImpact) < 1e-3);
    floating.rebase(new THREE.Vector3(30, -20, 5));
    f.world.fixedUpdate(1 / 60);
    assert.ok(Math.abs(probe().timeOfImpact - before.timeOfImpact) < 1e-3);
  } finally {
    floating.dispose();
    f.close();
  }
});

test('overlapping actors and the verified patch remain clear', async () => {
  const f = await fixture([
    plant('player', 20),
    plant('ship', 50),
    plant('ground', 25, { form: 'ground', size: 0.4 }),
    plant('catalogue', 26, { form: 'catalogue:flora-stemleaf@1', size: 0.4 }),
  ]);
  try {
    f.ship.position.set(50, 0, 0);
    f.update();
    assert.ok(!f.manager.active.has('region/player'));
    assert.ok(!f.manager.active.has('region/ship'));
    assert.ok(!f.manager.active.has('region/ground'));
    assert.ok(!f.manager.active.has('region/catalogue'));
    f.world.fixedUpdate(1 / 60);
    const intersects = (position, radius) => {
      let found = false;
      f.physics.physics.intersectionsWithShape(
        position,
        new THREE.Quaternion(),
        new RAPIER.Ball(radius),
        () => {
          found = true;
          return false;
        },
      );
      return found;
    };
    assert.equal(intersects(f.player.position, 0.92), false);
    assert.equal(intersects(f.ship.position, 12), false);
    f.player.position.x = 40;
    f.update();
    assert.ok(f.manager.active.has('region/player'));
    assert.ok(!f.manager.active.has('region/ship'));
    f.ship.position.x = 1000;
    f.player.position.x = 30;
    f.update();
    assert.ok(f.manager.active.has('region/ship'));
    f.manager.dispose();
    f.manager.patch = { direction: [0, 1, 0], landingDirection: [0.03, 1, 0] };
    f.update();
    assert.ok(!f.manager.active.has('region/player'));
    assert.ok(f.manager.active.has('region/ship'));
  } finally {
    f.close();
  }
});

test('eligibility changes at the two-metre generated geometry threshold', async () => {
  const f = await fixture([
    plant('under', 0, { size: 0.54 }),
    plant('over', 8, { size: 0.55 }),
  ]);
  try {
    f.update();
    const height = f.renderer.geometries.tree.boundingBox.getSize(
      new THREE.Vector3(),
    ).y;
    assert.ok(height * 0.54 < 2 && height * 0.55 >= 2);
    assert.ok(!f.manager.active.has('region/under'));
    assert.ok(f.manager.active.has('region/over'));
  } finally {
    f.close();
  }
});

test('invalid collision metadata fails explicitly', async () => {
  const f = await fixture([plant('tree', 0)]);
  try {
    f.renderer.geometries.tree.userData.floraCollisionParts[0].halfExtents.x =
      NaN;
    assert.throws(() => f.update(), /invalid part/);
    assert.equal(f.manager.active.size, 0);
  } finally {
    f.close();
  }
});

test('size rather than form determines eligibility for built-in and catalogue flora', async () => {
  const f = await fixture([
    plant('fork', -10, { form: 'fork' }),
    plant('berry', -5, { form: 'berry-stalk' }),
    plant('double', 0, { form: 'double-bulb' }),
    plant('ground', 5, { form: 'ground', size: 0.4 }),
    plant('shrub', 10, { form: 'shrub' }),
    plant('fan', 12, { form: 'fan' }),
    plant('catalogue', 16, { form: 'catalogue:flora-stemleaf@1', size: 2 }),
  ]);
  try {
    f.update();
    for (let i = 0; i < 4; i++) f.update();
    const plants = new Set(
      [...f.manager.active.values()].map((entry) => entry.plantKey),
    );
    for (const id of ['berry', 'double', 'fork', 'shrub', 'fan', 'catalogue'])
      assert.ok(plants.has(`region/${id}`), id);
    assert.ok(!plants.has('region/ground'));
  } finally {
    f.close();
  }
});

test('every built-in and enabled catalogue form can produce bounded structural colliders', async () => {
  const catalogue = loadAssetCatalogue('1').filter(
    (asset) => asset.category === 'flora' && asset.procedural,
  );
  const forms = [
    'ground',
    'shrub',
    'tree',
    ...LEGACY_ALIEN_FORMS,
    ...EXPANDED_FLORA_FORMS,
    ...catalogue.map((asset) => `catalogue:${asset.id}@${asset.version}`),
  ];
  for (let first = 0; first < forms.length; first += 5) {
    const subset = forms.slice(first, first + 5);
    const f = await fixture(
      subset.map((form, index) =>
        plant(`form-${index}`, -20 + index * 8, { form, size: 4, yaw: 0 }),
      ),
    );
    try {
      f.player.position.x = 35;
      for (let i = 0; i < 5; i++) f.update();
      const entries = [...f.manager.active.values()];
      for (let index = 0; index < subset.length; index++) {
        const parts = entries.filter(
          (entry) => entry.plantKey === `region/form-${index}`,
        );
        assert.ok(parts.length > 0 && parts.length <= 4, subset[index]);
      }
    } finally {
      f.close();
    }
  }
});

test('world-space size keeps small plants passable and scales medium, large and giant plants', async () => {
  const f = await fixture([
    plant('small', 0, { size: 0.4 }),
    plant('medium', 10, { size: 0.6 }),
    plant('large', 25, { size: 3 }),
    plant('giant', 40, { giant: true, size: 1 }),
  ]);
  try {
    f.player.position.x = 55;
    for (let i = 0; i < 4; i++) f.update();
    assert.ok(!f.manager.active.has('region/small'));
    const medium = f.manager.active.get('region/medium');
    const large = f.manager.active.get('region/large');
    const giant = f.manager.active.get('region/giant');
    assert.ok(medium && large && giant);
    assert.ok(large.halfExtents.y > medium.halfExtents.y * 4.9);
    assert.ok(giant.halfExtents.y > large.halfExtents.y);
    const dimensions = (entry) => {
      const matrix = new THREE.Matrix4();
      entry.mesh.getMatrixAt(entry.index, matrix);
      const scale = new THREE.Vector3();
      matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
      return entry.mesh.geometry.boundingBox
        .getSize(new THREE.Vector3())
        .multiply(scale);
    };
    assert.ok(dimensions(medium).y >= 2 && dimensions(medium).y < 8);
    assert.ok(dimensions(large).y >= 8 && dimensions(large).y < 18);
    assert.ok(dimensions(giant).y >= 17.99);
  } finally {
    f.close();
  }
});

test('a scaled enabled catalogue plant blocks the character at its visible stem', async () => {
  const f = await fixture([
    plant('catalogue', 0, {
      form: 'catalogue:flora-stemleaf@1',
      size: 2,
      width: 1,
      yaw: 0,
    }),
  ]);
  try {
    f.update();
    assert.ok(f.manager.active.has('region/catalogue'));
    const config = new CharacterComponent().config;
    f.physics.createCharacter(f.playerEntity, {
      ...config,
      halfHeight: config.standingHalfHeight,
    });
    f.physics.setPose(f.playerEntity, f.player.position, f.player.rotation);
    f.world.fixedUpdate(1 / 60);
    const result = f.physics.moveCharacter(
      f.playerEntity,
      new THREE.Vector3(-25, 0, 0),
      new THREE.Vector3(0, 1, 0),
    );
    assert.ok(result.collisions > 0 && result.movement.x > -21);
  } finally {
    f.close();
  }
});

test('multipart catalogue flora keeps small plants passable and creates a shape for every larger part', async () => {
  const asset = loadAssetCatalogue('3').find(
    (item) => item.id === 'flora-sprig',
  );
  for (let i = 0; i < 3; i++) {
    const leaf = structuredClone(asset.document.parts[2]);
    leaf.id = `extra-leaf-${i}`;
    leaf.position = [-0.5 + i * 0.5, 1 + i * 0.2, 0.25];
    asset.document.parts.push(leaf);
  }
  validateDocument(asset.document);
  const f = await fixture(
    [
      plant('small', -10, {
        form: 'catalogue:flora-sprig@1',
        size: 0.4,
        width: 1,
      }),
      plant('large', 0, {
        form: 'catalogue:flora-sprig@1',
        size: 2,
        width: 1.2,
      }),
    ],
    null,
    [asset],
  );
  try {
    for (let i = 0; i < 4; i++) f.update();
    const large = [...f.manager.active.values()].filter(
      (entry) => entry.plantKey === 'region/large',
    );
    assert.equal(large.length, 6);
    assert.equal(new Set(large.map((entry) => entry.partIndex)).size, 6);
    assert.equal(
      [...f.manager.active.values()].some(
        (entry) => entry.plantKey === 'region/small',
      ),
      false,
    );
    assert.equal(f.physics.colliders.size, 6);
    f.group.visible = false;
    f.update();
    assert.equal(f.physics.colliders.size, 0);
  } finally {
    f.close();
  }
});

test('editor catalogue parts retain their pose under nonuniform generated scale', async () => {
  const asset = loadAssetCatalogue('1').find(
    (item) => item.id === 'flora-stemleaf',
  );
  asset.id = 'rotated-flora';
  asset.document.id = asset.id;
  asset.document.parts[0].rotation = [0, 0, 20];
  validateDocument(asset.document);
  const f = await fixture(
    [
      plant('editor', 0, {
        form: 'catalogue:rotated-flora@1',
        size: 2,
        width: 1.25,
        yaw: 0.7,
      }),
    ],
    null,
    [asset],
  );
  try {
    f.update();
    const shape = f.manager.active.get('region/editor');
    assert.ok(shape);
    const source = shape.mesh.geometry.userData.floraCollisionParts[0];
    const matrix = new THREE.Matrix4();
    shape.mesh.getMatrixAt(shape.index, matrix);
    for (const x of [-1, 1])
      for (const y of [-1, 1])
        for (const z of [-1, 1]) {
          const point = new THREE.Vector3(x, y, z)
            .multiply(source.halfExtents)
            .applyQuaternion(source.rotation)
            .add(source.centre)
            .applyMatrix4(matrix)
            .add(f.group.position)
            .sub(shape.position)
            .applyQuaternion(shape.rotation.clone().invert());
          assert.ok(Math.abs(point.x) <= shape.halfExtents.x + 1e-5);
          assert.ok(Math.abs(point.y) <= shape.halfExtents.y + 1e-5);
          assert.ok(Math.abs(point.z) <= shape.halfExtents.z + 1e-5);
        }
  } finally {
    f.close();
  }
});

test('an arch blocks its visible leg without closing its opening', async () => {
  const f = await fixture([
    plant('arch', 0, { form: 'arch', size: 4, width: 1, yaw: 0 }),
  ]);
  try {
    f.player.position.x = 20;
    f.update();
    const config = new CharacterComponent().config;
    f.physics.createCharacter(f.playerEntity, {
      ...config,
      halfHeight: config.standingHalfHeight,
    });
    const walk = (x) => {
      f.player.position.set(x, 0.9, -6);
      f.physics.setPose(f.playerEntity, f.player.position, f.player.rotation);
      f.world.fixedUpdate(1 / 60);
      return f.physics.moveCharacter(
        f.playerEntity,
        new THREE.Vector3(0, 0, 12),
        new THREE.Vector3(0, 1, 0),
      );
    };
    const leg = walk(-2.8);
    assert.ok(leg.collisions > 0 && leg.movement.z < 12);
    const opening = walk(1.2);
    assert.equal(opening.collisions, 0);
    assert.ok(opening.movement.z > 11.9);
  } finally {
    f.close();
  }
});

test('starting patch protects the landing site and direct walking route, not the entire patch', async () => {
  const f = await fixture(
    [
      plant('landing', 30),
      plant('route', 15),
      plant('side', 15, { z: 10 }),
      plant('outside', 80),
    ],
    {
      direction: [0, 1, 0],
      landingDirection: [0.03, Math.sqrt(1 - 0.03 ** 2), 0],
    },
  );
  try {
    f.player.position.x = 50;
    f.update();
    assert.ok(!f.manager.active.has('region/landing'));
    assert.ok(!f.manager.active.has('region/route'));
    assert.ok(f.manager.active.has('region/side'));
    assert.ok(f.manager.active.has('region/outside'));
  } finally {
    f.close();
  }
});

test('streaming bounds additions and counts, and removes hidden or unloaded flora', async () => {
  const plants = Array.from({ length: 140 }, (_, i) =>
    plant(`tree-${i}`, 5 + i * 0.2),
  );
  const f = await fixture(plants);
  try {
    f.player.position.x = 0;
    f.update();
    assert.equal(f.manager.active.size, 8);
    for (let i = 0; i < 20; i++) f.update();
    assert.equal(f.manager.active.size, 96);
    f.renderer.updateProjectedChunk(f.chunk, f.project);
    f.update(0);
    assert.equal(f.manager.active.size, 96);
    f.group.visible = false;
    f.update(0);
    assert.equal(f.manager.active.size, 0);
    f.group.visible = true;
    f.update();
    assert.equal(f.manager.active.size, 8);
    f.player.position.x = 1000;
    f.update();
    assert.equal(f.manager.active.size, 0);
    f.player.position.x = 0;
    f.update();
    assert.equal(f.manager.active.size, 8);
    f.stream.regions.clear();
    f.update(0);
    assert.equal(f.manager.active.size, 0);
    assert.equal(f.physics.colliders.size, 0);
  } finally {
    f.close();
  }
});

test('dense scanning progresses in bounded batches and eventually selects nearby plants', async () => {
  const f = await fixture(
    Array.from({ length: 1200 }, (_, i) => plant(`tree-${i}`, 50 - i * 0.038)),
  );
  try {
    f.player.position.x = 0;
    f.update();
    assert.ok(f.manager.scan);
    assert.equal(f.manager.scan.itemIndex, 512);
    assert.ok(f.manager.active.size <= 8);
    for (let i = 0; i < 25; i++) f.update();
    assert.ok(f.manager.active.size <= 96);
    assert.ok(
      [...f.manager.active.values()].some(
        (entry) => Number(entry.plantKey.split('tree-')[1]) > 1000,
      ),
    );
  } finally {
    f.close();
  }
});

test('reprojection retains touching trunks and updates their poses once safe', async () => {
  const tree = plant('tree', 0);
  const f = await fixture([tree]);
  try {
    f.update();
    const active = f.manager.active.get('region/tree');
    const original = active.position.clone();
    const version = active.version;
    f.player.position.set(0, 0.9, 0);
    tree.x = 0.5;
    f.renderer.updateProjectedChunk(f.chunk, f.project);
    f.update(0);
    assert.equal(f.manager.active.get('region/tree'), active);
    assert.equal(active.version, version);
    assert.ok(active.position.distanceTo(original) < 1e-6);
    f.update();
    assert.equal(f.manager.active.get('region/tree'), active);
    f.player.position.x = 20;
    f.update(0);
    assert.equal(f.manager.active.get('region/tree'), active);
    assert.notEqual(active.version, version);
    assert.ok(Math.abs(active.position.x - original.x - 0.5) < 1e-6);
    const transform = f.world.getComponent(active.entity, TransformComponent);
    assert.ok(Math.abs(transform.position.x - 0.5) < 1e-6);
    assert.ok(
      Math.abs(f.physics.colliders.get(active.entity).translation().x - 0.5) <
        1e-6,
    );
  } finally {
    f.close();
  }
});
