import * as THREE from 'three';
import { createRockGeometry } from '../planets/planetaryRockGeometry.js';
import { EDITED_MESH_VERSION, validateMeshData } from './meshData.js';

const CYLINDER_PARTS = ['engine', 'stem', 'branch'];
const CONE_PARTS = ['shard', 'leaf', 'fin'];
const ICOSAHEDRON_PARTS = ['bulb', 'cockpit'];

function mirroredQuadOffsets(type) {
  if (CYLINDER_PARTS.includes(type)) return [6, 8, 10];
  if (
    type === 'rock' ||
    CONE_PARTS.includes(type) ||
    ICOSAHEDRON_PARTS.includes(type)
  ) return [];
  return [2, 6, 10];
}

function mirrorPrimitiveQuads(triangles, type) {
  for (const offset of mirroredQuadOffsets(type)) {
    const [a, b, c] = triangles[offset] ?? [];
    const [sharedB, d, sharedC] = triangles[offset + 1] ?? [];
    if (b === undefined || b !== sharedB || c !== sharedC)
      throw new Error('Cannot mirror this primitive triangle layout.');
    triangles[offset] = [a, b, d];
    triangles[offset + 1] = [a, d, c];
  }
}

/** Rebuild the non-indexed, flat-shaded render buffers from shared vertices. */
export function updateEditedGeometry(geometry, mesh) {
  const positions = geometry.getAttribute('position');
  let index = 0;
  for (const triangle of mesh.triangles) {
    for (const vertex of triangle) {
      positions.setXYZ(index++, ...mesh.vertices[vertex]);
    }
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/** Builds owned low-poly geometry from an editor part's shape parameters. */
export function createPartGeometry(part) {
  if (Object.hasOwn(part, 'mesh')) {
    const mesh = validateMeshData(part.mesh);
    const geometry = new THREE.BufferGeometry();
    const count = mesh.triangles.length * 3;
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    updateEditedGeometry(geometry, mesh);
    return geometry;
  }
  let geometry;
  if (part.type === 'rock') geometry = createRockGeometry(0);
  else if (ICOSAHEDRON_PARTS.includes(part.type))
    geometry = new THREE.IcosahedronGeometry(0.5, 0);
  else if (CYLINDER_PARTS.includes(part.type))
    geometry = new THREE.CylinderGeometry(0.35, 0.5, 1, 6);
  else if (CONE_PARTS.includes(part.type))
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

/** Bake the existing primitive into welded local-space triangle data. */
export function editablePartMesh(part) {
  if (Object.hasOwn(part, 'mesh')) return structuredClone(validateMeshData(part.mesh));
  return bakePrimitiveMesh(part, true);
}

function bakePrimitiveMesh(part, mirrorFaces) {
  const geometry = createPartGeometry(part);
  try {
    const mesh = editableGeometryMesh(geometry);
    if (mirrorFaces) mirrorPrimitiveQuads(mesh.triangles, part.type);
    return validateMeshData(mesh);
  } finally {
    geometry.dispose();
  }
}

/** Bake triangle positions without taking ownership of the source geometry. */
export function editableGeometryMesh(geometry) {
  const positions = geometry.getAttribute('position');
  const indices = geometry.getIndex();
  const count = indices ? indices.count : positions.count;
  const vertices = [];
  const triangles = [];
  const byPosition = new Map();
  const vertexIndex = (index) => {
    const xyz = [positions.getX(index), positions.getY(index), positions.getZ(index)];
    const key = xyz.map((value) => Math.round(value * 1e6)).join(',');
    if (!byPosition.has(key)) {
      byPosition.set(key, vertices.length);
      vertices.push(xyz);
    }
    return byPosition.get(key);
  };
  for (let i = 0; i < count; i += 3) {
    const triangle = [0, 1, 2].map((offset) =>
      vertexIndex(indices ? indices.getX(i + offset) : i + offset));
    const [a, b, c] = triangle.map((index) => new THREE.Vector3(...vertices[index]));
    if (new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)).lengthSq() >= 1e-16)
      triangles.push(triangle);
  }
  const used = [...new Set(triangles.flat())].sort((a, b) => a - b);
  const remap = new Map(used.map((old, index) => [old, index]));
  return validateMeshData({
    version: EDITED_MESH_VERSION,
    vertices: used.map((index) => vertices[index]),
    triangles: triangles.map((triangle) => triangle.map((index) => remap.get(index))),
  });
}

/** Explicitly updates a compatible legacy primitive mesh without moving vertices. */
export function mirrorPartFaceTriangles(part) {
  if (!Object.hasOwn(part, 'mesh') || !mirroredQuadOffsets(part.type).length)
    throw new Error('Select an edited box or cylinder part to mirror its triangles.');
  const { mesh, ...primitive } = part;
  validateMeshData(mesh);
  const legacy = bakePrimitiveMesh(primitive, false);
  const mirrored = bakePrimitiveMesh(primitive, true);
  const triangles = JSON.stringify(mesh.triangles);
  if (triangles === JSON.stringify(mirrored.triangles)) return null;
  if (
    mesh.vertices.length !== legacy.vertices.length ||
    triangles !== JSON.stringify(legacy.triangles)
  ) throw new Error('Cannot mirror this custom triangle layout; it does not match the original primitive.');
  return validateMeshData({
    ...structuredClone(mesh),
    triangles: mirrored.triangles,
  });
}
