import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import official from '../src/game/assets/officialAssets.json' with { type: 'json' };
import catalogue from '../src/game/assets/officialCatalogue.json' with { type: 'json' };
import ship from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };
import {
  CATEGORIES,
  DesignHistory,
  newDesign,
  newPart,
  parseDocument,
  partDocument,
  serializeDocument,
  validateDocument,
} from '../src/game/editor/design.js';
import {
  createPartGeometry,
  editablePartMesh,
  mirrorPartFaceTriangles,
} from '../src/game/editor/partGeometry.js';
import {
  validateMeshData,
  vertexSelectionCenter,
  withVertexSelectionCoordinate,
} from '../src/game/editor/meshData.js';
import { AssetPreview, disposePartMeshes } from '../src/game/editor/preview.js';
import { applyVertexTransform } from '../src/game/editor/assetEditor.js';
import {
  inspectAssetPublication,
  planAssetPublication,
} from '../src/game/assets/assetPublishing.js';
import { loadAssetCatalogue } from '../src/game/assets/assetCatalogue.js';
import { inspectCockpitDesign } from '../src/game/ships/cockpitDesign.js';
import { displayScreenCorners } from '../src/game/ships/cockpitDisplays.js';
import { inspectShipExterior } from '../src/game/ships/shipExterior.js';
import { createCatalogueRockGeometry } from '../src/game/planets/planetaryCatalogueRocks.js';
import { createCatalogueFloraGeometry } from '../src/game/planets/planetaryFloraRenderer.js';

function edited(part) {
  const mesh = editablePartMesh(part);
  mesh.vertices[0][0] += 0.01;
  return mesh;
}

function previewFor(design) {
  const preview = Object.create(AssetPreview.prototype);
  preview.root = new THREE.Group();
  preview.grid = new THREE.GridHelper();
  preview.floraGround = new THREE.GridHelper();
  preview.transform = {
    mode: 'translate',
    detach() {
      this.object = null;
    },
    attach(object) {
      this.object = object;
    },
    setMode(mode) {
      this.mode = mode;
    },
  };
  preview.design = design;
  preview.selectedId = design.parts[0].id;
  preview.vertexMode = true;
  preview.vertexPartId = preview.selectedId;
  preview.vertexSelection = [];
  preview.show(design, preview.selectedId);
  return preview;
}

test('all primitive types bake safely and cube corners are shared', () => {
  for (const type of new Set(Object.values(CATEGORIES).flat())) {
    const mesh = editablePartMesh(newPart(type));
    validateMeshData(mesh);
    if (type === 'hull') {
      assert.equal(mesh.vertices.length, 8);
      assert.equal(mesh.triangles.length, 12);
      assert.ok(mesh.triangles.filter((face) => face.includes(0)).length > 1);
    }
  }
});

function reflectedTriangles(mesh, triangles, axis) {
  return triangles.map((triangle) =>
    triangle.map((index) => {
      const position = [...mesh.vertices[index]];
      position[axis] = -position[axis];
      const reflected = mesh.vertices.findIndex((vertex) =>
        vertex.every((value, dimension) => Math.abs(value - position[dimension]) < 1e-6),
      );
      assert.notEqual(reflected, -1, 'reflected vertex must exist');
      return reflected;
    }).sort((a, b) => a - b).join(','),
  ).sort();
}

function triangleKeys(triangles) {
  return triangles.map((triangle) => [...triangle].sort((a, b) => a - b).join(',')).sort();
}

function restoreLegacyTriangles(mesh, offsets) {
  const legacy = structuredClone(mesh);
  for (const offset of offsets) {
    const [a, b, d] = legacy.triangles[offset];
    const [sharedA, sharedD, c] = legacy.triangles[offset + 1];
    assert.equal(a, sharedA);
    assert.equal(d, sharedD);
    legacy.triangles[offset] = [a, b, c];
    legacy.triangles[offset + 1] = [b, d, c];
  }
  return legacy;
}

test('new box edits mirror opposite face diagonals without mirroring vertex movement', () => {
  const mesh = editablePartMesh(newPart('hull'));
  for (let axis = 0; axis < 3; axis++) {
    const positive = mesh.triangles.filter((triangle) =>
      triangle.every((index) => mesh.vertices[index][axis] > 0),
    );
    const negative = mesh.triangles.filter((triangle) =>
      triangle.every((index) => mesh.vertices[index][axis] < 0),
    );
    assert.equal(positive.length, 2);
    assert.deepEqual(reflectedTriangles(mesh, positive, axis), triangleKeys(negative));
  }
  for (const triangle of mesh.triangles) {
    const [a, b, c] = triangle.map((index) => new THREE.Vector3(...mesh.vertices[index]));
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    assert.ok(normal.dot(a) > 0, 'triangle winding must face outward');
  }
  const opposite = mesh.vertices.findIndex((vertex) =>
    vertex[0] === -mesh.vertices[0][0] &&
    vertex[1] === mesh.vertices[0][1] &&
    vertex[2] === mesh.vertices[0][2],
  );
  const edited = withVertexSelectionCoordinate(mesh, [0], 1, 0.6);
  assert.deepEqual(edited.vertices[opposite], mesh.vertices[opposite]);
  const both = withVertexSelectionCoordinate(edited, [opposite], 1, 0.6);
  const positiveSide = both.triangles.filter((triangle) =>
    triangle.every((index) => both.vertices[index][0] > 0),
  );
  const negativeSide = both.triangles.filter((triangle) =>
    triangle.every((index) => both.vertices[index][0] < 0),
  );
  assert.deepEqual(reflectedTriangles(both, positiveSide, 0), triangleKeys(negativeSide));
});

test('new cylinder edits mirror left and right triangles, including cap fans', () => {
  const mesh = editablePartMesh(newPart('engine'));
  assert.deepEqual(reflectedTriangles(mesh, mesh.triangles, 0), triangleKeys(mesh.triangles));
});

test('legacy primitive meshes change triangles only when explicitly converted and can be undone', () => {
  for (const [type, offsets] of [['hull', [2, 6, 10]], ['engine', [6, 8, 10]]]) {
    const design = newDesign('ships');
    const part = newPart(type);
    const mirrored = editablePartMesh(part);
    part.mesh = restoreLegacyTriangles(mirrored, offsets);
    part.mesh.vertices[0][1] += 0.1;
    design.version = 4;
    design.parts.push(part);
    const before = structuredClone(design);
    assert.deepEqual(editablePartMesh(part), part.mesh);
    assert.deepEqual(parseDocument(serializeDocument(design)), design);
    const converted = mirrorPartFaceTriangles(part);
    assert.deepEqual(converted.vertices, part.mesh.vertices);
    assert.deepEqual(converted.triangles, mirrored.triangles);
    const next = structuredClone(design);
    applyVertexTransform(next, { userData: { partId: part.id, meshData: converted } });
    const history = new DesignHistory(design);
    history.commit(next);
    assert.deepEqual(history.undo(), before);
    assert.deepEqual(history.redo(), next);
    assert.deepEqual(parseDocument(serializeDocument(next)), next);
    assert.equal(mirrorPartFaceTriangles(next.parts[0]), null);

    const custom = structuredClone(part);
    const [a, b, c] = custom.mesh.triangles[0];
    custom.mesh.triangles[0] = [b, c, a];
    assert.throws(() => mirrorPartFaceTriangles(custom), /custom triangle layout/);
    assert.deepEqual(design, before);
  }
});

test('group vertex movement preserves transformed parts and is one undoable edit', () => {
  const design = newDesign('ships');
  const part = newPart('hull');
  part.position = [4, 2, -3];
  part.rotation = [20, 90, 15];
  part.scale = [2, 3, 4];
  design.parts.push(part);
  const history = new DesignHistory(design);
  const preview = previewFor(design);
  try {
    preview.setVertexSelection([0, 1]);
    const before = preview.vertexData.vertices.map((v) => [...v]);
    const beforeWorld = [0, 1].map((index) =>
      preview.vertexMesh.localToWorld(new THREE.Vector3(...before[index])),
    );
    preview.vertexPivot.position.add(new THREE.Vector3(1, 2, 3));
    preview.updateVertexDrag();
    assert.equal(preview.vertexPivot.userData.vertexError, null);
    for (const [i, index] of [0, 1].entries()) {
      const afterWorld = preview.vertexMesh.localToWorld(
        new THREE.Vector3(...preview.vertexData.vertices[index]),
      );
      assert.ok(
        afterWorld.sub(beforeWorld[i]).distanceTo(new THREE.Vector3(1, 2, 3)) <
          1e-8,
      );
    }
    assert.deepEqual(preview.vertexData.vertices[2], before[2]);
    const next = structuredClone(design);
    applyVertexTransform(next, preview.vertexPivot);
    history.commit(next);
    assert.equal(next.version, 4);
    assert.equal(next.parts[0].id, part.id);
    assert.deepEqual(next.parts[0].position, part.position);
    assert.deepEqual(next.parts[0].rotation, part.rotation);
    assert.deepEqual(next.parts[0].scale, part.scale);
    assert.deepEqual(history.undo(), design);
    assert.deepEqual(history.redo(), next);
    assert.deepEqual(parseDocument(serializeDocument(next)), next);
    assert.deepEqual(
      partDocument(next, next.parts[0]).parts[0].mesh,
      next.parts[0].mesh,
    );
  } finally {
    disposePartMeshes(preview.root);
    preview.grid.dispose();
    preview.floraGround.dispose();
  }
});

test('numeric vertex edits use local coordinates, preserve offsets and undo as one edit', () => {
  const design = newDesign('ships');
  const part = newPart('hull');
  part.position = [4, 2, -3];
  part.rotation = [20, 90, 15];
  part.scale = [2, 3, 4];
  design.parts.push(part);
  const mesh = editablePartMesh(part);
  const coordinate = 0.123456789012345;
  const single = withVertexSelectionCoordinate(mesh, [0], 0, coordinate);
  assert.equal(single.vertices[0][0], coordinate);
  assert.deepEqual(single.vertices.slice(1), mesh.vertices.slice(1));
  assert.notDeepEqual(single, mesh);

  const center = vertexSelectionCenter(mesh, [0, 1]);
  const nextMesh = withVertexSelectionCoordinate(mesh, [0, 1], 1, center[1] + 0.125);
  for (const index of [0, 1]) {
    assert.equal(nextMesh.vertices[index][1], mesh.vertices[index][1] + 0.125);
    assert.equal(nextMesh.vertices[index][0], mesh.vertices[index][0]);
    assert.equal(nextMesh.vertices[index][2], mesh.vertices[index][2]);
  }
  assert.deepEqual(nextMesh.vertices.slice(2), mesh.vertices.slice(2));
  const next = structuredClone(design);
  applyVertexTransform(next, { userData: { partId: part.id, meshData: nextMesh } });
  const history = new DesignHistory(design);
  history.commit(next);
  assert.deepEqual(next.parts[0].position, part.position);
  assert.deepEqual(next.parts[0].rotation, part.rotation);
  assert.deepEqual(next.parts[0].scale, part.scale);
  assert.deepEqual(history.undo(), design);
  assert.deepEqual(history.redo(), next);
});

test('numeric vertex edits reject invalid and degenerate results without changing the source', () => {
  const mesh = {
    version: 1,
    vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
    triangles: [[0, 1, 2]],
  };
  const original = structuredClone(mesh);
  assert.throws(() => withVertexSelectionCoordinate(mesh, [], 0, 1), /Select/);
  assert.throws(() => withVertexSelectionCoordinate(mesh, [0], 0, NaN), /finite/);
  assert.throws(() => withVertexSelectionCoordinate(mesh, [0], 0, 10001), /vertex/);
  assert.throws(() => withVertexSelectionCoordinate(mesh, [0], 0, 1), /degenerate/);
  assert.deepEqual(mesh, original);
});

test('malformed meshes and invalid drag coordinates are rejected', () => {
  const part = newPart('hull');
  const mesh = editablePartMesh(part);
  for (const mutate of [
    (value) => {
      value.version = 2;
    },
    (value) => {
      value.vertices[0][0] = NaN;
    },
    (value) => {
      value.vertices[0][0] = 10001;
    },
    (value) => {
      value.triangles[0][0] = 9999;
    },
    (value) => {
      value.triangles[0][1] = value.triangles[0][0];
    },
    (value) => {
      value.triangles.push([...value.triangles[0]]);
    },
    (value) => {
      value.vertices.push([0, 0, 0]);
    },
    (value) => {
      value.vertices = Array.from({ length: 513 }, () => [0, 0, 0]);
    },
  ]) {
    const invalid = structuredClone(mesh);
    mutate(invalid);
    assert.throws(() => validateMeshData(invalid));
  }
  const legacy = newDesign();
  part.mesh = mesh;
  legacy.parts.push(part);
  assert.throws(() => validateDocument(legacy), /unexpected fields/);
  assert.throws(() => parseDocument(' '.repeat(2 * 1024 * 1024 + 1)), /2 MB/);
  const separate = {
    version: 1,
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 0],
      [0, 0, 1],
      [1, 0, 1],
    ],
    triangles: [
      [0, 1, 2],
      [3, 4, 5],
    ],
  };
  validateMeshData(separate);
  assert.deepEqual(editablePartMesh({ ...part, mesh: separate }), separate);
  separate.vertices[0][0] = 0.1;
  assert.deepEqual(separate.vertices[3], [0, 0, 0]);
  assert.throws(
    () =>
      validateMeshData({
        version: 1,
        vertices: [
          [5000, 0, 0],
          [5000.00001, 0, 0],
          [5000, 1, 0],
        ],
        triangles: [[0, 1, 2]],
      }),
    /degenerate/,
  );

  const design = newDesign('ships');
  design.parts.push(newPart('hull'));
  const preview = previewFor(design);
  try {
    preview.setVertexSelection([0]);
    const before = structuredClone(preview.vertexData);
    preview.vertexPivot.position.x += 20000;
    preview.updateVertexDrag();
    assert.match(preview.vertexPivot.userData.vertexError, /vertex/);
    assert.deepEqual(preview.vertexData, before);
  } finally {
    disposePartMeshes(preview.root);
    preview.grid.dispose();
    preview.floraGround.dispose();
  }
});

test('rebuilding vertex previews disposes the previous handles and geometry', () => {
  const design = newDesign('ships');
  design.parts.push(newPart('hull'));
  const preview = previewFor(design);
  try {
    for (let i = 0; i < 5; i++) {
      let geometryDisposed = 0;
      let handlesDisposed = 0;
      preview.vertexMesh.geometry.addEventListener(
        'dispose',
        () => geometryDisposed++,
      );
      preview.vertexHandles[0].geometry.addEventListener(
        'dispose',
        () => handlesDisposed++,
      );
      preview.show(design, design.parts[0].id);
      assert.equal(geometryDisposed, 1);
      assert.equal(handlesDisposed, 1);
    }
  } finally {
    disposePartMeshes(preview.root);
    preview.grid.dispose();
    preview.floraGround.dispose();
  }
});

for (const category of ['ships', 'rocks', 'flora', 'cockpits']) {
  test(`edited ${category} publishes with shared runtime geometry and bounds`, () => {
    const usage = {
      ships: 'ship-exterior-v1',
      rocks: 'surface-rock-v2',
      flora: 'visual-flora-v2',
      cockpits: 'ship-cockpit-v1',
    }[category];
    const source =
      category === 'ships'
        ? ship
        : official.find(
            (record) =>
              record.category === category &&
              record.compatibility.usage === usage,
          ).document;
    const document = structuredClone(source);
    document.id = `vertex-${category}`;
    const part = document.parts.find((item) => !item.instrument);
    const original = structuredClone(part);
    applyVertexTransform(document, {
      userData: { partId: part.id, meshData: edited(part) },
    });
    const settings = {
      usage,
      updateExisting: false,
      ...(category === 'ships'
        ? { shipFamily: 'articulated-striker', preserveAuthoredColors: true }
        : {}),
      ...(category === 'cockpits'
        ? { reviewed: true, shipFamilies: ['articulated-striker'] }
        : {}),
    };
    const result = inspectAssetPublication(document, settings);
    assert.deepEqual(result.issues, []);
    assert.equal(
      result.record.document.parts.find((item) => item.id === part.id).id,
      original.id,
    );
    const render = createPartGeometry(part);
    const position = render.getAttribute('position');
    const first = part.mesh.vertices[part.mesh.triangles[0][0]];
    assert.ok(
      new THREE.Vector3()
        .fromBufferAttribute(position, 0)
        .distanceTo(new THREE.Vector3(...first)) < 1e-5,
    );
    render.dispose();
    if (category === 'ships')
      assert.equal(inspectShipExterior(document).issues.length, 0);
    if (category === 'cockpits')
      assert.equal(inspectCockpitDesign(document).issues.length, 0);
    if (category === 'rocks' || category === 'flora') {
      const geometry =
        category === 'rocks'
          ? createCatalogueRockGeometry(result.record)
          : createCatalogueFloraGeometry(result.record);
      assert.ok(geometry.boundingBox);
      geometry.dispose();
    }
    const plan = planAssetPublication(catalogue, official, document, settings);
    assert.equal(plan.ok, true);
    const sourceRecords = [...official, ...plan.state.records];
    assert.deepEqual(
      loadAssetCatalogue(catalogue.currentVersion, sourceRecords, plan.state),
      loadAssetCatalogue(catalogue.currentVersion),
    );
    const restored = loadAssetCatalogue(
      plan.catalogueVersion,
      sourceRecords,
      plan.state,
    );
    assert.deepEqual(
      restored.find((record) => record.id === document.id).document,
      document,
    );

    const excessive = structuredClone(document);
    excessive.parts.find((item) => item.id === part.id).mesh.vertices[0][0] =
      1000;
    assert.ok(inspectAssetPublication(excessive, settings).issues.length > 0);
  });
}

test('edited live display clearance includes its unchanged screen geometry', () => {
  const asset = [...official, ...catalogue.records].find(
    (record) =>
      record.category === 'cockpits' &&
      record.document.parts.some((part) => part.instrument),
  );
  const document = structuredClone(asset.document);
  const display = document.parts.find((part) => part.instrument);
  applyVertexTransform(document, {
    userData: { partId: display.id, meshData: edited(display) },
  });

  assert.equal(document.version, 5);
  const report = inspectCockpitDesign(document);
  const bounds = report.parts.find((part) => part.id === display.id).bounds;
  const inverse = new THREE.Matrix4()
    .compose(
      report.pose.position,
      report.pose.rotation,
      new THREE.Vector3(1, 1, 1),
    )
    .invert();
  const matrix = new THREE.Matrix4()
    .compose(
      new THREE.Vector3(...display.position),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(...display.rotation.map(THREE.MathUtils.degToRad)),
      ),
      new THREE.Vector3(...display.scale),
    )
    .premultiply(inverse);
  for (const corner of displayScreenCorners(display).corners) {
    assert.ok(
      bounds
        .clone()
        .expandByScalar(1e-8)
        .containsPoint(new THREE.Vector3(...corner).applyMatrix4(matrix)),
    );
  }
});

test('flat edited flora is rejected before creating invalid collision boxes', () => {
  const record = official.find(
    (item) =>
      item.category === 'flora' &&
      item.compatibility.usage === 'visual-flora-v2',
  );
  const document = structuredClone(record.document);
  const part = document.parts[0];
  applyVertexTransform(document, {
    userData: {
      partId: part.id,
      meshData: {
        version: 1,
        vertices: [
          [-0.1, 0, 0],
          [0.1, 0, 0],
          [0.1, 1, 0],
          [-0.1, 1, 0],
        ],
        triangles: [
          [0, 1, 2],
          [0, 2, 3],
        ],
      },
    },
  });
  assert.match(
    inspectAssetPublication(document, {
      usage: 'visual-flora-v2',
      updateExisting: false,
    })
      .issues.map((issue) => issue.message)
      .join(' '),
    /non-zero thickness/,
  );
});
