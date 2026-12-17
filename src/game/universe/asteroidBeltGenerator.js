import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

export class AsteroidBeltGenerator {
  generate({
    system,
    index = 0,
    seed = deriveSeed(system.seed, 'asteroid-belt', index),
    innerRadiusAu,
    outerRadiusAu,
  }) {
    if (!system?.id)
      throw new TypeError('Asteroid-belt generation requires a system.');
    if (
      !Number.isFinite(innerRadiusAu) ||
      !Number.isFinite(outerRadiusAu) ||
      innerRadiusAu <= 0 ||
      outerRadiusAu <= innerRadiusAu
    ) {
      throw new RangeError(
        'Asteroid belt bounds must be positive and ordered.',
      );
    }
    const random = new SeededRandom(seed);
    return {
      id: `${system.id}:asteroid-belt-${index}`,
      seed,
      innerRadiusAu,
      outerRadiusAu,
      inclinationRad: random.float(-0.12, 0.12),
      eccentricity: random.float(0.01, 0.18),
      composition: random.weighted([
        { value: 'silicate-rich', weight: 0.5 },
        { value: 'carbonaceous', weight: 0.32 },
        { value: 'metal-rich', weight: 0.18 },
      ]),
      estimatedMassEarth: random.float(1e-8, 0.08),
      particleCountForRendering: 0,
    };
  }
}
