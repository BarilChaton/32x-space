import test from 'node:test';
import assert from 'node:assert/strict';

import { getGood } from '../src/game/resources/goodsCatalogue.js';

import {
  FACILITY_TYPES,
  PRODUCTION_SCALES,
  RECIPES,
  getRecipe,
} from '../src/game/resources/productionRecipes.js';

test('recipes have valid goods, quantities, and production requirements', () => {
  const validScales = new Set(Object.values(PRODUCTION_SCALES));
  const validFacilities = new Set(Object.values(FACILITY_TYPES));

  for (const [id, recipe] of Object.entries(RECIPES)) {
    assert.equal(recipe.id, id);
    assert.ok(recipe.name.length > 0);
    assert.ok(validScales.has(recipe.scale));
    assert.ok(validFacilities.has(recipe.facility));

    assert.ok(Number.isFinite(recipe.durationSeconds));
    assert.ok(recipe.durationSeconds > 0);

    assert.ok(recipe.inputs.length > 0);
    assert.ok(recipe.outputs.length > 0);

    for (const ingredient of [
      ...recipe.inputs,
      ...recipe.outputs,
    ]) {
      assert.ok(
        getGood(ingredient.goodId),
        `Unknown good ${ingredient.goodId} in ${id}`,
      );

      assert.ok(Number.isInteger(ingredient.quantity));
      assert.ok(ingredient.quantity > 0);
    }
  }
});

test('personal and industrial refining use different batch sizes', () => {
  const personal = getRecipe('personal_refined_metal');
  const industrial = getRecipe('industrial_refined_metal');

  assert.equal(personal.scale, PRODUCTION_SCALES.PERSONAL);
  assert.equal(industrial.scale, PRODUCTION_SCALES.INDUSTRIAL);

  assert.equal(personal.facility, FACILITY_TYPES.PERSONAL_WORKSTATION);
  assert.equal(industrial.facility, FACILITY_TYPES.REFINERY);

  assert.ok(
    industrial.inputs[0].quantity > personal.inputs[0].quantity,
  );

  assert.ok(
    industrial.outputs[0].quantity > personal.outputs[0].quantity,
  );
});

test('unknown recipe IDs are not accepted', () => {
  assert.equal(getRecipe('unknown_recipe'), undefined);
  assert.equal(getRecipe('__proto__'), undefined);
});