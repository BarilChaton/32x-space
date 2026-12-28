/**
 * Shared definitions for goods used by inventories and future systems.
 *
 * IDs are stored in save files. Do not change an existing ID without
 * providing a save migration.
 */
export const GOODS = Object.freeze({
  // Existing surface resources
  stone: Object.freeze({
    id: 'stone',
    name: 'Stone',
    category: 'raw-mineral',
    stackSize: 25,
  }),

  iron: Object.freeze({
    id: 'iron',
    name: 'Iron Ore',
    category: 'raw-mineral',
    stackSize: 25,
  }),

  crystal: Object.freeze({
    id: 'crystal',
    name: 'Crystal',
    category: 'crystalline',
    stackSize: 25,
  }),

  // Future raw materials
  copper_ore: Object.freeze({
    id: 'copper_ore',
    name: 'Copper Ore',
    category: 'raw-mineral',
    stackSize: 25,
  }),

  silicon: Object.freeze({
    id: 'silicon',
    name: 'Silicon',
    category: 'raw-mineral',
    stackSize: 25,
  }),

  water: Object.freeze({
    id: 'water',
    name: 'Water',
    category: 'liquid',
    stackSize: 25,
  }),

  hydrogen: Object.freeze({
    id: 'hydrogen',
    name: 'Hydrogen',
    category: 'gas',
    stackSize: 25,
  }),

  // Future biological materials
  plant_fibre: Object.freeze({
    id: 'plant_fibre',
    name: 'Plant Fibre',
    category: 'biological',
    stackSize: 25,
  }),

  plant_resin: Object.freeze({
    id: 'plant_resin',
    name: 'Plant Resin',
    category: 'biological',
    stackSize: 25,
  }),

  fungal_tissue: Object.freeze({
    id: 'fungal_tissue',
    name: 'Fungal Tissue',
    category: 'biological',
    stackSize: 25,
  }),

  organic_tissue: Object.freeze({
    id: 'organic_tissue',
    name: 'Organic Tissue',
    category: 'biological',
    stackSize: 25,
  }),

  // Future manufactured goods
  refined_metal: Object.freeze({
    id: 'refined_metal',
    name: 'Refined Metal',
    category: 'refined-material',
    stackSize: 25,
  }),

  electronics: Object.freeze({
    id: 'electronics',
    name: 'Electronics',
    category: 'component',
    stackSize: 25,
  }),

  hull_components: Object.freeze({
    id: 'hull_components',
    name: 'Hull Components',
    category: 'component',
    stackSize: 25,
  }),
});

/**
 * Returns a definition, or undefined when the ID is unknown.
 */
export function getGood(id) {
  if (
    typeof id !== 'string' ||
    !Object.hasOwn(GOODS, id)
  ) {
    return undefined;
  }

  return GOODS[id];
}

export function isKnownGood(id) {
  return getGood(id) !== undefined;
}