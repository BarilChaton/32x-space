import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { PlayerControllerComponent } from '../src/engine/controllers/controllerOwnership.js';
import {
  Cockpit,
  cockpitPalette,
  cockpitReadouts,
} from '../src/game/ships/cockpit.js';
import { generateShipDesign } from '../src/game/ships/shipGenerator.js';
import { RetroRenderer } from '../src/engine/rendering/retroRenderer.js';
import { GameEnvironment } from '../src/game/gameEnvironment.js';

function canvas() {
  const calls = [];
  return {
    calls,
    getContext: () => ({
      fillRect: () => {},
      fillText: (...args) => calls.push(args),
    }),
  };
}

test('cockpit palette depends on family, not ship seed or saved design colors', () => {
  const first = generateShipDesign('universe one', { family: 'delta' });
  const second = generateShipDesign('universe two', { family: 'delta' });
  const restored = JSON.parse(JSON.stringify(first));
  assert.deepEqual(cockpitPalette(first.family), cockpitPalette(second.family));
  assert.deepEqual(
    cockpitPalette(first.family),
    cockpitPalette(restored.family),
  );
  assert.ok(
    new Set(
      [
        'delta',
        'hauler',
        'interceptor',
        'twin-hull',
        'swept-fighter',
        'articulated-striker',
      ].map((family) => cockpitPalette(family).body),
    ).size > 1,
  );
});

test('cockpit follows the camera only while its ship is piloted in cockpit mode, and updates screens on changes', () => {
  const world = new World();
  const player = world.createEntity('player');
  const ship = world.createEntity('ship');
  const controller = world.addComponent(
    player,
    new PlayerControllerComponent('character'),
  );
  const camera = new THREE.PerspectiveCamera();
  const flight = {
    player,
    entity: ship,
    camera: { mode: 'cockpit' },
    shipDesign: { family: 'delta' },
  };
  const renderer = {};
  const canvases = [];
  const visibility = [];
  const classes = () => {
    const values = new Set();
    return {
      contains: (name) => values.has(name),
      toggle: (name, enabled) =>
        enabled ? values.add(name) : values.delete(name),
    };
  };
  const hud = { classList: classes(), parentElement: { classList: classes() } };
  const game = { travel: { hud: { root: hud } } };
  let status = {
    velocity: 312,
    throttle: 0.5,
    localDestination: { name: 'station' },
    distanceMetres: 4800,
  };
  let altitude = 126400;
  const cockpit = world.addSystem(
    new Cockpit({
      renderer,
      camera,
      world,
      flight,
      getStatus: () => status,
      getAltitude: () => altitude,
      setVisible: (visible) => {
        visibility.push(visible);
        GameEnvironment.prototype.setCockpitHudVisible.call(game, visible);
      },
      createCanvas: () => {
        const result = canvas();
        canvases.push(result);
        return result;
      },
    }),
  );
  cockpit.update();
  assert.equal(cockpit.root.visible, false);
  controller.seat = ship;
  controller.target = ship;
  camera.position.set(123, 456, 789);
  camera.quaternion.setFromEuler(new THREE.Euler(0.1, 0.4, 0));
  cockpit.update();
  assert.equal(cockpit.root.visible, true);
  assert.equal(hud.classList.contains('navigation-hud--cockpit'), true);
  assert.equal(hud.parentElement.classList.contains('is-cockpit-view'), true);
  assert.deepEqual(cockpit.root.position.toArray(), camera.position.toArray());
  assert.deepEqual(
    cockpit.root.quaternion.toArray(),
    camera.quaternion.toArray(),
  );
  assert.ok(canvases[0].calls.some(([text]) => text === '312 M/S'));
  assert.ok(canvases[0].calls.some(([text]) => text === '126.4 KM'));
  assert.ok(canvases[1].calls.some(([text]) => text === 'STATION'));
  assert.ok(canvases[1].calls.some(([text]) => text === '4.8 KM'));
  const count = canvases[0].calls.length;
  cockpit.update();
  assert.equal(canvases[0].calls.length, count);
  status = { velocity: 42, throttle: 0.7 };
  altitude = null;
  cockpit.update();
  assert.ok(canvases[0].calls.slice(count).some(([text]) => text === '42 M/S'));
  assert.ok(canvases[1].calls.some(([text]) => text === '--'));
  flight.camera.mode = 'chase';
  cockpit.update();
  assert.equal(cockpit.root.visible, false);
  assert.equal(hud.classList.contains('navigation-hud--cockpit'), false);
  assert.equal(hud.parentElement.classList.contains('is-cockpit-view'), false);
  flight.camera.mode = 'cockpit';
  controller.seat = null;
  controller.target = player;
  cockpit.update();
  assert.equal(cockpit.root.visible, false);
  controller.seat = ship;
  controller.target = player;
  cockpit.update();
  assert.equal(cockpit.root.visible, false);
  controller.target = ship;
  cockpit.update();
  assert.equal(cockpit.root.visible, true);
  world.removeSystem(cockpit);
  assert.deepEqual(visibility, [true, false, true, false]);
  assert.equal(hud.parentElement.classList.contains('is-cockpit-view'), false);
  assert.equal(renderer.cockpitScene, null);
  world.dispose();
});

test('cockpit windows remain open and the surrounding shell stays opaque across camera projections', () => {
  const world = new World();
  const player = world.createEntity('player');
  const ship = world.createEntity('ship');
  const controller = world.addComponent(
    player,
    new PlayerControllerComponent('character'),
  );
  controller.seat = controller.target = ship;
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
  const cockpit = new Cockpit({
    renderer: {},
    camera,
    world,
    flight: {
      player,
      entity: ship,
      camera: { mode: 'cockpit' },
      shipDesign: { family: 'delta' },
    },
    getStatus: () => null,
    getAltitude: () => null,
    createCanvas: canvas,
  });
  const ray = new THREE.Raycaster();
  const ratio = 2.3 / 2.05;
  const windows = [
    [
      [-1.78, 1.43],
      [1.78, 1.43],
      [2.49, -0.88],
      [-2.49, -0.88],
    ],
    [
      [-1.93, 1.56],
      [1.93, 1.56],
      [2.6, 2.7],
      [-2.6, 2.7],
    ],
    [
      [-4.4, 2.7],
      [-3.4, 2.7],
      [-2.02, 1.53],
      [-2.74, -0.9],
      [-4.4, -1.0],
    ],
    [
      [4.4, 2.7],
      [3.4, 2.7],
      [2.02, 1.53],
      [2.74, -0.9],
      [4.4, -1.0],
    ],
  ];
  const inside = (position) => {
    const x = position.x / ratio;
    const y = position.y / ratio;
    let result = false;
    for (const polygon of windows) {
      let contains = false;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [ax, ay] = polygon[j];
        const [bx, by] = polygon[i];
        const dx = bx - ax;
        const dy = by - ay;
        const t = THREE.MathUtils.clamp(
          ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy),
          0,
          1,
        );
        if (Math.hypot(x - ax - t * dx, y - ay - t * dy) < 0.01) return null;
        if (ay > y !== by > y && x < (dx * (y - ay)) / dy + ax)
          contains = !contains;
      }
      result ||= contains;
    }
    return result;
  };
  for (const [fov, aspect, zoom] of [
    [40, 3 / 4, 1],
    [70, 16 / 9, 1],
    [100, 32 / 9, 1],
    [70, 4 / 3, 1.5],
  ]) {
    camera.fov = fov;
    camera.aspect = aspect;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    camera.position.set(1234, -500, 300);
    camera.quaternion.setFromEuler(new THREE.Euler(0.7, -1.2, 0.1));
    camera.updateMatrixWorld(true);
    cockpit.update();
    cockpit.root.updateMatrixWorld(true);
    ray.setFromCamera(new THREE.Vector2(0, 0), camera);
    assert.equal(ray.intersectObjects(cockpit.root.children, true).length, 0);
    for (const screen of cockpit.screens) {
      const lower = screen.mesh
        .localToWorld(new THREE.Vector3(-0.5, -0.5, 0))
        .project(camera);
      const upper = screen.mesh
        .localToWorld(new THREE.Vector3(0.5, 0.5, 0))
        .project(camera);
      assert.ok(
        lower.x >= -1 && upper.x <= 1 && lower.y >= -1 && upper.y <= 1,
        'screen remains in view',
      );
      const textHeightPixels =
        (((upper.y - lower.y) / 2) * 270 * 24) / screen.canvas.height;
      assert.ok(
        textHeightPixels >= 6,
        `screen text is ${textHeightPixels} internal pixels tall`,
      );
    }
    const geometry = cockpit.shell.geometry;
    cockpit.update();
    assert.equal(
      cockpit.shell.geometry,
      geometry,
      'unchanged projection reuses geometry',
    );
    for (const x of [-0.98, -0.75, -0.4, 0, 0.4, 0.75, 0.98]) {
      for (const y of [-0.98, -0.75, -0.4, 0, 0.4, 0.75, 0.98]) {
        const point = new THREE.Vector3(x, y, 0.5).applyMatrix4(
          camera.projectionMatrixInverse,
        );
        point.multiplyScalar(-2.3 / point.z);
        point.x /= cockpit.root.scale.x;
        point.y /= cockpit.root.scale.y;
        const front = inside(point);
        const back = inside(point.clone().multiplyScalar(2.42 / 2.3));
        if (front === null || back === null || (front && !back)) continue;
        ray.setFromCamera(new THREE.Vector2(x, y), camera);
        assert.equal(
          ray.intersectObject(cockpit.shell).length > 0,
          !front,
          `coverage at ${fov} degrees, ${aspect}: ${x}, ${y}`,
        );
      }
    }
    if (fov === 70 && aspect === 16 / 9 && zoom === 1) {
      for (const [x, y, open] of [
        [0, 0, true],
        [0, 1.7, true],
        [-3, 0, true],
        [3, 0, true],
        [1.75, 1, true],
        [-1.75, 1, true],
        [0, 1.34, true],
        [0, -0.78, true],
        [2.05, 1, false],
        [-2.05, 1, false],
        [0, 1.49, false],
        [0, -1.3, false],
      ]) {
        const point = new THREE.Vector3(x * 0.8, y * 0.8, -2.05).applyMatrix4(
          camera.matrixWorld,
        );
        ray.set(camera.position, point.sub(camera.position).normalize());
        assert.equal(
          ray.intersectObject(cockpit.shell).length === 0,
          open,
          `window at ${x}, ${y}`,
        );
      }
    }
  }
  cockpit.dispose();
  world.dispose();
});

test('cockpit readouts retain placeholders and distinguish local and interstellar distances', () => {
  assert.deepEqual(cockpitReadouts(null, null), {
    left: [
      ['SPEED', '--'],
      ['THROTTLE', '--'],
      ['ALT / R', '--'],
    ],
    right: [
      ['TARGET', ''],
      ['--', ''],
      ['DIST', '--'],
    ],
  });
  const readouts = cockpitReadouts(
    {
      velocity: 0,
      throttle: 0,
      destinationName: 'Sol',
      destinationDistanceLy: 4.25,
    },
    0,
  );
  assert.deepEqual(readouts.left, [
    ['SPEED', '0 M/S'],
    ['THROTTLE', '0%'],
    ['ALT / R', '0 M'],
  ]);
  assert.deepEqual(readouts.right, [
    ['TARGET', ''],
    ['SOL', ''],
    ['DIST', '4.25 LY'],
  ]);
  assert.equal(
    cockpitReadouts({ velocity: 150_000 }, null).left[0][1],
    '150.0 KM/S',
  );
});

test('renderer clears depth for cockpit and suit overlays without changing auto-clear', () => {
  const camera = {};
  const world = {};
  const cockpit = {};
  const tool = {};
  const calls = [];
  const renderer = {
    autoClear: true,
    render: (scene) => calls.push([scene, renderer.autoClear]),
    clearDepth: () => calls.push('clear'),
  };
  RetroRenderer.prototype.render.call(
    { renderer, camera, cockpitScene: cockpit, toolScene: tool },
    world,
  );
  assert.deepEqual(calls, [
    [world, true],
    'clear',
    [cockpit, false],
    'clear',
    [tool, false],
  ]);
  assert.equal(renderer.autoClear, true);
});
