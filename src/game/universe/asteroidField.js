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

/** Reconstructs only cells intersecting the bounded observer neighbourhood. */
export function nearbyAsteroids(field, observer) {
  if (
    !Array.isArray(observer) ||
    observer.length !== 3 ||
    !observer.every(Number.isFinite)
  ) {
    throw new TypeError('Asteroid observers require three finite coordinates.');
  }
  const centre = observer.map((axis) =>
    Math.floor(axis / ASTEROID_CELL_METRES),
  );
  const reach = Math.ceil(ASTEROID_STREAM_RADIUS_METRES / ASTEROID_CELL_METRES);
  const result = [];
  for (let x = centre[0] - reach; x <= centre[0] + reach; x++) {
    for (let y = centre[1] - reach; y <= centre[1] + reach; y++) {
      for (let z = centre[2] - reach; z <= centre[2] + reach; z++) {
        const asteroid = asteroidInCell(field, x, y, z);
        if (
          asteroid &&
          Math.hypot(
            ...asteroid.position.map((value, index) => value - observer[index]),
          ) <= ASTEROID_STREAM_RADIUS_METRES
        )
          result.push(asteroid);
      }
    }
  }
  return result;
}
