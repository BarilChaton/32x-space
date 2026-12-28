import { SuitInventory } from '../resources/suitInventory.js';
import { getRecipe } from '../resources/productionRecipes.js';
import { produceGoods } from '../resources/produceGoods.js';

/** A simulated facility with storage and one production job. */
export class ProductionFacility {
  constructor({
    id,
    type,
    slots = 32,
    stackSize = 25,
    inventory = null,
  }) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new TypeError('Facility id must be a non-empty string');
    }

    if (typeof type !== 'string' || type.length === 0) {
      throw new TypeError('Facility type must be a non-empty string');
    }

    if (inventory !== null && !(inventory instanceof SuitInventory)) {
      throw new TypeError('inventory must be a SuitInventory');
    }

    this.id = id;
    this.type = type;

    this.storage =
      inventory ?? new SuitInventory({ slots, stackSize });

    this.recipeId = null;
    this.remainingSeconds = null;
  }

  setInventory(inventory) {
    if (!(inventory instanceof SuitInventory)) {
      throw new TypeError('inventory must be a SuitInventory');
    }

    this.storage = inventory;
  }

  get isRunning() {
    return this.recipeId !== null;
  }

  /**
   * Checks whether a batch could complete with the current storage.
   * The facility's actual storage is not changed.
   */
  checkRecipe(recipeId) {
    const draft = new SuitInventory({
      slots: this.storage.slotCount,
      stackSize: this.storage.stackSize,
    });

    draft.restore(this.storage.serialize());

    return produceGoods({
      inventory: draft,
      recipeId,
      facility: this.type,
    });
  }

  /**
   * Starts one batch if its inputs and output space are available.
   * Ingredients remain in storage until the batch completes.
   */
  start(recipeId) {
    if (this.isRunning) {
      return {
        success: false,
        reason: 'facility-busy',
      };
    }

    const check = this.checkRecipe(recipeId);

    if (!check.success) return check;

    const recipe = getRecipe(recipeId);

    this.recipeId = recipe.id;
    this.remainingSeconds = recipe.durationSeconds;

    return {
      success: true,
      recipeId: recipe.id,
      remainingSeconds: this.remainingSeconds,
    };
  }

  /**
   * Advances the active job by deltaSeconds.
   *
   * A blocked job remains at zero seconds and can complete on a later
   * update once its inputs and output space are available again.
   */
  update(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new TypeError(
        'deltaSeconds must be a non-negative finite number',
      );
    }

    if (!this.isRunning) {
      return {
        status: 'idle',
      };
    }

    this.remainingSeconds = Math.max(
      0,
      this.remainingSeconds - deltaSeconds,
    );

    if (this.remainingSeconds > 0) {
      return {
        status: 'running',
        recipeId: this.recipeId,
        remainingSeconds: this.remainingSeconds,
      };
    }

    // Recheck because ships or the player may have changed storage
    // while production was running.
    const result = produceGoods({
      inventory: this.storage,
      recipeId: this.recipeId,
      facility: this.type,
    });

    if (!result.success) {
      return {
        status: 'blocked',
        recipeId: this.recipeId,
        reason: result.reason,
      };
    }

    this.recipeId = null;
    this.remainingSeconds = null;

    return {
      status: 'completed',
      result,
    };
  }

  /** Advances production as part of the world's fixed simulation step. */
  fixedUpdate(deltaSeconds) {
    return this.update(deltaSeconds);
  }

  /**
   * Cancels a job. No inputs have been consumed before completion.
   */
  cancel() {
    if (!this.isRunning) return false;

    this.recipeId = null;
    this.remainingSeconds = null;
    return true;
  }

  /** Saves the job separately when inventory is owned by another system. */
  serializeJob() {
    return {
      version: 1,
      recipeId: this.recipeId,
      remainingSeconds: this.remainingSeconds,
    };
  }

  /** Restores a job without consuming inputs or changing the inventory. */
  restoreJob(data) {
    if (data == null) {
      this.recipeId = null;
      this.remainingSeconds = null;
      return;
    }
    if (data.version !== 1) {
      throw new TypeError('Invalid production job save');
    }
    if (data.recipeId === null) {
      if (data.remainingSeconds !== null) {
        throw new TypeError('Invalid idle facility state');
      }
    } else {
      const recipe = getRecipe(data.recipeId);
      if (
        !recipe ||
        recipe.facility !== this.type ||
        !Number.isFinite(data.remainingSeconds) ||
        data.remainingSeconds < 0 ||
        data.remainingSeconds > recipe.durationSeconds
      ) {
        throw new TypeError('Invalid facility production job');
      }
    }
    this.recipeId = data.recipeId;
    this.remainingSeconds = data.remainingSeconds;
  }

  serialize() {
    return {
      version: 1,
      id: this.id,
      type: this.type,
      slotCount: this.storage.slotCount,
      stackSize: this.storage.stackSize,
      storage: this.storage.serialize(),
      recipeId: this.recipeId,
      remainingSeconds: this.remainingSeconds,
    };
  }

  /** Creates a facility with its own inventory from saved data. */
  static fromSave(data) {
    if (!data || data.version !== 1) {
      throw new TypeError('Invalid production facility save');
    }

    const facility = new ProductionFacility({
      id: data.id,
      type: data.type,
      slots: data.slotCount,
      stackSize: data.stackSize,
    });

    facility.storage.restore(data.storage);

    facility.restoreJob(data);
    return facility;
  }
}
