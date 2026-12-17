import { calculateOrbitalPosition } from './orbitalMechanics.js';

/** Evaluates one celestial body's local authoritative position in AU. */
export function getCelestialBodyPositionAu(
  system,
  body,
  simulationTimeSeconds,
) {
  if (!system || !body || !Number.isFinite(simulationTimeSeconds)) {
    throw new TypeError(
      'Body position requires a solar system and simulation time.',
    );
  }
  if (body.parentPlanetId) {
    const parent = system.planets.find(
      (planet) => planet.id === body.parentPlanetId,
    );
    if (!parent)
      throw new RangeError(`Unknown parent planet: ${body.parentPlanetId}`);
    const parentPosition = calculateOrbitalPosition(
      parent.orbit,
      simulationTimeSeconds,
    );
    return calculateOrbitalPosition(body.orbit, simulationTimeSeconds).map(
      (component, axis) => component + parentPosition[axis],
    );
  }
  if (body.orbit) {
    return calculateOrbitalPosition(body.orbit, simulationTimeSeconds);
  }
  if (system.stars.some((star) => star.id === body.id)) return [0, 0, 0];
  throw new RangeError(`Unknown orbit for celestial body: ${body.id}`);
}

/** Evaluates all star, planet and moon positions without integrating prior frames. */
export function calculateSolarSystemPositions(system, simulationTimeSeconds) {
  const positions = new Map();
  for (const star of system.stars) {
    positions.set(
      star.id,
      star.orbit
        ? calculateOrbitalPosition(star.orbit, simulationTimeSeconds)
        : [0, 0, 0],
    );
  }
  for (const planet of system.planets) {
    positions.set(
      planet.id,
      calculateOrbitalPosition(planet.orbit, simulationTimeSeconds),
    );
  }
  for (const moon of system.moons) {
    const parent = positions.get(moon.parentPlanetId);
    if (!parent)
      throw new RangeError(`Unknown parent planet: ${moon.parentPlanetId}`);
    const relative = calculateOrbitalPosition(
      moon.orbit,
      simulationTimeSeconds,
    );
    positions.set(
      moon.id,
      relative.map((component, axis) => component + parent[axis]),
    );
  }
  return positions;
}
