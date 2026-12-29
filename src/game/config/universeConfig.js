export const UNIVERSE_GENERATOR_VERSION = '1';
export const DEFAULT_STATION_GENERATION = Object.freeze({
  minimumCount: 1,
  maximumCount: 3,
});

export class UniverseConfig {
  constructor(overrides = {}) {
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides))
      throw new TypeError('Universe configuration must be a plain object.');
    if (
      overrides.solarSystem !== undefined &&
      (!overrides.solarSystem ||
        typeof overrides.solarSystem !== 'object' ||
        Array.isArray(overrides.solarSystem))
    ) {
      throw new TypeError('Solar-system configuration must be a plain object.');
    }
    if (
      overrides.stationGeneration !== undefined &&
      (!overrides.stationGeneration ||
        typeof overrides.stationGeneration !== 'object' ||
        Array.isArray(overrides.stationGeneration))
    ) {
      throw new TypeError('Station configuration must be a plain object.');
    }
    const defaults = {
      starSystemCount: 2500,
      sectorDiameterLy: 300,
      minimumSystemSeparationLy: 2,
      baselineJumpRangeLy: 12,
      clusterDensity: 0.35,
      clusterSize: 14,
      spatialDistribution: 'clustered',
      binarySystemProbability: 0.28,
      trinarySystemProbability: 0.06,
      stellarClassificationProbabilities: {
        O: 0.0003,
        B: 0.0013,
        A: 0.006,
        F: 0.03,
        G: 0.076,
        K: 0.121,
        M: 0.7654,
      },
      stellarRemnantProbabilities: {
        whiteDwarf: 0.006,
        neutronStar: 0.001,
        blackHole: 0.0003,
      },
      stellarAgeDistribution: { minByr: 0.01, maxByr: 13.8 },
      solarSystem: {
        minimumPlanetCount: 0,
        maximumPlanetCount: 12,
        planetCountWeights: [
          0.03, 0.08, 0.12, 0.14, 0.15, 0.14, 0.12, 0.09, 0.06, 0.035, 0.02,
          0.01, 0.005,
        ],
        planetCategoryWeights: {
          rocky: 0.62,
          gasGiant: 0.16,
          iceGiant: 0.16,
          dwarfPlanet: 0.06,
        },
      },
      naming: {
        prefixes: [
          'Ar',
          'Bel',
          'Cael',
          'Dra',
          'Hel',
          'Ily',
          'Ke',
          'Luma',
          'Nox',
          'Ori',
          'Prax',
          'Sera',
          'Tav',
          'Vela',
          'Zyn',
        ],
        syllables: [
          'a',
          'en',
          'is',
          'or',
          'um',
          'ara',
          'eth',
          'ion',
          'ova',
          'yra',
        ],
        suffixes: ['', ' Prime', ' Major', ' Minor', ' IX', ' V'],
      },
    };
    Object.assign(this, defaults, overrides);
    this.stellarClassificationProbabilities = {
      ...defaults.stellarClassificationProbabilities,
      ...overrides.stellarClassificationProbabilities,
    };
    this.stellarRemnantProbabilities = {
      ...defaults.stellarRemnantProbabilities,
      ...overrides.stellarRemnantProbabilities,
    };
    this.stellarAgeDistribution = {
      ...defaults.stellarAgeDistribution,
      ...overrides.stellarAgeDistribution,
    };
    this.solarSystem = {
      ...defaults.solarSystem,
      ...overrides.solarSystem,
      planetCountWeights: [
        ...(overrides.solarSystem?.planetCountWeights ??
          defaults.solarSystem.planetCountWeights),
      ],
      planetCategoryWeights: {
        ...defaults.solarSystem.planetCategoryWeights,
        ...overrides.solarSystem?.planetCategoryWeights,
      },
    };
    this.stationGeneration = {
      ...DEFAULT_STATION_GENERATION,
      ...overrides.stationGeneration,
    };
    this.naming = {
      prefixes: [...(overrides.naming?.prefixes ?? defaults.naming.prefixes)],
      syllables: [
        ...(overrides.naming?.syllables ?? defaults.naming.syllables),
      ],
      suffixes: [...(overrides.naming?.suffixes ?? defaults.naming.suffixes)],
    };
    this.validate();

    // Size the sector automatically from the number of systems.
    const systemSpacingLy = this.baselineJumpRangeLy / 1.45;

    if (systemSpacingLy * 0.68 <= this.minimumSystemSeparationLy) {
      throw new RangeError(
        'Minimum system separation is too large for the configured jump range.',
      );
    }

    const approximateRadiusInCells = Math.cbrt(
      (3 * this.starSystemCount) / (4 * Math.PI),
    );

    // Extra space ensures the outermost systems fit inside the map boundary.
    this.sectorDiameterLy =
      2 * systemSpacingLy * (approximateRadiusInCells + 3);
  }

  validate() {
    for (const [key, value] of Object.entries({
      starSystemCount: this.starSystemCount,
      sectorDiameterLy: this.sectorDiameterLy,
      minimumSystemSeparationLy: this.minimumSystemSeparationLy,
      baselineJumpRangeLy: this.baselineJumpRangeLy,
      clusterDensity: this.clusterDensity,
      clusterSize: this.clusterSize,
    })) {
      if (!Number.isFinite(value) || value <= 0)
        throw new RangeError(`${key} must be a finite positive number.`);
    }
    if (!Number.isInteger(this.starSystemCount))
      throw new RangeError('starSystemCount must be an integer.');
    const { minimumCount, maximumCount } = this.stationGeneration;
    if (
      !Number.isInteger(minimumCount) ||
      !Number.isInteger(maximumCount) ||
      minimumCount < 1 ||
      maximumCount > 32 ||
      minimumCount > maximumCount
    ) {
      throw new RangeError('Station counts must be between 1 and 32.');
    }
    if (this.clusterDensity < 0 || this.clusterDensity > 1)
      throw new RangeError('clusterDensity must be between zero and one.');
    if (!['uniform', 'clustered', 'sparse'].includes(this.spatialDistribution))
      throw new RangeError('Unknown spatial distribution.');
    const { minimumPlanetCount, maximumPlanetCount, planetCountWeights } =
      this.solarSystem;
    if (
      !Number.isInteger(minimumPlanetCount) ||
      !Number.isInteger(maximumPlanetCount) ||
      minimumPlanetCount < 0 ||
      maximumPlanetCount > 12 ||
      minimumPlanetCount > maximumPlanetCount ||
      !Array.isArray(planetCountWeights) ||
      planetCountWeights.length !== 13 ||
      planetCountWeights.some(
        (weight) => !Number.isFinite(weight) || weight < 0,
      ) ||
      !planetCountWeights
        .slice(minimumPlanetCount, maximumPlanetCount + 1)
        .some((weight) => weight > 0)
    ) {
      throw new RangeError(
        'Solar-system planet-count configuration is invalid.',
      );
    }
    const categoryWeights = Object.values(
      this.solarSystem.planetCategoryWeights,
    );
    if (
      categoryWeights.length !== 4 ||
      categoryWeights.some(
        (weight) => !Number.isFinite(weight) || weight < 0,
      ) ||
      categoryWeights.reduce((sum, weight) => sum + weight, 0) <= 0
    ) {
      throw new RangeError('Planet category weights must have a positive sum.');
    }
  }

  toJSON() {
    return {
      starSystemCount: this.starSystemCount,
      sectorDiameterLy: this.sectorDiameterLy,
      minimumSystemSeparationLy: this.minimumSystemSeparationLy,
      baselineJumpRangeLy: this.baselineJumpRangeLy,
      clusterDensity: this.clusterDensity,
      clusterSize: this.clusterSize,
      spatialDistribution: this.spatialDistribution,
      binarySystemProbability: this.binarySystemProbability,
      trinarySystemProbability: this.trinarySystemProbability,
      stellarClassificationProbabilities: {
        ...this.stellarClassificationProbabilities,
      },
      stellarRemnantProbabilities: { ...this.stellarRemnantProbabilities },
      stellarAgeDistribution: { ...this.stellarAgeDistribution },
      solarSystem: {
        ...this.solarSystem,
        planetCountWeights: [...this.solarSystem.planetCountWeights],
        planetCategoryWeights: { ...this.solarSystem.planetCategoryWeights },
      },
      stationGeneration: { ...this.stationGeneration },
      naming: {
        prefixes: [...(this.naming.prefixes ?? [])],
        syllables: [...(this.naming.syllables ?? [])],
        suffixes: [...(this.naming.suffixes ?? [])],
      },
    };
  }
}
