import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';

// Iron and copper are the only surface minerals with market prices (10 and 12).
// Silicon and crystal retain their existing relative scarcity without a price.
const DEPOSIT_TYPES = [
  { value: 'iron', weight: 0.45, radius: 145 },
  { value: 'copper_ore', weight: 0.3, radius: 130 },
  { value: 'silicon', weight: 0.18, radius: 115 },
  { value: 'crystal', weight: 0.07, radius: 105 },
];
const CELL_METRES = 260;

/**
 * Samples ore deposits in planet-relative metres, independently of terrain
 * chunks and cube faces. Create a sampler per region to bound its cache.
 */
export function createPlanetaryOreSampler(seed, radiusMetres) {
  const cells = new Map();

  function deposit(x, y, z) {
    const key = `${x}/${y}/${z}`;
    if (cells.has(key)) return cells.get(key);
    const random = new SeededRandom(
      deriveSeed(seed, 'surface-ore-deposit', key),
    );
    if (random.float() >= 0.65) {
      cells.set(key, null);
      return null;
    }
    const centre = [
      (x + random.float()) * CELL_METRES,
      (y + random.float()) * CELL_METRES,
      (z + random.float()) * CELL_METRES,
    ];
    const type = random.weighted(DEPOSIT_TYPES);
    const definition = DEPOSIT_TYPES.find(({ value }) => value === type);
    const radius = definition.radius * random.float(0.75, 1.15);
    const result = {
      resource: type,
      centre,
      radii: [
        radius * random.float(0.65, 1),
        radius * random.float(0.65, 1),
        radius * random.float(0.65, 1),
      ],
    };
    cells.set(key, result);
    return result;
  }

  return (direction) => {
    const position = direction.map((axis) => axis * radiusMetres);
    const cell = position.map((axis) => Math.floor(axis / CELL_METRES));
    let closest = 1;
    let resource = 'stone';
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const candidate = deposit(cell[0] + dx, cell[1] + dy, cell[2] + dz);
          if (!candidate) continue;
          const distance = position.reduce(
            (sum, axis, index) =>
              sum +
              ((axis - candidate.centre[index]) / candidate.radii[index]) ** 2,
            0,
          );
          if (distance < closest) {
            closest = distance;
            resource = candidate.resource;
          }
        }
      }
    }
    return resource;
  };
}
