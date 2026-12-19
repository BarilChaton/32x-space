const GAS_MOLAR_MASS = {
  nitrogen: 0.028,
  carbonDioxide: 0.044,
  argon: 0.04,
  hydrogen: 0.002,
  helium: 0.004,
  methane: 0.016,
  ammonia: 0.017,
  oxygen: 0.032,
};

const PRESETS = {
  'earth-like': {
    pressureAtm: 1,
    temperatureK: 288,
    composition: ['nitrogen', 'oxygen', 'argon'],
    molarMassKgMol: 0.02897,
    color: '#91bdf0',
    rayleigh: [1, 1, 1],
    mie: 0.15,
    aerosolDensity: 0.15,
    absorption: [0.01, 0.015, 0.02],
    anisotropy: 0.76,
    hazeIntensity: 0.7,
  },
  desert: {
    pressureAtm: 0.85,
    temperatureK: 285,
    composition: ['carbonDioxide', 'nitrogen'],
    color: '#e3b17c',
    rayleigh: [0.82, 0.55, 0.28],
    mie: 1.1,
    aerosolDensity: 1.2,
    absorption: [0.12, 0.06, 0.025],
    anisotropy: 0.82,
    hazeIntensity: 1.1,
  },
  volcanic: {
    pressureAtm: 1.3,
    temperatureK: 380,
    composition: ['carbonDioxide', 'methane'],
    color: '#ef7655',
    rayleigh: [0.75, 0.3, 0.16],
    mie: 1.4,
    aerosolDensity: 1.3,
    absorption: [0.18, 0.08, 0.035],
    anisotropy: 0.78,
    hazeIntensity: 1.15,
  },
  frozen: {
    pressureAtm: 0.65,
    temperatureK: 190,
    composition: ['nitrogen', 'methane'],
    color: '#a9d8f4',
    rayleigh: [0.3, 0.63, 1],
    mie: 0.45,
    aerosolDensity: 0.25,
    absorption: [0.035, 0.025, 0.015],
    anisotropy: 0.68,
    hazeIntensity: 0.45,
  },
  toxic: {
    pressureAtm: 1.8,
    temperatureK: 315,
    composition: ['ammonia', 'methane'],
    color: '#b8c76b',
    rayleigh: [0.62, 0.88, 0.35],
    mie: 1.2,
    aerosolDensity: 0.95,
    absorption: [0.1, 0.18, 0.06],
    anisotropy: 0.8,
    hazeIntensity: 0.9,
  },
  alien: {
    pressureAtm: 1.1,
    temperatureK: 245,
    composition: ['hydrogen', 'helium'],
    color: '#b387dd',
    rayleigh: [0.68, 0.4, 1],
    mie: 0.72,
    aerosolDensity: 0.5,
    absorption: [0.11, 0.045, 0.16],
    anisotropy: 0.73,
    hazeIntensity: 0.65,
  },
};

const GAS_CONSTANT = 8.314462618;
const COMPOSITION_COLORS = {
  nitrogen: '#78a9e3',
  carbonDioxide: '#d59a70',
  argon: '#90c9c4',
  waterVapour: '#90c9c4',
  hydrogen: '#b793ce',
  helium: '#b793ce',
  methane: '#90c9c4',
  ammonia: '#b5c377',
  carbonMonoxide: '#b793ce',
};

/** Returns a render-only tint that retains profile variety while using composition. */
export function createCompositionCalibratedAtmosphereProfile(profile) {
  if (!profile?.present) return profile;
  const composition = profile.physical?.composition;
  if (!Array.isArray(composition) || composition.length === 0) {
    throw new TypeError('An atmospheric composition is required.');
  }
  const color = [0, 0, 0];
  for (const gas of composition) {
    const hex = COMPOSITION_COLORS[gas];
    if (!hex) throw new RangeError(`Unsupported atmospheric gas: ${gas}`);
    for (let channel = 0; channel < 3; channel += 1) {
      color[channel] += Number.parseInt(
        hex.slice(channel * 2 + 1, channel * 2 + 3),
        16,
      );
    }
  }
  const generated = profile.visual.color;
  const mix = color.map((value, channel) => {
    const base = Number.parseInt(
      generated.slice(channel * 2 + 1, channel * 2 + 3),
      16,
    );
    return Math.round((value / composition.length) * 0.65 + base * 0.35);
  });
  return {
    ...profile,
    visual: {
      ...profile.visual,
      color: `#${mix.map((value) => value.toString(16).padStart(2, '0')).join('')}`,
    },
  };
}

/** Builds a render-only atmosphere; generated body data is never modified. */
export function createPlanetaryAtmospherePreset(body, preset) {
  if (
    !body ||
    typeof body.id !== 'string' ||
    !Number.isFinite(body.radiusKm) ||
    body.radiusKm <= 0 ||
    !Number.isFinite(body.surfaceGravityMS2) ||
    body.surfaceGravityMS2 <= 0
  ) {
    throw new TypeError('A valid planetary body is required for a preset.');
  }
  if (preset === 'airless') {
    return {
      bodyId: body.id,
      seed: body.atmosphere?.seed ?? null,
      radiusMetres: body.radiusKm * 1000,
      present: false,
      physical: null,
      visual: null,
      clouds: null,
    };
  }
  const visual = PRESETS[preset];
  if (!visual) throw new RangeError(`Unknown atmosphere preset: ${preset}`);

  const radiusMetres = body.radiusKm * 1000;
  const compositionMolarMass =
    visual.composition.reduce((sum, gas) => {
      const value = GAS_MOLAR_MASS[gas];
      if (!value) throw new RangeError(`Unsupported preset gas: ${gas}`);
      return sum + value;
    }, 0) / visual.composition.length;
  const molarMass = visual.molarMassKgMol ?? compositionMolarMass;
  const scaleHeightMetres =
    (GAS_CONSTANT * visual.temperatureK) / (molarMass * body.surfaceGravityMS2);

  return {
    bodyId: body.id,
    seed: body.atmosphere?.seed ?? null,
    radiusMetres,
    present: true,
    physical: {
      composition: [...visual.composition],
      surfacePressureAtm: visual.pressureAtm,
      surfaceDensityKgM3:
        (visual.pressureAtm * 101_325 * molarMass) /
        (GAS_CONSTANT * visual.temperatureK),
      temperatureK: visual.temperatureK,
      scaleHeightMetres,
      thicknessMetres: Math.min(scaleHeightMetres * 8, radiusMetres * 0.2),
    },
    visual: {
      color: visual.color,
      rayleigh: [...visual.rayleigh],
      mie: visual.mie,
      aerosolDensity: visual.aerosolDensity,
      absorption: [...visual.absorption],
      anisotropy: visual.anisotropy,
      hazeIntensity: visual.hazeIntensity,
    },
    clouds: null,
  };
}
