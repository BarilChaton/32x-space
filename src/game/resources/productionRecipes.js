/**
 * Production recipe definitions.
 *
 * Quantities use the same goods catalogue IDs and units everywhere:
 * player inventory, ship cargo, and future station storage.
 *
 * These definitions do not run production by themselves.
 */

export const PRODUCTION_SCALES = Object.freeze({
  PERSONAL: 'personal',
  INDUSTRIAL: 'industrial',
});

export const FACILITY_TYPES = Object.freeze({
  PERSONAL_WORKSTATION: 'personal-workstation',
  REFINERY: 'refinery',
  COMPONENT_FACTORY: 'component-factory',
});

export const RECIPES = Object.freeze({
  personal_refined_metal: Object.freeze({
    id: 'personal_refined_metal',
    name: 'Refine Metal',
    scale: PRODUCTION_SCALES.PERSONAL,
    facility: FACILITY_TYPES.PERSONAL_WORKSTATION,
    durationSeconds: 4,

    inputs: Object.freeze([
      Object.freeze({ goodId: 'iron', quantity: 2 }),
    ]),

    outputs: Object.freeze([
      Object.freeze({ goodId: 'refined_metal', quantity: 1 }),
    ]),
  }),

  industrial_refined_metal: Object.freeze({
    id: 'industrial_refined_metal',
    name: 'Refined Metal Batch',
    scale: PRODUCTION_SCALES.INDUSTRIAL,
    facility: FACILITY_TYPES.REFINERY,
    durationSeconds: 60,

    inputs: Object.freeze([
      Object.freeze({ goodId: 'iron', quantity: 100 }),
    ]),

    outputs: Object.freeze([
      Object.freeze({ goodId: 'refined_metal', quantity: 50 }),
    ]),
  }),

  industrial_refined_copper: Object.freeze({
    id: 'industrial_refined_copper',
    name: 'Refined Copper Batch',
    scale: PRODUCTION_SCALES.INDUSTRIAL,
    facility: FACILITY_TYPES.REFINERY,
    durationSeconds: 60,
    inputs: Object.freeze([
      Object.freeze({ goodId: 'copper_ore', quantity: 100 }),
    ]),
    outputs: Object.freeze([
      Object.freeze({ goodId: 'refined_copper', quantity: 50 }),
    ]),
  }),

  industrial_electronics: Object.freeze({
    id: 'industrial_electronics',
    name: 'Electronics Batch',
    scale: PRODUCTION_SCALES.INDUSTRIAL,
    facility: FACILITY_TYPES.COMPONENT_FACTORY,
    durationSeconds: 45,
    inputs: Object.freeze([
      Object.freeze({ goodId: 'refined_metal', quantity: 20 }),
      Object.freeze({ goodId: 'refined_copper', quantity: 20 }),
    ]),
    outputs: Object.freeze([
      Object.freeze({ goodId: 'electronics', quantity: 5 }),
    ]),
  }),

  industrial_hull_components: Object.freeze({
    id: 'industrial_hull_components',
    name: 'Hull Component Batch',
    scale: PRODUCTION_SCALES.INDUSTRIAL,
    facility: FACILITY_TYPES.COMPONENT_FACTORY,
    durationSeconds: 45,

    inputs: Object.freeze([
      Object.freeze({ goodId: 'refined_metal', quantity: 20 }),
    ]),

    outputs: Object.freeze([
      Object.freeze({ goodId: 'hull_components', quantity: 5 }),
    ]),
  }),
});

/**
 * Returns a recipe definition, or undefined if the ID is unknown.
 */
export function getRecipe(id) {
  if (
    typeof id !== 'string' ||
    !Object.hasOwn(RECIPES, id)
  ) {
    return undefined;
  }

  return RECIPES[id];
}