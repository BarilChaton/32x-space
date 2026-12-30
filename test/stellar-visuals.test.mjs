import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';

function createEnvironment(star = {}) {
  const scene = new THREE.Scene();
  const body = {
    id: 'star',
    seed: 12345,
    radiusSolar: 1,
    spectralClassification: 'K',
    color: '#ffd2a1',
    ...star,
  };
  const environment = new InterstellarSystemEnvironment({
    scene,
    coordinates: new AstronomicalCoordinateSystem(),
    solarSystem: {
      systemId: 'system',
      stars: [body],
      planets: [],
      moons: [],
      rings: [],
      asteroidBelts: [],
    },
  });
  return { environment, scene, body };
}

function uniforms(material) {
  const shader = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>\n#include <uv_vertex>',
    fragmentShader: '#include <color_fragment>',
  };
  material.onBeforeCompile(shader);
  return shader.uniforms;
}

test('stellar appearance is seeded and retains its classification color on revisit', () => {
  const first = createEnvironment();
  const saved = JSON.parse(JSON.stringify(first.body));
  const restored = createEnvironment(saved);
  const other = createEnvironment({ seed: 9876, color: '#aabfff' });
  try {
    const firstVisual = first.environment.stellarVisuals.get('star');
    const restoredVisual = restored.environment.stellarVisuals.get('star');
    const otherVisual = other.environment.stellarVisuals.get('star');
    const surface = uniforms(firstVisual.mesh.material);
    const revisited = uniforms(restoredVisual.mesh.material);
    const different = uniforms(otherVisual.mesh.material);
    assert.deepEqual(
      surface.stellarOffset.value,
      revisited.stellarOffset.value,
    );
    assert.notDeepEqual(
      surface.stellarOffset.value,
      different.stellarOffset.value,
    );
    assert.equal(firstVisual.mesh.material.color.getHexString(), 'ffd2a1');
    assert.equal(otherVisual.mesh.material.color.getHexString(), 'aabfff');
    assert.equal(
      uniforms(firstVisual.billboard.material).stellarPhase.value,
      uniforms(restoredVisual.billboard.material).stellarPhase.value,
    );
    first.environment.update(100);
    assert.notEqual(surface.stellarTime.value, 0);
    assert.deepEqual(
      surface.stellarOffset.value,
      revisited.stellarOffset.value,
    );
    assert.equal(
      first.environment.destination('star', 100).radiusMetres,
      695_700_000,
    );
  } finally {
    first.environment.dispose();
    restored.environment.dispose();
    other.environment.dispose();
  }
});

test('stellar point, surface and halo transition smoothly at either viewport scale', () => {
  const { environment } = createEnvironment();
  const visual = environment.stellarVisuals.get('star');
  const point = environment.points.get('star');
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1e15);
  const radius = 695_700_000;
  try {
    for (const height of [270, 1080]) {
      const focal =
        height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      let previousOpacity = 0;
      for (const pixels of [0.2, 1, 1.5, 2, 3, 4, 8, 24, 40, 100, 300]) {
        camera.position.set(0, 0, (2 * radius * focal) / pixels);
        camera.lookAt(0, 0, 0);
        environment.updateProjectedSizes(camera, height);
        assert.ok(visual.mesh.material.opacity >= previousOpacity);
        previousOpacity = visual.mesh.material.opacity;
        assert.ok(
          Math.abs(visual.mesh.material.opacity + point.material.opacity - 1) <
            1e-10,
        );
        assert.equal(visual.mesh.visible, pixels > 1);
        assert.equal(point.visible, pixels < 4);
        assert.equal(visual.billboard.visible, true);
        assert.ok(
          visual.haloRadius.value > 0 && visual.haloRadius.value <= 2 / 3,
        );
        assert.ok(visual.distant.value >= 0 && visual.distant.value <= 1);
      }
    }
    camera.lookAt(0, 0, camera.position.z + 1);
    environment.updateProjectedSizes(camera, 270);
    assert.equal(visual.mesh.visible, false);
    assert.equal(point.visible, false);
    assert.equal(visual.billboard.visible, false);
  } finally {
    environment.dispose();
  }
});

test('stellar meshes and halo resources are disposed once with their environment', () => {
  const { environment, scene } = createEnvironment();
  const visual = environment.stellarVisuals.get('star');
  const point = environment.points.get('star');
  const resources = [
    visual.mesh.geometry,
    visual.mesh.material,
    visual.billboard.geometry,
    visual.billboard.material,
    point.geometry,
    point.material,
  ];
  const counts = resources.map(() => 0);
  resources.forEach((resource, index) =>
    resource.addEventListener('dispose', () => counts[index]++),
  );
  environment.dispose();
  environment.dispose();
  assert.deepEqual(
    counts,
    resources.map(() => 1),
  );
  assert.equal(scene.children.length, 0);
  assert.equal(environment.stellarVisuals.size, 0);
});
