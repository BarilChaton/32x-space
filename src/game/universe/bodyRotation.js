import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { calculateOrbitalPosition } from './orbitalMechanics.js';

const GRAVITATIONAL_CONSTANT = 6.6743e-11;
const SECONDS_PER_BILLION_YEARS = 3.15576e16;
// Assumed spin before any braking, used only for the locking estimate.
const REFERENCE_SPIN_PERIOD_HOURS = 12;

// Typical orders of magnitude, not measurements of any generated body.
// inertia: I / (mass * radius^2); dissipation: tidal quality factor Q;
// rigidityPa: solid bodies derive their Love number k2 from it.
const INTERIORS = Object.freeze({
  rocky: { inertia: 0.33, dissipation: 100, rigidityPa: 3e10 },
  icy: { inertia: 0.35, dissipation: 100, rigidityPa: 4e9 },
  iceGiant: { inertia: 0.25, dissipation: 1e4, loveNumber: 0.3 },
  gasGiant: { inertia: 0.25, dissipation: 1e5, loveNumber: 0.4 },
});

/**
 * Estimated years, in billions, for tides raised by the parent to synchronize
 * a body's spin (after Gladman et al. 1996). Uncertain by an order of magnitude
 * or more: t = w0 a^6 I Q / (3 G M^2 k2 R^5).
 */
export function estimateTidalLockingTimeByr(body, orbit, parentMassKg) {
  const interior = interiorOf(body);
  const radius = body.radiusKm * 1_000;
  const semiMajorAxis = orbit.semiMajorAxisAu * 149_597_870_700;
  let { loveNumber } = interior;
  if (loveNumber === undefined) {
    // Homogeneous elastic sphere; small rigid bodies deform very little.
    const selfGravityPa = body.densityKgM3 * body.surfaceGravityMS2 * radius;
    loveNumber = 1.5 / (1 + (19 * interior.rigidityPa) / (2 * selfGravityPa));
  }
  const spin = (2 * Math.PI) / (REFERENCE_SPIN_PERIOD_HOURS * 3600);
  const seconds =
    (spin *
      semiMajorAxis ** 6 *
      interior.inertia *
      body.massKg *
      interior.dissipation) /
    (3 * GRAVITATIONAL_CONSTANT * parentMassKg ** 2 * loveNumber * radius ** 3);
  return seconds / SECONDS_PER_BILLION_YEARS;
}

/**
 * Deterministic spin for one body, from its own seed stream so that no other
 * generated property changes. A null parent mass disables tidal braking.
 */
export function generateBodyRotation({ body, parentMassKg, ageByr }) {
  const random = new SeededRandom(deriveSeed(body.seed, 'rotation'));
  // Spin left by formation and impacts; a few solid bodies start out slow.
  let primordialHours;
  if (body.classification === 'gasGiant') {
    primordialHours = random.float(9, 14);
  } else if (body.classification === 'iceGiant') {
    primordialHours = random.float(13, 20);
  } else {
    primordialHours = random.boolean(0.1)
      ? random.float(48, 240)
      : random.float(8, 40);
  }
  // Interiors and histories are unknown: scatter the estimate tenfold each way.
  const scatter = 10 ** random.float(-1, 1);
  const braking = parentMassKg
    ? ageByr /
      (estimateTidalLockingTimeByr(body, body.orbit, parentMassKg) * scatter)
    : 0;
  if (braking >= 1) return synchronousRotation(body.orbit);

  // Partial braking moves the spin rate linearly toward the orbital rate.
  const primordialRate = 1 / primordialHours;
  const orbitalRate = 3600 / body.orbit.periodSeconds;
  return {
    rotationPeriodHours:
      1 / (primordialRate + (orbitalRate - primordialRate) * braking),
  };
}

/**
 * Uniform spin at the mean orbital rate about the orbit normal. Eccentric
 * orbits therefore show a natural libration around the parent-facing point.
 */
function synchronousRotation(orbit) {
  const circularDirection = (meanAnomalyAtEpochRad) =>
    calculateOrbitalPosition(
      {
        ...orbit,
        semiMajorAxisAu: 1,
        eccentricity: 0,
        meanAnomalyAtEpochRad,
      },
      0,
    );
  return {
    rotationPeriodHours: orbit.periodSeconds / 3600,
    axialTiltRad: 0,
    synchronousSpin: {
      periapsis: circularDirection(0),
      quarterOrbit: circularDirection(Math.PI / 2),
      phaseRad: orbit.meanAnomalyAtEpochRad,
    },
  };
}

function interiorOf(body) {
  if (INTERIORS[body.classification]) return INTERIORS[body.classification];
  return body.composition === 'icy' || body.classification === 'dwarfPlanet'
    ? INTERIORS.icy
    : INTERIORS.rocky;
}
