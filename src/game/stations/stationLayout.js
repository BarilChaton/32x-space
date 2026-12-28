import {
  SeededRandom,
} from '../../engine/procedural/index.js';

/**
 * Creates a deterministic station-local blueprint.
 *
 * Positions and dimensions are in metres.
 */
export function generateStationLayout({
  seed,
  stationId,
  primaryPadY,
}) {
  if (
    typeof stationId !== 'string' ||
    !stationId ||
    !Number.isFinite(primaryPadY)
  ) {
    throw new TypeError(
      'Station layout requires an ID and a finite pad height.',
    );
  }

  const random = new SeededRandom(
    `${seed}:${stationId}:layout-v1`,
  );

  const districts = [];

  const ports = [
    {
      id: `${stationId}/port/primary`,
      type: 'small',
      operational: true,

      position: [0, primaryPadY, 0],

      // Maximum ship width, height and length.
      maxSize: [56, 35, 56],
    },
  ];

  const directions = [
    {
      axis: 'x',
      sign: -1,
      type: 'small',
    },
    {
      axis: 'x',
      sign: 1,
      type: 'small',
    },
    {
      axis: 'z',
      sign: -1,
      type: 'corvette',
    },
    {
      axis: 'z',
      sign: 1,
      type: 'corvette',
    },
  ];

  for (
    let index = 0;
    index < directions.length;
    index += 1
  ) {
    const {
      axis,
      sign,
      type,
    } = directions[index];

    const distance = Math.round(
      random.float(420, 601),
    );

    const along = Math.round(
      random.float(130, 201),
    );

    const across = Math.round(
      random.float(130, 201),
    );

    const height = Math.round(
      random.float(65, 111),
    );

    const size =
      axis === 'x'
        ? [along, height, across]
        : [across, height, along];

    const position =
      axis === 'x'
        ? [sign * distance, 0, 0]
        : [0, 0, sign * distance];

    const bridgeSize =
      axis === 'x'
        ? [distance, 24, 24]
        : [24, 24, distance];

    const bridgePosition =
      axis === 'x'
        ? [sign * distance / 2, -15, 0]
        : [0, -15, sign * distance / 2];

    districts.push({
      id: `${stationId}/district/${index}`,

      position,
      size,

      bridgePosition,
      bridgeSize,
    });

    ports.push({
      id: `${stationId}/port/${index}`,

      type,

      // These ports are represented in the blueprint but
      // do not have working docking paths yet.
      operational: false,

      position: [
        position[0],
        height / 2 + 5,
        position[2],
      ],

      maxSize:
        type === 'small'
          ? [56, 35, 56]
          : [120, 80, 160],
    });
  }

  return {
    version: 1,
    stationId,
    districts,
    ports,
  };
}

/**
 * In-memory port occupancy.
 *
 * Ship IDs must be nonempty strings. A port can only be held
 * by one ship, and a ship can only hold one port at a time.
 */
export class StationPortReservations {
  constructor(ports) {
    this.ports = new Map(
      ports.map((port) => [port.id, port]),
    );

    this.owners = new Map();
  }

  reserve(portId, shipId, shipSize) {
    const port = this.ports.get(portId);

    if (
      !port ||
      !port.operational ||
      typeof shipId !== 'string' ||
      !shipId ||
      !Array.isArray(shipSize) ||
      shipSize.length !== 3 ||
      shipSize.some(
        (value, index) =>
          !Number.isFinite(value) ||
          value <= 0 ||
          value > port.maxSize[index],
      )
    ) {
      return false;
    }

    const owner = this.owners.get(portId);

    if (
      owner !== undefined &&
      owner !== shipId
    ) {
      return false;
    }

    for (const [otherPort, otherOwner] of this.owners) {
      if (
        otherPort !== portId &&
        otherOwner === shipId
      ) {
        return false;
      }
    }

    this.owners.set(portId, shipId);

    return true;
  }

  release(portId, shipId) {
    if (
      typeof shipId !== 'string' ||
      !shipId ||
      !this.owners.has(portId) ||
      this.owners.get(portId) !== shipId
    ) {
      return false;
    }

    this.owners.delete(portId);

    return true;
  }

  owner(portId) {
    return this.owners.get(portId) ?? null;
  }
}