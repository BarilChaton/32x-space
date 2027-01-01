import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { generateSectorNebulae } from '../src/game/universe/sectorNebulae.js';
import {
  createNebulaCloudTextureData,
  NEBULA_TEXTURE_SIZE,
} from '../src/engine/procedural/nebulaCloud.js';
import { SectorNebulaBackground } from '../src/engine/rendering/sectorNebulaBackground.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { SectorMap } from '../src/game/navigation/sectorMap.js';

test('nebula descriptors reproduce a saved seed without changing sector data', () => {
  const saved = {
    masterSeed: 'saved-sector',
    configuration: { sectorDiameterLy: 100 },
  };
  const snapshot = structuredClone(saved);
  const clouds = generateSectorNebulae(
    saved.masterSeed,
    saved.configuration.sectorDiameterLy,
  );
  assert.deepEqual(clouds, generateSectorNebulae('saved-sector', 100));
  assert.notDeepEqual(clouds, generateSectorNebulae('another-sector', 100));
  assert.deepEqual(saved, snapshot);
  assert.ok(clouds.length >= 3 && clouds.length <= 4);
  assert.equal(new Set(clouds.map((cloud) => cloud.id)).size, clouds.length);
  assert.equal(
    new Set(clouds.map((cloud) => JSON.stringify(cloud.colors))).size,
    clouds.length,
  );
  assert.equal(
    new Set(clouds.map((cloud) => cloud.widthLy)).size,
    clouds.length,
  );
  assert.equal(
    new Set(clouds.map((cloud) => cloud.brightness)).size,
    clouds.length,
  );
  let maximumCoverage = 0;
  for (const cloud of clouds) {
    const nearestDistance = Math.hypot(...cloud.positionLy) - 50;
    assert.ok(nearestDistance > 50);
    const widthAngle = 2 * Math.atan(cloud.widthLy / (2 * nearestDistance));
    const heightAngle = 2 * Math.atan(cloud.heightLy / (2 * nearestDistance));
    assert.ok(widthAngle < Math.PI / 4);
    maximumCoverage += widthAngle * heightAngle;
  }
  assert.ok(maximumCoverage / (4 * Math.PI) < 0.12);
  assert.throws(() => generateSectorNebulae('seed', 0), RangeError);
});

test('cached cloud data is reproducible, irregular, bounded and edge-transparent', async () => {
  const [first, second] = generateSectorNebulae('cloud-textures', 100);
  let hostRan = false;
  setTimeout(() => {
    hostRan = true;
  }, 0);
  const data = await createNebulaCloudTextureData(first);
  assert.equal(hostRan, true);
  assert.deepEqual(data, await createNebulaCloudTextureData(first));
  assert.notDeepEqual(data, await createNebulaCloudTextureData(second));
  const size = NEBULA_TEXTURE_SIZE;
  assert.equal(data.length, size * size * 4);
  let visiblePixels = 0;
  const alphaLevels = new Set();
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const alpha = data[(row * size + column) * 4 + 3];
      assert.ok(alpha <= 153);
      alphaLevels.add(alpha);
      if (alpha > 10) visiblePixels += 1;
      if (
        row === 0 ||
        column === 0 ||
        row === size - 1 ||
        column === size - 1
      ) {
        assert.equal(alpha, 0);
      }
    }
  }
  assert.ok(visiblePixels > 50);
  assert.ok(visiblePixels < size * size * 0.5);
  assert.ok(alphaLevels.size > 20);
});

test('sky projection follows sector positions, not camera turns or rebases, and disposes resources', async () => {
  const scene = new THREE.Scene();
  const background = await SectorNebulaBackground.create(
    scene,
    generateSectorNebulae('projection', 100),
  );
  const coordinates = new AstronomicalCoordinateSystem();
  const rotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    0.7,
  );
  coordinates.setFramePose('sector', { rotation });
  const camera = new THREE.PerspectiveCamera();
  const observer = new THREE.Vector3(0, 0, 0);
  background.update(
    camera.position,
    observer,
    coordinates.getUniversePose('sector').rotation,
    900,
  );
  const cloud = background.clouds[0];
  const positions = cloud.mesh.geometry.getAttribute('position');
  const initial = positions.array.slice();
  const texture = cloud.texture;
  const mapCloud = background.sectorClouds[0];
  assert.equal(mapCloud.pixels, texture.image.data);
  assert.deepEqual(mapCloud.cornersLy, [
    cloud.sectorVertices[156].toArray(),
    cloud.sectorVertices[168].toArray(),
    cloud.sectorVertices[0].toArray(),
  ]);
  const expected = cloud.sectorVertices[0]
    .clone()
    .normalize()
    .applyQuaternion(rotation);
  assert.ok(
    new THREE.Vector3()
      .fromBufferAttribute(positions, 0)
      .normalize()
      .distanceTo(expected) < 1e-6,
  );

  camera.rotation.set(0.8, 2.5, -0.4);
  camera.position.set(-500_000, 3000, 100_000);
  coordinates.setFramePose('planetary', { rotation: camera.quaternion });
  background.update(
    camera.position,
    observer,
    coordinates.getUniversePose('sector').rotation,
    900,
  );
  assert.deepEqual(positions.array, initial);
  assert.ok(background.group.position.equals(camera.position));
  assert.ok(background.group.quaternion.equals(new THREE.Quaternion()));

  observer.set(35, -10, 20);
  background.update(camera.position, observer, rotation, 900);
  assert.notDeepEqual(positions.array, initial);
  const atDestination = positions.array.slice();
  const destinationDirection = cloud.sectorVertices[0]
    .clone()
    .sub(observer)
    .normalize()
    .applyQuaternion(rotation);
  assert.ok(
    new THREE.Vector3()
      .fromBufferAttribute(positions, 0)
      .normalize()
      .distanceTo(destinationDirection) < 1e-6,
  );
  const angularWidth = (view) =>
    view.sectorVertices[0]
      .clone()
      .sub(observer)
      .angleTo(view.sectorVertices[12].clone().sub(observer));
  const destinationWidth = angularWidth(cloud);
  observer.set(0, 0, 0);
  assert.notEqual(angularWidth(cloud), destinationWidth);

  observer.set(35, -10, 20);
  background.update(camera.position, observer, rotation, 30_000);
  assert.equal(cloud.texture, texture);
  for (let index = 0; index < positions.count; index += 1) {
    const before = new THREE.Vector3()
      .fromArray(atDestination, index * 3)
      .normalize();
    const after = new THREE.Vector3().fromBufferAttribute(positions, index);
    assert.ok(Math.abs(after.length() - 30_000) < 0.01);
    assert.ok(after.normalize().distanceTo(before) < 1e-6);
  }
  background.update(camera.position, new THREE.Vector3(), rotation, 900);
  assert.deepEqual(positions.array, initial);
  assert.equal(cloud.mesh.userData.selectable, false);
  assert.equal(cloud.mesh.material.depthWrite, false);
  assert.equal(cloud.mesh.material.depthTest, true);
  assert.ok(cloud.mesh.renderOrder < 0);
  const disposed = [];
  for (const resource of [
    cloud.texture,
    cloud.mesh.geometry,
    cloud.mesh.material,
  ]) {
    resource.addEventListener('dispose', () => disposed.push(resource));
  }
  background.dispose();
  assert.equal(disposed.length, 3);
  assert.equal(scene.children.length, 0);
});

test('sector map clouds use the star projection and render below selectable systems', () => {
  const calls = [];
  const source = { width: 96, height: 96 };
  const cornersLy = [
    [120, 15, -40],
    [150, 15, -40],
    [120, 30, -40],
  ];
  const map = Object.assign(Object.create(SectorMap.prototype), {
    context: {
      save() {},
      restore() {},
      transform(...values) {
        calls.push(['transform', ...values]);
      },
      drawImage(image) {
        calls.push(['cloud', image]);
      },
      fillRect() {},
      beginPath() {},
      ellipse() {},
      stroke() {},
      arc(x, y) {
        calls.push(['star', x, y]);
      },
      fill() {},
      fillText() {},
    },
    nebulae: [{ source, cornersLy }],
    universe: { config: { sectorDiameterLy: 100 } },
    navigation: {
      currentSystemId: 'home',
      destinationId: null,
      isWithinJumpRange: () => false,
      isDiscovered: () => false,
    },
    selectedId: 'home',
    settledSystemIds: new Set(),
    filteredSystems: () => [
      { id: 'other', positionLy: cornersLy[0], stars: [{ color: '#ffffff' }] },
    ],
    root: { querySelector: () => ({ checked: false }) },
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    pan: { x: 15, y: -25 },
    yaw: 0.6,
    pitch: -0.4,
    zoom: 0.3,
  });
  map.draw(800, 600);
  const [, a, b, c, d, x, y] = calls.find(([kind]) => kind === 'transform');
  assert.equal(x, map.projected[0].x);
  assert.equal(y, map.projected[0].y);
  const scale = (600 * 0.78 * map.zoom) / 100;
  const projected = cornersLy.map((corner) => {
    const point = new THREE.Vector3(...corner)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), -map.yaw)
      .applyAxisAngle(new THREE.Vector3(1, 0, 0), map.pitch);
    return [415 + point.x * scale, 275 - point.y * scale];
  });
  for (const [actual, expected] of [
    [x, projected[0][0]],
    [y, projected[0][1]],
    [a * 96, projected[1][0] - projected[0][0]],
    [b * 96, projected[1][1] - projected[0][1]],
    [c * 96, projected[2][0] - projected[0][0]],
    [d * 96, projected[2][1] - projected[0][1]],
  ])
    assert.ok(Math.abs(actual - expected) < 1e-9);
  assert.ok(
    calls.findIndex(([kind]) => kind === 'cloud') <
      calls.findIndex(([kind]) => kind === 'star'),
  );
  assert.deepEqual(
    map.projected.map(({ system }) => system.id),
    ['other'],
  );

  calls.length = 0;
  map.yaw += 0.5;
  map.pitch += 0.2;
  map.draw(800, 600);
  assert.notEqual(calls.find(([kind]) => kind === 'transform')[5], x);
  assert.equal(calls.find(([kind]) => kind === 'cloud')[1], source);
  map.selectAt(5, 5);
  assert.equal(map.selectedId, 'home');
});

test('sector map wide view fits distant cloud corners and both zoom inputs retain that range', () => {
  const source = { width: 96, height: 96 };
  const map = Object.assign(Object.create(SectorMap.prototype), {
    universe: { config: { sectorDiameterLy: 100 } },
    nebulae: [
      {
        source,
        cornersLy: [
          [190, 0, 0],
          [220, 0, 0],
          [190, 20, 0],
        ],
      },
    ],
    minimumZoom: 0.15,
    zoom: 1,
    yaw: 0.55,
    pitch: 0.45,
    pan: { x: 100, y: 200 },
    selectedId: 'home',
    root: { remove() {} },
  });
  map.showNebulae();
  assert.ok(map.zoom < 0.55 && map.zoom >= 0.15);
  assert.deepEqual(map.pan, { x: 0, y: 0 });
  const scale = (600 * 0.78 * map.zoom) / 100;
  for (const corner of map.nebulae[0].cornersLy) {
    assert.ok(Math.hypot(...corner) * scale < 300);
  }
  let prevented = false;
  map.wheel({
    deltaY: 1,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.ok(map.zoom < 0.55);
  map.fixedUpdate(100, {
    getAction: (name) => ({
      value: name === 'mapZoom' ? -1 : 0,
      pressed: false,
    }),
  });
  assert.equal(map.zoom, 0.15);
  assert.equal(map.selectedId, 'home');
  map.dispose();
  assert.equal(source.width, 0);
  assert.equal(source.height, 0);
});
