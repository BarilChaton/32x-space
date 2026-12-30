import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  AtmosphereRenderer,
  calculateAtmosphericOpticalDepth,
  calculateLocalStellarElevation,
  classifyAtmosphericDayPhase,
  configureAtmosphericTerrainMaterial,
  createStellarDirectionAtLocalElevation,
  createAtmosphereUniforms,
} from '../src/engine/rendering/atmosphereRenderer.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { World } from '../src/engine/ecs/world.js';
import { createPlanetaryAtmosphereDescriptor } from '../src/game/planets/planetaryAtmosphere.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
  typicalTerrainElevation,
} from '../src/game/planets/planetaryTerrain.js';

const profile = createPlanetaryAtmosphereDescriptor({
  id: 'planet',
  seed: 1,
  radiusKm: 6371,
  surfaceGravityMS2: 9.81,
  estimatedTemperatureK: 288,
  atmosphericPresence: true,
  atmosphericComposition: ['nitrogen'],
  atmosphericPressureAtm: 1,
});

test('atmosphere renderer uses the generated radius and independent diagnostic overrides', () => {
  const scene = new THREE.Scene();
  const before = structuredClone(profile);
  const atmosphere = new AtmosphereRenderer({ parent: scene, profile });
  assert.equal(scene.children.length, 1);
  assert.equal(
    atmosphere.mesh.scale.x,
    profile.radiusMetres + profile.physical.thicknessMetres,
  );
  atmosphere.setOptions({
    enabled: false,
    thickness: 2,
    density: 3,
    rayleigh: 2,
    mie: 0.5,
    samples: 4,
  });
  assert.equal(atmosphere.mesh.visible, false);
  assert.equal(atmosphere.uniforms.samples.value, 4);
  assert.ok(
    Math.abs(
      atmosphere.mesh.scale.x -
        (profile.radiusMetres + profile.physical.thicknessMetres * 2),
    ) < 1e-6,
  );
  assert.deepEqual(profile, before);
  assert.throws(() => atmosphere.setOptions({ samples: 13 }), /options/);
  assert.throws(
    () =>
      new AtmosphereRenderer({ parent: scene, profile: { present: false } }),
    /profile/,
  );
  assert.equal(scene.children.length, 1);
  atmosphere.dispose();
});

test('atmosphere follows body frame rotation and floating-origin rebases', () => {
  const scene = new THREE.Scene();
  const parent = new THREE.Group();
  parent.position.set(1_000_000, -200_000, 30_000);
  parent.rotation.y = Math.PI / 2;
  scene.add(parent);
  const atmosphere = new AtmosphereRenderer({ parent, profile });
  const camera = new THREE.PerspectiveCamera();
  scene.add(camera);
  camera.position.copy(parent.position).add(new THREE.Vector3(7_000_000, 0, 0));
  const direction = new THREE.Vector3(1, 0, 0);
  atmosphere.update(camera, direction);
  const before = atmosphere.uniforms.observer.value.clone();
  const lightBefore = atmosphere.uniforms.sunDirection.value.clone();
  assert.ok(Math.abs(lightBefore.z - 1) < 1e-12);
  assert.equal(atmosphere.uniforms.cameraInside.value, false);
  const world = new World();
  const origin = new FloatingOriginSystem(world, { automatic: false });
  origin.registerObject(parent);
  origin.registerCamera(camera);
  origin.rebase(new THREE.Vector3(250_000, 60_000, -100_000));
  atmosphere.update(camera, direction);
  assert.ok(atmosphere.uniforms.observer.value.distanceTo(before) < 1e-12);
  assert.ok(
    atmosphere.uniforms.sunDirection.value.distanceTo(lightBefore) < 1e-12,
  );
  camera.position.copy(parent.position).add(new THREE.Vector3(6_375_000, 0, 0));
  atmosphere.update(camera, direction);
  assert.equal(atmosphere.uniforms.cameraInside.value, true);
  origin.dispose();
  world.dispose();
  atmosphere.dispose();
});

test('atmosphere renderer releases its own geometry and material', () => {
  const parent = new THREE.Group();
  const atmosphere = new AtmosphereRenderer({ parent, profile });
  let geometryDisposals = 0;
  let materialDisposals = 0;
  atmosphere.geometry.addEventListener('dispose', () => geometryDisposals++);
  atmosphere.material.addEventListener('dispose', () => materialDisposals++);
  atmosphere.dispose();
  assert.equal(parent.children.length, 0);
  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
});

test('local stellar elevation and day phase use radial up with smooth twilight bands', () => {
  const up = new THREE.Vector3(1, 0, 0);
  assert.equal(
    calculateLocalStellarElevation(new THREE.Vector3(1, 0, 0), up),
    Math.PI / 2,
  );
  assert.equal(
    calculateLocalStellarElevation(new THREE.Vector3(0, -1, 0), up),
    0,
  );
  assert.equal(
    calculateLocalStellarElevation(new THREE.Vector3(-1, 0, 0), up),
    -Math.PI / 2,
  );
  assert.equal(classifyAtmosphericDayPhase(0.01, 8), 'SUNRISE');
  assert.equal(classifyAtmosphericDayPhase(0.01, 18), 'SUNSET');
  assert.equal(classifyAtmosphericDayPhase(-0.1, 12), 'TWILIGHT');
  assert.equal(classifyAtmosphericDayPhase(-0.4, 12), 'NIGHT');
});

test('stellar elevation override preserves azimuth and rejects invalid angles', () => {
  const up = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3(1, 2, 1);
  const adjusted = createStellarDirectionAtLocalElevation(
    direction,
    up,
    THREE.MathUtils.degToRad(-12),
  );
  assert.ok(
    Math.abs(
      THREE.MathUtils.radToDeg(calculateLocalStellarElevation(adjusted, up)) +
        12,
    ) < 1e-10,
  );
  assert.ok(
    Math.abs(
      new THREE.Vector3(adjusted.x, 0, adjusted.z)
        .normalize()
        .dot(new THREE.Vector3(direction.x, 0, direction.z).normalize()) - 1,
    ) < 1e-10,
  );
  assert.throws(
    () => createStellarDirectionAtLocalElevation(direction, up, Math.PI),
    /elevation/,
  );
});

test('calibrated optical depth decreases with altitude and terrain material accepts haze uniforms', () => {
  const surfaceDepth = calculateAtmosphericOpticalDepth(profile, 0);
  const highDepth = calculateAtmosphericOpticalDepth(
    profile,
    profile.physical.scaleHeightMetres,
  );
  assert.ok(surfaceDepth > 0.1 && surfaceDepth < 1);
  assert.ok(Math.abs(highDepth - surfaceDepth / Math.E) < 1e-12);
  assert.equal(calculateAtmosphericOpticalDepth({ present: false }, 0), 0);

  const uniforms = createAtmosphereUniforms();
  const material = new THREE.MeshLambertMaterial();
  configureAtmosphericTerrainMaterial(material, uniforms);
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  material.onBeforeCompile(shader, {});
  assert.match(
    shader.vertexShader,
    /atmospherePosition = positionHigh \+ positionLow/,
  );
  assert.match(
    shader.fragmentShader,
    /applyAtmosphereTerrainHaze\(gl_FragColor\.rgb\)/,
  );
  assert.equal(shader.uniforms.atmosphere_observer, uniforms.observer);
  material.dispose();
});

test('raised terrain sits inside the atmosphere instead of above it', () => {
  const terrain = createPlanetTerrainDescriptor({
    id: 'planet',
    seed: 1,
    radiusKm: 6371,
    classification: 'rocky',
  });
  const elevation = typicalTerrainElevation(terrain);
  const height = createPlanetaryHeightSampler(terrain);
  let above = 0;
  for (let index = 0; index < 200; index += 1) {
    const y = 1 - (2 * index + 1) / 200;
    const ring = Math.sqrt(1 - y * y);
    const sample = [ring * Math.cos(index), y, ring * Math.sin(index)];
    if (height(sample) > elevation) above += 1;
  }
  assert.ok(
    elevation === 0 || (above > 60 && above < 140),
    `the reference is typical ground (${above}/200 above ${elevation} m)`,
  );
  const parent = new THREE.Group();
  const atmosphere = new AtmosphereRenderer({
    parent,
    profile,
    surfaceElevationMetres: 27_000,
  });
  const ground = profile.radiusMetres + 27_000;
  assert.equal(
    atmosphere.mesh.scale.x,
    ground + profile.physical.thicknessMetres,
  );
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(ground, 0, 0);
  atmosphere.update(camera, new THREE.Vector3(1, 0, 0));
  assert.equal(atmosphere.uniforms.observer.value.x, 1, 'full density here');
  atmosphere.dispose();
});

test('the shell overlays surfaces only when they have no terrain haze', () => {
  const surface = new THREE.Group();
  const parent = new THREE.Group();
  const atmosphere = new AtmosphereRenderer({ parent, profile, surface });
  const camera = new THREE.PerspectiveCamera();
  const sun = new THREE.Vector3(1, 0, 0);
  const outer = profile.radiusMetres + profile.physical.thicknessMetres;
  const passAt = (radius) => {
    camera.position.set(radius, 0, 0);
    atmosphere.update(camera, sun);
    atmosphere.mesh.onBeforeRender();
    return atmosphere.uniforms.overlayPass.value;
  };

  surface.visible = true;
  assert.equal(passAt(outer + 100), false, 'descending: outside the shell');
  assert.equal(passAt(outer - 100), false, 'descending: inside the shell');
  assert.equal(passAt(outer + 100), false, 'ascending');

  surface.visible = false;
  assert.equal(passAt(outer * 9), true, 'distant mesh needs the overlay');
  assert.equal(passAt(outer - 100), false);
  atmosphere.dispose();
});
