import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createRockGeometry } from '../planets/planetaryRockGeometry.js';

export function disposePartMeshes(root) {
  while (root.children.length) {
    const child = root.children[0];
    root.remove(child);
    child.geometry?.dispose();
    if (Array.isArray(child.material))
      child.material.forEach((material) => material.dispose());
    else child.material?.dispose();
  }
}

function geometryFor(part) {
  let geometry;
  if (part.type === 'rock') geometry = createRockGeometry(0);
  else if (['bulb', 'cockpit'].includes(part.type))
    geometry = new THREE.IcosahedronGeometry(0.5, 0);
  else if (['engine', 'stem', 'branch'].includes(part.type))
    geometry = new THREE.CylinderGeometry(0.35, 0.5, 1, 6);
  else if (['shard', 'leaf', 'fin'].includes(part.type))
    geometry = new THREE.ConeGeometry(0.5, 1, 4);
  else geometry = new THREE.BoxGeometry(1, 1, 1);
  const positions = geometry.getAttribute('position');
  const { width, height, length, taper, angle } = part.shape;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const factor = 1 + (taper - 1) * (y + 0.5);
    positions.setXYZ(
      i,
      x * width * factor +
        y * height * Math.tan(THREE.MathUtils.degToRad(angle)),
      y * height,
      z * length * factor,
    );
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export class AssetPreview {
  constructor(canvas, onSelect, onTransform) {
    this.canvas = canvas;
    this.onSelect = onSelect;
    this.onTransform = onTransform;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x101b29);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 50000);
    this.camera.position.set(8, 7, 12);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    this.renderer.setPixelRatio(1);
    this.scene.add(new THREE.HemisphereLight(0xc9f5ff, 0x273342, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(4, 8, 5);
    this.scene.add(light);
    this.grid = new THREE.GridHelper(40, 40, 0x457785, 0x253d49);
    this.scene.add(this.grid);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.transform = new TransformControls(this.camera, canvas);
    this.helper = this.transform.getHelper();
    this.scene.add(this.helper);
    this.transform.addEventListener('dragging-changed', (event) => {
      this.orbit.enabled = !event.value;
      if (!event.value && this.transform.object)
        this.onTransform(this.transform.object);
    });
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.down = null;
    this.handleDown = (event) => {
      this.down = [event.clientX, event.clientY];
    };
    this.handleUp = (event) => {
      if (
        !this.down ||
        event.button !== 0 ||
        this.transform.dragging ||
        Math.hypot(event.clientX - this.down[0], event.clientY - this.down[1]) >
          4
      )
        return;
      const bounds = canvas.getBoundingClientRect();
      this.pointer.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        (-(event.clientY - bounds.top) / bounds.height) * 2 + 1,
      );
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = this.raycaster.intersectObjects(this.root.children)[0];
      if (hit && !this.transform.axis)
        this.onSelect(hit.object.userData.partId);
    };
    canvas.addEventListener('pointerdown', this.handleDown);
    canvas.addEventListener('pointerup', this.handleUp);
    this.resize = new ResizeObserver(() => this.resizeCanvas());
    this.resize.observe(canvas);
    this.render = this.render.bind(this);
    this.frame = requestAnimationFrame(this.render);
  }

  resizeCanvas() {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  show(design, selectedId) {
    this.transform.detach();
    disposePartMeshes(this.root);
    for (const part of design.parts) {
      const mesh = new THREE.Mesh(
        geometryFor(part),
        new THREE.MeshStandardMaterial({
          color: part.color,
          flatShading: true,
          roughness: 1,
          emissive: part.id === selectedId ? 0x183a40 : 0x000000,
        }),
      );
      mesh.position.fromArray(part.position);
      mesh.rotation.set(...part.rotation.map(THREE.MathUtils.degToRad));
      mesh.scale.fromArray(part.scale);
      mesh.userData.partId = part.id;
      this.root.add(mesh);
      if (part.id === selectedId) this.transform.attach(mesh);
    }
  }

  setMode(mode) {
    this.transform.setMode(mode);
  }
  render() {
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);
    this.frame = requestAnimationFrame(this.render);
  }
  dispose() {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.canvas.removeEventListener('pointerdown', this.handleDown);
    this.canvas.removeEventListener('pointerup', this.handleUp);
    this.transform.detach();
    this.transform.dispose();
    this.orbit.dispose();
    disposePartMeshes(this.root);
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.renderer.dispose();
  }
}
