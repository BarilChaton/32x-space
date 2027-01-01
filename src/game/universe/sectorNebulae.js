import { SeededRandom } from '../../engine/procedural/random.js';
import { deriveSeed } from '../../engine/procedural/seed.js';

const PALETTES = [
  [
    [0.38, 0.28, 0.65],
    [0.22, 0.58, 0.62],
  ],
  [
    [0.57, 0.25, 0.38],
    [0.68, 0.42, 0.24],
  ],
  [
    [0.22, 0.38, 0.62],
    [0.48, 0.32, 0.64],
  ],
  [
    [0.25, 0.51, 0.44],
    [0.52, 0.44, 0.27],
  ],
];

/** Visual-only descriptors, independent of the world generator's random streams. */
export function generateSectorNebulae(seed, sectorDiameterLy) {
  if (!Number.isFinite(sectorDiameterLy) || sectorDiameterLy <= 0) {
    throw new RangeError('Nebula sector diameter must be positive.');
  }
  const random = new SeededRandom(deriveSeed(seed, 'sector-nebulae', '1'));
  const count = random.integer(3, 4);
  const azimuth = random.float(0, Math.PI * 2);
  const palettes = random.shuffle(PALETTES);
  return Array.from({ length: count }, (_, index) => {
    const angle =
      azimuth + (index / count) * Math.PI * 2 + random.float(-0.15, 0.15);
    const z = random.float(-0.65, 0.65);
    const radial = Math.sqrt(1 - z * z);
    const distanceLy = sectorDiameterLy * random.float(1.4, 2.4);
    const widthLy = distanceLy * random.float(0.22, 0.42);
    return {
      id: `sector-nebula:1:${index}`,
      seed: deriveSeed(seed, 'sector-nebula-texture', '1', index),
      positionLy: [
        Math.cos(angle) * radial * distanceLy,
        z * distanceLy,
        Math.sin(angle) * radial * distanceLy,
      ],
      widthLy,
      heightLy: widthLy * random.float(0.35, 0.75),
      roll: random.float(0, Math.PI * 2),
      colors: palettes[index],
      brightness: random.float(0.5, 0.8),
    };
  });
}
