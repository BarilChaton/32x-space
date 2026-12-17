import { METRES_PER_UNIT } from '../engine/coordinates/astronomicalCoordinates.js';

export const METRES_PER_AU = METRES_PER_UNIT.astronomicalUnits;
export const METRES_PER_SOLAR_RADIUS = 695_700_000;

export function celestialRadiusMetres(body) {
  if (Number.isFinite(body?.radiusKm)) return body.radiusKm * 1_000;
  if (Number.isFinite(body?.radiusSolar)) {
    return body.radiusSolar * METRES_PER_SOLAR_RADIUS;
  }
  return 0;
}

export function apparentAngularDiameterRadians(radiusMetres, distanceMetres) {
  if (
    !Number.isFinite(radiusMetres) ||
    radiusMetres < 0 ||
    !Number.isFinite(distanceMetres) ||
    distanceMetres < 0
  ) {
    throw new RangeError(
      'Radius and distance must be finite nonnegative metres.',
    );
  }
  if (radiusMetres === 0) return 0;
  if (distanceMetres <= radiusMetres) return Math.PI;
  return 2 * Math.asin(radiusMetres / distanceMetres);
}

export function systemRenderFarPlane(solarSystem) {
  let maximumExtentAu = 0;
  const bodyExtentsAu = new Map();
  for (const body of [
    ...(solarSystem?.stars ?? []),
    ...(solarSystem?.planets ?? []),
  ]) {
    const orbit = body.orbit;
    const extentAu = orbit
      ? orbit.semiMajorAxisAu * (1 + orbit.eccentricity)
      : 0;
    bodyExtentsAu.set(body.id, extentAu);
    maximumExtentAu = Math.max(maximumExtentAu, extentAu);
  }
  for (const moon of solarSystem?.moons ?? []) {
    const parentExtentAu = bodyExtentsAu.get(moon.parentPlanetId) ?? 0;
    maximumExtentAu = Math.max(
      maximumExtentAu,
      parentExtentAu +
        moon.orbit.semiMajorAxisAu * (1 + moon.orbit.eccentricity),
    );
  }
  for (const belt of solarSystem?.asteroidBelts ?? []) {
    maximumExtentAu = Math.max(maximumExtentAu, belt.outerRadiusAu);
  }
  const largestRadiusAu = Math.max(
    0,
    ...[
      ...(solarSystem?.stars ?? []),
      ...(solarSystem?.planets ?? []),
      ...(solarSystem?.moons ?? []),
    ].map((body) => celestialRadiusMetres(body) / METRES_PER_AU),
  );
  return Math.max(
    1_000,
    (maximumExtentAu + largestRadiusAu + 4) * METRES_PER_AU * 1.25,
  );
}
