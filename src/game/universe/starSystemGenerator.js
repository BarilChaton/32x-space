import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { StellarGenerator } from './stellarGenerator.js';

export class StarSystemGenerator {
  constructor(config = {}) {
    this.config = config;
  }

  generate(options = {}) {
    const seed = options.seed;
    const position = options.position;
    if (seed === undefined)
      throw new TypeError('Star system seed is required.');
    if (!Array.isArray(position) || position.length !== 3)
      throw new TypeError(
        'Star system position must be [x, y, z] light-years.',
      );
    const random = options.random ?? new SeededRandom(seed);
    const index = Number.isInteger(options.index) ? options.index : 0;
    const trinaryProbability = this.config?.trinarySystemProbability ?? 0.06;
    const binaryProbability = this.config?.binarySystemProbability ?? 0.28;
    const roll = random.float();
    const count =
      roll < trinaryProbability
        ? 3
        : roll < trinaryProbability + binaryProbability
          ? 2
          : 1;
    const stellar = new StellarGenerator(this.config);
    const stars = [];
    for (let starIndex = 0; starIndex < count; starIndex += 1) {
      const starSeed = deriveSeed(seed, 'star', starIndex);
      stars.push(
        stellar.generate({
          seed: starSeed,
          random: new SeededRandom(starSeed),
          index: starIndex,
        }),
      );
    }
    const id = options.id ?? `star-system-${String(index).padStart(4, '0')}`;
    for (let starIndex = 0; starIndex < stars.length; starIndex += 1) {
      stars[starIndex].id = `${id}:star-${starIndex}`;
      stars[starIndex].seed = deriveSeed(seed, 'star', starIndex);
      stars[starIndex].name =
        `${options.name ?? id} ${String.fromCharCode(65 + starIndex)}`;
    }
    return {
      id,
      proceduralId: options.proceduralId,
      name: options.name ?? `System ${index + 1}`,
      seed,
      solarSystemSeed: deriveSeed(seed, 'solar-system'),
      positionLy: [...position],
      coordinates: {
        frame: 'sector',
        unit: 'lightYears',
        position: [...position],
      },
      stars,
      starCount: stars.length,
    };
  }
}
