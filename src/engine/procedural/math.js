function finite(...values) {
  if (!values.every(Number.isFinite)) {
    throw new TypeError('Arguments must be finite numbers.');
  }
}

/** Clamp a value to the inclusive interval [min, max]. */
export function clamp(value, min, max) {
  finite(value, min, max);
  if (min > max) throw new RangeError('Minimum must not exceed maximum.');
  return Math.min(max, Math.max(min, value));
}

/** Linearly interpolate without clamping t. */
export function lerp(a, b, t) {
  finite(a, b, t);
  return a * (1 - t) + b * t;
}

/** Return the unclamped interpolation parameter for value. */
export function inverseLerp(a, b, value) {
  finite(a, b, value);
  if (a === b) throw new RangeError('Interpolation endpoints must differ.');
  return (value - a) / (b - a);
}

/** Map a value between intervals without clamping. */
export function remap(value, inMin, inMax, outMin, outMax) {
  return lerp(outMin, outMax, inverseLerp(inMin, inMax, value));
}

/** Cubic interpolation from 0 to 1, clamped outside the edges. */
export function smoothstep(edge0, edge1, value) {
  const t = clamp(inverseLerp(edge0, edge1, value), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Quintic interpolation from 0 to 1, clamped outside the edges. */
export function smootherstep(edge0, edge1, value) {
  const t = clamp(inverseLerp(edge0, edge1, value), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
