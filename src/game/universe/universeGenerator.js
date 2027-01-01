import {
  UniverseConfig,
  UNIVERSE_GENERATOR_VERSION,
} from '../config/universeConfig.js';
import { SectorGenerator } from './sectorGenerator.js';
import { UniverseQuery } from './universeQuery.js';
import { deriveSeed } from '../../engine/procedural/index.js';
import { createUniverseManifest } from '../../engine/persistence/saveManager.js';
import {
  PlanetarySystemGenerator,
  SOLAR_SYSTEM_GENERATOR_VERSION,
  validateSolarSystemVersion,
} from './planetarySystemGenerator.js';
import {
  PLANETARY_TERRAIN_GENERATOR_VERSION,
  validatePlanetaryTerrainVersion,
} from '../planets/planetaryTerrain.js';
import {
  SURFACE_PLACEMENT_VERSION,
  validateSurfacePlacementVersion,
} from '../planets/planetarySurfacePlacement.js';
import { STATION_GENERATOR_VERSION } from '../stations/stationGenerator.js';
import {
  CURRENT_ASSET_CATALOGUE_VERSION,
  loadAssetCatalogue,
} from '../assets/assetCatalogue.js';

export class UniverseGenerator {
  constructor(config = {}) {
    this.config =
      config instanceof UniverseConfig ? config : new UniverseConfig(config);
  }

  generate(
    seed,
    overrides,
    {
      planetaryTerrainVersion = PLANETARY_TERRAIN_GENERATOR_VERSION,
      surfacePlacementVersion = SURFACE_PLACEMENT_VERSION,
      stationGeneratorVersion = STATION_GENERATOR_VERSION,
      assetCatalogueVersion = CURRENT_ASSET_CATALOGUE_VERSION,
      solarSystemVersion = SOLAR_SYSTEM_GENERATOR_VERSION,
    } = {},
  ) {
    if (seed === undefined) throw new TypeError('Universe seed is required.');
    validateSolarSystemVersion(solarSystemVersion);
    validatePlanetaryTerrainVersion(planetaryTerrainVersion);
    validateSurfacePlacementVersion(surfacePlacementVersion);
    const assetCatalogue = loadAssetCatalogue(assetCatalogueVersion);
    if (stationGeneratorVersion !== STATION_GENERATOR_VERSION) {
      throw new RangeError('Unsupported station generator version.');
    }
    const config =
      overrides instanceof UniverseConfig
        ? overrides
        : overrides && typeof overrides === 'object'
          ? new UniverseConfig({ ...this.config.toJSON(), ...overrides })
          : this.config;
    const sector = new SectorGenerator(config).generate(seed);
    const universeId = `universe-${deriveSeed(seed, 'universe-id').toString(16).padStart(8, '0')}`;
    const manifest = createUniverseManifest({
      universeId,
      masterSeed: seed,
      generatorVersions: {
        universe: UNIVERSE_GENERATOR_VERSION,
        sector: UNIVERSE_GENERATOR_VERSION,
        stars: UNIVERSE_GENERATOR_VERSION,
        solarSystems: solarSystemVersion,
        planetaryTerrain: planetaryTerrainVersion,
        ...(surfacePlacementVersion === '1'
          ? {}
          : { surfacePlacement: surfacePlacementVersion }),
        stations: stationGeneratorVersion,
        ...(assetCatalogueVersion === '0'
          ? {}
          : { assetCatalogue: assetCatalogueVersion }),
      },
      configuration: config.toJSON(),
    });
    const universe = {
      universeId,
      seed,
      masterSeed: seed,
      generatorVersion: UNIVERSE_GENERATOR_VERSION,
      generatorVersions: manifest.generatorVersions,
      assetCatalogue,
      config,
      configuration: config.toJSON(),
      manifest,
      sector: { diameterLy: config.sectorDiameterLy, systems: sector.systems },
      systems: sector.systems,
      connectivity: new SectorGenerator(config).getConnectivity(
        sector.systems,
        config.baselineJumpRangeLy,
      ),
      query: null,
    };
    universe.query = new UniverseQuery(universe);
    return universe;
  }

  generateUniverse(seed, overrides) {
    return this.generate(seed, overrides);
  }

  /** Generates one system's local celestial descriptors on demand by stable ID. */
  generateSolarSystem(universe, systemIdentifier) {
    const system =
      typeof systemIdentifier === 'string'
        ? universe?.query?.findByIdentifier(systemIdentifier)
        : systemIdentifier;
    if (!system)
      throw new RangeError('Unknown star system for solar-system generation.');
    return new PlanetarySystemGenerator(universe.config).generate(system, {
      version: universe.generatorVersions?.solarSystems,
    });
  }

  serialize(universe) {
    return {
      universeId: universe.universeId,
      seed: universe.seed,
      generatorVersion: universe.generatorVersion,
      generatorVersions: { ...universe.generatorVersions },
      configuration: universe.configuration,
      manifest: universe.manifest,
      systems: structuredClone(universe.systems),
      connectivity: structuredClone(universe.connectivity),
    };
  }
}
