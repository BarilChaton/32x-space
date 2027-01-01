import {
  createShipMesh,
  generateShipDesign,
  SHIP_FAMILIES,
} from './shipGenerator.js';
import {
  selectShipExterior,
  validateAssetRecord,
} from '../assets/assetCatalogue.js';
import { createShipExteriorMesh } from './shipExterior.js';

/** Frozen catalogue + seed choose an exterior without perturbing legacy design RNG. */
export function generateGameShipDesign(
  seed,
  { assetCatalogue = [], ...options } = {},
) {
  const design = generateShipDesign(seed, options);
  const exterior = selectShipExterior(assetCatalogue, design);
  if (exterior)
    design.exterior = { id: exterior.id, version: exterior.version };
  return design;
}

/** A saved design without an exterior is deliberately still a built-in ship. */
export function resolveShipExterior(design, catalogue = []) {
  if (!design || design.version !== 1 || !SHIP_FAMILIES.includes(design.family))
    throw new TypeError('Invalid saved ship design or family.');
  if (!Object.hasOwn(design, 'exterior')) return null;
  if (
    [design.hullColor, design.accentColor].some(
      (color) => !Number.isInteger(color) || color < 0 || color > 0xffffff,
    )
  )
    throw new TypeError('Invalid saved ship exterior procedural colors.');
  const ref = design.exterior;
  if (
    !ref ||
    Object.keys(ref).sort().join(',') !== 'id,version' ||
    typeof ref.id !== 'string' ||
    typeof ref.version !== 'string'
  )
    throw new TypeError('Invalid saved ship exterior reference.');
  const asset = catalogue.find(
    (record) => record.id === ref.id && record.version === ref.version,
  );
  if (
    !asset ||
    asset.category !== 'ships' ||
    !asset.procedural ||
    asset.compatibility.usage !== 'ship-exterior-v1' ||
    !asset.compatibility.shipFamilies.includes(design.family)
  )
    throw new Error(
      `Saved ship exterior ${ref.id}@${ref.version} is unavailable or incompatible with its frozen catalogue.`,
    );
  validateAssetRecord(asset);
  return asset;
}

export function createGameShipMesh(design, catalogue = []) {
  const exterior = resolveShipExterior(design, catalogue);
  return exterior
    ? createShipExteriorMesh(exterior, design)
    : createShipMesh(design);
}
