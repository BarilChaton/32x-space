import { getGood, isKnownGood } from './goodsCatalogue.js';

function hasPlainStackFields(slot) {
  if (!slot || typeof slot !== 'object' || Object.getPrototypeOf(slot) !== Object.prototype) {
    return false;
  }
  const keys = Reflect.ownKeys(slot);
  return keys.length === 2 && ['resource', 'quantity'].every((key) => {
    const field = Object.getOwnPropertyDescriptor(slot, key);
    return field?.enumerable && Object.hasOwn(field, 'value');
  });
}

export class SuitInventory {
  constructor({ slots = 12, stackSize = 25 } = {}) {
    if (!Number.isInteger(slots) || slots < 1) {
      throw new TypeError('slots must be a positive integer');
    }

    if (!Number.isInteger(stackSize) || stackSize < 1) {
      throw new TypeError('stackSize must be a positive integer');
    }

    this.slotCount = slots;
    this.stackSize = stackSize;
    this.slots = Array.from({ length: slots }, () => null);

    // Rock IDs are stable identifiers based on planet and region.
    this.depletedRocks = new Set();
  }

  /**
   * The inventory may impose a lower limit than the good's own stack size.
   */
  getStackLimit(resource) {
    const good = getGood(resource);
    if (!good) return 0;

    return Math.min(this.stackSize, good.stackSize);
  }

  /**
   * Returns how many units of this resource can still fit.
   */
  availableSpace(resource) {
    const stackLimit = this.getStackLimit(resource);
    if (stackLimit === 0) return 0;

    return this.slots.reduce((total, slot) => {
      if (slot === null) return total + stackLimit;

      if (slot.resource === resource) {
        return total + stackLimit - slot.quantity;
      }

      return total;
    }, 0);
  }

  /**
   * Adds as much as possible and returns the number of units added.
   */
  add(resource, quantity) {
    if (!isKnownGood(resource)) {
      throw new TypeError(`Unknown resource: ${resource}`);
    }

    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new TypeError('quantity must be a non-negative integer');
    }

    const stackLimit = this.getStackLimit(resource);
    let remaining = quantity;

    // Fill existing stacks first.
    for (const slot of this.slots) {
      if (remaining === 0) break;
      if (!slot || slot.resource !== resource) continue;

      const amount = Math.min(
        remaining,
        stackLimit - slot.quantity,
      );

      slot.quantity += amount;
      remaining -= amount;
    }

    // Then use empty slots.
    for (let index = 0; index < this.slots.length; index += 1) {
      if (remaining === 0) break;
      if (this.slots[index] !== null) continue;

      const amount = Math.min(remaining, stackLimit);

      this.slots[index] = {
        resource,
        quantity: amount,
      };

      remaining -= amount;
    }

    return quantity - remaining;
  }

  /**
   * Collects a rock only when all of its resources fit.
   *
   * Returning a reason lets the HUD explain why mining failed.
   */
  collectRock(rockId, resource, quantity) {
    if (typeof rockId !== 'string' || rockId.length === 0) {
      throw new TypeError('rockId must be a non-empty string');
    }

    if (!isKnownGood(resource)) {
      throw new TypeError(`Unknown resource: ${resource}`);
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new TypeError('quantity must be a positive integer');
    }

    if (this.depletedRocks.has(rockId)) {
      return { success: false, reason: 'depleted' };
    }

    if (this.availableSpace(resource) < quantity) {
      return { success: false, reason: 'inventory-full' };
    }

    this.add(resource, quantity);
    this.depletedRocks.add(rockId);

    return {
      success: true,
      resource,
      quantity,
    };
  }

  isRockDepleted(rockId) {
    return this.depletedRocks.has(rockId);
  }

  /** Reports stack fields that the current inventory save format cannot restore. */
  hasUnsupportedStackMetadata() {
    return this.slots.some((slot) => slot && !hasPlainStackFields(slot));
  }

  /**
   * Transfers exactly quantity units from one slot, or leaves both inventories
   * unchanged. Additional stack metadata is not supported by the save format.
   */
  transferSlotTo(destination, slotIndex, quantity) {
    if (!(destination instanceof SuitInventory) || destination === this) {
      throw new TypeError('Invalid destination inventory');
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      return { success: false, reason: 'invalid-quantity' };
    }
    const slot = Number.isInteger(slotIndex) ? this.slots[slotIndex] : null;
    if (
      !slot ||
      !isKnownGood(slot.resource) ||
      !Number.isInteger(slot.quantity) ||
      slot.quantity < 1 ||
      slot.quantity > this.getStackLimit(slot.resource)
    ) {
      return { success: false, reason: 'invalid-source' };
    }
    if (!hasPlainStackFields(slot)) {
      return { success: false, reason: 'unsupported-metadata' };
    }
    if (slot.quantity < quantity) {
      return { success: false, reason: 'insufficient-goods' };
    }

    const limit = destination.getStackLimit(slot.resource);
    let capacity = 0;
    for (const target of destination.slots) {
      if (target === null) {
        capacity += limit;
      } else if (target.resource === slot.resource && hasPlainStackFields(target)) {
        if (
          !Number.isInteger(target.quantity) ||
          target.quantity < 1 ||
          target.quantity > limit
        ) {
          return { success: false, reason: 'invalid-destination' };
        }
        capacity += limit - target.quantity;
      }
    }
    if (capacity < quantity) {
      return { success: false, reason: 'insufficient-space' };
    }

    const nextDestination = destination.slots.slice();
    let remaining = quantity;
    for (let index = 0; index < nextDestination.length && remaining > 0; index += 1) {
      const target = nextDestination[index];
      if (!target || target.resource !== slot.resource || !hasPlainStackFields(target)) continue;
      const moved = Math.min(remaining, limit - target.quantity);
      if (moved > 0) nextDestination[index] = { ...target, quantity: target.quantity + moved };
      remaining -= moved;
    }
    for (let index = 0; index < nextDestination.length && remaining > 0; index += 1) {
      if (nextDestination[index] !== null) continue;
      const moved = Math.min(remaining, limit);
      nextDestination[index] = { resource: slot.resource, quantity: moved };
      remaining -= moved;
    }
    const nextSource = this.slots.slice();
    nextSource[slotIndex] = slot.quantity === quantity
      ? null
      : { ...slot, quantity: slot.quantity - quantity };
    destination.slots = nextDestination;
    this.slots = nextSource;
    return { success: true, resource: slot.resource, quantity };
  }

  /**
 * Moves as much as possible to another inventory.
 * Returns the total number of units moved.
 */
  transferAllTo(destination) {
    if (!(destination instanceof SuitInventory) || destination === this) {
      throw new TypeError('Invalid destination inventory');
    }
    if (this.hasUnsupportedStackMetadata() || destination.hasUnsupportedStackMetadata()) {
      throw new TypeError('Transfer all does not support stack metadata');
    }

    let totalMoved = 0;

    for (let index = 0; index < this.slots.length; index += 1) {
      const slot = this.slots[index];
      if (!slot) continue;

      const moved = destination.add(slot.resource, slot.quantity);

      slot.quantity -= moved;
      totalMoved += moved;

      if (slot.quantity === 0) {
        this.slots[index] = null;
      }
    }

    return totalMoved;
  }

  /**
   * Produces plain data suitable for the existing save system.
   */
  serialize() {
    return {
      version: 1,
      slots: this.slots.map((slot) => (slot ? { ...slot } : null)),
      depletedRocks: [...this.depletedRocks],
    };
  }

  /**
   * Restores inventory and depleted rocks from a save.
   * Older saves can pass null to start with an empty inventory.
   */
  restore(data) {
    if (data == null) {
      this.slots = Array.from({ length: this.slotCount }, () => null);
      this.depletedRocks.clear();
      return;
    }

    if (
      data.version !== 1 ||
      !Array.isArray(data.slots) ||
      data.slots.length !== this.slotCount ||
      !Array.isArray(data.depletedRocks)
    ) {
      throw new TypeError('Invalid suit inventory save');
    }

    const slots = data.slots.map((slot) => {
      if (slot === null) return null;

      if (
        !slot ||
        !isKnownGood(slot.resource) ||
        !Number.isInteger(slot.quantity) ||
        slot.quantity < 1 ||
        slot.quantity > this.getStackLimit(slot.resource)
      ) {
        throw new TypeError('Invalid suit inventory slot');
      }

      return {
        resource: slot.resource,
        quantity: slot.quantity,
      };
    });

    if (
      !data.depletedRocks.every(
        (id) => typeof id === 'string' && id.length > 0,
      )
    ) {
      throw new TypeError('Invalid depleted rock IDs');
    }

    // Apply only after the entire save has passed validation.
    this.slots = slots;
    this.depletedRocks = new Set(data.depletedRocks);
  }
}