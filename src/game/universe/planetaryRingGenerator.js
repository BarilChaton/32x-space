import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

export class PlanetaryRingGenerator {
  generate({
    planet,
    index = 0,
    seed = deriveSeed(planet.seed, 'rings', index),
  }) {
    if (!planet?.id) throw new TypeError('Ring generation requires a planet.');
    const random = new SeededRandom(seed);
    const probability = {
      rocky: 0.025,
      gasGiant: 0.7,
      iceGiant: 0.38,
      dwarfPlanet: 0.015,
    }[planet.classification];
    if (!random.boolean(probability)) return null;
    const innerRadiusPlanetRadii = random.float(1.3, 1.8);
    return {
      id: `${planet.id}:ring-${index}`,
      seed,
      parentPlanetId: planet.id,
      innerRadiusPlanetRadii,
      outerRadiusPlanetRadii:
        innerRadiusPlanetRadii +
        random.float(0.15, planet.classification === 'gasGiant' ? 2.8 : 0.8),
      opticalDepth: random.float(0.05, 0.8),
      inclinationRad: random.float(-0.15, 0.15),
      composition: random.weighted([
        { value: 'icy', weight: 0.55 },
        { value: 'rocky', weight: 0.3 },
        { value: 'mixed', weight: 0.15 },
      ]),
    };
  }
}
