import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createPartGeometry } from './partGeometry.js';
import { PILOT_VIEWPOINT_ID } from './design.js';
import { createValidationOverlay } from './validationOverlay.js';
import { createDisplayScreen } from '../ships/cockpitDisplays.js';
import { cockpitReadouts } from '../ships/cockpit.js';

/** Representative values only; gameplay screens read the live telemetry. */
const SAMPLE_READOUTS = cockpitReadouts(
  {
    velocity: 245,
    throttle: 0.6,
    destinationName: 'Sample Star',
    destinationDistanceLy: 4.2,
  },
  1250,
);

/** Editor-only flora ground plane: Y = 0, with one-unit squares across X/Z +/-3. */
export function createFloraGroundGuide() {
  const guide = new THREE.GridHelper(6, 6, 0xffd166, 0x49e6d3);
  guide.material.transparent = true;
  guide.material.opacity = 0.7;
  guide.material.depthTest = false;
  guide.material.depthWrite = false;
  guide.renderOrder = 2;
  guide.visible = false;
  return guide;
}

/** Owned editor-only eye point, forward arrow (-Z), and up tick (+Y). */
export function createPilotMarker(viewpoint) {
  const marker = new THREE.Group();
  marker.userData.partId = PILOT_VIEWPOINT_ID;
  const add = (geometry, color, position, rotation = 0) => {
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color }),
    );
    mesh.position.set(...position);
    mesh.rotation.x = rotation;
    mesh.userData.partId = PILOT_VIEWPOINT_ID;
    marker.add(mesh);
  };
  add(new THREE.SphereGeometry(0.09, 8, 6), 0xffd166, [0, 0, 0]);
  add(
    new THREE.CylinderGeometry(0.025, 0.025, 0.65, 6),
    0x49e6d3,
    [0, 0, -0.4],
    Math.PI / 2,
  );
  add(
    new THREE.ConeGeometry(0.1, 0.2, 6),
    0x49e6d3,
    [0, 0, -0.8],
    -Math.PI / 2,
  );
  add(new THREE.BoxGeometry(0.035, 0.3, 0.035), 0xffd166, [0, 0.2, 0]);
  marker.position.fromArray(viewpoint.position);
  marker.rotation.set(...viewpoint.rotation.map(THREE.MathUtils.degToRad));
  return marker;
}

export function disposePartMeshes(root) {
  const geometries = new Set();
  const materials = new Set();
  root.traverse((child) => {
    if (child.geometry) geometries.add(child.geometry);
    if (Array.isArray(child.material))
      child.material.forEach((material) => materials.add(material));
    else if (child.material) materials.add(child.material);
  });
  while (root.children.length) {
    const child = root.children[0];
    root.remove(child);
  }
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => {
    material.map?.dispose();
    material.dispose();
  });
}

export class AssetPreview {
  constructor(canvas, onSelect, onTransform, onDrag) {
    this.canvas = canvas;
    this.onSelect = onSelect;
    this.onTransform = onTransform;
    this.overlayEnabled = true;
    this.report = null;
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
    this.floraGround = createFloraGroundGuide();
    this.scene.add(this.floraGround);
    // The game flies along -Z. This helper is editor-only and never exported.
    this.forward = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(),
      4,
      0x49e6d3,
      0.6,
      0.3,
    );
    this.scene.add(this.forward);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    // Separate from root so overlay lines are never picked or exported.
    this.overlayRoot = new THREE.Group();
    this.scene.add(this.overlayRoot);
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
    this.transform.addEventListener('objectChange', () => {
      if (this.transform.dragging && this.transform.object)
        onDrag?.(this.transform.object);
    });
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.down = null;
    this.handleDown = (event) => {
      if (this.pilotPreview) return;
      if (event.button === 0 && event.shiftKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.boxStart = [event.clientX, event.clientY];
        this.orbit.enabled = false;
        this.selectionBox = document.createElement('div');
        Object.assign(this.selectionBox.style, {
          position: 'fixed',
          pointerEvents: 'none',
          border: '1px solid #49e6d3',
          background: 'rgba(73,230,211,0.12)',
          zIndex: '9999',
        });
        document.body.append(this.selectionBox);
        return;
      }
      this.down = [event.clientX, event.clientY];
    };
    this.handleMove = (event) => {
      if (!this.boxStart) return;
      const [x, y] = this.boxStart;
      Object.assign(this.selectionBox.style, {
        left: `${Math.min(x, event.clientX)}px`,
        top: `${Math.min(y, event.clientY)}px`,
        width: `${Math.abs(event.clientX - x)}px`,
        height: `${Math.abs(event.clientY - y)}px`,
      });
    };
    this.handleUp = (event) => {
      if (this.boxStart) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const rect = canvas.getBoundingClientRect();
        const [x, y] = this.boxStart;
        const box = {
          left: Math.min(x, event.clientX),
          right: Math.max(x, event.clientX),
          top: Math.min(y, event.clientY),
          bottom: Math.max(y, event.clientY),
        };
        this.scene.updateMatrixWorld(true);
        this.camera.updateMatrixWorld(true);
        const selected = [];
        this.root.traverse((mesh) => {
          if (
            !mesh.isMesh ||
            !this.design.parts.some((p) => p.id === mesh.userData.partId)
          )
            return;
          const bounds = new THREE.Box3().setFromObject(mesh);
          const center = bounds
            .getCenter(new THREE.Vector3())
            .project(this.camera);
          const px = rect.left + ((center.x + 1) * rect.width) / 2;
          const py = rect.top + ((1 - center.y) * rect.height) / 2;
          if (
            center.z >= -1 &&
            center.z <= 1 &&
            px >= box.left &&
            px <= box.right &&
            py >= box.top &&
            py <= box.bottom &&
            !selected.includes(mesh.userData.partId)
          )
            selected.push(mesh.userData.partId);
        });
        this.boxStart = null;
        this.selectionBox.remove();
        this.selectionBox = null;
        this.orbit.enabled = true;
        this.onSelect(selected);
        return;
      }
      if (this.pilotPreview) return;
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
    canvas.addEventListener('pointerdown', this.handleDown, true);
    window.addEventListener('pointermove', this.handleMove, true);
    window.addEventListener('pointerup', this.handleUp, true);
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

  show(design, selectedId, selectedIds = []) {
    if (this.pilotPreview && !design.pilotViewpoint)
      this.setPilotPreview(false);
    this.design = design;
    this.floraGround.visible =
      design.category === 'flora' && !this.pilotPreview;
    this.grid.visible = design.category !== 'flora' && !this.pilotPreview;
    this.selectedId = selectedId;
    this.transform.detach();
    disposePartMeshes(this.root);
    const group = selectedIds.length > 1 ? new THREE.Group() : null;
    const groupCenter = new THREE.Vector3();
    if (group) {
      for (const part of design.parts.filter((p) => selectedIds.includes(p.id)))
        groupCenter.add(new THREE.Vector3().fromArray(part.position));
      groupCenter.multiplyScalar(1 / selectedIds.length);
      group.position.copy(groupCenter);
      group.userData.multiSelection = true;
      this.root.add(group);
    }
    for (const part of design.parts) {
      const mesh = new THREE.Mesh(
        createPartGeometry(part),
        new THREE.MeshStandardMaterial({
          color: part.color,
          flatShading: true,
          roughness: 1,
          emissive:
            part.id === selectedId || selectedIds.includes(part.id)
              ? 0x183a40
              : 0x000000,
        }),
      );
      mesh.position.fromArray(part.position);
      mesh.rotation.set(...part.rotation.map(THREE.MathUtils.degToRad));
      mesh.scale.fromArray(part.scale);
      mesh.userData.partId = part.id;
      if (part.instrument) {
        const screen = createDisplayScreen(part);
        screen.draw(SAMPLE_READOUTS);
        screen.mesh.userData.partId = part.id;
        mesh.add(screen.mesh);
      }
      if (group && selectedIds.includes(part.id)) {
        mesh.position.sub(groupCenter);
        group.add(mesh);
      } else this.root.add(mesh);
      if (!group && part.id === selectedId) this.transform.attach(mesh);
    }
    if (group) {
      if (this.transform.mode === 'scale') this.transform.setMode('translate');
      this.transform.attach(group);
    }
    if (design.pilotViewpoint) {
      this.marker = createPilotMarker(design.pilotViewpoint);
      this.root.add(this.marker);
      if (selectedId === PILOT_VIEWPOINT_ID) {
        if (this.transform.mode === 'scale')
          this.transform.setMode('translate');
        this.transform.attach(this.marker);
      }
    } else this.marker = null;
    if (this.pilotPreview) this.updatePilotPreview();
  }

  /** Draws an inspectCockpitDesign() report; null removes the overlay. */
  showValidation(report) {
    this.report = report;
    this.drawOverlay();
  }

  setOverlay(enabled) {
    this.overlayEnabled = enabled;
    this.drawOverlay();
  }

  drawOverlay() {
    disposePartMeshes(this.overlayRoot);
    if (!this.overlayEnabled || !this.report) return;
    this.overlayRoot.add(
      createValidationOverlay(this.report, {
        selectedId: this.selectedId,
        pilotView: Boolean(this.pilotPreview),
      }),
    );
  }

  setMode(mode) {
    if (this.pilotPreview) return;
    if (this.transform.object?.userData.multiSelection && mode === 'scale')
      mode = 'translate';
    if (
      this.transform.object?.userData.partId === PILOT_VIEWPOINT_ID &&
      mode === 'scale'
    )
      mode = 'translate';
    this.transform.setMode(mode);
  }
  setPilotPreview(enabled) {
    if (enabled === Boolean(this.pilotPreview)) return;
    if (enabled) {
      if (!this.design?.pilotViewpoint)
        throw new Error('This design has no pilot viewpoint. Add one first.');
      this.editingPose = {
        position: this.camera.position.clone(),
        rotation: this.camera.quaternion.clone(),
        target: this.orbit.target.clone(),
        fov: this.camera.fov,
        near: this.camera.near,
      };
    }
    this.pilotPreview = enabled;
    this.orbit.enabled = !enabled;
    this.transform.enabled = !enabled;
    this.helper.visible = !enabled;
    this.grid.visible = !enabled && this.design.category !== 'flora';
    this.floraGround.visible = !enabled && this.design.category === 'flora';
    if (this.forward) this.forward.visible = !enabled;
    if (this.marker) this.marker.visible = !enabled;
    if (enabled) {
      this.camera.fov = 70;
      this.camera.near = 0.1;
      this.updatePilotPreview();
    } else {
      this.camera.position.copy(this.editingPose.position);
      this.camera.quaternion.copy(this.editingPose.rotation);
      this.orbit.target.copy(this.editingPose.target);
      this.camera.fov = this.editingPose.fov;
      this.camera.near = this.editingPose.near;
    }
    this.camera.updateProjectionMatrix();
    this.drawOverlay();
  }
  updatePilotPreview() {
    this.camera.position.fromArray(this.design.pilotViewpoint.position);
    this.camera.rotation.set(
      ...this.design.pilotViewpoint.rotation.map(THREE.MathUtils.degToRad),
    );
    this.marker.visible = false;
    this.helper.visible = false;
  }
  render() {
    if (!this.pilotPreview) this.orbit.update();
    this.renderer.render(this.scene, this.camera);
    this.frame = requestAnimationFrame(this.render);
  }
  dispose() {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.canvas.removeEventListener('pointerdown', this.handleDown, true);
    globalThis.window?.removeEventListener(
      'pointermove',
      this.handleMove,
      true,
    );
    globalThis.window?.removeEventListener('pointerup', this.handleUp, true);
    this.selectionBox?.remove();
    this.transform.detach();
    this.transform.dispose();
    this.orbit.dispose();
    disposePartMeshes(this.root);
    disposePartMeshes(this.overlayRoot);
    if (this.forward) disposePartMeshes(this.forward);
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.floraGround.geometry.dispose();
    this.floraGround.material.dispose();
    this.renderer.dispose();
  }
}
