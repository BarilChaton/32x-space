export const EDITED_MESH_VERSION = 1;
export const MAX_MESH_VERTICES = 512;
export const MAX_MESH_TRIANGLES = 1024;
export const MAX_MESH_COORDINATE = 10000;

/** Returns the local-space center of the selected vertices. */
export function vertexSelectionCenter(mesh, indices) {
  if (
    !Array.isArray(indices) ||
    !indices.length ||
    new Set(indices).size !== indices.length ||
    indices.some((index) => !Number.isInteger(index) || !mesh.vertices[index])
  ) {
    throw new RangeError('Select one or more vertices.');
  }
  const center = [0, 0, 0];
  for (const index of indices) {
    for (let axis = 0; axis < 3; axis++)
      center[axis] += mesh.vertices[index][axis] / indices.length;
  }
  return center;
}

/** Moves a selection to an exact local-space coordinate without altering the input. */
export function withVertexSelectionCoordinate(mesh, indices, axis, coordinate) {
  if (!Number.isInteger(axis) || axis < 0 || axis > 2 || !Number.isFinite(coordinate))
    throw new TypeError('Enter a finite vertex coordinate.');
  const center = vertexSelectionCenter(mesh, indices);
  const next = structuredClone(mesh);
  const delta = coordinate - center[axis];
  for (const index of indices)
    next.vertices[index][axis] = indices.length === 1
      ? coordinate
      : next.vertices[index][axis] + delta;
  return validateMeshData(next);
}

function areaSquared(a, b, c) {
  const ux = b[0] - a[0],
    uy = b[1] - a[1],
    uz = b[2] - a[2];
  const vx = c[0] - a[0],
    vy = c[1] - a[1],
    vz = c[2] - a[2];
  return (
    (uy * vz - uz * vy) ** 2 +
    (uz * vx - ux * vz) ** 2 +
    (ux * vy - uy * vx) ** 2
  );
}

/** Validate data before allocating render geometry or publishing it. */
export function validateMeshData(mesh) {
  if (
    !mesh ||
    typeof mesh !== 'object' ||
    Array.isArray(mesh) ||
    Object.keys(mesh).sort().join(',') !== 'triangles,version,vertices' ||
    mesh.version !== EDITED_MESH_VERSION ||
    !Array.isArray(mesh.vertices) ||
    mesh.vertices.length < 3 ||
    mesh.vertices.length > MAX_MESH_VERTICES ||
    !Array.isArray(mesh.triangles) ||
    mesh.triangles.length < 1 ||
    mesh.triangles.length > MAX_MESH_TRIANGLES
  )
    throw new TypeError('Invalid edited mesh or mesh size.');
  for (const vertex of mesh.vertices) {
    if (
      !Array.isArray(vertex) ||
      vertex.length !== 3 ||
      vertex.some(
        (value) =>
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          Math.abs(value) > MAX_MESH_COORDINATE,
      )
    )
      throw new TypeError(
        `Invalid edited mesh vertex: coordinates must be finite and within -${MAX_MESH_COORDINATE} to ${MAX_MESH_COORDINATE}.`,
      );
  }
  const renderedVertices = mesh.vertices.map((vertex) =>
    vertex.map(Math.fround),
  );
  const used = new Set();
  const faces = new Set();
  for (const triangle of mesh.triangles) {
    if (
      !Array.isArray(triangle) ||
      triangle.length !== 3 ||
      triangle.some(
        (index) =>
          !Number.isInteger(index) ||
          index < 0 ||
          index >= mesh.vertices.length,
      ) ||
      new Set(triangle).size !== 3
    )
      throw new TypeError('Invalid edited mesh triangle indices.');
    const key = [...triangle].sort((a, b) => a - b).join(',');
    if (faces.has(key)) throw new TypeError('Duplicate edited mesh triangle.');
    faces.add(key);
    triangle.forEach((index) => used.add(index));
    const area = areaSquared(...triangle.map((index) => mesh.vertices[index]));
    const renderedArea = areaSquared(
      ...triangle.map((index) => renderedVertices[index]),
    );
    if (!Number.isFinite(area) || area < 1e-16 || renderedArea < 1e-16)
      throw new TypeError('Edited mesh contains a degenerate triangle.');
  }
  if (used.size !== mesh.vertices.length)
    throw new TypeError('Edited mesh contains an unused vertex.');
  return mesh;
}
