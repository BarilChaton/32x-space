import {
  createTerrainChunkId,
  cubeSphereDirection,
  getCubeSphereFaces,
} from '../procedural/cubeSphere.js';

/** Creates the six stable root nodes of a spherical quadtree. */
export function createSphericalQuadtree(planetId) {
  if (typeof planetId !== 'string' || planetId.length === 0) {
    throw new TypeError('A spherical quadtree requires a planet identifier.');
  }
  return getCubeSphereFaces().map(({ id: face }) => ({
    id: createTerrainChunkId(planetId, face, 0, 0, 0),
    planetId,
    face,
    level: 0,
    x: 0,
    y: 0,
    parentId: null,
  }));
}

/** Returns four stable child nodes in northwest-to-southeast order. */
export function subdivideSphericalNode(node) {
  validateNode(node);
  const level = node.level + 1;
  const x = node.x * 2;
  const y = node.y * 2;
  return [
    makeChild(node, level, x, y),
    makeChild(node, level, x + 1, y),
    makeChild(node, level, x, y + 1),
    makeChild(node, level, x + 1, y + 1),
  ];
}

/**
 * Selects visible leaves from projected geometric error and camera distance.
 * The existing visible parent remains part of the tree until callers publish
 * all four generated children and replace it atomically.
 */
export function selectSphericalQuadtree({
  roots,
  bodyRadiusMetres,
  observerPosition,
  fieldOfViewRadians,
  viewportHeight,
  pixelError = 2,
  maxDepth = 12,
  maxChunks = 512,
  movementDirection = [0, 0, 0],
  movementSpeed = 0,
  hysteresis = 0.2,
  previousLeaves = new Set(),
}) {
  if (!Array.isArray(roots) || !roots.length) {
    throw new TypeError('Spherical LOD selection requires root nodes.');
  }
  if (
    !Number.isFinite(bodyRadiusMetres) ||
    bodyRadiusMetres <= 0 ||
    !Array.isArray(observerPosition) ||
    observerPosition.length !== 3 ||
    !observerPosition.every(Number.isFinite) ||
    !Number.isFinite(fieldOfViewRadians) ||
    fieldOfViewRadians <= 0 ||
    fieldOfViewRadians >= Math.PI ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0 ||
    !Number.isFinite(pixelError) ||
    pixelError <= 0 ||
    !Number.isInteger(maxDepth) ||
    maxDepth < 0 ||
    maxDepth > 30 ||
    !Number.isInteger(maxChunks) ||
    maxChunks < 6 ||
    !Array.isArray(movementDirection) ||
    movementDirection.length !== 3 ||
    !movementDirection.every(Number.isFinite) ||
    !Number.isFinite(movementSpeed) ||
    movementSpeed < 0 ||
    !Number.isFinite(hysteresis) ||
    hysteresis < 0
  ) {
    throw new RangeError('Invalid spherical LOD configuration.');
  }
  const focalPixels = viewportHeight / (2 * Math.tan(fieldOfViewRadians / 2));
  const visible = [];
  const queue = roots.map((node) =>
    measureNode(node, {
      bodyRadiusMetres,
      observerPosition,
      focalPixels,
      movementDirection,
      movementSpeed,
    }),
  );
  while (queue.length) {
    queue.sort(
      (left, right) =>
        right.refinementPriority - left.refinementPriority ||
        left.node.level - right.node.level,
    );
    const { node, distance, projectedError, motionPriority } = queue.shift();
    const wasSubdivided = hasPreviousDescendant(node, previousLeaves);
    const splitThreshold =
      pixelError * (wasSubdivided ? 1 - hysteresis : 1 + hysteresis);
    if (
      projectedError > splitThreshold &&
      node.level < maxDepth &&
      visible.length + queue.length + 4 <= maxChunks
    ) {
      queue.push(
        ...subdivideSphericalNode(node).map((child) =>
          measureNode(child, {
            bodyRadiusMetres,
            observerPosition,
            focalPixels,
            movementDirection,
            movementSpeed,
          }),
        ),
      );
    } else {
      visible.push({
        ...node,
        distance,
        projectedError,
        priority: motionPriority,
      });
    }
  }
  return visible.sort(
    (a, b) => b.priority - a.priority || a.distance - b.distance,
  );
}

function measureNode(
  node,
  {
    bodyRadiusMetres,
    observerPosition,
    focalPixels,
    movementDirection,
    movementSpeed,
  },
) {
  const bounds = nodeBounds(node, bodyRadiusMetres);
  const distance = Math.max(
    0,
    Math.hypot(
      observerPosition[0] - bounds.center[0],
      observerPosition[1] - bounds.center[1],
      observerPosition[2] - bounds.center[2],
    ) - bounds.radius,
  );
  const projectedError =
    (bounds.chordMetres * focalPixels) / Math.max(distance, 1);
  const directionDot = dot(
    normalize(movementDirection),
    normalize(bounds.center),
  );
  const motionPriority = movementSpeed * Math.max(0, directionDot);
  return {
    node,
    distance,
    projectedError,
    motionPriority,
    refinementPriority:
      projectedError *
      (1 + Math.min(1, movementSpeed / 100) * Math.max(0, directionDot)),
  };
}

function hasPreviousDescendant(node, previousLeaves) {
  for (const id of previousLeaves) {
    if (id === node.id) continue;
    const parts = id.split('/');
    const level = Number(parts.at(-3));
    const x = Number(parts.at(-2));
    const y = Number(parts.at(-1));
    if (
      parts.at(-4) === node.face &&
      Number.isInteger(level) &&
      level > node.level &&
      Number.isInteger(x) &&
      Number.isInteger(y)
    ) {
      const shift = level - node.level;
      if (x >> shift === node.x && y >> shift === node.y) return true;
    }
  }
  return false;
}

function makeChild(parent, level, x, y) {
  return {
    id: createTerrainChunkId(parent.planetId, parent.face, level, x, y),
    planetId: parent.planetId,
    face: parent.face,
    level,
    x,
    y,
    parentId: parent.id,
  };
}

function validateNode(node) {
  if (
    !node ||
    typeof node.planetId !== 'string' ||
    !getCubeSphereFaces().some(({ id }) => id === node.face) ||
    !Number.isInteger(node.level) ||
    node.level < 0 ||
    node.level > 30 ||
    !Number.isInteger(node.x) ||
    !Number.isInteger(node.y) ||
    node.x < 0 ||
    node.y < 0 ||
    node.x >= 2 ** node.level ||
    node.y >= 2 ** node.level
  ) {
    throw new TypeError('Invalid spherical quadtree node.');
  }
}

function nodeBounds(node, radius) {
  const divisions = 2 ** node.level;
  const u = -1 + (2 * (node.x + 0.5)) / divisions;
  const v = -1 + (2 * (node.y + 0.5)) / divisions;
  const centerDirection = cubeSphereDirection(node.face, u, v);
  const angularWidth = (2 * Math.SQRT2) / divisions;
  const chordMetres = Math.min(2 * radius, radius * angularWidth);
  return {
    center: centerDirection.map((component) => component * radius),
    radius: chordMetres * 0.75,
    chordMetres,
  };
}

function normalize(vector) {
  const length = Math.hypot(...vector);
  return length > 0 ? vector.map((value) => value / length) : [0, 0, 0];
}

function dot(left, right) {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}
