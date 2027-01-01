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
  createPlayerReference,
  PLAYER_REFERENCE_HEIGHT,
  PLAYER_REFERENCE_RADIUS,
  disposePartMeshes,
} from '../src/game/editor/preview.js';
import {
  AssetEditor,
  applyMeshTransform,
} from '../src/game/editor/assetEditor.js';
import { createAssetFiles } from '../src/main/assetFiles.js';
import { CharacterComponent } from '../src/engine/controllers/characterSystem.js';
import phantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };
import { cataloguePublicationSettings, inspectAssetPublication } from '../src/game/assets/assetPublishing.js';
import { PROCEDURAL_CATALOGUE_ENTRIES, createProceduralCatalogueVariation } from '../src/game/editor/proceduralCatalogue.js';
import { createPartGeometry } from '../src/game/editor/partGeometry.js';
import { createShipMesh, generateShipDesign } from '../src/game/ships/shipGenerator.js';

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

test('player reference uses standing character metres without changing assets or selection bounds', () => {
  const config = new CharacterComponent().config;
  assert.equal(PLAYER_REFERENCE_HEIGHT, 2 * (config.standingHalfHeight + config.radius));
  assert.equal(PLAYER_REFERENCE_RADIUS, config.radius);
  const preview = Object.create(AssetPreview.prototype);
  preview.root = new THREE.Group();
  preview.grid = new THREE.GridHelper();
  preview.floraGround = createFloraGroundGuide();
  preview.playerReference = createPlayerReference();
  preview.playerReferenceEnabled = true;
  preview.overlayRoot = new THREE.Group();
  preview.transform = { detach() {} };
  const scene = new THREE.Scene();
  scene.add(preview.root, preview.playerReference);
  const figureBounds = new THREE.Box3().setFromObject(preview.playerReference);
  assert.ok(Math.abs(figureBounds.min.y) < 1e-7);
  assert.ok(Math.abs(figureBounds.max.y - PLAYER_REFERENCE_HEIGHT) < 1e-7);
  assert.ok(Math.abs(figureBounds.getSize(new THREE.Vector3()).x - config.radius * 2) < 1e-7);
  for (const category of Object.keys(CATEGORIES)) {
    const design = category === 'ships' ? structuredClone(phantom) : connected(category);
    const before = structuredClone(design);
    preview.show(design, null);
    assert.equal(preview.playerReference.visible, category !== 'cockpits');
    assert.equal(preview.playerReference.parent, scene);
    assert.ok(!preview.root.children.includes(preview.playerReference));
    preview.playerReference.traverse((object) => assert.equal(object.userData.partId, undefined));
    const bounds = new THREE.Box3().setFromObject(preview.root);
    preview.setPlayerReference(false);
    assert.equal(preview.playerReference.visible, false);
    assert.deepEqual(new THREE.Box3().setFromObject(preview.root), bounds);
    preview.show(design, null);
    assert.equal(preview.playerReference.visible, false);
    preview.setPlayerReference(true);
    assert.equal(preview.playerReference.visible, category !== 'cockpits');
    assert.deepEqual(design, before);
    assert.deepEqual(parseDocument(serializeDocument(design)), before);
  }
  let disposed = 0;
  const material = preview.playerReference.children[0].material;
  material.addEventListener('dispose', () => disposed++);
  const childCount = preview.playerReference.children.length;
  preview.showValidation(null);
  assert.equal(preview.playerReference.children.length, childCount);
  assert.equal(disposed, 0);
  disposePartMeshes(preview.playerReference);
  assert.equal(disposed, 1);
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
  preview.playerReference = createPlayerReference();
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

function scalingPreview(design, selectedIds) {
  const preview = Object.create(AssetPreview.prototype);
  preview.root = new THREE.Group();
  preview.grid = new THREE.GridHelper();
  preview.floraGround = createFloraGroundGuide();
  preview.playerReference = createPlayerReference();
  preview.playerReferenceEnabled = true;
  preview.transform = {
    mode: 'scale',
    detach() { this.object = null; },
    attach(object) { this.object = object; },
    setMode(mode) { this.mode = mode; },
  };
  const scene = new THREE.Scene();
  scene.add(preview.root, preview.playerReference);
  preview.show(design, null, selectedIds);
  return preview;
}

function disposeScalingPreview(preview) {
  disposePartMeshes(preview.root);
  disposePartMeshes(preview.playerReference);
  preview.grid.dispose();
  preview.floraGround.dispose();
}

for (const category of Object.keys(CATEGORIES)) {
  test(`group scaling in ${category} preserves proportions, rotations and attachments with undo/redo`, async () => {
    const design = connected(category);
    const [a, b] = design.parts;
    a.position = [3, -2, 5];
    b.position = [7, 4, -1];
    a.scale = [1, 2, 0.5];
    b.scale = [2, 0.75, 3];
    a.rotation = [370, 20, -30];
    b.rotation = [-15, 390, 42];
    const unselected = newPart(CATEGORIES[category][0]);
    unselected.position = [50, 0, 0];
    design.parts.push(unselected);
    const selectedIds = [a.id, b.id];
    const before = structuredClone(design);
    const preview = scalingPreview(design, selectedIds);
    try {
      const group = preview.transform.object;
      assert.equal(preview.transform.mode, 'scale');
      preview.setMode('translate');
      preview.setMode('scale');
      assert.equal(preview.transform.mode, 'scale');
      const center = new THREE.Vector3(5, 1, 2);
      assert.deepEqual(group.position, center);
      assert.equal(group.children.length, 2);
      assert.ok(!group.children.includes(preview.playerReference));
      const referenceScale = preview.playerReference.scale.clone();
      const referenceBounds = new THREE.Box3().setFromObject(preview.playerReference);
      group.scale.setScalar(2);
      const updated = structuredClone(design);
      applyMeshTransform(updated, group);
      for (let index = 0; index < 2; index++) {
        const original = design.parts[index];
        const part = updated.parts[index];
        const expectedPosition = new THREE.Vector3().fromArray(original.position)
          .sub(center).multiplyScalar(2).add(center);
        assert.ok(new THREE.Vector3().fromArray(part.position).distanceTo(expectedPosition) < 1e-8);
        assert.deepEqual(part.scale, original.scale.map((value) => value * 2));
        assert.deepEqual(part.rotation, original.rotation);
        assert.deepEqual(part.attachment, original.attachment);
        assert.deepEqual(part.shape, original.shape);
      }
      assert.deepEqual(updated.parts[2], unselected);
      assert.deepEqual(preview.playerReference.scale, referenceScale);
      assert.deepEqual(new THREE.Box3().setFromObject(preview.playerReference), referenceBounds);
      assert.deepEqual(design, before);
      const editor = Object.assign(Object.create(AssetEditor.prototype), {
        history: new DesignHistory(design),
        field: () => ({ checked: false }),
        refresh() { preview.show(this.design, null, selectedIds); },
      });
      editor.applyTransform(group);
      assert.equal(editor.history.past.length, 1);
      assert.deepEqual(editor.design, updated);
      const event = (action) => ({ target: { closest: () => ({ dataset: { action } }) } });
      await editor.click(event('undo'));
      assert.deepEqual(editor.design, before);
      await editor.click(event('redo'));
      assert.deepEqual(editor.design, updated);
      // A subsequent drag starts from the newly scaled selection, not its old scale.
      preview.transform.object.scale.setScalar(0.5);
      editor.applyTransform(preview.transform.object);
      for (let index = 0; index < 2; index++) {
        assert.deepEqual(editor.design.parts[index].scale, before.parts[index].scale);
        assert.deepEqual(editor.design.parts[index].position, before.parts[index].position);
      }
      assert.deepEqual(design, before);
    } finally {
      disposeScalingPreview(preview);
    }
  });
}

test('group scaling normalizes axis, plane and center gizmos without affecting single-part scaling', () => {
  const design = connected('ships');
  const preview = scalingPreview(design, design.parts.map((part) => part.id));
  try {
    const group = preview.transform.object;
    for (const [axis, scale, expected] of [
      ['X', [2, 1, 1], 2], ['Y', [1, 0.5, 1], 0.5],
      ['Z', [1, 1, 3], 3], ['XY', [1.2, 2, 1], 2],
      ['YZ', [1, 0.8, 0.5], 0.5], ['XZ', [1.5, 1, 2], 2],
      ['XYZ', [1.5, 1.5, 1.5], 1.5],
    ]) {
      preview.transform.axis = axis;
      group.scale.fromArray(scale);
      preview.updateGroupScale();
      assert.deepEqual(group.scale.toArray(), [expected, expected, expected]);
    }
    preview.show(design, design.parts[0].id);
    const single = preview.transform.object;
    single.scale.set(2, 3, 4);
    preview.transform.axis = 'X';
    preview.updateGroupScale();
    assert.deepEqual(single.scale.toArray(), [2, 3, 4]);
    const updated = structuredClone(design);
    applyMeshTransform(updated, single);
    assert.deepEqual(updated.parts[0].scale, [2, 3, 4]);
    assert.deepEqual(updated.parts[1], design.parts[1]);
  } finally {
    disposeScalingPreview(preview);
  }
});

  function catalogueEditorFixture() {
    const fields = new Map();
    const familyInputs = ['delta', 'articulated-striker'].map((shipFamily) => ({
      dataset: { shipFamily }, checked: false,
    }));
    const field = (name) => {
      if (!fields.has(name)) fields.set(name, {
        value: '', checked: false, hidden: false, children: [],
        closest: () => null,
        replaceChildren(...children) {
          this.children = children;
          this.value = children[0]?.value ?? '';
        },
        querySelectorAll: (selector) => selector === 'input:checked'
          ? familyInputs.filter((input) => input.checked) : familyInputs,
      });
      return fields.get(name);
    };
    field('catalogue-seed').value = '1';
    const buttons = new Map();
    const messages = [];
    const root = new THREE.Group();
    const previews = [];
    const editor = Object.assign(Object.create(AssetEditor.prototype), {
      history: new DesignHistory(connected('ships')),
      publishAvailable: true, publishing: false, catalogueEntries: [],
      field, status: (message) => messages.push(message),
      abort: { signal: { aborted: false } },
      container: { querySelector: (selector) => {
        if (!buttons.has(selector)) buttons.set(selector, {});
        return buttons.get(selector);
      } },
      cataloguePreview: {
        show(document) { previews.push(document); disposePartMeshes(root); },
        showObject(object) { root.add(object); },
        resizeCanvas() {}, frameAsset() {},
        dispose() { disposePartMeshes(root); },
      },
      refreshRetirement() {},
      showPublicationIssues() {},
      refresh() { this.refreshPublishing(); },
    });
    return { editor, fields, buttons, messages, previews, root };
  }

  test('catalogue browser frames only preview geometry, excluding the player reference', () => {
    const preview = Object.create(AssetPreview.prototype);
    preview.root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 8), new THREE.MeshBasicMaterial());
    mesh.position.set(20, 3, -10);
    preview.root.add(mesh);
    preview.playerReference = createPlayerReference();
    preview.playerReference.position.set(1000, 1000, 1000);
    preview.camera = new THREE.PerspectiveCamera(45, 0.5, 0.01, 50000);
    preview.orbit = { target: new THREE.Vector3(), update() {} };
    try {
      preview.frameAsset();
      assert.deepEqual(preview.orbit.target.toArray(), [20, 3, -10]);
      preview.camera.lookAt(preview.orbit.target);
      preview.camera.updateMatrixWorld();
      const bounds = new THREE.Box3().setFromObject(preview.root);
      for (const x of [bounds.min.x, bounds.max.x])
        for (const y of [bounds.min.y, bounds.max.y])
          for (const z of [bounds.min.z, bounds.max.z]) {
            const projected = new THREE.Vector3(x, y, z).project(preview.camera);
            assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1);
            assert.ok(projected.z > -1 && projected.z < 1);
          }
    } finally {
      disposePartMeshes(preview.root);
      disposePartMeshes(preview.playerReference);
    }
  });

  test('catalogue browser filters named previews without replacing the draft and loads retired designs only after confirmation', async () => {
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    const previousConfirm = globalThis.confirm;
    globalThis.document = { createElement: () => ({}) };
    const document = connected('cockpits');
    document.name = 'Retired editor cockpit';
    const record = {
      id: document.id, version: '2', category: 'cockpits', document,
      compatibility: { usage: 'ship-cockpit-v1', shipFamilies: ['delta'], preserveAuthoredColors: false },
    };
    const entry = {
      kind: 'published', id: record.id, name: document.name, category: document.category,
      record, retired: true, canRepublish: true, issues: [],
    };
    globalThis.window = { assetFiles: { browse: async () => ({
      entries: [entry], unsupported: [], catalogueVersion: '9',
    }) } };
    const { editor, messages, previews, root } = catalogueEditorFixture();
    const before = structuredClone(editor.design);
    const event = { target: { closest: () => ({ dataset: { action: 'catalogue-load' } }) } };
    try {
      await editor.browseCatalogue();
      assert.deepEqual(editor.design, before);
      assert.deepEqual(previews.at(-1), record.document);
      assert.match(editor.field('catalogue-details').textContent, /Retired.*can still be loaded/);
      editor.field('catalogue-category').value = 'cockpits';
      editor.refreshCatalogue();
      assert.equal(editor.field('catalogue-items').children.length, 1);
      assert.match(editor.field('catalogue-items').children[0].textContent, /RETIRED/);
      let prompt;
      globalThis.confirm = (text) => { prompt = text; return false; };
      await editor.click(event);
      assert.match(prompt, /Unsaved editor work/);
      assert.deepEqual(editor.design, before);
      globalThis.confirm = () => true;
      await editor.click(event);
      assert.deepEqual(editor.design, record.document);
      assert.equal(editor.field('publish-update').checked, false);
      assert.equal(editor.field('publish-reviewed').checked, false);
      assert.deepEqual(editor.publicationSettings(), cataloguePublicationSettings(record));
      assert.match(messages.at(-1), /retired.*confirm ownership/);
      editor.history.current.parts[0].color = '#123456';
      assert.notEqual(record.document.parts[0].color, '#123456');
      assert.equal(editor.field('catalogue-browser').hidden, true);
      assert.equal(editor.cataloguePreview, null);
    } finally {
      disposePartMeshes(root);
      globalThis.document = previousDocument;
      globalThis.window = previousWindow;
      globalThis.confirm = previousConfirm;
    }
  });

  test('catalogue loading preserves legacy publishing policy without silently migrating it', () => {
    const previousDocument = globalThis.document;
    const previousConfirm = globalThis.confirm;
    globalThis.document = { createElement: () => ({}) };
    globalThis.confirm = () => true;
    const { editor, root } = catalogueEditorFixture();
    const document = connected('flora');
    const restored = { usage: 'visual-flora-v1', updateExisting: false };
    try {
      assert.equal(editor.replaceDesign(document, restored), true);
      assert.deepEqual(editor.publicationSettings(), restored);
      editor.refreshPublishing();
      assert.equal(editor.field('publish-usage').value, 'visual-flora-v1');
      editor.field('publish-usage').value = 'visual-flora-v2';
      editor.change({ target: editor.field('publish-usage') });
      editor.refreshPublishing();
      assert.equal(editor.field('publish-usage').value, 'visual-flora-v2');
      assert.deepEqual(editor.design, document);
    } finally {
      disposePartMeshes(root);
      globalThis.document = previousDocument;
      globalThis.confirm = previousConfirm;
    }
  });

  test('procedural catalogue rock seeds retain exact visible triangles and can publish as independent designs', () => {
    const entry = PROCEDURAL_CATALOGUE_ENTRIES.find((item) => item.generator === 'rock');
    const variations = ['first-rock', 'second-rock', 'first-rock'].map((seed) =>
      createProceduralCatalogueVariation(entry, seed));
    try {
      assert.deepEqual(variations[0].document.parts[0].mesh, variations[2].document.parts[0].mesh);
      assert.notDeepEqual(variations[0].document.parts[0].mesh, variations[1].document.parts[0].mesh);
      for (const variation of variations) {
        const part = variation.document.parts[0];
        const edited = createPartGeometry(part);
        try {
          assert.deepEqual(Array.from(edited.getAttribute('position').array),
            Array.from(variation.object.geometry.getAttribute('position').array));
          assert.equal(variation.object.material.color.getHexString(), part.color.slice(1));
          assert.equal(inspectAssetPublication(variation.document, variation.settings).issues.length, 0);
          assert.notEqual(variation.document.id, entry.id);
          assert.equal(variation.settings.updateExisting, false);
          assert.match(variation.reason, /does not change the built-in rock family/);
        } finally { edited.dispose(); }
      }
      assert.throws(() => createProceduralCatalogueVariation(entry, ''), /seed/);
      assert.throws(() => createProceduralCatalogueVariation(entry, 'x'.repeat(65)), /seed/);
    } finally {
      for (const variation of variations) {
        const root = new THREE.Group();
        root.add(variation.object);
        disposePartMeshes(root);
      }
    }
  });

  test('procedural catalogue uses actual ship and flora visuals and refuses lossy editor conversions', () => {
    const ship = PROCEDURAL_CATALOGUE_ENTRIES.find((item) => item.generator === 'ship');
    const flora = PROCEDURAL_CATALOGUE_ENTRIES.find((item) => item.generator === 'flora');
    const variation = createProceduralCatalogueVariation(ship, 'ship-seed');
    const original = createShipMesh(generateShipDesign('ship-seed', { family: ship.family }));
    const plant = createProceduralCatalogueVariation(flora, '');
    try {
      assert.equal(variation.document, null);
      assert.match(variation.reason, /emissive.*roughness/);
      assert.equal(variation.object.children.length, original.children.length);
      for (let index = 0; index < original.children.length; index++) {
        assert.deepEqual(variation.object.children[index].geometry.getAttribute('position').array,
          original.children[index].geometry.getAttribute('position').array);
        assert.deepEqual(variation.object.children[index].material.color, original.children[index].material.color);
        assert.deepEqual(variation.object.children[index].material.emissive, original.children[index].material.emissive);
      }
      assert.equal(plant.document, null);
      assert.equal(plant.object.material.vertexColors, true);
      assert.ok(plant.object.geometry.getAttribute('color'));
      assert.match(plant.reason, /per-vertex.*per-instance/);
    } finally {
      const root = new THREE.Group();
      root.add(variation.object, original, plant.object);
      disposePartMeshes(root);
    }
  });

  test('procedural catalogue browser disables lossy/stale variations and loads a faithful seed only after confirmation', async () => {
    const previousDocument = globalThis.document;
    const previousConfirm = globalThis.confirm;
    globalThis.document = { createElement: () => ({}) };
    globalThis.confirm = () => true;
    const { editor, buttons, messages, root } = catalogueEditorFixture();
    editor.catalogueEntries = PROCEDURAL_CATALOGUE_ENTRIES;
    const ship = PROCEDURAL_CATALOGUE_ENTRIES.find((item) => item.generator === 'ship');
    const rock = PROCEDURAL_CATALOGUE_ENTRIES.find((item) => item.generator === 'rock');
    const event = { target: { closest: () => ({ dataset: { action: 'catalogue-load' } }) } };
    const before = structuredClone(editor.design);
    try {
      editor.field('catalogue-items').value = ship.id;
      editor.previewCatalogue();
      assert.equal(buttons.get('[data-action="catalogue-load"]').disabled, true);
      await editor.click(event);
      assert.match(messages.at(-1), /Preview only/);
      assert.deepEqual(editor.design, before);
      editor.field('catalogue-items').value = rock.id;
      editor.previewCatalogue();
      const previewed = structuredClone(editor.catalogueVariation.document);
      editor.field('catalogue-seed').value = 'not-previewed';
      await editor.click(event);
      assert.match(messages.at(-1), /Preview the current seed/);
      assert.deepEqual(editor.design, before);
      editor.field('catalogue-seed').value = '';
      assert.throws(() => editor.previewCatalogue(), /seed/);
      assert.equal(editor.catalogueVariation, null);
      assert.equal(buttons.get('[data-action="catalogue-load"]').disabled, true);
      assert.equal(root.children.length, 0);
      editor.field('catalogue-seed').value = '1';
      editor.previewCatalogue();
      const currentVariation = structuredClone(editor.catalogueVariation.document);
      assert.deepEqual(currentVariation.parts[0].mesh, previewed.parts[0].mesh);
      await editor.click(event);
      assert.deepEqual(editor.design, currentVariation);
      assert.equal(editor.field('publish-update').checked, false);
      assert.equal(editor.publicationSettings().usage, 'surface-rock-v2');
      assert.match(messages.at(-1), /independent procedural variation/);
    } finally {
      disposePartMeshes(root);
      globalThis.document = previousDocument;
      globalThis.confirm = previousConfirm;
    }
  });
test('invalid group scaling is rejected without adding an undo step or changing the design', () => {
  const design = connected('rocks');
  const preview = scalingPreview(design, design.parts.map((part) => part.id));
  const messages = [];
  const editor = Object.assign(Object.create(AssetEditor.prototype), {
    history: new DesignHistory(design),
    status: (message) => messages.push(message),
    field: () => ({ checked: false }),
    refresh() { preview.show(this.design, null, design.parts.map((part) => part.id)); },
  });
  try {
    for (const scale of [[2, 1, 1], [0, 0, 0], [-1, -1, -1], [NaN, NaN, NaN], [101, 101, 101]]) {
      preview.transform.object.scale.fromArray(scale);
      editor.applyTransform(preview.transform.object);
      assert.deepEqual(editor.design, design);
      assert.equal(editor.history.past.length, 0);
      assert.deepEqual(preview.transform.object.scale.toArray(), [1, 1, 1]);
    }
    assert.match(messages[0], /uniform and positive/);
    assert.match(messages.at(-1), /scale/);
  } finally {
    disposeScalingPreview(preview);
  }
});
