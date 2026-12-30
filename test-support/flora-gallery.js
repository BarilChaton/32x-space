import * as THREE from 'three';
import { PlanetaryFloraRenderer } from '../src/game/planets/planetaryFloraRenderer.js';
import { createPlanetaryFloraGenerator } from '../src/game/planets/planetaryFlora.js';
import { EXPANDED_FLORA_FORMS } from '../src/game/planets/planetaryFloraForms.js';

const forms = [
  'ground',
  'shrub',
  'tree',
  'spire',
  'bulb',
  'fan',
  'column',
  'umbrella',
  ...EXPANDED_FLORA_FORMS,
];
const positions = new Float64Array([0, 0, 0, 12, 0, 0, 0, 0, 12, 12, 0, 12]);
const indices = new Uint32Array([0, 1, 2, 1, 3, 2]);
const flora = new PlanetaryFloraRenderer();
const plants = forms.map((form) => ({
  form,
  u: 0,
  v: 0,
  direction: [0, 1, 0],
  size: 1,
  width: 1,
  yaw: 0.3,
  color: [0.24, 0.55, 0.4],
}));
const group = new THREE.Group();
const chunk = flora.createChunk(group, plants, positions, indices, 1);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x263933);
scene.add(new THREE.HemisphereLight(0xdcecff, 0x384428, 2));
const light = new THREE.DirectionalLight(0xffffff, 2);
light.position.set(4, 8, 5);
scene.add(light);
const camera = new THREE.OrthographicCamera(-2.2, 2.2, 2.55, -2.55, 0.1, 100);
camera.position.set(5, 3.8, 6);
camera.lookAt(0, 1.15, 0);
const webgl = new THREE.WebGLRenderer({ antialias: false });
webgl.setPixelRatio(1);
const height = Math.ceil(forms.length / 8) * 176;
webgl.setSize(1160, height);
webgl.setScissorTest(true);
document.querySelector('#gallery').prepend(webgl.domElement);
const labels = document.querySelector('#labels');
for (let i = 0; i < forms.length; i += 1) {
  const label = document.createElement('div');
  label.textContent = forms[i];
  labels.append(label);
  const mesh = chunk.batches[i].mesh;
  scene.add(mesh);
  const x = (i % 8) * 145;
  const y = height - (Math.floor(i / 8) + 1) * 176;
  webgl.setViewport(x, y + 20, 145, 156);
  webgl.setScissor(x, y + 20, 145, 156);
  webgl.render(scene, camera);
  scene.remove(mesh);
}

function bytesOfGeometry(geometry) {
  return Object.values(geometry.attributes).reduce(
    (sum, attribute) => sum + attribute.array.byteLength,
    geometry.index?.array.byteLength ?? 0,
  );
}

function benchmark(version) {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setSize(800, 600);
  const surface = new THREE.Scene();
  surface.add(new THREE.HemisphereLight(0xffffff, 0x555555, 2));
  const floraRenderer = new PlanetaryFloraRenderer();
  const chunks = [];
  const generate = createPlanetaryFloraGenerator({
    seed: 'flora-heavy-comparison',
    radiusMetres: 4096,
    climate: { atmospheric: true, surfaceWaterPotential: true },
    sampleClimate: () => ({
      biome: 'temperate',
      temperatureK: 290,
      moisture: 0.65,
    }),
    sampleHeight: () => 0,
    appearanceVersion: version,
  });
  let count = 0;
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 5; x += 1) {
      const owner = new THREE.Group();
      owner.position.set(x * 12, 0, y * 12);
      surface.add(owner);
      const items = generate({
        face: 'positive-z',
        level: 6,
        x: 30 + x,
        y: 30 + y,
        maximumVertexSpacingMetres: 2,
      }).map((plant) => ({ ...plant, direction: [0, 1, 0] }));
      count += items.length;
      chunks.push(
        floraRenderer.createChunk(owner, items, positions, indices, 1),
      );
    }
  }
  const view = new THREE.OrthographicCamera(-44, 44, 33, -33, 0.1, 200);
  view.position.set(30, 65, 75);
  view.lookAt(30, 0, 30);
  const gl = renderer.getContext();
  const times = [];
  for (let i = 0; i < 35; i += 1) {
    const start = performance.now();
    renderer.render(surface, view);
    gl.finish();
    if (i >= 5) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const meshes = chunks.flatMap(({ batches }) =>
    batches.map(({ mesh }) => mesh),
  );
  const geometries = new Set(meshes.map(({ geometry }) => geometry));
  const geometryBytes = [...geometries].reduce(
    (sum, geometry) => sum + bytesOfGeometry(geometry),
    0,
  );
  const cachedGeometryBytes = Object.values(floraRenderer.geometries).reduce(
    (sum, geometry) => sum + bytesOfGeometry(geometry),
    0,
  );
  const instanceBytes = meshes.reduce(
    (sum, mesh) =>
      sum +
      mesh.instanceMatrix.array.byteLength +
      mesh.instanceColor.array.byteLength,
    0,
  );
  const debugRenderer = gl.getExtension('WEBGL_debug_renderer_info');
  const result = {
    version,
    plants: count,
    batches: meshes.length,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    activeGeometryBufferBytes: geometryBytes,
    cachedGeometryBufferBytes: cachedGeometryBytes,
    instanceBufferBytes: instanceBytes,
    medianMs: times[Math.floor(times.length / 2)],
    p95Ms: times[Math.floor(times.length * 0.95)],
    webglRenderer: gl.getParameter(
      debugRenderer?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
    ),
  };
  for (const item of chunks) floraRenderer.disposeChunk(item);
  floraRenderer.dispose();
  renderer.dispose();
  return result;
}

document.querySelector('#benchmark').addEventListener('click', () => {
  const output = document.querySelector('#results');
  try {
    const results = [benchmark('1'), benchmark('2')];
    output.textContent = `${JSON.stringify(results, null, 2)}\n800x600, 25 visible chunks, 5 warmup + 30 synchronized frames. Geometry and instance bytes are buffer sizes, not total GPU memory. Timings include CPU submission and gl.finish, not a complete game frame.`;
  } catch (error) {
    output.textContent = `Benchmark failed: ${error.message}`;
    console.error(error);
  }
});

window.addEventListener('beforeunload', () => {
  flora.disposeChunk(chunk);
  flora.dispose();
  webgl.dispose();
});
