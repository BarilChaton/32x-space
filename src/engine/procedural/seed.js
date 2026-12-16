function seedText(seed) {
  if (typeof seed === 'string') return `s${seed.length}:${seed}`;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return `n${Object.is(seed, -0) ? '-0' : seed}`;
  }
  throw new TypeError('Seed must be a string or finite number.');
}

// FNV-1a over UTF-16 code units encoded as little-endian bytes.
function hashText(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    hash = Math.imul(hash ^ (code & 255), 0x01000193);
    hash = Math.imul(hash ^ (code >>> 8), 0x01000193);
  }
  return hash >>> 0;
}

/** Hash a string or finite numeric seed to an unsigned 32-bit integer. */
export function hashSeed(seed) {
  return hashText(seedText(seed));
}

/** Derive a child seed from a parent seed and one or more typed path segments. */
export function deriveSeed(parent, ...path) {
  if (path.length === 0) throw new RangeError('A seed path is required.');
  return hashText([parent, ...path].map(seedText).join('|'));
}
