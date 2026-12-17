import { calculateOrbitalPeriodSeconds } from './orbitalMechanics.js';

/** Creates deterministic, renderer-independent elements for one orbit. */
export function createOrbitalConfiguration({
  random,
  semiMajorAxisAu,
  centralMassSolar,
  periodSeconds,
  eccentricityMaximum = 0.18,
  inclinationMaximumRad = 0.12,
}) {
  if (!random || typeof random.float !== 'function') {
    throw new TypeError(
      'Orbital configuration requires a seeded random source.',
    );
  }
  const period =
    periodSeconds ??
    calculateOrbitalPeriodSeconds(semiMajorAxisAu, centralMassSolar);
  if (!Number.isFinite(period) || period <= 0) {
    throw new RangeError('Orbital period must be positive and finite.');
  }
  return {
    semiMajorAxisAu,
    eccentricity: random.float(0, eccentricityMaximum),
    inclinationRad: random.float(-inclinationMaximumRad, inclinationMaximumRad),
    ascendingNodeRad: random.float(0, Math.PI * 2),
    argumentOfPeriapsisRad: random.float(0, Math.PI * 2),
    meanAnomalyAtEpochRad: random.float(0, Math.PI * 2),
    periodSeconds: period,
  };
}
