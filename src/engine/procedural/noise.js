import { hashSeed } from './seed.js';

const gradients2 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
];
const gradients3 = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a, b, t) => a + (b - a) * t;

function coordinates(values) {
  if (
    (values.length !== 2 && values.length !== 3) ||
    !values.every(
      (v) => Number.isFinite(v) && v >= -2147483648 && v < 2147483647,
    )
  ) {
    throw new RangeError(
      'Noise coordinates must be finite and in [-2^31, 2^31-1), in two or three dimensions.',
    );
  }
}

function latticeHash(seed, x, y, z) {
  let h =
    seed ^
    Math.imul(x, 0x8da6b343) ^
    Math.imul(y, 0xd8163841) ^
    Math.imul(z, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Create independent seeded value and gradient noise functions, each returning approximately [-1, 1]. */
export function createNoise(seed) {
  const hash = hashSeed(seed);
  function sample(point, gradient) {
    coordinates(point);
    const dimensions = point.length;
    const base = point.map(Math.floor);
    const fraction = point.map((v, i) => v - base[i]);
    const weights = fraction.map(fade);
    const corners = [];
    for (let mask = 0; mask < 1 << dimensions; mask++) {
      const dx = mask & 1;
      const dy = (mask >> 1) & 1;
      const dz = dimensions === 3 ? (mask >> 2) & 1 : 0;
      const h = latticeHash(
        hash,
        base[0] + dx,
        base[1] + dy,
        dimensions === 3 ? base[2] + dz : 0,
      );
      if (!gradient) {
        corners.push((h / 0xffffffff) * 2 - 1);
      } else if (dimensions === 2) {
        const g = gradients2[h % gradients2.length];
        corners.push(
          (g[0] * (fraction[0] - dx) + g[1] * (fraction[1] - dy)) / Math.SQRT2,
        );
      } else {
        const g = gradients3[h % gradients3.length];
        corners.push(
          (g[0] * (fraction[0] - dx) +
            g[1] * (fraction[1] - dy) +
            g[2] * (fraction[2] - dz)) /
            Math.sqrt(6),
        );
      }
    }
    for (let axis = 0; axis < dimensions; axis++) {
      for (let i = 0; i < corners.length / 2; i++) {
        corners[i] = mix(corners[i * 2], corners[i * 2 + 1], weights[axis]);
      }
      corners.length /= 2;
    }
    return corners[0];
  }
  return {
    value2D: (x, y) => sample([x, y], false),
    value3D: (x, y, z) => sample([x, y, z], false),
    gradient2D: (x, y) => sample([x, y], true),
    gradient3D: (x, y, z) => sample([x, y, z], true),
  };
}

function optionsWithDefaults(options) {
  const {
    octaves = 5,
    frequency = 1,
    amplitude = 1,
    persistence = 0.5,
    lacunarity = 2,
  } = options;
  if (
    !Number.isInteger(octaves) ||
    octaves < 1 ||
    octaves > 32 ||
    !Number.isFinite(frequency) ||
    frequency <= 0 ||
    !Number.isFinite(amplitude) ||
    amplitude < 0 ||
    !Number.isFinite(persistence) ||
    persistence < 0 ||
    persistence > 1 ||
    !Number.isFinite(lacunarity) ||
    lacunarity <= 0
  ) {
    throw new RangeError('Invalid fractal noise options.');
  }
  return { octaves, frequency, amplitude, persistence, lacunarity };
}

function combine(noise, point, options, transform) {
  if (typeof noise !== 'function')
    throw new TypeError('Noise must be a function.');
  if (!Array.isArray(point)) throw new TypeError('Point must be an array.');
  coordinates(point);
  const settings = optionsWithDefaults(options);
  let frequency = settings.frequency;
  let amplitude = settings.amplitude;
  let sum = 0;
  for (let i = 0; i < settings.octaves; i++) {
    const scaled = point.map((v) => v * frequency);
    coordinates(scaled);
    const value = noise(...scaled);
    if (!Number.isFinite(value))
      throw new RangeError('Noise function must return a finite number.');
    sum += transform(value) * amplitude;
    if (!Number.isFinite(sum))
      throw new RangeError('Fractal result is not finite.');
    if (i + 1 < settings.octaves) {
      frequency *= settings.lacunarity;
      amplitude *= settings.persistence;
      if (!Number.isFinite(frequency))
        throw new RangeError('Fractal frequency is not finite.');
    }
  }
  return sum;
}

/** Sum signed noise octaves; amplitude is the first octave's (not a normalization factor). */
export function fractalNoise(noise, point, options = {}) {
  return combine(noise, point, options, (value) => value);
}

/** Sum absolute noise octaves. */
export function turbulence(noise, point, options = {}) {
  return combine(noise, point, options, Math.abs);
}

/** Sum inverted absolute noise octaves, producing ridges around zero crossings. */
export function ridgedNoise(noise, point, options = {}) {
  return combine(noise, point, options, (value) => (1 - Math.abs(value)) ** 2);
}

/** Sample noise after displacing each coordinate by decorrelated noise samples. */
export function domainWarp(noise, point, { strength = 1, frequency = 1 } = {}) {
  if (typeof noise !== 'function')
    throw new TypeError('Noise must be a function.');
  if (!Array.isArray(point)) throw new TypeError('Point must be an array.');
  coordinates(point);
  if (
    !Number.isFinite(strength) ||
    !Number.isFinite(frequency) ||
    frequency <= 0
  ) {
    throw new RangeError(
      'Warp strength must be finite and frequency positive and finite.',
    );
  }
  const warped = point.map((value, axis) => {
    const samplePoint = point.map(
      (coordinate, i) => coordinate * frequency + (axis + 1) * (i + 1) * 31.7,
    );
    coordinates(samplePoint);
    const displacement = noise(...samplePoint);
    if (!Number.isFinite(displacement))
      throw new RangeError('Noise function must return a finite number.');
    return value + strength * displacement;
  });
  coordinates(warped);
  const result = noise(...warped);
  if (!Number.isFinite(result))
    throw new RangeError('Noise function must return a finite number.');
  return result;
}
