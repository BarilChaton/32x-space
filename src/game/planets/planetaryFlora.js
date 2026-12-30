import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { cubeSphereDirection } from '../../engine/procedural/cubeSphere.js';
import { createNoise } from '../../engine/procedural/noise.js';
import { createPlanetaryClimateDescriptor } from './planetaryClimate.js';
import { supportsSolidTerrain } from './planetaryTerrain.js';

const CELL_METRES = 12;

/** Planet-wide gate; individual locations may still be barren. */
export function isFloraEligible(climate) {
  return Boolean(climate.atmospheric && climate.surfaceWaterPotential);
}

/** Applies the flora gate to a generated planet or moon without terrain. */
export function isFloraEligibleBody(body) {
  return (
    supportsSolidTerrain(body) &&
    isFloraEligible(createPlanetaryClimateDescriptor(body))
  );
}

/** Cube-face level of the cells that each own at most one plant. */
export function floraCellLevel(radiusMetres) {
  return Math.min(
    30,
    Math.max(0, Math.ceil(Math.log2((2 * radiusMetres) / CELL_METRES))),
  );
}

/** Whether local climate supports plants. */
export function isFloraClimate({ biome, temperatureK, moisture }) {
  return (
    temperatureK >= 270 &&
    temperatureK <= 315 &&
    moisture >= 0.3 &&
    biome !== 'icy' &&
    biome !== 'barren'
  );
}

/** Generates stable plant candidates in a terrain tile, independent of its LOD. */
export function createPlanetaryFloraGenerator({
  seed,
  radiusMetres,
  climate,
  sampleClimate,
  sampleHeight,
}) {
  const enabled = isFloraEligible(climate);
  const cellLevel = floraCellLevel(radiusMetres);
  const patchNoise = createNoise(deriveSeed(seed, 'flora-patches-v1')).value3D;
  return (tile) => {
    if (!enabled) return [];
    const difference = cellLevel - tile.level;
    // Bound generation work and omit plants until the terrain is locally detailed.
    if (difference > 4 || tile.maximumVertexSpacingMetres > 5) return [];
    const factor = 2 ** Math.abs(difference);
    const startX =
      difference >= 0 ? tile.x * factor : Math.floor(tile.x / factor);
    const startY =
      difference >= 0 ? tile.y * factor : Math.floor(tile.y / factor);
    const count = difference >= 0 ? factor : 1;
    const cells = 2 ** cellLevel;
    const divisions = 2 ** tile.level;
    const plants = [];
    for (let y = startY; y < startY + count; y += 1) {
      for (let x = startX; x < startX + count; x += 1) {
        const random = new SeededRandom(
          deriveSeed(
            seed,
            'flora-cell-v1',
            `${tile.face}/${cellLevel}/${x}/${y}`,
          ),
        );
        const u = -1 + (2 * (x + 0.1 + random.float() * 0.8)) / cells;
        const v = -1 + (2 * (y + 0.1 + random.float() * 0.8)) / cells;
        const tileU = ((u + 1) * divisions) / 2 - tile.x;
        const tileV = ((v + 1) * divisions) / 2 - tile.y;
        if (tileU < 0 || tileU >= 1 || tileV < 0 || tileV >= 1) continue;
        const direction = cubeSphereDirection(tile.face, u, v);
        const patch = patchNoise(
          ...direction.map((axis) => (axis * radiusMetres) / 85),
        );
        if (patch < -0.08 || random.float() > Math.min(0.9, 0.28 + patch))
          continue;
        const elevation = sampleHeight(direction);
        const localClimate = sampleClimate(direction, elevation);
        if (!isFloraClimate(localClimate)) continue;
        const up = direction;
        const tangent =
          Math.abs(up[1]) < 0.9 ? [-up[2], 0, up[0]] : [0, up[2], -up[1]];
        const tangentLength = Math.hypot(...tangent);
        const t = tangent.map((value) => value / tangentLength);
        const b = [
          up[1] * t[2] - up[2] * t[1],
          up[2] * t[0] - up[0] * t[2],
          up[0] * t[1] - up[1] * t[0],
        ];
        const slope = (axis) => {
          const directionAt = (sign) => {
            const point = up.map(
              (value, i) => value + (sign * axis[i]) / radiusMetres,
            );
            const length = Math.hypot(...point);
            return point.map((value) => value / length);
          };
          return (
            (sampleHeight(directionAt(1)) - sampleHeight(directionAt(-1))) / 2
          );
        };
        if (Math.hypot(slope(t), slope(b)) > 0.6) continue;
        const choice = random.float();
        const form =
          localClimate.biome === 'temperate' && choice > 0.75
            ? 'tree'
            : choice > 0.4
              ? 'shrub'
              : 'ground';
        plants.push({
          id: `${tile.face}/${cellLevel}/${x}/${y}`,
          u: tileU,
          v: tileV,
          direction,
          form,
          size: random.float(0.7, 1.4),
          width: random.float(0.8, 1.25),
          yaw: random.float(0, Math.PI * 2),
          tint: random.float(0.78, 1.15),
        });
      }
    }
    return plants;
  };
}
