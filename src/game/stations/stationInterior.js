import { SeededRandom } from '../../engine/procedural/index.js';
import { COMPACT_STATION_LAYOUT_VERSION } from './stationLayout.js';

/**
 * Builds a station-local, metre-scaled deck connecting all exterior bays.
 * The union boundary leaves junctions open; bays retain open docking shafts.
 * The returned version is 2 for compact layouts and 1 for legacy spacing.
 */
export function generateStationInterior({
  seed,
  stationId,
  bays,
  layoutVersion = COMPACT_STATION_LAYOUT_VERSION,
}) {
  if (
    !bays.length ||
    bays.some((bay) => bay.position[1] !== bays[0].position[1])
  ) {
    throw new TypeError('Station interiors require coplanar docking bays.');
  }
  const random = new SeededRandom(`${seed}:${stationId}:interior-v1`);
  const floorY = bays[0].position[1];
  const compact = layoutVersion >= COMPACT_STATION_LAYOUT_VERSION;
  const room = {
    // The compact room sits between the primary hangar and the side corridors.
    position: [
      0,
      floorY,
      compact ? random.integer(90, 110) : random.integer(140, 180),
    ],
    size: [random.integer(48, 64), 8, random.integer(48, 64)],
  };
  const regions = [];
  const rectangle = (x, z, width, length, bayId = null) => {
    regions.push({
      minX: x - width / 2,
      maxX: x + width / 2,
      minZ: z - length / 2,
      maxZ: z + length / 2,
      bayId,
    });
  };
  for (const bay of bays) {
    const [x, , z] = bay.position;
    rectangle(x, z, 100, 100, bay.id);
    if (x !== 0) rectangle(x / 2, z, Math.abs(x), 12);
  }
  const zs = bays.map((bay) => bay.position[2]);
  rectangle(
    0,
    (Math.min(...zs) + Math.max(...zs)) / 2,
    12,
    Math.max(...zs) - Math.min(...zs),
  );
  rectangle(room.position[0], room.position[2], room.size[0], room.size[2]);

  const xs = [...new Set(regions.flatMap((r) => [r.minX, r.maxX]))].sort(
    (a, b) => a - b,
  );
  const gridZs = [...new Set(regions.flatMap((r) => [r.minZ, r.maxZ]))].sort(
    (a, b) => a - b,
  );
  const cells = xs.slice(1).map((right, x) =>
    gridZs.slice(1).map((back, z) => {
      const centreX = (xs[x] + right) / 2;
      const centreZ = (gridZs[z] + back) / 2;
      return regions.filter(
        (r) =>
          centreX > r.minX &&
          centreX < r.maxX &&
          centreZ > r.minZ &&
          centreZ < r.maxZ,
      );
    }),
  );
  const solidParts = [];
  const add = (size, position, surface, omitBottom = false, omitFaces = []) =>
    solidParts.push({
      size,
      position,
      surface,
      ...(omitBottom ? { omitBottom } : {}),
      ...(omitFaces.length ? { omitFaces } : {}),
    });
  const occupied = (x, z) => Boolean(cells[x]?.[z]?.length);
  const isBay = (x, z) =>
    Boolean(cells[x]?.[z]?.some((region) => region.bayId));
  for (let z = 0; z < gridZs.length - 1; z++) {
    for (let x = 0; x < xs.length - 1; x++) {
      if (!occupied(x, z)) continue;
      const width = xs[x + 1] - xs[x];
      const length = gridZs[z + 1] - gridZs[z];
      const cx = (xs[x] + xs[x + 1]) / 2;
      const cz = (gridZs[z] + gridZs[z + 1]) / 2;
      add([width, 2, length], [cx, floorY - 1, cz], 'floor');
      if (!cells[x][z].some((region) => region.bayId)) {
        const omitFaces = [];
        if (isBay(x + 1, z)) omitFaces.push('positiveX');
        if (isBay(x - 1, z)) omitFaces.push('negativeX');
        if (isBay(x, z + 1)) omitFaces.push('positiveZ');
        if (isBay(x, z - 1)) omitFaces.push('negativeZ');
        add(
          [width, 2, length],
          [cx, floorY + 9, cz],
          'ceiling',
          false,
          omitFaces,
        );
      }
      for (const side of [-1, 1]) {
        if (!occupied(x + side, z)) {
          add(
            [2, 8, length],
            [cx + side * (width / 2 + 1), floorY + 4, cz],
            'wall',
          );
        }
        if (!occupied(x, z + side)) {
          add(
            [width, 8, 2],
            [cx, floorY + 4, cz + side * (length / 2 + 1)],
            'wall',
          );
        }
      }
    }
  }
  // Match the starter hangar's tall enclosure while leaving its docking
  // shaft open and all existing eight-metre corridor entrances unobstructed.
  for (const bay of bays) {
    const [x, , z] = bay.position;
    for (const side of [-1, 1]) {
      add([2, 67, 100], [x + side * 51, floorY + 41.5, z], 'wall', true);
      add([100, 67, 2], [x, floorY + 41.5, z + side * 51], 'wall', true);
      add([18, 4, 100], [x + side * 41, floorY + 75, z], 'ceiling');
      add([64, 4, 18], [x, floorY + 75, z + side * 41], 'ceiling');
    }
  }
  return {
    version: compact ? 2 : 1,
    stationId,
    floorY,
    room,
    regions,
    solidParts,
  };
}

/** Checks a saved capsule centre against deck support and interior headroom. */
export function isStationInteriorPosition(
  interior,
  position,
  halfHeight,
  radius,
) {
  const height = halfHeight + radius;
  return (
    position[1] >= interior.floorY + height - 0.05 &&
    position[1] <= interior.floorY + 8 - height &&
    interior.regions.some(
      (r) =>
        position[0] >= r.minX &&
        position[0] <= r.maxX &&
        position[2] >= r.minZ &&
        position[2] <= r.maxZ,
    )
  );
}
