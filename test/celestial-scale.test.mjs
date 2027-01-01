import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { World } from '../src/engine/ecs/world.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import {
  apparentAngularDiameterRadians,
  celestialRadiusMetres,
  METRES_PER_AU,
  systemRenderFarPlane,
} from '../src/demos/celestialScale.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';

function createSolarSystem() {
  return {
    systemId: 'scale-system',
    stars: [
      {
        id: 'scale-star',
        name: 'Scale Star',
        radiusSolar: 1,
        color: '#fff0bd',
        orbit: null,
      },
    ],
    planets: [
      {
        id: 'scale-planet',
        name: 'Scale Planet',
        radiusKm: 6_371,
        classification: 'rocky',
        baseColorPalette: ['#81715e'],
        orbit: {
          semiMajorAxisAu: 1,
          eccentricity: 0,
          inclinationRad: 0,
          ascendingNodeRad: 0,
          argumentOfPeriapsisRad: 0,
          meanAnomalyAtEpochRad: 0,
          periodSeconds: 31_557_600,
        },
      },
    ],
    moons: [],
    rings: [],
    asteroidBelts: [],
  };
}

test('celestial radii and angular diameters use physical metres', () => {
  assert.equal(celestialRadiusMetres({ radiusKm: 6_371 }), 6_371_000);
  assert.equal(celestialRadiusMetres({ radiusSolar: 1 }), 695_700_000);
  assert.ok(
    Math.abs(apparentAngularDiameterRadians(5, 10) - Math.PI / 3) < 1e-12,
  );
  assert.equal(apparentAngularDiameterRadians(5, 5), Math.PI);
  assert.throws(() => apparentAngularDiameterRadians(-1, 10), RangeError);
});

test('normal-flight body meshes and destinations preserve AU and kilometre scale', () => {
  const solarSystem = createSolarSystem();
  const scene = new THREE.Scene();
  const coordinates = new AstronomicalCoordinateSystem();
  const environment = new InterstellarSystemEnvironment({
    scene,
    solarSystem,
    coordinates,
  });
  const planet = environment.meshes.get('scale-planet');
  assert.equal(planet.geometry.parameters.radius, 6_371_000);
  assert.ok(
    Math.abs(planet.position.x - METRES_PER_AU) < 1,
    'one AU should render as 149,597,870,700 metres',
  );
  assert.equal(
    environment.destination('scale-planet', 0).radiusMetres,
    6_371_000,
  );
  assert.ok(systemRenderFarPlane(solarSystem) > METRES_PER_AU);
  assert.ok(
    systemRenderFarPlane({
      ...solarSystem,
      planets: [
        {
          ...solarSystem.planets[0],
          orbit: { ...solarSystem.planets[0].orbit, semiMajorAxisAu: 10 },
        },
      ],
    }) >
      METRES_PER_AU * 10,
  );
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, METRES_PER_AU * 2);
  const point = environment.points.get('scale-planet');
  for (const distanceAu of [10, 1]) {
    planet.position.set(distanceAu * METRES_PER_AU, 0, 0);
    point.position.copy(planet.position);
    camera.position.set(0, 0, 0);
    camera.lookAt(planet.position);
    environment.updateProjectedSizes(camera, 270);
    assert.equal(planet.visible, false);
    assert.equal(point.visible, true);
    assert.equal(point.material.sizeAttenuation, false);
    assert.ok(
      point.material.size >= 1.5,
      'distant bodies must cover a retro pixel',
    );
  }

  for (const altitudeMetres of [700_000, 1_000]) {
    camera.position.set(METRES_PER_AU, 0, -(6_371_000 + altitudeMetres));
    camera.lookAt(planet.position);
    environment.updateProjectedSizes(camera, 1_080);
    assert.equal(planet.visible, true);
    assert.equal(point.visible, false);
  }
  environment.dispose();
});

test('floating-origin rebasing preserves celestial positions relative to the camera', () => {
  const solarSystem = createSolarSystem();
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  const environment = new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
    floatingOrigin: origin,
  });
  const cameraPosition = new THREE.Vector3(10, 0, 0);
  const before = environment
    .renderPosition('scale-planet', 0)
    .sub(cameraPosition);
  const shift = new THREE.Vector3(100, -25, 50);
  origin.rebase(shift);
  cameraPosition.sub(shift);
  const after = environment
    .renderPosition('scale-planet', 0)
    .sub(cameraPosition);
  assert.ok(before.distanceTo(after) < 1e-9);
  environment.dispose();
  origin.dispose();
  world.dispose();
});

test('belt rings stay centred on the system origin across updates and rebases', () => {
  const solarSystem = createSolarSystem();
  solarSystem.asteroidBelts.push({
    id: 'scale-belt',
    innerRadiusAu: 2,
    outerRadiusAu: 3,
    inclinationRad: 0.1,
  });
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  const environment = new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
    floatingOrigin: origin,
  });
  const belt = environment.meshes.get('scale-belt');
  assert.equal(belt.geometry.parameters.innerRadius, 2 * METRES_PER_AU);
  assert.equal(belt.geometry.parameters.outerRadius, 3 * METRES_PER_AU);
  assert.equal(belt.rotation.x, Math.PI / 2 + 0.1);
  for (const time of [0, 1000]) {
    environment.update(time);
    assert.deepEqual(belt.position.toArray(), [0, 0, 0]);
  }
  origin.rebase(new THREE.Vector3(100, -25, 50));
  environment.update(2000);
  const beltCenter = belt.getWorldPosition(new THREE.Vector3());
  const starCenter = environment.meshes
    .get('scale-star')
    .getWorldPosition(new THREE.Vector3());
  assert.ok(beltCenter.distanceTo(starCenter) < 1e-9);
  environment.dispose();
  origin.dispose();
  world.dispose();
});

test('planetary rings remain aligned to their moving parent and release textures', () => {
  const solarSystem = createSolarSystem();
  solarSystem.rings.push({
    id: 'scale-ring',
    parentPlanetId: 'scale-planet',
    seed: 123,
    innerRadiusPlanetRadii: 1.4,
    outerRadiusPlanetRadii: 2,
    inclinationRad: 0.1,
    composition: 'icy',
  });
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  const environment = new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
    floatingOrigin: origin,
  });
  const ring = environment.meshes.get('scale-ring');
  const planet = environment.meshes.get('scale-planet');
  for (const time of [0, 100000]) {
    environment.update(time);
    assert.ok(ring.position.distanceTo(planet.position) < 1e-6);
  }
  assert.equal(ring.rotation.x, Math.PI / 2 + 0.1);
  const interpolated = planet
    .getWorldPosition(new THREE.Vector3())
    .add(new THREE.Vector3(10, -20, 30));
  environment.fieldRenderBodyPosition = () => interpolated;
  const camera = new THREE.PerspectiveCamera();
  camera.updateMatrixWorld(true);
  ring.onBeforeRender(null, null, camera);
  assert.ok(
    ring.getWorldPosition(new THREE.Vector3()).distanceTo(interpolated) < 1e-6,
  );
  environment.update(200000);
  ring.onBeforeRender(null, null, camera);
  assert.ok(
    ring.getWorldPosition(new THREE.Vector3()).distanceTo(interpolated) < 1e-6,
  );
  origin.rebase(new THREE.Vector3(1000, -2000, 3000));
  interpolated.sub(new THREE.Vector3(1000, -2000, 3000));
  ring.onBeforeRender(null, null, camera);
  assert.ok(
    ring.getWorldPosition(new THREE.Vector3()).distanceTo(interpolated) < 1e-6,
  );
  let disposed = false;
  ring.material.map.addEventListener('dispose', () => {
    disposed = true;
  });
  environment.dispose();
  assert.equal(disposed, true);
  origin.dispose();
  world.dispose();
});

test('a newly prepared system starts in the existing floating origin', () => {
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  origin.rebase(new THREE.Vector3(100_000, -25_000, 50_000));
  const environment = new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem: createSolarSystem(),
    coordinates: new AstronomicalCoordinateSystem(),
    floatingOrigin: origin,
  });
  const local = environment.renderPosition('scale-planet', 0);
  const astronomical = environment.destination('scale-planet', 0).position;
  assert.ok(
    local.clone().add(origin.origin).distanceTo(astronomical.toVector3()) <
      0.001,
  );
  environment.dispose();
  origin.dispose();
  world.dispose();
});
