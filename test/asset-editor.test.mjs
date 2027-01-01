import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import {
  CATEGORIES,
  DesignHistory,
  designWarnings,
  newDesign,
  newPart,
  parseDocument,
  partDocument,
  serializeDocument,
  validateDocument,
  PILOT_VIEWPOINT_ID,
} from '../src/game/editor/design.js';
import {
  AssetPreview,
  createFloraGroundGuide,
  createPilotMarker,
  disposePartMeshes,
} from '../src/game/editor/preview.js';
import {
  AssetEditor,
  applyMeshTransform,
} from '../src/game/editor/assetEditor.js';
import { createAssetFiles } from '../src/main/assetFiles.js';

function connected(category = 'stations') {
  const design = newDesign(category);
  const a = newPart(CATEGORIES[category][0]);
  const b = newPart(CATEGORIES[category][1]);
  b.attachment = { parentId: a.id, parentPort: 'right', port: 'left' };
  design.parts.push(a, b);
  return design;
}

test('all categories and part documents round trip without losing authoring data', () => {
  for (const category of Object.keys(CATEGORIES)) {
    const design = connected(category);
    design.parts[0].shape.taper = 0.4;
    design.parts[1].rotation = [10, 20, 30];
    assert.deepEqual(parseDocument(serializeDocument(design)), design);
    const part = partDocument(design, design.parts[1]);
    assert.equal(part.kind, 'part');
    assert.equal(part.parts[0].attachment, null);
    assert.deepEqual(parseDocument(serializeDocument(part)), part);
  }
});

test('format rejects unsupported, malformed, unsafe and inconsistent data', () => {
  const design = connected();
  for (const mutate of [
    (d) => {
      d.version = 2;
    },
    (d) => {
      d.parts[0].shape.width = Infinity;
    },
    (d) => {
      d.parts[0].color = 'red';
    },
    (d) => {
      d.parts[0].type = 'hull';
    },
    (d) => {
      d.parts[0].script = 'alert(1)';
    },
    (d) => {
      d.parts[1].id = d.parts[0].id;
    },
    (d) => {
      d.parts[1].attachment.parentId = 'missing';
    },
    (d) => {
      d.parts[0].attachment = {
        parentId: d.parts[1].id,
        parentPort: 'right',
        port: 'left',
      };
    },
  ]) {
    const invalid = structuredClone(design);
    mutate(invalid);
    assert.throws(() => validateDocument(invalid));
  }
  assert.throws(() => parseDocument('{'), /Invalid JSON/);
  const duplicatePort = connected();
  const third = newPart('room');
  third.attachment = {
    parentId: duplicatePort.parts[0].id,
    parentPort: 'right',
    port: 'left',
  };
  duplicatePort.parts.push(third);
  assert.throws(() => validateDocument(duplicatePort), /port already used/);
});

test('warnings distinguish missing parts, logical disconnection and open station ports', () => {
  const ship = newDesign('ships');
  assert.match(designWarnings(ship).join(' '), /hull/);
  const station = connected();
  assert.match(designWarnings(station).join(' '), /2 unconnected station/);
  station.parts[1].attachment = null;
  assert.match(designWarnings(station).join(' '), /disconnected/);
});

test('history snapshots, undo, redo, branching and failed changes are isolated', () => {
  const original = newDesign();
  const history = new DesignHistory(original);
  const changed = structuredClone(original);
  changed.parts.push(newPart('hull'));
  history.commit(changed);
  changed.parts[0].color = '#ffffff';
  assert.notEqual(history.current.parts[0].color, '#ffffff');
  assert.deepEqual(history.undo(), original);
  assert.equal(history.redo().parts.length, 1);
  history.undo();
  const other = structuredClone(original);
  other.name = 'Other';
  history.commit(other);
  assert.equal(history.redo().name, 'Other');
  other.name = '';
  assert.throws(() => history.commit(other));
  assert.equal(history.current.name, 'Other');
});

test('dialog file API round trips, rejects invalid and oversized imports, and honors cancellation', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), '32x-asset-'));
  const file = path.join(dir, 'asset.json');
  const dialog = {
    showOpenDialog: async () => ({ canceled: false, filePaths: [file] }),
    showSaveDialog: async () => ({ canceled: false, filePath: file }),
  };
  const api = createAssetFiles(dialog, () => null);
  try {
    const design = connected();
    assert.equal(await api.save(design), true);
    assert.deepEqual(await api.open(), design);
    assert.deepEqual(parseDocument(await readFile(file, 'utf8')), design);
    await writeFile(file, '{"version": 999}');
    await assert.rejects(api.open());
    await writeFile(file, Buffer.alloc(2 * 1024 * 1024 + 1));
    await assert.rejects(api.open(), /2 MB/);
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => ({ canceled: true });
    assert.equal(await api.open(), null);
    assert.equal(await api.save(design), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('preview part cleanup disposes each owned geometry and material', () => {
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  let geometryDisposed = 0;
  let materialDisposed = 0;
  geometry.addEventListener('dispose', () => geometryDisposed++);
  material.addEventListener('dispose', () => materialDisposed++);
  root.add(new THREE.Mesh(geometry, material));
  disposePartMeshes(root);
  assert.equal(root.children.length, 0);
  assert.equal(geometryDisposed, 1);
  assert.equal(materialDisposed, 1);
});

test('flora ground wireframe stays at Y=0 across edits and is absent from other categories and exports', () => {
  const preview = Object.create(AssetPreview.prototype);
  preview.root = new THREE.Group();
  preview.grid = new THREE.GridHelper();
  preview.floraGround = createFloraGroundGuide();
  preview.transform = { detach() {} };
  const design = newDesign('flora');
  design.parts.push(newPart('stem'));
  const before = structuredClone(design);
  preview.show(design, null);
  assert.equal(preview.floraGround.visible, true);
  assert.equal(preview.grid.visible, false);
  assert.equal(preview.floraGround.parent, null);
  assert.equal(preview.floraGround.material.depthTest, false);
  const positions = preview.floraGround.geometry.getAttribute('position');
  for (let index = 0; index < positions.count; index++) {
    assert.equal(positions.getY(index), 0);
    assert.ok(Math.abs(positions.getX(index)) <= 3);
    assert.ok(Math.abs(positions.getZ(index)) <= 3);
  }
  assert.deepEqual(design, before);
  assert.deepEqual(parseDocument(serializeDocument(design)), before);
  design.parts[0].position[1] = 5;
  preview.show(design, null);
  assert.equal(preview.floraGround.position.y, 0);
  assert.equal(preview.root.children[0].position.y, 5);
  for (const category of ['rocks', 'ships', 'stations', 'cockpits']) {
    preview.show(newDesign(category), null);
    assert.equal(preview.floraGround.visible, false);
    assert.equal(preview.grid.visible, true);
  }
  disposePartMeshes(preview.root);
  preview.grid.dispose();
  preview.floraGround.dispose();
});

test('closing a preview stops rendering and releases controls and GPU resources', () => {
  const calls = [];
  const previousCancel = globalThis.cancelAnimationFrame;
  const previousWindow = globalThis.window;
  globalThis.window = { removeEventListener: (name) => calls.push(name) };
  globalThis.cancelAnimationFrame = (frame) => calls.push(`frame:${frame}`);
  const preview = Object.create(AssetPreview.prototype);
  const disposable = (name) => ({ dispose: () => calls.push(name) });
  preview.frame = 7;
  preview.resize = { disconnect: () => calls.push('observer') };
  preview.canvas = { removeEventListener: (name) => calls.push(name) };
  preview.transform = {
    detach: () => calls.push('detach'),
    ...disposable('transform'),
  };
  preview.orbit = disposable('orbit');
  preview.root = new THREE.Group();
  const overlayGeometry = new THREE.BoxGeometry();
  overlayGeometry.addEventListener('dispose', () => calls.push('overlay'));
  preview.overlayRoot = new THREE.Group();
  preview.overlayRoot.add(
    new THREE.Mesh(overlayGeometry, new THREE.MeshBasicMaterial()),
  );
  preview.grid = {
    geometry: disposable('grid geometry'),
    material: disposable('grid material'),
  };
  preview.floraGround = {
    geometry: disposable('flora ground geometry'),
    material: disposable('flora ground material'),
  };
  preview.renderer = disposable('renderer');
  try {
    preview.dispose();
    assert.deepEqual(calls, [
      'frame:7',
      'observer',
      'pointerdown',
      'pointermove',
      'pointerup',
      'detach',
      'transform',
      'orbit',
      'overlay',
      'grid geometry',
      'grid material',
      'flora ground geometry',
      'flora ground material',
      'renderer',
    ]);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = previousCancel;
  }
});

test('pilot viewpoint round trips, preserves legacy designs and rejects invalid poses', () => {
  const design = connected('cockpits');
  design.pilotViewpoint = {
    position: [0.1, 0.2, -0.3],
    rotation: [10, -20, 30],
  };
  assert.deepEqual(parseDocument(serializeDocument(design)), design);
  const legacy = structuredClone(design);
  legacy.version = 1;
  delete legacy.pilotViewpoint;
  assert.deepEqual(parseDocument(serializeDocument(legacy)), legacy);
  assert.equal(partDocument(design, design.parts[0]).version, 1);
  for (const change of [
    (d) => delete d.pilotViewpoint,
    (d) => {
      d.pilotViewpoint = null;
    },
    (d) => {
      d.pilotViewpoint.position = [0, NaN, 0];
    },
    (d) => {
      d.pilotViewpoint.rotation = [0, Infinity, 0];
    },
    (d) => {
      d.pilotViewpoint.rotation = [0, 181, 0];
    },
    (d) => {
      d.pilotViewpoint.position = [0, 0];
    },
    (d) => {
      d.pilotViewpoint.scale = [1, 1, 1];
    },
  ]) {
    const invalid = structuredClone(design);
    change(invalid);
    assert.throws(() => validateDocument(invalid), /pilot viewpoint/i);
  }
});

test('pilot marker transform edits use history without creating a runtime part', () => {
  const editor = Object.create(AssetEditor.prototype);
  editor.history = new DesignHistory(newDesign('cockpits'));
  editor.refresh = () => {};
  editor.field = () => ({ checked: false });
  const marker = createPilotMarker(editor.design.pilotViewpoint);
  assert.equal(marker.userData.partId, PILOT_VIEWPOINT_ID);
  marker.position.set(1, 0.5, -1);
  marker.rotation.set(0.1, 0.2, 0.3);
  editor.applyTransform(marker);
  assert.deepEqual(editor.design.pilotViewpoint.position, [1, 0.5, -1]);
  assert.ok(
    Math.abs(editor.design.pilotViewpoint.rotation[1] - (0.2 * 180) / Math.PI) <
      1e-10,
  );
  assert.equal(editor.design.parts.length, 0);
  editor.history.undo();
  assert.deepEqual(editor.design.pilotViewpoint.position, [0, 0, 0]);
  editor.history.redo();
  assert.deepEqual(editor.design.pilotViewpoint.position, [1, 0.5, -1]);
  const disposals = [];
  marker.traverse((mesh) => {
    mesh.geometry?.addEventListener('dispose', () =>
      disposals.push('geometry'),
    );
    mesh.material?.addEventListener('dispose', () =>
      disposals.push('material'),
    );
  });
  const root = new THREE.Group();
  root.add(marker);
  disposePartMeshes(root);
  assert.equal(disposals.length, 8);
});

test('dragging revalidates a copy without committing history or the overlay into the design', () => {
  const editor = Object.create(AssetEditor.prototype);
  const part = newPart('panel');
  const design = newDesign('cockpits');
  design.parts.push(part);
  editor.history = new DesignHistory(design);
  let shown;
  editor.showValidation = (next) => (shown = next);
  const mesh = new THREE.Mesh();
  mesh.userData.partId = part.id;
  mesh.position.set(0, -1, -2);
  editor.previewTransform(mesh);
  assert.deepEqual(shown.parts[0].position, [0, -1, -2]);
  assert.deepEqual(editor.design, design);
  assert.equal(serializeDocument(editor.design).includes('overlay'), false);
});

test('pilot preview places and rotates the camera, hides editor helpers, and restores editing view', () => {
  const preview = Object.create(AssetPreview.prototype);
  preview.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  preview.camera.position.set(8, 7, 12);
  preview.camera.rotation.set(0.1, 0.2, 0);
  const before = preview.camera.quaternion.clone();
  preview.orbit = { enabled: true, target: new THREE.Vector3(1, 2, 3) };
  preview.transform = { enabled: true };
  preview.helper = { visible: true };
  preview.grid = { visible: true };
  preview.floraGround = { visible: false };
  preview.overlayRoot = new THREE.Group();
  preview.design = newDesign('cockpits');
  preview.design.pilotViewpoint = {
    position: [1, 2, 3],
    rotation: [10, 20, 30],
  };
  preview.marker = createPilotMarker(preview.design.pilotViewpoint);
  preview.setPilotPreview(true);
  assert.deepEqual(preview.camera.position.toArray(), [1, 2, 3]);
  assert.ok(
    preview.camera.quaternion.angleTo(preview.marker.quaternion) < 1e-7,
  );
  assert.equal(preview.camera.fov, 70);
  assert.equal(preview.camera.near, 0.1);
  assert.equal(preview.orbit.enabled, false);
  assert.equal(preview.marker.visible, false);
  assert.equal(preview.helper.visible, false);
  assert.equal(preview.grid.visible, false);
  preview.setPilotPreview(false);
  assert.deepEqual(preview.camera.position.toArray(), [8, 7, 12]);
  assert.ok(preview.camera.quaternion.angleTo(before) < 1e-7);
  assert.equal(preview.camera.fov, 45);
  assert.equal(preview.camera.near, 0.01);
  assert.equal(preview.orbit.enabled, true);
  assert.equal(preview.marker.visible, true);
  const root = new THREE.Group();
  root.add(preview.marker);
  disposePartMeshes(root);
});

test('group move and rotation preserve part offsets and orientations as one undoable edit', () => {
  const design = connected('ships');
  const [a, b] = design.parts;
  a.position = [1, 0, 0];
  b.position = [-1, 0, 0];
  b.rotation = [0, 30, 0];
  const history = new DesignHistory(design);
  const group = new THREE.Group();
  group.userData.multiSelection = true;
  for (const part of design.parts) {
    const child = new THREE.Object3D();
    child.userData.partId = part.id;
    child.position.fromArray(part.position);
    child.rotation.set(...part.rotation.map(THREE.MathUtils.degToRad));
    group.add(child);
  }
  group.position.set(3, 0, 0);
  group.rotation.y = Math.PI / 2;
  const updated = structuredClone(history.current);
  applyMeshTransform(updated, group);
  history.commit(updated);
  assert.ok(Math.abs(updated.parts[0].position[0] - 3) < 1e-8);
  assert.ok(Math.abs(updated.parts[0].position[2] + 1) < 1e-8);
  assert.ok(Math.abs(updated.parts[1].position[2] - 1) < 1e-8);
  const before = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...design.parts[1].rotation.map(THREE.MathUtils.degToRad)),
  );
  const after = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...updated.parts[1].rotation.map(THREE.MathUtils.degToRad)),
  );
  const expected = new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
    .multiply(before);
  assert.ok(after.angleTo(expected) < 1e-7);
  history.undo();
  assert.deepEqual(history.current.parts, design.parts);
});
