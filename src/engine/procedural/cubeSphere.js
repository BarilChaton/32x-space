const FACE_BASIS = Object.freeze([
  Object.freeze({
    id: 'positive-x',
    normal: [1, 0, 0],
    u: [0, 0, -1],
    v: [0, 1, 0],
  }),
  Object.freeze({
    id: 'negative-x',
    normal: [-1, 0, 0],
    u: [0, 0, 1],
    v: [0, 1, 0],
  }),
  Object.freeze({
    id: 'positive-y',
    normal: [0, 1, 0],
    u: [1, 0, 0],
    v: [0, 0, -1],
  }),
  Object.freeze({
    id: 'negative-y',
    normal: [0, -1, 0],
    u: [1, 0, 0],
    v: [0, 0, 1],
  }),
  Object.freeze({
    id: 'positive-z',
    normal: [0, 0, 1],
    u: [1, 0, 0],
    v: [0, 1, 0],
  }),
  Object.freeze({
    id: 'negative-z',
    normal: [0, 0, -1],
    u: [-1, 0, 0],
    v: [0, 1, 0],
  }),
]);

/** Returns the immutable face basis used by cube-sphere projection. */
export function getCubeSphereFaces() {
  return FACE_BASIS;
}

/** Projects face coordinates in [-1, 1] onto a unit sphere. */
export function cubeSphereDirection(faceId, u, v) {
  if (
    !Number.isFinite(u) ||
    !Number.isFinite(v) ||
    Math.abs(u) > 1 ||
    Math.abs(v) > 1
  ) {
    throw new RangeError(
      'Cube-sphere coordinates must be finite values in [-1, 1].',
    );
  }
  const face = FACE_BASIS.find((candidate) => candidate.id === faceId);
  if (!face) throw new RangeError(`Unknown cube-sphere face: ${faceId}`);
  const x = face.normal[0] + face.u[0] * u + face.v[0] * v;
  const y = face.normal[1] + face.u[1] * u + face.v[1] * v;
  const z = face.normal[2] + face.u[2] * u + face.v[2] * v;
  const inverseLength = 1 / Math.hypot(x, y, z);
  return [x * inverseLength, y * inverseLength, z * inverseLength];
}

/** Maps a unit direction to one deterministic cube face and its coordinates. */
export function directionToCubeSphere(direction) {
  if (
    !Array.isArray(direction) ||
    direction.length !== 3 ||
    !direction.every(Number.isFinite) ||
    Math.hypot(...direction) === 0
  ) {
    throw new TypeError('A nonzero three-dimensional direction is required.');
  }
  const length = Math.hypot(...direction);
  const [x, y, z] = direction.map((value) => value / length);
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let face;
  let u;
  let v;
  if (ax >= ay && ax >= az) {
    face = FACE_BASIS[x >= 0 ? 0 : 1];
    const scale = 1 / ax;
    u = (x >= 0 ? -z : z) * scale;
    v = y * scale;
  } else if (ay >= az) {
    face = FACE_BASIS[y >= 0 ? 2 : 3];
    const scale = 1 / ay;
    u = x * scale;
    v = (y >= 0 ? -z : z) * scale;
  } else {
    face = FACE_BASIS[z >= 0 ? 4 : 5];
    const scale = 1 / az;
    u = (z >= 0 ? x : -x) * scale;
    v = y * scale;
  }
  return { face: face.id, u, v };
}

/** Builds an order-independent ID for a planet's cube-face quadtree tile. */
export function createTerrainChunkId(planetId, faceId, level, x, y) {
  if (typeof planetId !== 'string' || planetId.length === 0) {
    throw new TypeError('Terrain chunks require a stable planet identifier.');
  }
  if (!FACE_BASIS.some((face) => face.id === faceId)) {
    throw new RangeError(`Unknown cube-sphere face: ${faceId}`);
  }
  if (
    !Number.isInteger(level) ||
    level < 0 ||
    level > 30 ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    x >= 2 ** level ||
    y >= 2 ** level
  ) {
    throw new RangeError('Invalid terrain quadtree address.');
  }
  return `planet/${encodeURIComponent(planetId)}/${faceId}/${level}/${x}/${y}`;
}
