import { SeededRandom } from '../../engine/procedural/index.js';

/** Returns the fixed, reachable service console in station-local metres. */
export function stationConsolePosition(interior) {
  const { room, floorY } = interior;
  return [room.position[0] + room.size[0] / 2 - 2, floorY + 1.12, room.position[2]];
}

/**
 * Produces visual-only details in station-local metres. Furniture stays at
 * the room perimeter so existing saved walking poses and routes remain valid.
 */
export function generateStationInteriorDetails({
  seed,
  stationId,
  role,
  interior,
  bays,
}) {
  const random = new SeededRandom(
    `${seed}:${stationId}:${role}:interior-details-v1`,
  );
  const details = [];
  const add = (kind, size, position, material) =>
    details.push({ kind, size, position, material });
  const y = interior.floorY;

  for (const bay of bays) {
    const [x, , z] = bay.position;
    for (const side of [-1, 1]) {
      // The walls rise above the low corridor entrances.
      for (const along of [-36, -18, 0, 18, 36]) {
        add('rib', [0.6, 62, 1.2], [x + side * 49.6, y + 40, z + along], 'rib');
        add('rib', [1.2, 62, 0.6], [x + along, y + 40, z + side * 49.6], 'rib');
        add(
          'panel',
          [0.15, 9, 12],
          [x + side * 49.9, y + 18, z + along],
          'panel',
        );
        add(
          'panel',
          [12, 9, 0.15],
          [x + along, y + 18, z + side * 49.9],
          'panel',
        );
      }
      add('light', [0.2, 0.6, 94], [x + side * 49.6, y + 12, z], 'cyan');
      add('light', [94, 0.6, 0.2], [x, y + 12, z + side * 49.6], 'cyan');
      add('safety', [0.7, 0.08, 62], [x + side * 31, y + 0.05, z], 'amber');
      add('safety', [62, 0.08, 0.7], [x, y + 0.05, z + side * 31], 'amber');
      add('light', [1, 0.12, 64], [x + side * 32, y + 72.9, z], 'cyan');
      add('light', [64, 0.12, 1], [x, y + 72.9, z + side * 32], 'cyan');
    }
  }

  for (const region of interior.regions) {
    if (region.bayId) continue;
    const width = region.maxX - region.minX;
    const length = region.maxZ - region.minZ;
    if (width !== 12 && length !== 12) continue;
    const x = (region.minX + region.maxX) / 2;
    const z = (region.minZ + region.maxZ) / 2;
    for (const side of [-1, 1]) {
      if (width === 12) {
        add(
          'walkway',
          [0.15, 0.08, length],
          [x + side * 5, y + 0.05, z],
          'cyan',
        );
      } else {
        add(
          'walkway',
          [width, 0.08, 0.15],
          [x, y + 0.05, z + side * 5],
          'cyan',
        );
      }
    }
  }

  addCorridorDetails(details, interior, seed, stationId);

  const room = interior.room;
  const [consoleX, , consoleZ] = stationConsolePosition(interior);
  add('service-marker', [0.14, 0.6, 2.2], [consoleX + 1.85, y + 4.5, consoleZ], 'cyan');
  add('service-marker', [0.14, 0.12, 2.2], [consoleX + 1.84, y + 3.95, consoleZ], 'amber');
  for (const side of [-1, 1]) {
    add(
      'light',
      [0.25, 0.1, 18],
      [side * 9, y + 7.94, room.position[2]],
      'cyan',
    );
    add(
      'light',
      [18, 0.1, 0.25],
      [0, y + 7.94, room.position[2] + side * 9],
      'cyan',
    );
    const wallX = room.position[0] + side * (room.size[0] / 2 - 0.12);
    for (const along of [-16, -8, 0, 8, 16]) {
      const z = room.position[2] + along;
      add('room-panel', [0.18, 3.8, 6.8], [wallX, y + 3.4, z], 'panel');
      add('room-support', [0.45, 7.7, 0.55], [wallX - side * 0.12, y + 3.85, z - 3.7], 'rib');
      add('room-light', [0.12, 0.22, 5.2], [wallX - side * 0.15, y + 6.2, z], 'cyan');
    }
    add('room-light', [0.12, 0.15, room.size[2] - 2], [wallX - side * 0.16, y + 0.5, room.position[2]], 'cyan');
    for (const along of [-16, -8, 0, 8, 16]) {
      add('room-safety', [1.6, 0.06, 0.32], [side * (room.size[0] / 2 - 4.5), y + 0.04, room.position[2] + along], 'amber');
    }
    for (const along of [-14, 0, 14]) {
      add('room-light', [3.8, 0.08, 0.6], [side * 6, y + 7.94, room.position[2] + along], 'cyan');
    }
  }
  const slots = [];
  for (const side of [-1, 1]) {
    for (const along of [-10, 0, 10]) {
      slots.push([
        side * (room.size[0] / 2 - 2),
        room.position[2] + along,
        side,
      ]);
    }
  }
  const choices =
    role === 'mining'
      ? ['crate', 'crate', 'bench', 'planter', 'crate']
      : role === 'refinery'
        ? ['console', 'crate', 'bench', 'planter', 'crate']
        : ['bench', 'planter', 'crate', 'bench', 'planter'];
  for (let i = choices.length - 1; i > 0; i--) {
    const j = random.integer(0, i);
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  choices.splice(4, 0, 'console');
  for (const [index, [x, z, side]] of slots.entries()) {
    const kind = choices[index];
    if (kind === 'bench') {
      add(kind, [1.2, 0.45, 3], [x, y + 0.4, z], 'rib');
      add(kind, [0.25, 1, 3], [x + side * 0.5, y + 0.95, z], 'panel');
    } else if (kind === 'planter') {
      add(kind, [1.1, 0.8, 1.1], [x, y + 0.4, z], 'rib');
      for (const offset of [-0.28, 0, 0.28]) {
        add(
          kind,
          [0.18, 0.7 + random.float() * 0.5, 0.18],
          [x + offset, y + 1.25, z + offset],
          'plant',
        );
      }
    } else if (kind === 'crate') {
      add(kind, [1.3, 1.3, 1.3], [x, y + 0.65, z], 'crate');
      add(kind, [1.32, 0.12, 0.12], [x, y + 1.1, z - 0.66], 'amber');
    } else {
      add(kind, [1, 1.1, 1.2], [x, y + 0.55, z], 'panel');
      add(kind, [0.82, 0.08, 0.9], [x, y + 1.12, z], 'cyan');
    }
  }
  return details;
}

function addCorridorDetails(details, interior, seed, stationId) {
  const random = new SeededRandom(`${seed}:${stationId}:corridor-details-v1`);
  const y = interior.floorY;
  const roomRegion = interior.regions.find(
    (region) =>
      region.minX === interior.room.position[0] - interior.room.size[0] / 2 &&
      region.maxX === interior.room.position[0] + interior.room.size[0] / 2 &&
      region.minZ === interior.room.position[2] - interior.room.size[2] / 2 &&
      region.maxZ === interior.room.position[2] + interior.room.size[2] / 2,
  );
  for (const region of interior.regions) {
    if (region.bayId) continue;
    const width = region.maxX - region.minX;
    const length = region.maxZ - region.minZ;
    if ((width === 12) === (length === 12)) continue;
    const alongX = length === 12;
    const start = alongX ? region.minX : region.minZ;
    const end = alongX ? region.maxX : region.maxZ;
    const across = alongX
      ? (region.minZ + region.maxZ) / 2
      : (region.minX + region.maxX) / 2;
    const otherRegions = interior.regions.filter((other) => other !== region);
    const clear = (along, margin) =>
      along - margin > start &&
      along + margin < end &&
      otherRegions.every((other) => {
        const otherStart = alongX ? other.minX : other.minZ;
        const otherEnd = alongX ? other.maxX : other.maxZ;
        const otherAcrossStart = alongX ? other.minZ : other.minX;
        const otherAcrossEnd = alongX ? other.maxZ : other.maxX;
        return (
          along + margin <= otherStart ||
          along - margin >= otherEnd ||
          across + 6 <= otherAcrossStart ||
          across - 6 >= otherAcrossEnd
        );
      });
    const add = (kind, size, offset, height, along, material, angle = 0) => {
      details.push({
        kind: `corridor-${kind}`,
        size: alongX ? [size[2], size[1], size[0]] : size,
        position: alongX
          ? [along, y + height, across + offset]
          : [across + offset, y + height, along],
        material,
        ...(angle ? { rotation: alongX ? [-angle, 0, 0] : [0, 0, angle] } : {}),
      });
    };

    // Frame only transitions into a bay or room, never the corridor crossings.
    const doors = [];
    for (const other of otherRegions) {
      if (!other.bayId && other !== roomRegion) continue;
      const otherStart = alongX ? other.minX : other.minZ;
      const otherEnd = alongX ? other.maxX : other.maxZ;
      const otherAcrossStart = alongX ? other.minZ : other.minX;
      const otherAcrossEnd = alongX ? other.maxZ : other.maxX;
      if (otherAcrossStart > across - 6 || otherAcrossEnd < across + 6) {
        continue;
      }
      for (const along of [otherStart - 0.6, otherEnd + 0.6]) {
        if (!clear(along, 0.3)) continue;
        doors.push(along);
        for (const side of [-1, 1]) {
          add('door-frame', [0.4, 7.5, 0.35], side * 5.8, 3.75, along, 'rib');
          add(
            'door-accent',
            [0.08, 1.1, 0.4],
            side * 5.55,
            2.2,
            along,
            'amber',
          );
        }
        add('door-frame', [11.2, 0.35, 0.35], 0, 7.65, along, 'rib');
      }
    }

    for (let along = Math.ceil(start / 12) * 12; along < end; along += 12) {
      if (
        !clear(along, 8) ||
        doors.some((door) => Math.abs(door - along) < 3)
      ) {
        continue;
      }
      for (const side of [-1, 1]) {
        add('support', [0.4, 5.3, 0.5], side * 5.8, 2.65, along, 'rib');
        add(
          'support',
          [0.4, 3.04, 0.5],
          side * 4.725,
          6.375,
          along,
          'rib',
          (side * Math.PI) / 4,
        );
        add('panel', [0.12, 3.4, 7.5], side * 5.92, 3.25, along + 4, 'panel');
      }
      add('support', [7.3, 0.4, 0.5], 0, 7.65, along, 'rib');
      add('ceiling-light', [3.8, 0.08, 1], 0, 7.94, along + 2, 'cyan');

      if (random.float() < 0.3) {
        const side = random.integer(0, 1) ? 1 : -1;
        const type = random.integer(0, 2);
        if (type === 0) {
          add('bench', [1.1, 0.45, 2], side * 5.35, 0.45, along, 'rib');
          add('bench', [0.2, 0.9, 2], side * 5.8, 1.05, along, 'panel');
        } else if (type === 1) {
          add('crate', [1, 1, 1], side * 5.4, 0.5, along, 'crate');
        } else {
          add('maintenance', [0.16, 1.2, 1], side * 5.88, 2.1, along, 'rib');
          add(
            'maintenance',
            [0.18, 0.08, 0.5],
            side * 5.8,
            2.35,
            along,
            'cyan',
          );
        }
      }
    }
  }
}
