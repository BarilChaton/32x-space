import { SeededRandom } from '../../engine/procedural/index.js';

/**
 * Plan the initial population without creating traders or changing the universe.
 *
 * reservedLegacyCounts counts existing non-population traders at their
 * original home systems.
 */
export function planTraderPopulation(
  universe,
  { reservedLegacyCounts = {} } = {},
) {
  if (
    !Array.isArray(universe?.settledSystemIds) ||
    !Array.isArray(universe?.stations) ||
    !reservedLegacyCounts ||
    typeof reservedLegacyCounts !== 'object' ||
    Array.isArray(reservedLegacyCounts)
  ) {
    throw new TypeError('Invalid trader population plan');
  }

  const systemIds = [...new Set(universe.settledSystemIds)];

  if (systemIds.some((id) => typeof id !== 'string' || !id)) {
    throw new TypeError('Invalid settled system ID');
  }

  systemIds.sort();

  const settled = new Set(systemIds);

  const bySystem = new Map(
    systemIds.map((id) => [id, new Set()]),
  );

  for (const station of universe.stations) {
    if (!settled.has(station?.systemId)) continue;

    if (typeof station.id !== 'string' || !station.id) {
      throw new TypeError('Invalid station ID');
    }

    bySystem.get(station.systemId).add(station.id);
  }

  const allStations = [...bySystem.values()]
    .flatMap((ids) => [...ids])
    .sort();

  const plans = [];

  for (const systemId of systemIds) {
    const localStations = [...bySystem.get(systemId)].sort();

    if (localStations.length === 0) continue;

    const reserved = reservedLegacyCounts[systemId] ?? 0;

    if (
      !Number.isSafeInteger(reserved) ||
      reserved < 0 ||
      reserved > 8
    ) {
      throw new TypeError('Invalid reserved trader count');
    }

    const fallback =
      localStations.length === 1
        ? allStations.find((id) => id !== localStations[0])
        : null;

    // Existing routes require distinct stations. A one-station system
    // can use a station in another settled system as its initial placeholder.
    if (localStations.length === 1 && !fallback) continue;

    const random = new SeededRandom(
      `${universe.seed ?? 'default'}:${systemId}:population-v2`,
    );

    const targetCount = random.integer(3, 8);
    const count = Math.max(0, targetCount - reserved);

    for (let index = 0; index < count; index += 1) {
      const sourceIndex = index % localStations.length;

      const sourceStationId = localStations[sourceIndex];

      const destinationStationId =
        localStations.length > 1
          ? localStations[(sourceIndex + 1) % localStations.length]
          : fallback;

      plans.push({
        // Keep the original population trader's ID for save migration.
        traderId:
          index === 0
            ? `population-trader:${systemId}`
            : `population-trader-v2:${encodeURIComponent(systemId)}:${index + 1}`,

        route: {
          systemId,
          sourceStationId,
          destinationStationId,
        },
      });
    }
  }

  return plans;
}