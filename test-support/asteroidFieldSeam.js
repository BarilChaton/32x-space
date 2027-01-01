import * as THREE from 'three';
import {
  AsteroidFieldMaterial,
  createAsteroidFieldPatch,
  updateAsteroidFieldView,
} from '../src/game/universe/asteroidFieldAppearance.js';

window.asteroidGpuProbe = (async () => {
  const width = 640;
  const height = 360;
  const renderer = new THREE.WebGLRenderer({
    preserveDrawingBuffer: true,
    logarithmicDepthBuffer: true,
  });
  renderer.setSize(width, height);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, width / height, 1, 1e14);
  const inner = 1e11;
  const outer = 2e11;
  const material = new AsteroidFieldMaterial({
    seed: 9,
    kind: 'belt',
    innerRadius: inner,
    outerRadius: outer,
  });
  const far = new THREE.Mesh(
    new THREE.RingGeometry(inner, outer, 48),
    material,
  );
  far.rotation.x = Math.PI / 2 + 0.2;
  const fieldFoot = new THREE.Vector3(
    Math.cos(0.33) * 1.5e11,
    Math.sin(0.33) * 1.5e11,
    0,
  ).applyEuler(far.rotation);
  far.position.copy(fieldFoot).negate();
  far.frustumCulled = false;
  far.onBeforeRender = (activeRenderer, _scene, activeCamera) =>
    updateAsteroidFieldView(far, activeCamera, null, activeRenderer);
  scene.add(far);
  const patch = createAsteroidFieldPatch(far);
  patch.onBeforeRender = (activeRenderer, _scene, activeCamera) =>
    updateAsteroidFieldView(far, activeCamera, patch, activeRenderer);
  scene.add(patch);
  const gl = renderer.getContext();
  const pixels = () => {
    renderer.render(scene, camera);
    const data = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return data;
  };
  const sample = (image, x, y) => {
    const index = (y * width + x) * 4;
    return image[index] + image[index + 1] + image[index + 2];
  };
  const run = (position, target, up) => {
    camera.position.fromArray(position);
    camera.up.copy(up);
    camera.lookAt(...target);
    camera.updateMatrixWorld(true);
    far.visible = true;
    patch.visible = true;
    const both = pixels();
    patch.visible = false;
    const distant = pixels();
    far.visible = false;
    patch.visible = true;
    const local = pixels();
    return {
      both: [80, 160, 240, 320, 400, 480, 560].map((x) => sample(both, x, 180)),
      distant: [80, 160, 240, 320, 400, 480, 560].map((x) =>
        sample(distant, x, 180),
      ),
      local: [80, 160, 240, 320, 400, 480, 560].map((x) =>
        sample(local, x, 180),
      ),
      nearOverlap: Array.from({ length: width }, (_, x) =>
        sample(distant, x, 193),
      ).filter(Boolean).length,
      localOverlap: Array.from({ length: width }, (_, x) =>
        sample(local, x, 193),
      ).filter(Boolean).length,
      aboveHorizon: Array.from(
        { length: height - 205 },
        (_, y) =>
          Array.from({ length: width }, (_, x) =>
            sample(distant, x, y + 205),
          ).filter(Boolean).length,
      ).reduce((a, b) => a + b, 0),
    };
  };
  const normal = new THREE.Vector3(0, 0, 1).applyEuler(far.rotation);
  const tangent = new THREE.Vector3(
    -Math.sin(0.33),
    Math.cos(0.33),
    0,
  ).applyEuler(far.rotation);
  const result = {
    down: run(
      normal.clone().multiplyScalar(6000).toArray(),
      [0, 0, 0],
      tangent,
    ),
    oblique: run(
      normal.clone().multiplyScalar(6000).toArray(),
      tangent.clone().multiplyScalar(100000).toArray(),
      normal,
    ),
    obliqueBelow: run(
      normal.clone().multiplyScalar(-6000).toArray(),
      tangent.clone().multiplyScalar(100000).toArray(),
      normal.clone().negate(),
    ),
    blend: run(
      normal.clone().multiplyScalar(2e7).toArray(),
      [0, 0, 0],
      tangent,
    ),
    away: run(normal.clone().multiplyScalar(5e8).toArray(), [0, 0, 0], tangent),
  };
  scene.remove(far, patch);
  patch.geometry.dispose();
  patch.material.dispose();
  far.geometry.dispose();
  material.dispose();

  const rimInner = 713_378_219_878.5956;
  const rimOuter = 926_532_217_911.1381;
  const rimMaterial = new AsteroidFieldMaterial({
    seed: 754498959,
    kind: 'belt',
    innerRadius: rimInner,
    outerRadius: rimOuter,
  });
  const rim = new THREE.Mesh(
    new THREE.RingGeometry(rimInner, rimOuter, 48),
    rimMaterial,
  );
  rim.rotation.x = Math.PI / 2 + 0.09090082766488194;
  rim.position.set(-(rimInner + 500), 0, 0);
  rim.frustumCulled = false;
  rim.onBeforeRender = (activeRenderer, _scene, activeCamera) =>
    updateAsteroidFieldView(rim, activeCamera, null, activeRenderer);
  scene.add(rim);
  const rimPatch = createAsteroidFieldPatch(rim);
  rimPatch.onBeforeRender = (activeRenderer, _scene, activeCamera) =>
    updateAsteroidFieldView(rim, activeCamera, rimPatch, activeRenderer);
  scene.add(rimPatch);
  const rimNormal = new THREE.Vector3(0, 0, 1).applyEuler(rim.rotation);
  const rimTangent = new THREE.Vector3(0, 1, 0).applyEuler(rim.rotation);
  const rimSamples = (image) =>
    Array.from({ length: width }, (_, x) => {
      let total = 0;
      for (let y = 160; y < 200; y++) total += sample(image, x, y);
      return Math.round(total / 40);
    });
  const lookDownAtRim = (radius, altitude) => {
    rim.position.x = -radius;
    camera.position.copy(rimNormal).multiplyScalar(altitude);
    camera.up.copy(rimTangent);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    return rimSamples(pixels());
  };
  result.innerRim = lookDownAtRim(rimInner + 500, 6000);
  result.outerRim = lookDownAtRim(rimOuter - 500, 6000);
  result.innerWide = lookDownAtRim(rimInner + 500, 50000);
  result.outerWide = lookDownAtRim(rimOuter - 500, 50000);
  rim.position.x = -(rimInner + 500);
  rimPatch.visible = false;
  camera.fov = 1;
  camera.updateProjectionMatrix();
  camera.position.copy(rimNormal).multiplyScalar(2_000_000);
  camera.up.copy(rimNormal);
  camera.lookAt(rimTangent.clone().multiplyScalar(25_000_000));
  camera.updateMatrixWorld(true);
  result.distantRim = rimSamples(pixels());
  rimPatch.geometry.dispose();
  rimPatch.material.dispose();
  rim.geometry.dispose();
  rimMaterial.dispose();
  renderer.dispose();
  return result;
})();
