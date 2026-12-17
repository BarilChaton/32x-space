import { SeededRandom } from '../../engine/procedural/index.js';

const EVOLUTION_STATES = Object.freeze({
  mainSequence: 'Main-sequence',
  subgiant: 'Subgiant',
  giant: 'Giant',
  supergiant: 'Supergiant',
  whiteDwarf: 'White dwarf',
  neutronStar: 'Neutron star',
  blackHole: 'Black hole',
});

const SPECTRAL_COLORS = Object.freeze({
  O: '#9bb0ff',
  B: '#aabfff',
  A: '#cad7ff',
  F: '#f8f7ff',
  G: '#fff4c2',
  K: '#ffd2a1',
  M: '#ff9b85',
});

export class StellarGenerator {
  constructor(config = {}) {
    this.config = config;
  }

  generate(options = {}) {
    const seed = options.seed;
    if (seed === undefined) throw new TypeError('Stellar seed is required.');
    const random = options.random ?? new SeededRandom(seed);
    const probabilities = this.config?.stellarRemnantProbabilities ?? {
      whiteDwarf: 0.006,
      neutronStar: 0.001,
      blackHole: 0.0003,
    };
    const remnantRoll = random.float();
    let state;
    if (remnantRoll < probabilities.blackHole)
      state = EVOLUTION_STATES.blackHole;
    else if (remnantRoll < probabilities.blackHole + probabilities.neutronStar)
      state = EVOLUTION_STATES.neutronStar;
    else if (
      remnantRoll <
      probabilities.blackHole +
        probabilities.neutronStar +
        probabilities.whiteDwarf
    )
      state = EVOLUTION_STATES.whiteDwarf;
    else state = null;

    if (state) return this.generateRemnant(random, state, options);
    return this.generateMainSequence(random, options);
  }

  generateRemnant(random, state, options) {
    const ageBounds = this.config?.stellarAgeDistribution ?? {
      minByr: 0.01,
      maxByr: 13.8,
    };
    const age = random.float(ageBounds.minByr, ageBounds.maxByr);
    if (state === EVOLUTION_STATES.blackHole) {
      const mass = random.float(3, 30);
      return this.remnant(options.index, random, state, {
        mass,
        radius: 2.95 * mass,
        temperature: null,
        luminosity: random.float(0.0001, 0.01),
        color: '#6b4cff',
        age,
      });
    }
    if (state === EVOLUTION_STATES.neutronStar) {
      const mass = random.float(1.1, 2.2);
      return this.remnant(options.index, random, state, {
        mass,
        radius: random.float(0.000016, 0.00002),
        temperature: random.float(500000, 1000000),
        luminosity: random.float(0.00001, 0.001),
        color: '#d6e8ff',
        age,
      });
    }
    const mass = random.float(0.5, 1.4);
    return this.remnant(options.index, random, state, {
      mass,
      radius: random.float(0.008, 0.014),
      temperature: random.float(5000, 25000),
      luminosity: random.float(0.0001, 0.02),
      color: '#edf2ff',
      age,
    });
  }

  remnant(index, random, state, values) {
    return {
      id: optionsId(index),
      seed: random.nextUint32(),
      name: this.starName(index),
      spectralClassification: null,
      evolutionaryState: state,
      massSolar: values.mass,
      radiusSolar: values.radius,
      surfaceTemperatureK: values.temperature,
      luminositySolar: values.luminosity,
      ageByr: values.age,
      color: values.color,
      metallicity: random.float(-1.5, 0.4),
      rotationPeriodDays:
        state === EVOLUTION_STATES.blackHole ? null : random.float(0.1, 30),
    };
  }

  generateMainSequence(random, options) {
    const classificationWeights = this.config
      ?.stellarClassificationProbabilities ?? {
      O: 0.0003,
      B: 0.0013,
      A: 0.006,
      F: 0.03,
      G: 0.076,
      K: 0.121,
      M: 0.7654,
    };
    const spectral = random.weighted(
      Object.entries(classificationWeights).map(([value, weight]) => ({
        value,
        weight,
      })),
    );
    const ranges = {
      O: [16, 100, 30000, 50000, 2500],
      B: [2.1, 16, 10000, 30000, 220],
      A: [1.4, 2.1, 7500, 10000, 24],
      F: [1.04, 1.4, 6000, 7500, 6],
      G: [0.8, 1.04, 5200, 6000, 1.5],
      K: [0.45, 0.8, 3700, 5200, 0.4],
      M: [0.08, 0.45, 2400, 3700, 0.06],
    };
    const [minMass, maxMass, minTemp, maxTemp, maxLum] = ranges[spectral];
    const mass = random.float(minMass, maxMass);
    const temperature = random.float(minTemp, maxTemp);
    const ageBounds = this.config?.stellarAgeDistribution ?? {
      minByr: 0.01,
      maxByr: 13.8,
    };
    let state = EVOLUTION_STATES.mainSequence;
    const age = random.float(ageBounds.minByr, ageBounds.maxByr);
    const evolved = random.float() < Math.min(0.12, age / ageBounds.maxByr);
    if (evolved)
      state = random.boolean(0.08)
        ? EVOLUTION_STATES.supergiant
        : random.boolean(0.35)
          ? EVOLUTION_STATES.giant
          : EVOLUTION_STATES.subgiant;
    const radius =
      state === EVOLUTION_STATES.mainSequence
        ? Math.pow(mass, 0.8)
        : state === EVOLUTION_STATES.supergiant
          ? random.float(30, 1500)
          : state === EVOLUTION_STATES.giant
            ? random.float(4, 30)
            : random.float(1.5, 4);
    const luminosity =
      state === EVOLUTION_STATES.mainSequence
        ? Math.pow(mass, 3.5)
        : maxLum * Math.pow(radius, 2) * Math.pow(temperature / 5778, 4);
    return {
      id: optionsId(options.index),
      seed: random.nextUint32(),
      name: this.starName(options.index),
      spectralClassification: spectral,
      evolutionaryState: state,
      massSolar: mass,
      radiusSolar: radius,
      surfaceTemperatureK: temperature,
      luminositySolar: Math.max(0.0001, luminosity),
      ageByr: age,
      color: SPECTRAL_COLORS[spectral],
      metallicity: random.float(-1.5, 0.4),
      rotationPeriodDays: random.float(0.5, 90),
    };
  }

  starName(index) {
    return index === undefined
      ? 'Star'
      : `Star ${String.fromCharCode(65 + (index % 26))}`;
  }
}

export { EVOLUTION_STATES, SPECTRAL_COLORS };

function optionsId(index) {
  return index === undefined ? 'star' : `star-${index}`;
}
