import { hashSeed } from './seed.js';

const UINT32_RANGE = 0x100000000;
const rotateLeft = (value, bits) => (value << bits) | (value >>> (32 - bits));
const floatBuffer = new DataView(new ArrayBuffer(8));

function nextDown(value) {
  if (value === 0) return -Number.MIN_VALUE;
  floatBuffer.setFloat64(0, value);
  const bits = floatBuffer.getBigUint64(0);
  floatBuffer.setBigUint64(0, value > 0 ? bits - 1n : bits + 1n);
  return floatBuffer.getFloat64(0);
}

/** Stateful xoshiro128** generator; all methods consume only this instance. */
export class SeededRandom {
  constructor(seed) {
    let state = hashSeed(seed);
    this.state = new Uint32Array(4);
    for (let i = 0; i < 4; i++) {
      state = (state + 0x9e3779b9) >>> 0;
      let value = state;
      value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
      value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
      this.state[i] = (value ^ (value >>> 15)) >>> 0;
    }
    if (this.state.every((value) => value === 0)) this.state[0] = 1;
  }

  /** Return an unsigned 32-bit integer. */
  nextUint32() {
    const s = this.state;
    const result = Math.imul(rotateLeft(Math.imul(s[1], 5), 7), 9) >>> 0;
    const t = s[1] << 9;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotateLeft(s[3], 11);
    return result;
  }

  /** Uniform float in [min, max); equal endpoints return that endpoint. */
  float(min = 0, max = 1) {
    if (
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      max < min ||
      !Number.isFinite(max - min)
    ) {
      throw new RangeError('Float bounds must be finite and ordered.');
    }
    const value = min + (max - min) * (this.nextUint32() / UINT32_RANGE);
    return value === max && min !== max ? Math.max(min, nextDown(max)) : value;
  }

  /** Uniform integer in the inclusive range [min, max], spanning at most 2^32 values. */
  integer(min, max) {
    const range = max - min + 1;
    if (
      !Number.isSafeInteger(min) ||
      !Number.isSafeInteger(max) ||
      range < 1 ||
      range > UINT32_RANGE
    ) {
      throw new RangeError(
        'Integer bounds must be safe, ordered, and span at most 2^32 values.',
      );
    }
    const limit = UINT32_RANGE - (UINT32_RANGE % range);
    let value;
    do {
      value = this.nextUint32();
    } while (value >= limit);
    return min + (value % range);
  }

  /** Return true with the given probability in [0, 1]. */
  boolean(probability = 0.5) {
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
      throw new RangeError('Probability must be between 0 and 1.');
    }
    return this.float() < probability;
  }

  /** Select one element from a nonempty array. */
  pick(values) {
    if (!Array.isArray(values) || values.length === 0) {
      throw new RangeError('Selection requires a nonempty array.');
    }
    return values[this.integer(0, values.length - 1)];
  }

  /** Select from [{value, weight}], where weights are finite and nonnegative. */
  weighted(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new RangeError('Weighted selection requires a nonempty array.');
    }
    let total = 0;
    for (const entry of entries) {
      if (!entry || !Number.isFinite(entry.weight) || entry.weight < 0) {
        throw new RangeError('Weights must be finite and nonnegative.');
      }
      total += entry.weight;
    }
    if (!Number.isFinite(total) || total <= 0)
      throw new RangeError('Total weight must be finite and positive.');
    const target = this.float(0, total);
    let cumulative = 0;
    for (const entry of entries) {
      cumulative += entry.weight;
      if (target < cumulative) return entry.value;
    }
    throw new Error('Weighted selection failed due to numerical precision.');
  }

  /** Return a Fisher-Yates shuffled copy without modifying the input. */
  shuffle(values) {
    if (!Array.isArray(values))
      throw new TypeError('Shuffle requires an array.');
    const result = values.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = this.integer(0, i);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  /** Sample a normal distribution using Box-Muller. */
  normal(mean = 0, standardDeviation = 1) {
    if (
      !Number.isFinite(mean) ||
      !Number.isFinite(standardDeviation) ||
      standardDeviation < 0
    ) {
      throw new RangeError(
        'Normal parameters must be finite and standard deviation nonnegative.',
      );
    }
    const u = 1 - this.float();
    return (
      mean +
      standardDeviation *
        Math.sqrt(-2 * Math.log(u)) *
        Math.cos(2 * Math.PI * this.float())
    );
  }

  /** Uniform point on a sphere, returned as [x, y, z]. */
  sphereSurface(radius = 1) {
    if (!Number.isFinite(radius) || radius < 0)
      throw new RangeError('Radius must be finite and nonnegative.');
    const z = this.float(-1, 1);
    const angle = this.float(0, 2 * Math.PI);
    const radial = Math.sqrt(Math.max(0, 1 - z * z));
    return [
      radius * radial * Math.cos(angle),
      radius * radial * Math.sin(angle),
      radius * z,
    ];
  }

  /** Uniform point by volume inside a sphere, returned as [x, y, z]. */
  sphereVolume(radius = 1) {
    if (!Number.isFinite(radius) || radius < 0)
      throw new RangeError('Radius must be finite and nonnegative.');
    return this.sphereSurface(radius * Math.cbrt(this.float()));
  }
}
