import {
  createTerrainChunkId,
  cubeSphereDirection,
  directionToCubeSphere,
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
 * Selects a budgeted, balanced six-face cover from projected geometric error.
 * Callers retain the current cover until its replacement is ready to publish.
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
  chunkResolution = 1,
  targetVertexSpacingMetres = null,
  surfaceDetailDistanceMetres = 128,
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
    hysteresis < 0 ||
    !Number.isInteger(chunkResolution) ||
    chunkResolution < 1 ||
    (targetVertexSpacingMetres !== null &&
      (!Number.isFinite(targetVertexSpacingMetres) ||
        targetVertexSpacingMetres <= 0)) ||
    !Number.isFinite(surfaceDetailDistanceMetres) ||
    surfaceDetailDistanceMetres <= 0
  ) {
    throw new RangeError('Invalid spherical LOD configuration.');
  }
  const focalPixels = viewportHeight / (2 * Math.tan(fieldOfViewRadians / 2));
  const measurementOptions = {
    bodyRadiusMetres,
    observerPosition,
    focalPixels,
    movementDirection,
    movementSpeed,
    chunkResolution,
    targetVertexSpacingMetres,
    surfaceDetailDistanceMetres,
  };
  const visible = new Map(roots.map((node) => [node.id, node]));
  const queue = roots.map((node) => measureNode(node, measurementOptions));
  while (queue.length) {
    queue.sort(
      (left, right) =>
        right.refinementPriority - left.refinementPriority ||
        left.node.level - right.node.level,
    );
    const { node, projectedError, surfaceRefinement, vertexSpacingMetres } =
      queue.shift();
    if (!visible.has(node.id)) continue;
    const wasSubdivided = hasPreviousDescendant(node, previousLeaves);
    const splitThreshold =
      pixelError * (wasSubdivided ? 1 - hysteresis : 1 + hysteresis);
    const spacingSatisfied =
      targetVertexSpacingMetres !== null &&
      vertexSpacingMetres <= targetVertexSpacingMetres;
    if (
      !spacingSatisfied &&
      (surfaceRefinement || projectedError > splitThreshold) &&
      node.level < maxDepth
    ) {
      const splits = new Map();
      collectBalancingSplits(node, visible, splits);
      if (visible.size + splits.size * 3 > maxChunks) continue;
      for (const split of splits.values()) {
        visible.delete(split.id);
        for (const child of subdivideSphericalNode(split)) {
          visible.set(child.id, child);
          queue.push(measureNode(child, measurementOptions));
        }
      }
    }
  }
  return [...visible.values()]
    .map((node) => {
      const measured = measureNode(node, measurementOptions);
      const spacingSatisfied =
        targetVertexSpacingMetres !== null &&
        measured.vertexSpacingMetres <= targetVertexSpacingMetres;
      const needsSplit =
        !spacingSatisfied &&
        (measured.surfaceRefinement ||
          measured.projectedError >
            pixelError *
              (hasPreviousDescendant(node, previousLeaves)
                ? 1 - hysteresis
                : 1 + hysteresis));
      return {
        ...node,
        distance: measured.distance,
        projectedError: measured.projectedError,
        priority: measured.refinementPriority,
        widthMetres: measured.widthMetres,
        vertexSpacingMetres: measured.vertexSpacingMetres,
        refinementStopped: spacingSatisfied
          ? 'target vertex spacing'
          : !needsSplit
            ? 'target spacing / screen error'
            : node.level >= maxDepth
              ? 'maximum depth'
              : 'chunk budget (including balance)',
      };
    })
    .sort((a, b) => b.priority - a.priority || a.distance - b.distance);
}

const EDGES = ['bottom', 'top', 'left', 'right'];

/** Returns the edges adjoining coarser leaves in a balanced six-face cover. */
export function getSphericalCoarserEdges(leaves) {
  const lookup = new Map(leaves.map((node) => [node.id, node]));
  const result = new Map();
  for (const node of leaves) {
    const edges = EDGES.filter((edge) => {
      const neighbor = findEdgeNeighbor(node, edge, lookup);
      return neighbor && neighbor.level < node.level;
    });
    if (edges.length) result.set(node.id, edges);
  }
  return result;
}

function collectBalancingSplits(node, leaves, splits) {
  if (splits.has(node.id)) return;
  splits.set(node.id, node);
  for (const edge of EDGES) {
    const neighbor = findEdgeNeighbor(node, edge, leaves);
    if (neighbor && neighbor.level < node.level) {
      collectBalancingSplits(neighbor, leaves, splits);
    }
  }
}

function findEdgeNeighbor(node, edge, lookup) {
  const divisions = 2 ** node.level;
  const size = 2 / divisions;
  const epsilon = size * 0.00001;
  let u = -1 + (node.x + 0.5) * size;
  let v = -1 + (node.y + 0.5) * size;
  if (edge === 'left') u -= size / 2 + epsilon;
  if (edge === 'right') u += size / 2 + epsilon;
  if (edge === 'bottom') v -= size / 2 + epsilon;
  if (edge === 'top') v += size / 2 + epsilon;
  const basis = getCubeSphereFaces().find(({ id }) => id === node.face);
  const direction = basis.normal.map(
    (component, axis) => component + basis.u[axis] * u + basis.v[axis] * v,
  );
  const coordinates = directionToCubeSphere(direction);
  for (let level = node.level; level >= 0; level -= 1) {
    const count = 2 ** level;
    const x = Math.min(
      count - 1,
      Math.max(0, Math.floor(((coordinates.u + 1) * count) / 2)),
    );
    const y = Math.min(
      count - 1,
      Math.max(0, Math.floor(((coordinates.v + 1) * count) / 2)),
    );
    const id = createTerrainChunkId(
      node.planetId,
      coordinates.face,
      level,
      x,
      y,
    );
    if (lookup.has(id)) return lookup.get(id);
  }
  return null;
}

function measureNode(
  node,
  {
    bodyRadiusMetres,
    observerPosition,
    focalPixels,
    movementDirection,
    movementSpeed,
    chunkResolution,
    targetVertexSpacingMetres,
    surfaceDetailDistanceMetres,
  },
) {
  const bounds = nodeBounds(node, bodyRadiusMetres);
  const boundsDistance = Math.max(
    0,
    Math.hypot(
      observerPosition[0] - bounds.center[0],
      observerPosition[1] - bounds.center[1],
      observerPosition[2] - bounds.center[2],
    ) - bounds.radius,
  );
  const metrics = measureSphericalNode(
    node,
    bodyRadiusMetres,
    chunkResolution,
    observerPosition,
  );
  const distance = metrics.surfaceDistanceMetres;
  const projectedError =
    (metrics.vertexSpacingMetres * focalPixels) / Math.max(boundsDistance, 1);
  const altitude = Math.abs(Math.hypot(...observerPosition) - bodyRadiusMetres);
  const surfaceRefinement =
    targetVertexSpacingMetres !== null &&
    altitude <= surfaceDetailDistanceMetres &&
    distance <= surfaceDetailDistanceMetres &&
    metrics.vertexSpacingMetres > targetVertexSpacingMetres;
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
    surfaceRefinement,
    widthMetres: metrics.widthMetres,
    vertexSpacingMetres: metrics.vertexSpacingMetres,
    refinementPriority:
      (surfaceRefinement ? 1e12 / Math.max(distance, 1) : projectedError) *
      (1 + Math.min(1, movementSpeed / 100) * Math.max(0, directionDot)),
  };
}

/**
 * Measures spherical patch width and conservative maximum vertex spacing in metres.
 * The projection derivative is bounded by radius, so spacing <= 2R/(2^L N).
 * Surface distance clamps the observer direction to the patch, not its center.
 */
export function measureSphericalNode(
  node,
  radiusMetres,
  resolution,
  observerPosition,
) {
  validateNode(node);
  if (
    !Number.isFinite(radiusMetres) ||
    radiusMetres <= 0 ||
    !Number.isInteger(resolution) ||
    resolution < 1
  ) {
    throw new RangeError(
      'Patch metrics require a positive radius and resolution.',
    );
  }
  const size = 2 / 2 ** node.level;
  const u0 = -1 + node.x * size;
  const v0 = -1 + node.y * size;
  const u = u0 + size / 2;
  const v = v0 + size / 2;
  const angle = (a, b) =>
    Math.atan2(
      Math.hypot(
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
      ),
      dot(a, b),
    );
  const widthMetres =
    radiusMetres *
    Math.max(
      angle(
        cubeSphereDirection(node.face, u0, v),
        cubeSphereDirection(node.face, u0 + size, v),
      ),
      angle(
        cubeSphereDirection(node.face, u, v0),
        cubeSphereDirection(node.face, u, v0 + size),
      ),
    );
  let surfaceDistanceMetres = null;
  if (observerPosition) {
    const basis = getCubeSphereFaces().find(({ id }) => id === node.face);
    const normalDistance = dot(observerPosition, basis.normal);
    if (normalDistance > 0) {
      const nearestU = Math.max(
        u0,
        Math.min(u0 + size, dot(observerPosition, basis.u) / normalDistance),
      );
      const nearestV = Math.max(
        v0,
        Math.min(v0 + size, dot(observerPosition, basis.v) / normalDistance),
      );
      const nearest = cubeSphereDirection(node.face, nearestU, nearestV);
      surfaceDistanceMetres = Math.hypot(
        ...nearest.map(
          (value, axis) => value * radiusMetres - observerPosition[axis],
        ),
      );
    } else {
      const bounds = nodeBounds(node, radiusMetres);
      surfaceDistanceMetres = Math.max(
        radiusMetres,
        Math.hypot(
          ...bounds.center.map((value, axis) => value - observerPosition[axis]),
        ) - bounds.radius,
      );
    }
  }
  return {
    widthMetres,
    vertexSpacingMetres: (radiusMetres * size) / resolution,
    meanVertexSpacingMetres: widthMetres / resolution,
    surfaceDistanceMetres,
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
