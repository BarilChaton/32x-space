import { ProductionFacility } from './productionFacility.js';
import { MARKET_GOODS } from './stationMarketPrices.js';
import {
  FACILITY_TYPES,
  getRecipe,
} from '../resources/productionRecipes.js';

const PLANS = Object.freeze([
  {
    key: 'refinery',
    type: FACILITY_TYPES.REFINERY,
    recipes: [
      'industrial_refined_metal',
      'industrial_refined_copper',
    ],
  },
  {
    key: 'component-factory',
    type: FACILITY_TYPES.COMPONENT_FACTORY,
    recipes: [
      'industrial_electronics',
      'industrial_hull_components',
    ],
  },
]);

function stockOf(inventory, id) {
  return inventory.slots.reduce(
    (sum, slot) =>
      sum + (slot?.resource === id ? slot.quantity : 0),
    0,
  );
}

/**
 * Station-owned facilities that consume and produce market goods.
 *
 * These facilities do not use the player's personal station storage.
 */
export class MarketProduction {
  constructor(market, stationId) {
    this.inventory = market.forStation(stationId).inventory;

    this.workers = PLANS.map((plan) => ({
      plan,
      nextIndex: 0,

      facility: new ProductionFacility({
        id: `${stationId}:market:${plan.key}`,
        type: plan.type,
        inventory: this.inventory,
      }),
    }));
  }

  /**
   * Inputs missing for a batch the station is actually interested in making.
   * Quantities describe individual recipes, not reserved stock or orders.
   */
  needs() {
    const needs = [];
    for (const worker of this.workers) {
      const recipes = worker.facility.isRunning
        ? [getRecipe(worker.facility.recipeId)]
        : worker.plan.recipes.map(getRecipe).filter((recipe) =>
          recipe.outputs.some(
            ({ goodId }) =>
              MARKET_GOODS[goodId] &&
              stockOf(this.inventory, goodId) < MARKET_GOODS[goodId].targetStock,
          ),
        );
      for (const recipe of recipes) {
        for (const input of recipe.inputs) {
          const available = stockOf(this.inventory, input.goodId);
          if (available < input.quantity) {
            needs.push({
              recipeId: recipe.id,
              goodId: input.goodId,
              required: input.quantity,
              available,
              missing: input.quantity - available,
            });
          }
        }
      }
    }
    return needs;
  }

  fixedUpdate(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new TypeError('Invalid production delta');
    }

    for (const worker of this.workers) {
      if (!worker.facility.isRunning && deltaSeconds > 0) {
        const { recipes } = worker.plan;

        // Alternate between recipes, while skipping goods that
        // already meet their target or cannot be produced.
        for (let i = 0; i < recipes.length; i += 1) {
          const index = (worker.nextIndex + i) % recipes.length;
          const recipe = getRecipe(recipes[index]);

          const needsOutput = recipe.outputs.some(
            ({ goodId }) =>
              MARKET_GOODS[goodId] &&
              stockOf(this.inventory, goodId) <
              MARKET_GOODS[goodId].targetStock,
          );

          if (
            needsOutput &&
            worker.facility.start(recipe.id).success
          ) {
            worker.nextIndex = (index + 1) % recipes.length;
            break;
          }
        }
      }

      // Existing ProductionFacility logic keeps blocked jobs
      // waiting if their inputs or output space disappear.
      worker.facility.fixedUpdate(deltaSeconds);
    }
  }

  serialize() {
    return {
      version: 1,

      workers: this.workers.map(
        ({ plan, nextIndex, facility }) => ({
          key: plan.key,
          nextIndex,
          job: facility.serializeJob(),
        }),
      ),
    };
  }

  restore(data) {
    // Older saves have no station-owned production jobs.
    if (data == null) return;

    if (
      data.version !== 1 ||
      !Array.isArray(data.workers) ||
      data.workers.length !== PLANS.length
    ) {
      throw new TypeError('Invalid market production save');
    }

    // Validate every worker before changing any current job.
    const jobs = this.workers.map(({ plan }) => {
      const matches = data.workers.filter(
        (item) => item?.key === plan.key,
      );

      if (
        matches.length !== 1 ||
        !Number.isInteger(matches[0].nextIndex) ||
        matches[0].nextIndex < 0 ||
        matches[0].nextIndex >= plan.recipes.length ||
        !matches[0].job
      ) {
        throw new TypeError('Invalid market production worker');
      }

      const validator = new ProductionFacility({
        id: `validate:${plan.key}`,
        type: plan.type,
      });

      validator.restoreJob(matches[0].job);

      if (
        validator.isRunning &&
        !plan.recipes.includes(validator.recipeId)
      ) {
        throw new TypeError('Invalid market production recipe');
      }

      return matches[0];
    });

    this.workers.forEach((worker, index) => {
      worker.nextIndex = jobs[index].nextIndex;
      worker.facility.restoreJob(jobs[index].job);
    });
  }
}