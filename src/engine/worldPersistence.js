/** Produces a stable ID from generator identity and deterministic object coordinates. */
export function createProceduralObjectId({
  generatorId,
  generatorVersion,
  seed,
  path,
}) {
  if (
    typeof generatorId !== 'string' ||
    !generatorId ||
    (typeof generatorVersion !== 'string' &&
      !(Number.isInteger(generatorVersion) && generatorVersion >= 0)) ||
    !['string', 'number'].includes(typeof seed) ||
    (typeof seed === 'number' && !Number.isFinite(seed)) ||
    path === undefined
  ) {
    throw new TypeError(
      'Procedural object IDs require generator, version, seed and path.',
    );
  }
  const identity = stableStringify(path);
  return [
    'proc',
    encodeURIComponent(generatorId),
    encodeURIComponent(String(generatorVersion)),
    encodeURIComponent(
      `${typeof seed}:${Object.is(seed, -0) ? '-0' : String(seed)}`,
    ),
    encodeURIComponent(identity),
  ].join(':');
}

/** Stores player-authored changes separately from regenerated world content. */
export class WorldDeltaStore {
  constructor(entries = []) {
    this.deltas = new Map();
    this.restore(entries);
  }

  /** Replaces a procedural object's persistent override. */
  set(proceduralId, value) {
    validateId(proceduralId);
    const cloned = cloneJsonValue(value);
    this.deltas.set(proceduralId, cloned);
    return structuredClone(cloned);
  }

  /** Returns a defensive copy of an object's override, or undefined. */
  get(proceduralId) {
    const value = this.deltas.get(proceduralId);
    return value === undefined ? undefined : structuredClone(value);
  }

  /** Removes an override without touching the deterministic generated object. */
  delete(proceduralId) {
    return this.deltas.delete(proceduralId);
  }

  /** Applies a saved override after deterministic content has been regenerated. */
  apply(proceduralId, generatedValue, applyDelta) {
    if (typeof applyDelta !== 'function') {
      throw new TypeError('World delta application requires a callback.');
    }
    const delta = this.get(proceduralId);
    return delta === undefined
      ? generatedValue
      : applyDelta(generatedValue, delta);
  }

  /** Exports stable, sorted plain data suitable for a save document. */
  serialize() {
    return [...this.deltas]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, value]) => ({ id, value: structuredClone(value) }));
  }

  /** Replaces all stored overrides after validating the complete input. */
  restore(entries) {
    if (!Array.isArray(entries)) {
      throw new TypeError('World deltas must be an array.');
    }
    const next = new Map();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') {
        throw new TypeError('World delta entries must be objects.');
      }
      validateId(entry.id);
      if (next.has(entry.id)) {
        throw new Error(`Duplicate world delta ID: ${entry.id}`);
      }
      next.set(entry.id, cloneJsonValue(entry.value));
    }
    this.deltas = next;
  }
}

function stableStringify(value, seen = new Set()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return JSON.stringify(value);
  }
  if (!value || typeof value !== 'object' || seen.has(value)) {
    throw new TypeError(
      'Procedural object paths must contain acyclic JSON data.',
    );
  }
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new TypeError(
      'Procedural object paths must contain plain JSON data.',
    );
  }
  seen.add(value);
  const result = Array.isArray(value)
    ? `[${value.map((item) => stableStringify(item, seen)).join(',')}]`
    : `{${Object.keys(value)
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${stableStringify(value[key], seen)}`,
        )
        .join(',')}}`;
  seen.delete(value);
  return result;
}

function cloneJsonValue(value) {
  stableStringify(value);
  return structuredClone(value);
}

function validateId(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('World delta IDs must be non-empty strings.');
  }
}
