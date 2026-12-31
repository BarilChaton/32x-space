import * as THREE from 'three';
import { createRockGeometry } from '../src/game/planets/planetaryRockGeometry.js';

const columns = 10;
const shapeCount = 50;
const cellWidth = 120;
const cellHeight = 160;
const labelHeight = 20;
const width = columns * cellWidth;
const height = Math.ceil(shapeCount / columns) * cellHeight;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x263933);
scene.add(new THREE.HemisphereLight(0xdcecff, 0x384428, 2));
const light = new THREE.DirectionalLight(0xffffff, 2);
light.position.set(4, 8, 5);
scene.add(light);

const camera = new THREE.OrthographicCamera(-1.3, 1.3, 1.52, -1.52, 0.1, 100);
camera.position.set(5, 3.8, 6);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({
  antialias: false,
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(1);
renderer.setSize(width, height);
renderer.setScissorTest(true);
document.querySelector('#gallery').prepend(renderer.domElement);

const material = new THREE.MeshStandardMaterial({
  color: 0x88847b,
  flatShading: true,
  roughness: 1,
});
const geometries = [];
const labels = document.querySelector('#labels');
for (let index = 0; index < shapeCount; index += 1) {
  const label = document.createElement('div');
  label.textContent = `Family ${Math.floor(index / 10) + 1} / ${index}`;
  labels.append(label);

  const geometry = createRockGeometry(index);
  geometries.push(geometry);
  const mesh = new THREE.Mesh(geometry, material);
  scene.add(mesh);
  const x = (index % columns) * cellWidth;
  const y = height - (Math.floor(index / columns) + 1) * cellHeight;
  renderer.setViewport(x, y + labelHeight, cellWidth, cellHeight - labelHeight);
  renderer.setScissor(x, y + labelHeight, cellWidth, cellHeight - labelHeight);
  renderer.render(scene, camera);
  scene.remove(mesh);
}

window.addEventListener('beforeunload', () => {
  for (const geometry of geometries) geometry.dispose();
  material.dispose();
  renderer.dispose();
});
