const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_YEAR = 365.256363004 * SECONDS_PER_DAY;

/** Returns the orbital period in seconds for a body orbiting a stellar mass. */
export function calculateOrbitalPeriodSeconds(
  semiMajorAxisAu,
  centralMassSolar,
) {
  if (
    !Number.isFinite(semiMajorAxisAu) ||
    semiMajorAxisAu <= 0 ||
    !Number.isFinite(centralMassSolar) ||
    centralMassSolar <= 0
  ) {
    throw new RangeError('Orbital distance and central mass must be positive.');
  }
  return SECONDS_PER_YEAR * Math.sqrt(semiMajorAxisAu ** 3 / centralMassSolar);
}

/**
 * Evaluates an elliptic Kepler orbit at absolute simulation time.
 * The returned [x, y, z] uses the same units as semiMajorAxisAu.
 */
export function calculateOrbitalPosition(orbit, simulationTimeSeconds) {
  validateOrbit(orbit, simulationTimeSeconds);
  const meanMotion = (2 * Math.PI) / orbit.periodSeconds;
  const meanAnomaly = normalizeRadians(
    orbit.meanAnomalyAtEpochRad + meanMotion * simulationTimeSeconds,
  );
  let eccentricAnomaly = meanAnomaly;
  for (let iteration = 0; iteration < 12; iteration += 1) {
    const correction =
      (eccentricAnomaly -
        orbit.eccentricity * Math.sin(eccentricAnomaly) -
        meanAnomaly) /
      (1 - orbit.eccentricity * Math.cos(eccentricAnomaly));
    eccentricAnomaly -= correction;
    if (Math.abs(correction) < 1e-12) break;
  }

  const x =
    orbit.semiMajorAxisAu * (Math.cos(eccentricAnomaly) - orbit.eccentricity);
  const y =
    orbit.semiMajorAxisAu *
    Math.sqrt(1 - orbit.eccentricity ** 2) *
    Math.sin(eccentricAnomaly);
  const argument = orbit.argumentOfPeriapsisRad;
  const node = orbit.ascendingNodeRad;
  const inclination = orbit.inclinationRad;
  const cosNode = Math.cos(node);
  const sinNode = Math.sin(node);
  const cosArgument = Math.cos(argument);
  const sinArgument = Math.sin(argument);
  const cosInclination = Math.cos(inclination);
  const sinInclination = Math.sin(inclination);
  return [
    x * (cosNode * cosArgument - sinNode * sinArgument * cosInclination) +
      y * (-cosNode * sinArgument - sinNode * cosArgument * cosInclination),
    x * sinArgument * sinInclination + y * cosArgument * sinInclination,
    x * (sinNode * cosArgument + cosNode * sinArgument * cosInclination) +
      y * (-sinNode * sinArgument + cosNode * cosArgument * cosInclination),
  ];
}

export function normalizeRadians(angle) {
  return ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}

function validateOrbit(orbit, simulationTimeSeconds) {
  if (
    !orbit ||
    !Number.isFinite(orbit.semiMajorAxisAu) ||
    orbit.semiMajorAxisAu <= 0 ||
    !Number.isFinite(orbit.eccentricity) ||
    orbit.eccentricity < 0 ||
    orbit.eccentricity >= 1 ||
    !Number.isFinite(orbit.inclinationRad) ||
    !Number.isFinite(orbit.ascendingNodeRad) ||
    !Number.isFinite(orbit.argumentOfPeriapsisRad) ||
    !Number.isFinite(orbit.meanAnomalyAtEpochRad) ||
    !Number.isFinite(orbit.periodSeconds) ||
    orbit.periodSeconds <= 0 ||
    !Number.isFinite(simulationTimeSeconds)
  ) {
    throw new TypeError(
      'A valid elliptic orbit and simulation time are required.',
    );
  }
}
