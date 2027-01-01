import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { METRES_PER_UNIT } from '../../engine/coordinates/astronomicalCoordinates.js';

export const ASTEROID_CELL_METRES = 1_000;
export const ASTEROID_FIELD_HALF_HEIGHT_METRES = 4_000;
export const ASTEROID_STREAM_RADIUS_METRES = 5_000;

/** Runtime-only field descriptions; generated system descriptors remain unchanged. */
export function asteroidFields(system) {
  const belts = system.asteroidBelts.map((belt) => ({
    id: belt.id,
    seed: belt.seed,
    kind: 'belt',
    parentId: null,
    innerRadius: belt.innerRadiusAu * METRES_PER_UNIT.astronomicalUnits,
    outerRadius: belt.outerRadiusAu * METRES_PER_UNIT.astronomicalUnits,
    inclination: belt.inclinationRad,
    composition: belt.composition,
  }));
  const rings = system.rings.map((ring) => {
    const parent = system.planets.find(
      (body) => body.id === ring.parentPlanetId,
    );
    if (!parent || !Number.isFinite(parent.radiusKm) || parent.radiusKm <= 0) {
      throw new RangeError(`Ring ${ring.id} has no valid parent planet.`);
    }
    return {
      id: ring.id,
      seed: ring.seed,
      kind: 'ring',
      parentId: parent.id,
      innerRadius: parent.radiusKm * 1000 * ring.innerRadiusPlanetRadii,
      outerRadius: parent.radiusKm * 1000 * ring.outerRadiusPlanetRadii,
      inclination: ring.inclinationRad,
      composition: ring.composition,
    };
  });
  return belts.concat(rings);
}

/** Rotate between stellar axes and the ring plane, which matches RingGeometry. */
export function fieldToWorld(field, [x, y, z]) {
  const c = Math.cos(field.inclination);
  const s = Math.sin(field.inclination);
  return [x, y * c - z * s, y * s + z * c];
}

export function worldToField(field, [x, y, z]) {
  const c = Math.cos(field.inclination);
  const s = Math.sin(field.inclination);
  return [x, y * c + z * s, -y * s + z * c];
}

/** Closest point in the finite annular volume, relative to its centre. */
export function closestFieldPoint(field, position) {
  const [x, y, z] = worldToField(field, position);
  const radius = Math.hypot(x, z);
  const clamped = Math.max(
    field.innerRadius,
    Math.min(field.outerRadius, radius),
  );
  const scale = radius > 0 ? clamped / radius : 0;
  const local = [
    radius > 0 ? x * scale : clamped,
    Math.max(
      -ASTEROID_FIELD_HALF_HEIGHT_METRES,
      Math.min(ASTEROID_FIELD_HALF_HEIGHT_METRES, y),
    ),
    radius > 0 ? z * scale : 0,
  ];
  const point = fieldToWorld(field, local);
  return {
    point,
    distance: Math.hypot(...position.map((value, i) => value - point[i])),
  };
}

/** Returns the nearest annular volume using current parent positions in metres. */
export function nearestAsteroidField(fields, observer, centerForField) {
  if (
    !Array.isArray(observer) ||
    observer.length !== 3 ||
    !observer.every(Number.isFinite) ||
    typeof centerForField !== 'function'
  ) {
    throw new TypeError(
      'Nearest field selection requires an observer and centre provider.',
    );
  }
  let nearest = null;
  for (const field of fields) {
    const center = centerForField(field);
    if (
      !Array.isArray(center) ||
      center.length !== 3 ||
      !center.every(Number.isFinite)
    ) {
      throw new TypeError(
        'Asteroid field centres require three finite coordinates.',
      );
    }
    const relative = observer.map((value, i) => value - center[i]);
    const closest = closestFieldPoint(field, relative);
    if (!nearest || closest.distance < nearest.distance) {
      nearest = {
        field,
        distance: closest.distance,
        point: closest.point.map((value, i) => value + center[i]),
      };
    }
  }
  return nearest;
}

/** Deterministic asteroid belonging to exactly one three-dimensional cell. */
export function asteroidInCell(field, x, y, z) {
  if (![x, y, z].every(Number.isSafeInteger)) {
    throw new TypeError('Asteroid cell coordinates must be safe integers.');
  }
  const cell = `${x},${y},${z}`;
  const random = new SeededRandom(
    deriveSeed(field.seed, 'asteroid-cell-v1', cell),
  );
  if (!random.boolean(0.7)) return null;
  const position = [x, y, z].map(
    (axis) => (axis + random.float()) * ASTEROID_CELL_METRES,
  );
  const radius = Math.hypot(position[0], position[2]);
  if (
    radius < field.innerRadius ||
    radius > field.outerRadius ||
    Math.abs(position[1]) > ASTEROID_FIELD_HALF_HEIGHT_METRES
  )
    return null;
  const large = random.boolean(0.1);
  const size = large ? random.float(100, 220) : random.float(20, 90);
  return {
    id: `${field.id}:asteroid:${cell}`,
    position,
    size,
    shape: random.integer(0, 49),
    color: random.float(0.7, 1),
    axis: random.sphereSurface(),
    phase: random.float(0, Math.PI * 2),
    periodSeconds: random.float(large ? 20 : 6, large ? 80 : 35) * 86400,
  };
}

/** An absolute simulation-time quaternion; streaming never resets rotation. */
export function asteroidRotation(asteroid, simulationTimeSeconds) {
  if (!Number.isFinite(simulationTimeSeconds)) {
    throw new TypeError('Asteroid rotation requires finite simulation time.');
  }
  const angle =
    asteroid.phase +
    ((simulationTimeSeconds % asteroid.periodSeconds) /
      asteroid.periodSeconds) *
      Math.PI *
      2;
  const sine = Math.sin(angle / 2);
  return [
    asteroid.axis[0] * sine,
    asteroid.axis[1] * sine,
    asteroid.axis[2] * sine,
    Math.cos(angle / 2),
  ];
}

/**
 * Reconstructs only cells intersecting the bounded observer neighbourhood.
 * Pass a cache from createAsteroidCellCache() to reuse cells between calls;
 * cached cells contain the same deterministic asteroids as fresh ones.
 */
export function nearbyAsteroids(
  field,
  observer,
  { radius = ASTEROID_STREAM_RADIUS_METRES, cache = null } = {},
) {
  if (
    !Array.isArray(observer) ||
    observer.length !== 3 ||
    !observer.every(Number.isFinite)
  ) {
    throw new TypeError('Asteroid observers require three finite coordinates.');
  }
  if (!(radius > 0 && Number.isFinite(radius))) {
    throw new RangeError('Asteroid search radius must be positive.');
  }
  if (cache && cache.fieldId !== field.id) {
    cache.cells.clear();
    cache.fieldId = field.id;
  }
  const cell = ASTEROID_CELL_METRES;
  const min = observer.map((axis) => Math.floor((axis - radius) / cell));
  const max = observer.map((axis) => Math.floor((axis + radius) / cell));
  const lowY = Math.floor(-ASTEROID_FIELD_HALF_HEIGHT_METRES / cell);
  const highY = Math.ceil(ASTEROID_FIELD_HALF_HEIGHT_METRES / cell) - 1;
  min[1] = Math.max(min[1], lowY);
  max[1] = Math.min(max[1], highY);
  const radiusSquared = radius * radius;
  const gap = (value, start) =>
    value < start ? start - value : value > start + cell ? value - start - cell : 0;
  const result = [];
  for (let x = min[0]; x <= max[0]; x++) {
    const dx = gap(observer[0], x * cell);
    for (let z = min[2]; z <= max[2]; z++) {
      const dz = gap(observer[2], z * cell);
      if (dx * dx + dz * dz > radiusSquared) continue;
      const nearRadius = Math.hypot(
        Math.max(0, Math.abs(x * cell + cell / 2) - cell / 2),
        Math.max(0, Math.abs(z * cell + cell / 2) - cell / 2),
      );
      const farRadius = Math.hypot(
        Math.abs(x * cell + cell / 2) + cell / 2,
        Math.abs(z * cell + cell / 2) + cell / 2,
      );
      if (farRadius < field.innerRadius || nearRadius > field.outerRadius) continue;
      for (let y = min[1]; y <= max[1]; y++) {
        const dy = gap(observer[1], y * cell);
        if (dx * dx + dy * dy + dz * dz > radiusSquared) continue;
        let asteroid;
        if (cache) {
          const key = `${x},${y},${z}`;
          asteroid = cache.cells.get(key);
          if (asteroid === undefined) {
            asteroid = asteroidInCell(field, x, y, z);
            cache.cells.set(key, asteroid);
          }
        } else {
          asteroid = asteroidInCell(field, x, y, z);
        }
        if (!asteroid) continue;
        const ox = asteroid.position[0] - observer[0];
        const oy = asteroid.position[1] - observer[1];
        const oz = asteroid.position[2] - observer[2];
        if (ox * ox + oy * oy + oz * oz <= radiusSquared) result.push(asteroid);
      }
    }
  }
  if (cache) {
    for (const key of cache.cells.keys()) {
      if (cache.cells.size <= cache.limit) break;
      cache.cells.delete(key);
    }
  }
  return result;
}

/** Bounded per-field memo of generated cells; the oldest cells are evicted first. */
export function createAsteroidCellCache(limit = 4096) {
  return { fieldId: null, limit, cells: new Map() };
}
