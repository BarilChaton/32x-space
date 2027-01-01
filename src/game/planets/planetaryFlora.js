import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { cubeSphereDirection } from '../../engine/procedural/cubeSphere.js';
import { createNoise } from '../../engine/procedural/noise.js';
import { createPlanetaryClimateDescriptor } from './planetaryClimate.js';
import { supportsSolidTerrain } from './planetaryTerrain.js';
import {
  EXPANDED_FLORA_FORMS,
  LEGACY_ALIEN_FORMS,
} from './planetaryFloraForms.js';
import { selectCatalogueAsset } from '../assets/assetCatalogue.js';
import {
  sampleSurfaceShelter,
  validateSurfacePlacementVersion,
} from './planetarySurfacePlacement.js';

const CELL_METRES = 12;
export const FLORA_APPEARANCE_VERSION = '3';

/** Unversioned saves used the original eight forms. */
export function savedFloraAppearanceVersion(gameState) {
  const version =
    gameState?.floraAppearanceVersion === undefined
      ? '1'
      : gameState.floraAppearanceVersion;
  if (!['1', '2', FLORA_APPEARANCE_VERSION].includes(version)) {
    throw new RangeError('Unsupported flora appearance version.');
  }
  return version;
}
// Linear RGB colors shared by a planet's plants, with a restrained local tint.
const PALETTES = [
  [0.24, 0.55, 0.16],
  [0.12, 0.48, 0.4],
  [0.18, 0.35, 0.7],
  [0.48, 0.19, 0.62],
  [0.65, 0.18, 0.29],
  [0.68, 0.4, 0.1],
  [0.5, 0.55, 0.16],
  [0.65, 0.3, 0.48],
];

function createFloraAppearance(seed, climate, version) {
  const random = new SeededRandom(
    deriveSeed(
      seed,
      `flora-appearance-v${version === '3' ? '2' : version}`,
      climate.seed ?? seed,
    ),
  );
  return {
    palette: random.pick(PALETTES),
    forms: random
      .shuffle(
        version === '1'
          ? LEGACY_ALIEN_FORMS
          : [...LEGACY_ALIEN_FORMS, ...EXPANDED_FLORA_FORMS],
      )
      .slice(0, 3),
  };
}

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

export function isGiantFlora(seed, id) {
  const random = new SeededRandom(deriveSeed(seed, 'flora-giant-v1', id));
  return random.float() < 0.004;
}

/** Generates stable tile candidates; cellRow optionally limits work to one cell row. */
export function createPlanetaryFloraGenerator({
  seed,
  radiusMetres,
  climate,
  sampleClimate,
  sampleHeight,
  appearanceVersion = '1',
  placementVersion = '1',
  assetCatalogue = [],
}) {
  savedFloraAppearanceVersion({ floraAppearanceVersion: appearanceVersion });
  validateSurfacePlacementVersion(placementVersion);
  const enabled = isFloraEligible(climate);
  const cellLevel = floraCellLevel(radiusMetres);
  const patchNoise = createNoise(deriveSeed(seed, 'flora-patches-v1')).value3D;
  const appearance = createFloraAppearance(seed, climate, appearanceVersion);
  const temperateForms = ['ground', 'shrub', 'tree', ...appearance.forms];
  const otherForms = ['ground', 'shrub', ...appearance.forms];
  return (tile, { acceptCell, cellRow = null } = {}) => {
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
    if (
      cellRow !== null &&
      (!Number.isInteger(cellRow) || cellRow < 0 || cellRow >= count)
    ) {
      throw new RangeError('Invalid flora cell row.');
    }
    const cells = 2 ** cellLevel;
    const divisions = 2 ** tile.level;
    const plants = [];
    const firstY = startY + (cellRow ?? 0);
    const endY = cellRow === null ? startY + count : firstY + 1;
    for (let y = firstY; y < endY; y += 1) {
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
        const id = `${tile.face}/${cellLevel}/${x}/${y}`;
        if (
          acceptCell &&
          !acceptCell(id) &&
          !(appearanceVersion === '3' && isGiantFlora(seed, id))
        )
          continue;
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
        const slopeMagnitude = Math.hypot(slope(t), slope(b));
        if (slopeMagnitude > 0.6) continue;
        if (placementVersion === '2') {
          const shelter = sampleSurfaceShelter(
            direction,
            radiusMetres,
            sampleHeight,
            elevation,
          );
          const gentle = 1 - slopeMagnitude / 0.6;
          const probability = 0.35 + 0.35 * gentle + 0.3 * shelter;
          const placementRandom = new SeededRandom(
            deriveSeed(seed, 'flora-terrain-placement-v2', id),
          );
          if (placementRandom.float() > probability) continue;
        }
        const choice = random.float();
        const forms =
          localClimate.biome === 'temperate' ? temperateForms : otherForms;
        let form = forms[Math.floor(choice * forms.length)];
        if (
          assetCatalogue.length &&
          appearanceVersion === '3' &&
          deriveSeed(seed, 'official-flora-placement-v1', id) % 5 === 0
        ) {
          const asset = selectCatalogueAsset(
            assetCatalogue,
            'flora',
            seed,
            id,
            {
              floraAppearanceVersion: appearanceVersion,
            },
          );
          form = `catalogue:${asset.id}@${asset.version}`;
        }
        const size = random.float(0.7, 1.4);
        const width = random.float(0.8, 1.25);
        const yaw = random.float(0, Math.PI * 2);
        const tint = random.float(0.78, 1.15);
        const dryness = Math.max(
          0,
          Math.min(1, (0.65 - localClimate.moisture) / 0.35),
        );
        const warmth = Math.max(
          0,
          Math.min(1, (localClimate.temperatureK - 285) / 30),
        );
        const color = appearance.palette.map((channel, index) =>
          Math.min(
            1,
            channel *
              tint *
              (index === 0
                ? 1 + 0.12 * warmth
                : index === 1
                  ? 1 - 0.15 * dryness
                  : 1 - 0.12 * dryness),
          ),
        );
        plants.push({
          id,
          u: tileU,
          v: tileV,
          direction,
          form,
          size,
          ...(appearanceVersion === '3' && isGiantFlora(seed, id)
            ? { giant: true }
            : {}),
          width,
          yaw,
          tint,
          color,
        });
      }
    }
    return plants;
  };
}
