import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { supportsSolidTerrain } from '../planets/planetaryTerrain.js';
import { isFloraEligibleBody } from '../planets/planetaryFlora.js';
import { findFloraPatch } from '../planets/planetaryFloraPatch.js';

export const STATION_GENERATOR_VERSION = '1';

/**
 * Starting-system selection rules. Saves regenerate stations around the start,
 * so each save must keep the rule it was created with.
 * '1': first system with a solid body.
 * '2': first system with a flora-eligible solid planet.
 * '3': first system with a solid planet that has a verified, reachable flora
 * patch. Changes to flora, climate or rock placement need a new version.
 * '4': verified flora patch accounting for larger rock appearances.
 * '5': version 4 starting location with up to 157 settled systems.
 */
export const STARTING_SYSTEM_VERSION = '5';

/** Saves written before the rule was recorded use version 1. */
export function savedStartingSystemVersion(gameState) {
  return gameState?.startingSystemVersion ?? '1';
}

export function starterStationId(systemId, bodyId) {
  return `starter-station:${systemId}:${bodyId}`;
}

/**
 * Choose a generated station for a new game's starting location.
 * Returns null if the starting system has no generated stations.
 */
export function selectStartingStation(stations, startingLocation) {
  if (
    !Array.isArray(stations) ||
    typeof startingLocation?.systemId !== 'string' ||
    typeof startingLocation?.bodyId !== 'string'
  ) {
    throw new TypeError('Invalid starting station parameters');
  }

  const candidates = stations
    .filter(
      (station) =>
        station.systemId === startingLocation.systemId &&
        typeof station.id === 'string' &&
        !station.id.startsWith('starter-station:'),
    )
    .sort((a, b) => {
      const aIsStartingBody = a.bodyId === startingLocation.bodyId;
      const bIsStartingBody = b.bodyId === startingLocation.bodyId;

      if (aIsStartingBody !== bIsStartingBody) {
        return aIsStartingBody ? -1 : 1;
      }

      return a.id.localeCompare(b.id);
    });

  return candidates[0] ?? null;
}

/** Selects the existing starting system and settled cluster, then creates records. */
export function initializeSettledStations(
  universe,
  generator,
  { includeStarter = true, startingSystemVersion = '1' } = {},
) {
  if (
    !['1', '2', '3', '4', '5'].includes(startingSystemVersion)
  ) {
    throw new RangeError('Unsupported starting system version.');
  }
  let starter;
  for (const system of universe.systems) {
    const solarSystem = generator.generateSolarSystem(universe, system.id);
    if (
      startingSystemVersion === '2' &&
      !solarSystem.planets.some(isFloraEligibleBody)
    ) {
      continue;
    }
    let floraPatch = null;
    if (
      startingSystemVersion === '3' ||
      startingSystemVersion === '4' ||
      startingSystemVersion === '5'
    ) {
      for (const planet of solarSystem.planets) {
        floraPatch = findFloraPatch(planet, {
          terrainVersion: universe.generatorVersions.planetaryTerrain,
          placementVersion: universe.generatorVersions.surfacePlacement ?? '1',
          giantRocks: ['4', '5'].includes(startingSystemVersion),
        });
        if (floraPatch) break;
      }
      if (!floraPatch) continue;
    }
    // Must match the terrain's initial body: the first solid planet or moon.
    const body = [...solarSystem.planets, ...solarSystem.moons].find(
      supportsSolidTerrain,
    );
    if (body) {
      starter = {
        systemId: system.id,
        bodyId: body.id,
        ...(floraPatch && { floraPatch }),
      };
      break;
    }
  }
  if (!starter) {
    throw new Error(
      {
        1: 'Generated universe has no solid-surface bodies.',
        2: 'Generated universe has no flora-eligible planets.',
        3: 'Generated universe has no planet with a reachable flora patch.',
        4: 'Generated universe has no planet with a reachable flora patch.',
        5: 'Generated universe has no planet with a reachable flora patch.',
      }[startingSystemVersion],
    );
  }

  const startingSystem = universe.query.findByIdentifier(starter.systemId);
  const settledSystemCount =
    startingSystemVersion === '5'
      ? Math.min(157, universe.systems.length)
      : Math.max(1, Math.round(universe.systems.length * 0.055));
  universe.settledSystemIds = universe.systems
    .map((system) => ({
      id: system.id,
      distance: universe.query.calculateInterstellarDistance(
        startingSystem.positionLy,
        system.positionLy,
      ),
    }))
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
    .slice(0, settledSystemCount)
    .map((system) => system.id);
  universe.stations = generateSettledStations(
    universe,
    (system) => generator.generateSolarSystem(universe, system),
    starter,
    { includeStarter },
  );
  return starter;
}

/**
 * Generates plain station records for the already-selected settled systems.
 * The starter is included in the configured per-system count.
 */
export function generateSettledStations(
  universe,
  generateSolarSystem,
  starter,
  { includeStarter = true } = {},
) {
  if (!universe.settledSystemIds.includes(starter.systemId)) {
    throw new RangeError('Starter station system must be settled.');
  }
  const stations = [];
  for (const systemId of universe.settledSystemIds) {
    const system = universe.query.findByIdentifier(systemId);
    if (!system) throw new RangeError(`Unknown settled system: ${systemId}`);
    const solarSystem = generateSolarSystem(system);
    const bodies = [...solarSystem.planets, ...solarSystem.moons];
    if (!bodies.length) bodies.push(solarSystem.stars[0]);
    const random = new SeededRandom(deriveSeed(system.seed, 'stations-v1'));
    const { minimumCount, maximumCount } = universe.config.stationGeneration;
    const count = random.integer(minimumCount, maximumCount);
    if (systemId === starter.systemId && includeStarter) {
      if (!bodies.some((body) => body.id === starter.bodyId)) {
        throw new RangeError('Starter station body is not in its system.');
      }
      stations.push({
        id: starterStationId(systemId, starter.bodyId),
        name: 'STARTER STATION',
        systemId,
        bodyId: starter.bodyId,
        role: 'industrial',
      });
    }
    const existing = systemId === starter.systemId && includeStarter ? 1 : 0;
    for (let index = existing; index < count; index += 1) {
      const stationRandom = new SeededRandom(
        deriveSeed(system.seed, 'station-v1', index),
      );
      const role = stationRandom.pick(['mining', 'refinery', 'industrial']);
      stations.push({
        id: `${systemId}:station-${index}`,
        name: `${system.name} ${role} ${index + 1}`,
        systemId,
        bodyId: stationRandom.pick(bodies).id,
        role,
      });
    }
  }
  return stations;
}
