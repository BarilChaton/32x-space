export const UNIVERSE_GENERATOR_VERSION = '1';

export class UniverseConfig {
  constructor(overrides = {}) {
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides))
      throw new TypeError('Universe configuration must be a plain object.');
    const defaults = {
      starSystemCount: 250,
      sectorDiameterLy: 100,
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
    this.naming = {
      prefixes: [...(overrides.naming?.prefixes ?? defaults.naming.prefixes)],
      syllables: [
        ...(overrides.naming?.syllables ?? defaults.naming.syllables),
      ],
      suffixes: [...(overrides.naming?.suffixes ?? defaults.naming.suffixes)],
    };
    this.validate();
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
    if (this.clusterDensity < 0 || this.clusterDensity > 1)
      throw new RangeError('clusterDensity must be between zero and one.');
    if (!['uniform', 'clustered', 'sparse'].includes(this.spatialDistribution))
      throw new RangeError('Unknown spatial distribution.');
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
      naming: {
        prefixes: [...(this.naming.prefixes ?? [])],
        syllables: [...(this.naming.syllables ?? [])],
        suffixes: [...(this.naming.suffixes ?? [])],
      },
    };
  }
}
