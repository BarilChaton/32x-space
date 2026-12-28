import { SuitInventory } from './suitInventory.js';
import { getRecipe } from './productionRecipes.js';

/**
 * Produces one recipe batch in a single inventory.
 *
 * This first version is synchronous and does not yet simulate
 * production time or station queues.
 *
 * On failure, the original inventory remains unchanged.
 */
export function produceGoods({
  inventory,
  recipeId,
  facility,
}) {
  if (!(inventory instanceof SuitInventory)) {
    throw new TypeError('inventory must be a SuitInventory');
  }

  const recipe = getRecipe(recipeId);

  if (!recipe) {
    return {
      success: false,
      reason: 'unknown-recipe',
    };
  }

  if (facility !== recipe.facility) {
    return {
      success: false,
      reason: 'wrong-facility',
      requiredFacility: recipe.facility,
    };
  }

  // Work on a copy so failed production cannot remove resources.
  const draft = new SuitInventory({
    slots: inventory.slotCount,
    stackSize: inventory.stackSize,
  });

  draft.restore(inventory.serialize());

  for (const input of recipe.inputs) {
    const available = draft.slots.reduce(
      (total, slot) =>
        total +
        (slot?.resource === input.goodId ? slot.quantity : 0),
      0,
    );

    if (available < input.quantity) {
      return {
        success: false,
        reason: 'missing-input',
        goodId: input.goodId,
        required: input.quantity,
        available,
      };
    }

    let remaining = input.quantity;

    for (let index = 0; index < draft.slots.length; index += 1) {
      const slot = draft.slots[index];

      if (!slot || slot.resource !== input.goodId) continue;

      const consumed = Math.min(slot.quantity, remaining);

      slot.quantity -= consumed;
      remaining -= consumed;

      if (slot.quantity === 0) {
        draft.slots[index] = null;
      }

      if (remaining === 0) break;
    }
  }

  // Space is checked after inputs are consumed on the copy, so an
  // emptied input slot can be reused for an output.
  for (const output of recipe.outputs) {
    const added = draft.add(output.goodId, output.quantity);

    if (added !== output.quantity) {
      return {
        success: false,
        reason: 'insufficient-output-space',
        goodId: output.goodId,
      };
    }
  }

  // Commit only after every input and output succeeds.
  inventory.slots = draft.slots.map((slot) =>
    slot ? { ...slot } : null,
  );

  return {
    success: true,
    recipeId: recipe.id,
    inputs: recipe.inputs.map((input) => ({ ...input })),
    outputs: recipe.outputs.map((output) => ({ ...output })),
  };
}