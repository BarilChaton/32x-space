import * as THREE from 'three';

const MAX_DETOURS = 128;
const MAX_EXPANSIONS = 48;

/** A route cannot be displayed safely with the current celestial positions. */
export class StationTradeRoutePathError extends Error {}

function segmentDistanceSquared(start, end, centre) {
  const direction = end.clone().sub(start);
  const lengthSquared = direction.lengthSq();
  if (lengthSquared === 0) return start.distanceToSquared(centre);
  const fraction = THREE.MathUtils.clamp(
    centre.clone().sub(start).dot(direction) / lengthSquared,
    0,
    1,
  );
  return start
    .clone()
    .addScaledVector(direction, fraction)
    .distanceToSquared(centre);
}

function intersects(start, end, obstacle) {
  return (
    segmentDistanceSquared(start, end, obstacle.centre) <
    obstacle.radius * obstacle.radius
  );
}

/** Tests whole line segments, rather than only sampling points along them. */
export function stationRouteIsClear(points, obstacles) {
  if (points.length === 1) {
    return obstacles.every(
      (obstacle) => !intersects(points[0], points[0], obstacle),
    );
  }
  for (let index = 1; index < points.length; index += 1) {
    if (
      obstacles.some((obstacle) =>
        intersects(points[index - 1], points[index], obstacle),
      )
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Builds a deterministic, clearance-checked polyline around spherical bodies.
 * The supplied radii already include the desired clearance.
 */
export function planStationTradeRoute(start, end, obstacles) {
  const padded = obstacles.map((obstacle) => ({
    ...obstacle,
    radius: obstacle.radius + Math.max(1, obstacle.radius * 1e-9),
  }));
  if (
    !stationRouteIsClear([start], padded) ||
    !stationRouteIsClear([end], padded)
  ) {
    throw new StationTradeRoutePathError(
      'A station is inside a celestial safety margin',
    );
  }
  const points = [start.clone(), end.clone()];
  for (let attempt = 0; attempt < MAX_DETOURS; attempt += 1) {
    let blocked = null;
    for (let index = 1; index < points.length && !blocked; index += 1) {
      const obstacle = padded.find((body) =>
        intersects(points[index - 1], points[index], body),
      );
      if (obstacle) blocked = { index, obstacle };
    }
    if (!blocked) return points;

    const { index, obstacle } = blocked;
    const a = points[index - 1];
    const b = points[index];
    const direction = b.clone().sub(a);
    const lengthSquared = direction.lengthSq();
    const fraction = THREE.MathUtils.clamp(
      obstacle.centre.clone().sub(a).dot(direction) / lengthSquared,
      0,
      1,
    );
    const closest = a.clone().addScaledVector(direction, fraction);
    direction.normalize();
    const reference =
      Math.abs(direction.y) < 0.9
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);
    const sideways = closest.clone().sub(obstacle.centre);
    if (sideways.lengthSq() < 1e-12) {
      sideways.copy(direction).cross(reference);
    }
    sideways.normalize();
    let distance = obstacle.radius * 2;
    let waypoint = null;
    for (let expansion = 0; expansion < MAX_EXPANSIONS; expansion += 1) {
      if (!Number.isFinite(distance)) break;
      const candidate = closest.clone().addScaledVector(sideways, distance);
      if (
        stationRouteIsClear([candidate], padded) &&
        !intersects(a, candidate, obstacle) &&
        !intersects(candidate, b, obstacle)
      ) {
        waypoint = candidate;
        break;
      }
      distance *= 2;
    }
    if (!waypoint)
      throw new StationTradeRoutePathError(
        'Could not construct a celestial detour',
      );
    points.splice(index, 0, waypoint);
  }
  throw new StationTradeRoutePathError('Celestial detour limit exceeded');
}

/** Samples the polyline by length and returns its forward tangent. */
export function sampleStationTradeRoute(points, progress) {
  const lengths = points
    .slice(1)
    .map((point, index) => point.distanceTo(points[index]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (total === 0) {
    return {
      position: points[0].clone(),
      direction: new THREE.Vector3(0, 0, -1),
    };
  }
  let distance = THREE.MathUtils.clamp(progress, 0, 1) * total;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index];
    if (length === 0) continue;
    if (distance <= length || index === lengths.length - 1) {
      const direction = points[index + 1]
        .clone()
        .sub(points[index])
        .divideScalar(length);
      return {
        position: points[index]
          .clone()
          .addScaledVector(direction, Math.min(distance, length)),
        direction,
      };
    }
    distance -= length;
  }
  throw new StationTradeRoutePathError('Could not sample celestial route');
}
