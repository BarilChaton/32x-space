export class UniverseQuery {
  constructor(universe) {
    this.universe = universe;
    this.systems =
      universe?.systems ?? universe?.sector?.systems ?? universe ?? [];
    if (!Array.isArray(this.systems)) this.systems = [];
  }

  findByIdentifier(identifier) {
    // Trade planning calls this per station, so avoid scanning every system.
    if (this.indexedCount !== this.systems.length) {
      this.index = new Map(this.systems.map((system) => [system.id, system]));
      this.indexedCount = this.systems.length;
    }
    return this.index.get(identifier) ?? null;
  }

  findById(identifier) {
    return this.findByIdentifier(identifier);
  }

  findByName(name) {
    const normalized = String(name).toLowerCase();
    return (
      this.systems.find((system) => system.name.toLowerCase() === normalized) ??
      null
    );
  }

  findNearest(positionLy) {
    if (!Array.isArray(positionLy) || positionLy.length !== 3)
      throw new TypeError('Position must be [x, y, z] light-years.');
    let nearest = null;
    let nearestDistance = Infinity;
    for (const system of this.systems) {
      const distance = calculateDistance(positionLy, system.positionLy);
      if (distance < nearestDistance) {
        nearest = system;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  findNearestSystems(positionLy, count = 10) {
    return this.getNearby(positionLy, Infinity, count);
  }

  getNearby(positionLy, radiusLy = 10, count = 10) {
    if (!Array.isArray(positionLy) || positionLy.length !== 3)
      throw new TypeError('Position must be [x, y, z] light-years.');
    if ((!Number.isFinite(radiusLy) && radiusLy !== Infinity) || radiusLy < 0)
      throw new RangeError('Nearby radius must be finite and nonnegative.');
    return this.systems
      .map((system) => ({
        system,
        distanceLy: calculateDistance(positionLy, system.positionLy),
      }))
      .filter((entry) => entry.distanceLy <= radiusLy)
      .sort((left, right) => left.distanceLy - right.distanceLy)
      .slice(0, count)
      .map((entry) => ({ system: entry.system, distanceLy: entry.distanceLy }));
  }

  findNearby(positionLy, radiusLy = 10) {
    return this.getNearby(positionLy, radiusLy).map((entry) => entry.system);
  }

  calculateInterstellarDistance(left, right) {
    const leftPosition =
      typeof left === 'string' ? this.findByIdentifier(left)?.positionLy : left;
    const rightPosition =
      typeof right === 'string'
        ? this.findByIdentifier(right)?.positionLy
        : right;
    if (!Array.isArray(leftPosition) || !Array.isArray(rightPosition))
      throw new TypeError(
        'Distance endpoints must be positions or system identifiers.',
      );
    return calculateDistance(leftPosition, rightPosition);
  }

  findWithinJumpRange(positionLy, jumpRangeLy) {
    return this.getNearby(positionLy, jumpRangeLy).map((entry) => entry.system);
  }

  getStellarProperties(identifier) {
    return this.findByIdentifier(identifier)?.stars ?? null;
  }

  getSystemCoordinates(identifier) {
    return this.findByIdentifier(identifier)?.coordinates ?? null;
  }

  calculateDirection(from, to) {
    const fromPosition =
      typeof from === 'string' ? this.findByIdentifier(from)?.positionLy : from;
    const toPosition =
      typeof to === 'string' ? this.findByIdentifier(to)?.positionLy : to;
    if (!Array.isArray(fromPosition) || !Array.isArray(toPosition))
      throw new TypeError(
        'Direction endpoints must be positions or system identifiers.',
      );
    const vector = [
      toPosition[0] - fromPosition[0],
      toPosition[1] - fromPosition[1],
      toPosition[2] - fromPosition[2],
    ];
    const length = Math.sqrt(
      vector.reduce((sum, value) => sum + value * value, 0),
    );
    return length === 0 ? [0, 0, 0] : vector.map((value) => value / length);
  }
}

export function calculateDistance(left, right) {
  if (
    !Array.isArray(left) ||
    !Array.isArray(right) ||
    left.length !== 3 ||
    right.length !== 3
  )
    throw new TypeError('Distances require two three-dimensional positions.');
  return Math.sqrt(
    left.reduce((sum, value, axis) => sum + (value - right[axis]) ** 2, 0),
  );
}
