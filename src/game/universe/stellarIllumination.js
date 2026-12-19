import { calculateSolarSystemPositions } from './solarSystemPositions.js';

/**
 * Returns the direction toward the star with the largest luminosity / distance².
 * Positions are evaluated in AU in the authoritative stellar frame.
 */
export function calculateDominantStellarIllumination(
  system,
  body,
  timeSeconds,
) {
  if (!Array.isArray(system?.stars) || system.stars.length === 0 || !body?.id) {
    throw new TypeError('A solar system, stars and body are required.');
  }
  const positions = calculateSolarSystemPositions(system, timeSeconds);
  const bodyPosition = positions.get(body.id);
  if (!bodyPosition) throw new RangeError(`Unknown celestial body: ${body.id}`);
  let brightest = null;
  for (const star of system.stars) {
    if (!Number.isFinite(star.luminositySolar) || star.luminositySolar <= 0) {
      throw new RangeError('Stellar luminosity must be positive.');
    }
    const position = positions.get(star.id);
    const offset = position.map((value, axis) => value - bodyPosition[axis]);
    const distanceAu = Math.hypot(...offset);
    if (distanceAu === 0) {
      throw new RangeError('Stellar illumination requires a nonzero distance.');
    }
    const relativeFlux = star.luminositySolar / distanceAu ** 2;
    if (!brightest || relativeFlux > brightest.relativeFlux) {
      brightest = {
        starId: star.id,
        direction: offset.map((component) => component / distanceAu),
        distanceAu,
        relativeFlux,
      };
    }
  }
  return brightest;
}
