import {
  SeededRandom,
} from '../../engine/procedural/index.js';

/** First station layout version with shorter generated-station corridors. */
export const COMPACT_STATION_LAYOUT_VERSION = 5;

/**
 * Station-local exterior berths. Positions are pad surfaces in metres;
 * parentId identifies the module to which a future interior can connect.
 * Layout versions below 5 keep the wider spacing used by existing saves.
 */
export function generateExteriorBays({
  seed,
  stationId,
  layoutVersion = COMPACT_STATION_LAYOUT_VERSION,
}) {
  if (typeof stationId !== 'string' || !stationId) {
    throw new TypeError('Station bays require an ID.');
  }
  const random = new SeededRandom(`${seed}:${stationId}:exterior-bays-v1`);
  const [sx, sz] =
    layoutVersion >= COMPACT_STATION_LAYOUT_VERSION ? [180, 180] : [360, 320];
  const sites = [[-sx, -sz], [-sx, sz], [sx, -sz], [sx, sz]];
  for (let i = sites.length - 1; i > 0; i--) {
    const j = Math.floor(random.float() * (i + 1));
    [sites[i], sites[j]] = [sites[j], sites[i]];
  }
  return [[0, 0], ...sites].map(([x, z], index) => ({
    id: `${stationId}/port/${index === 0 ? 'primary' : index - 1}`,
    parentId: `${stationId}/core`,
    operational: true,
    position: [x, 200, z],
    gateHeight: 75,
    maxSize: [56, 35, 56],
  }));
}

/**
 * Creates a deterministic station-local blueprint.
 *
 * Positions and dimensions are in metres.
 */
function generateStationLayoutV1({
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
 * Generate a deterministic station layout.
 *
 * Version 1 preserves the original four-way station.
 * Version 2 creates a connected branching layout.
 */
export function generateStationLayout({
  seed,
  stationId,
  primaryPadY,
  version = 4,
}) {
  if (version === 1) {
    return generateStationLayoutV1({
      seed,
      stationId,
      primaryPadY,
    });
  }

  if (
    version !== 2 &&
    version !== 3 &&
    version !== 4
  ) {
    throw new RangeError(
      'Unsupported station layout version.',
    );
  }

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
    `${seed}:${stationId}:layout-v2`,
  );

  // Districts occupy cells on a grid. The spacing leaves room
  // between them while their bridges connect adjacent cells.
  const spacing = 350;

  const directions = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  const nodes = [
    {
      gx: 0,
      gz: 0,
      id: `${stationId}/core`,
    },
  ];

  const occupied = new Set([
    '0,0',
  ]);

  const districts = [];

  const ports = [
    {
      id: `${stationId}/port/primary`,

      type: 'small',
      operational: true,

      position: [
        0,
        primaryPadY,
        0,
      ],

      maxSize: [
        56,
        35,
        56,
      ],
    },
  ];

  // Use a separate random stream for roles. This means assigning
  // roles does not change the existing version 2 topology.
  const roleRandom = new SeededRandom(
    `${seed}:${stationId}:roles-v1`,
  );

  const roleTypes = [
    'habitation',
    'cargo',
    'industry',
  ];

  // Shuffle the roles so the first district is not always
  // the same type.
  for (let i = roleTypes.length - 1; i > 0; i--) {
    const j = Math.floor(
      roleRandom.float() * (i + 1),
    );

    [roleTypes[i], roleTypes[j]] = [
      roleTypes[j],
      roleTypes[i],
    ];
  }

  // Between four and eight districts.
  const count =
    4 + Math.floor(random.float() * 5);

  for (
    let index = 0;
    index < count;
    index += 1
  ) {
    const candidates = [];

    // A district can branch from the core or from any
    // previously generated district.
    for (const parent of nodes) {
      for (const [dx, dz] of directions) {
        const gx = parent.gx + dx;
        const gz = parent.gz + dz;

        if (
          Math.abs(gx) > 2 ||
          Math.abs(gz) > 2 ||
          occupied.has(`${gx},${gz}`)
        ) {
          continue;
        }

        candidates.push({
          parent,
          gx,
          gz,
          dx,
          dz,
        });
      }
    }

    if (!candidates.length) {
      break;
    }

    const candidateIndex = Math.floor(
      random.float() * candidates.length,
    );

    const {
      parent,
      gx,
      gz,
      dx,
    } = candidates[candidateIndex];

    occupied.add(`${gx},${gz}`);

    const x = gx * spacing;
    const z = gz * spacing;

    const parentX = parent.gx * spacing;
    const parentZ = parent.gz * spacing;

    const width = Math.round(
      random.float(130, 211),
    );

    const height = Math.round(
      random.float(65, 151),
    );

    const length = Math.round(
      random.float(130, 211),
    );

    const id =
      `${stationId}/district/${index}`;

    const type =
      index % 2 === 0
        ? 'small'
        : 'corvette';

    districts.push({
      id,

      // Kept in the blueprint for future interior connectivity.
      parentId: parent.id,

      position: [
        x,
        0,
        z,
      ],

      size: [
        width,
        height,
        length,
      ],

      bridgePosition: [
        (x + parentX) / 2,
        -15,
        (z + parentZ) / 2,
      ],

      bridgeSize:
        dx !== 0
          ? [spacing, 24, 24]
          : [24, 24, spacing],
    });

    if (version >= 3) {
      districts[districts.length - 1].role =
        roleTypes[index % roleTypes.length];
    }

    nodes.push({
      gx,
      gz,
      id,
    });

    ports.push({
      id: `${stationId}/port/${index}`,

      type,

      // These ports still need actual docking approaches.
      operational: false,

      position: [
        x,
        height / 2 + 5,
        z,
      ],

      maxSize:
        type === 'small'
          ? [56, 35, 56]
          : [120, 80, 160],
    });
  }

  return {
    version,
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