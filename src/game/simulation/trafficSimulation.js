import { SeededRandom } from '../../engine/procedural/index.js';

export class TrafficSimulation {
  constructor(universe, { shipCount = 40 } = {}) {
    this.universe = universe;
    this.events = [];
    this.systemIds = [...universe.settledSystemIds];

    if (this.systemIds.length === 0) {
      throw new Error('Traffic requires at least one settled system.');
    }

    this.neighbours = new Map();

    for (const id of this.systemIds) {
      const system = universe.query.findByIdentifier(id);

      const reachable = this.systemIds.filter((otherId) => {
        if (otherId === id) return false;

        const other = universe.query.findByIdentifier(otherId);

        return (
          universe.query.calculateInterstellarDistance(
            system.positionLy,
            other.positionLy,
          ) <= universe.config.baselineJumpRangeLy
        );
      });

      this.neighbours.set(id, reachable);
    }

    this.ships = Array.from({ length: shipCount }, (_, index) => {
      const ship = {
        id: `traffic-ship-${index}`,
        systemId: this.systemIds[index % this.systemIds.length],
        destinationId: null,
        remainingSeconds: 0,
        leg: 0,
        phase: 'in-system',
      };

      this.chooseDestination(ship);
      return ship;
    });
  }

  chooseDestination(ship) {
    const destinations = this.neighbours.get(ship.systemId) ?? [];

    if (destinations.length === 0) {
      ship.destinationId = null;
      ship.remainingSeconds = 0;
      return;
    }

    const random = new SeededRandom(
      `${this.universe.seed}:${ship.id}:${ship.leg}`,
    );

    ship.destinationId = random.pick(destinations);
    ship.remainingSeconds = random.float(30, 90);
  }

  update(delta) {
    if (!Number.isFinite(delta) || delta <= 0) return;

    for (const ship of this.ships) {
      if (!ship.destinationId) continue;

      let remainingDelta = delta;

      while (ship.destinationId && remainingDelta >= ship.remainingSeconds) {
        remainingDelta -= ship.remainingSeconds;

        if (ship.phase === 'in-system') {
          // The ship leaves its current system.
          this.events.push({
            type: 'departure',
            ship: { ...ship, remainingSeconds: 0 },
          });
          ship.phase = 'in-transit';

          const random = new SeededRandom(
            `${this.universe.seed}:${ship.id}:${ship.leg}:transit`,
          );

          ship.remainingSeconds = random.float(20, 45);
        } else {
          // The ship arrives and spends time in its new system.
          ship.systemId = ship.destinationId;
          ship.leg += 1;
          ship.phase = 'in-system';

          this.chooseDestination(ship);
          this.events.push({ type: 'arrival', ship: { ...ship } });
        }
      }

      if (ship.destinationId) {
        ship.remainingSeconds -= remainingDelta;
      }
    }
  }

  serialize() {
    return {
      version: 1,
      ships: this.ships.map((ship) => ({ ...ship })),
    };
  }

  drainEvents() {
    return this.events.splice(0);
  }

  restore(snapshot) {
    if (!snapshot) return;

    const settled = new Set(this.systemIds);

    if (
      snapshot.version !== 1 ||
      !Array.isArray(snapshot.ships) ||
      snapshot.ships.some((ship) => {
        if (
          typeof ship.id !== 'string' ||
          (ship.phase !== undefined &&
            !['in-system', 'in-transit'].includes(ship.phase)) ||
          !settled.has(ship.systemId) ||
          !Number.isInteger(ship.leg) ||
          ship.leg < 0 ||
          !Number.isFinite(ship.remainingSeconds) ||
          ship.remainingSeconds < 0
        ) {
          return true;
        }

        if (ship.destinationId === null) {
          return ship.remainingSeconds !== 0;
        }

        return (
          ship.remainingSeconds <= 0 ||
          !(this.neighbours.get(ship.systemId) ?? []).includes(
            ship.destinationId,
          )
        );
      })
    ) {
      throw new Error('Saved traffic state is invalid.');
    }

    this.ships = snapshot.ships.map((ship) => ({
      ...ship,

      // Existing traffic saves were already travelling.
      phase: ship.phase ?? 'in-transit',
    }));
    this.events.length = 0;
  }
}
