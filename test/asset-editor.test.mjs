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
} from '../src/game/editor/design.js';
import { AssetPreview, disposePartMeshes } from '../src/game/editor/preview.js';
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

test('closing a preview stops rendering and releases controls and GPU resources', () => {
  const calls = [];
  const previousCancel = globalThis.cancelAnimationFrame;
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
  preview.grid = {
    geometry: disposable('grid geometry'),
    material: disposable('grid material'),
  };
  preview.renderer = disposable('renderer');
  try {
    preview.dispose();
    assert.deepEqual(calls, [
      'frame:7',
      'observer',
      'pointerdown',
      'pointerup',
      'detach',
      'transform',
      'orbit',
      'grid geometry',
      'grid material',
      'renderer',
    ]);
  } finally {
    if (previousCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = previousCancel;
  }
});
