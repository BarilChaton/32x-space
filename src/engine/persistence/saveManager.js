export const SAVE_SCHEMA_ID = '32x-space-save';
export const SAVE_SCHEMA_VERSION = 1;
const SAVE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;

/** Coordinates versioned save documents over a restricted storage adapter. */
export class SaveManager {
  constructor({
    storage,
    serializationRegistry,
    world = null,
    coordinates = null,
    floatingOrigin = null,
    maxAutosaveErrors = 1,
    schemaVersion = SAVE_SCHEMA_VERSION,
  } = {}) {
    if (
      !storage ||
      typeof storage.read !== 'function' ||
      typeof storage.write !== 'function'
    ) {
      throw new TypeError('SaveManager requires a save storage adapter.');
    }
    if (!serializationRegistry) {
      throw new TypeError('SaveManager requires a SerializationRegistry.');
    }
    if (!Number.isInteger(maxAutosaveErrors) || maxAutosaveErrors < 1) {
      throw new RangeError('Autosave error limits must be positive integers.');
    }
    if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
      throw new RangeError('Save schema version must be a positive integer.');
    }
    this.storage = storage;
    this.serialization = serializationRegistry;
    this.world = world;
    this.coordinates = coordinates;
    this.floatingOrigin = floatingOrigin;
    this.maxAutosaveErrors = maxAutosaveErrors;
    this.schemaVersion = schemaVersion;
    this.migrations = new Map();
    this.autosaveTimers = new Map();
    this.disposed = false;
  }

  /** Registers a one-version migration from a previous save schema. */
  registerMigration(fromVersion, migrate) {
    this.assertActive();
    if (
      !Number.isInteger(fromVersion) ||
      fromVersion < 1 ||
      fromVersion >= this.schemaVersion ||
      typeof migrate !== 'function'
    ) {
      throw new TypeError(
        'Migrations require an older schema version and function.',
      );
    }
    if (this.migrations.has(fromVersion)) {
      throw new Error(
        `Migration already registered for version ${fromVersion}.`,
      );
    }
    this.migrations.set(fromVersion, migrate);
  }

  /** Creates a new save slot; existing slots are never silently overwritten. */
  async create(
    saveId,
    { manifest, world, coordinates, gameState = null, worldDeltas = [] } = {},
  ) {
    this.assertActive();
    validateSaveId(saveId);
    if ((await this.list()).some((entry) => entry.id === saveId)) {
      throw new Error(`Save already exists: ${saveId}`);
    }
    const now = new Date().toISOString();
    const document = {
      schema: SAVE_SCHEMA_ID,
      schemaVersion: this.schemaVersion,
      saveId,
      createdAt: now,
      updatedAt: now,
      manifest: {
        ...cloneJson(manifest),
        saveFormatVersion: this.schemaVersion,
      },
      world: world ?? this.captureWorld(),
      coordinates: coordinates ?? this.captureCoordinates(),
      floatingOrigin: this.captureFloatingOrigin(),
      gameState: cloneJson(gameState),
      worldDeltas: normalizeDeltas(worldDeltas),
    };
    validateSaveDocument(document, saveId);
    await this.storage.write(saveId, document);
    return structuredClone(document);
  }

  /** Updates an existing slot after reading and validating its prior contents. */
  async update(
    saveId,
    { manifest, world, coordinates, gameState, worldDeltas } = {},
  ) {
    this.assertActive();
    validateSaveId(saveId);
    const { document: stored } = await this.readBest(saveId);
    const existing = this.migrate(stored);
    const next = {
      ...existing,
      schemaVersion: this.schemaVersion,
      updatedAt: new Date().toISOString(),
      manifest: {
        ...(manifest === undefined ? existing.manifest : cloneJson(manifest)),
        saveFormatVersion: this.schemaVersion,
      },
      world: world ?? this.captureWorld(),
      coordinates: coordinates ?? this.captureCoordinates(existing.coordinates),
      floatingOrigin:
        this.floatingOrigin === null
          ? (existing.floatingOrigin ?? null)
          : this.captureFloatingOrigin(),
      gameState:
        gameState === undefined
          ? (existing.gameState ?? null)
          : cloneJson(gameState),
      worldDeltas:
        worldDeltas === undefined
          ? existing.worldDeltas
          : normalizeDeltas(worldDeltas),
    };
    validateSaveDocument(next, saveId);
    await this.storage.write(saveId, next);
    return structuredClone(next);
  }

  /** Loads, validates, migrates and optionally restores a save into the ECS. */
  async load(
    saveId,
    { restore = true, world = this.world, worldDeltaStore = null } = {},
  ) {
    this.assertActive();
    validateSaveId(saveId);
    const { document, recoveredFromBackup } = await this.readBest(saveId);
    const migrated = this.migrate(document);
    validateSaveDocument(migrated, saveId);
    if (restore) {
      if (!world) throw new Error('Loading ECS state requires a World.');
      if (migrated.coordinates) {
        if (!this.coordinates) {
          throw new Error(
            'Restoring astronomical coordinates requires a coordinate system.',
          );
        }
        this.serialization.restoreCoordinates(
          this.coordinates,
          migrated.coordinates,
        );
      }
      if (migrated.floatingOrigin) {
        if (!this.floatingOrigin) {
          throw new Error(
            'Restoring floating-origin state requires a floating-origin system.',
          );
        }
        this.serialization.restoreFloatingOrigin(
          this.floatingOrigin,
          migrated.floatingOrigin,
        );
      }
      this.serialization.restoreWorld(world, migrated.world);
      if (worldDeltaStore) worldDeltaStore.restore(migrated.worldDeltas);
    }
    return {
      save: structuredClone(migrated),
      recoveredFromBackup,
      migratedFrom:
        document.schemaVersion === migrated.schemaVersion
          ? null
          : document.schemaVersion,
    };
  }

  /** Validates a document or stored slot and returns its migrated representation. */
  async validate(saveOrId) {
    this.assertActive();
    const document =
      typeof saveOrId === 'string'
        ? (await this.readBest(validateSaveId(saveOrId))).document
        : cloneJson(saveOrId);
    const migrated = this.migrate(document);
    validateSaveDocument(migrated, document.saveId);
    return structuredClone(migrated);
  }

  /** Lists save slots without exposing paths or file-system details. */
  async list() {
    this.assertActive();
    if (typeof this.storage.list !== 'function') {
      throw new Error('Save storage does not support listing slots.');
    }
    const entries = await this.storage.list();
    if (!Array.isArray(entries))
      throw new TypeError('Save listing must be an array.');
    return entries.map((entry) => {
      if (typeof entry === 'string') return { id: validateSaveId(entry) };
      validateSaveId(entry?.id);
      return { id: entry.id, updatedAt: entry.updatedAt ?? null };
    });
  }

  /** Creates a verified backup before the slot is updated. */
  async backup(saveId) {
    this.assertActive();
    validateSaveId(saveId);
    await this.readBest(saveId);
    if (typeof this.storage.backup !== 'function') {
      throw new Error('Save storage does not support backups.');
    }
    return this.storage.backup(saveId);
  }

  /**
   * Schedules a serialized autosave callback. Errors are surfaced to onError;
   * overlapping autosaves are coalesced rather than racing writes.
   */
  startAutosave(
    saveId,
    {
      intervalMs = 30_000,
      capture = () => ({}),
      onError = (error) => console.error('Autosave failed:', error),
    } = {},
  ) {
    this.assertActive();
    validateSaveId(saveId);
    if (!Number.isFinite(intervalMs) || intervalMs < 1) {
      throw new RangeError('Autosave interval must be positive.');
    }
    if (typeof capture !== 'function' || typeof onError !== 'function') {
      throw new TypeError(
        'Autosave capture and error handlers must be functions.',
      );
    }
    this.stopAutosave(saveId);
    let running = false;
    let failures = 0;
    const timer = setInterval(async () => {
      if (running || this.disposed) return;
      running = true;
      try {
        const options = await capture();
        const slots = await this.list();
        if (slots.some((slot) => slot.id === saveId)) {
          await this.update(saveId, options);
        } else {
          await this.create(saveId, options);
        }
        failures = 0;
      } catch (error) {
        failures += 1;
        onError(error);
        if (failures >= this.maxAutosaveErrors) this.stopAutosave(saveId);
      } finally {
        running = false;
      }
    }, intervalMs);
    timer.unref?.();
    this.autosaveTimers.set(saveId, timer);
    return () => this.stopAutosave(saveId);
  }

  /** Stops autosaving one slot, or all slots when no ID is supplied. */
  stopAutosave(saveId = null) {
    if (saveId !== null) {
      const timer = this.autosaveTimers.get(saveId);
      if (timer) clearInterval(timer);
      this.autosaveTimers.delete(saveId);
      return;
    }
    for (const timer of this.autosaveTimers.values()) clearInterval(timer);
    this.autosaveTimers.clear();
  }

  captureWorld() {
    if (!this.world) throw new Error('Saving ECS state requires a World.');
    return this.serialization.serializeWorld(this.world);
  }

  captureCoordinates(fallback = null) {
    if (this.coordinates) {
      return this.serialization.serializeCoordinates(this.coordinates);
    }
    return fallback ?? null;
  }

  captureFloatingOrigin() {
    return this.floatingOrigin
      ? this.serialization.serializeFloatingOrigin(this.floatingOrigin)
      : null;
  }

  async readBest(saveId) {
    let primaryError;
    try {
      const document = await this.storage.read(saveId);
      validateSaveDocument(document, saveId);
      return { document, recoveredFromBackup: false };
    } catch (error) {
      primaryError = error;
    }
    if (typeof this.storage.readBackup === 'function') {
      try {
        const document = await this.storage.readBackup(saveId);
        validateSaveDocument(document, saveId);
        return { document, recoveredFromBackup: true };
      } catch (backupError) {
        throw new AggregateError(
          [primaryError, backupError],
          `Save "${saveId}" and its backup are invalid or unavailable.`,
        );
      }
    }
    throw primaryError;
  }

  migrate(document) {
    let current = cloneJson(document);
    if (!current || current.schema !== SAVE_SCHEMA_ID) {
      throw new TypeError('Save uses an unknown schema.');
    }
    if (!Number.isInteger(current.schemaVersion) || current.schemaVersion < 1) {
      throw new TypeError('Save has an invalid schema version.');
    }
    if (current.schemaVersion > this.schemaVersion) {
      throw new Error(
        `Save schema ${current.schemaVersion} is newer than supported schema ${this.schemaVersion}.`,
      );
    }
    while (current.schemaVersion < this.schemaVersion) {
      const migrate = this.migrations.get(current.schemaVersion);
      if (!migrate) {
        throw new Error(
          `No migration is registered for save schema ${current.schemaVersion}.`,
        );
      }
      const currentVersion = current.schemaVersion;
      const next = migrate(cloneJson(current));
      if (!next || typeof next !== 'object' || Array.isArray(next)) {
        throw new TypeError(
          `Migration ${currentVersion} returned an invalid save.`,
        );
      }
      current = cloneJson(next);
      if (
        current.schemaVersion !== currentVersion &&
        current.schemaVersion !== currentVersion + 1
      ) {
        throw new TypeError(
          `Migration ${currentVersion} returned an invalid schema version.`,
        );
      }
      current.schemaVersion = currentVersion + 1;
      if (current.manifest)
        current.manifest.saveFormatVersion = current.schemaVersion;
    }
    return current;
  }

  dispose() {
    this.stopAutosave();
    this.disposed = true;
  }

  assertActive() {
    if (this.disposed) throw new Error('SaveManager is disposed.');
  }
}

/** Creates and validates the durable universe header used by save documents. */
export function createUniverseManifest({
  universeId,
  masterSeed,
  createdAt = new Date().toISOString(),
  generatorVersions = {},
  configuration = {},
  saveFormatVersion = SAVE_SCHEMA_VERSION,
}) {
  const manifest = {
    universeId,
    masterSeed,
    createdAt,
    generatorVersions,
    configuration,
    saveFormatVersion,
  };
  validateManifest(manifest);
  return cloneJson(manifest);
}

function validateSaveDocument(document, expectedSaveId) {
  if (
    !document ||
    typeof document !== 'object' ||
    document.schema !== SAVE_SCHEMA_ID ||
    !Number.isInteger(document.schemaVersion) ||
    document.schemaVersion < 1
  ) {
    throw new TypeError('Save file has an invalid or unsupported envelope.');
  }
  validateSaveId(document.saveId);
  if (expectedSaveId !== undefined && document.saveId !== expectedSaveId) {
    throw new Error('Save identifier does not match the requested slot.');
  }
  validateTimestamp(document.createdAt, 'save creation time');
  validateTimestamp(document.updatedAt, 'save update time');
  validateManifest(document.manifest);
  if (!document.world || !Array.isArray(document.world.entities)) {
    throw new TypeError('Save file has no valid persistent world snapshot.');
  }
  validateWorldShape(document.world);
  if (!Array.isArray(document.worldDeltas)) {
    throw new TypeError('Save file has invalid world deltas.');
  }
  validateDeltaShape(document.worldDeltas);
  if (document.gameState !== undefined) cloneJson(document.gameState);
  if (
    document.coordinates !== undefined &&
    document.coordinates !== null &&
    (!Number.isFinite(document.coordinates.segmentSize) ||
      document.coordinates.segmentSize <= 0 ||
      !Array.isArray(document.coordinates.frames))
  ) {
    throw new TypeError('Save file has invalid astronomical coordinates.');
  }
  if (
    document.floatingOrigin !== undefined &&
    document.floatingOrigin !== null &&
    (!Array.isArray(document.floatingOrigin.origin) ||
      !Array.isArray(document.floatingOrigin.lastShift) ||
      !Number.isInteger(document.floatingOrigin.shiftCount))
  ) {
    throw new TypeError('Save file has invalid floating-origin state.');
  }
  cloneJson(document);
}

function validateManifest(manifest) {
  if (
    !manifest ||
    typeof manifest.universeId !== 'string' ||
    !manifest.universeId ||
    !['string', 'number'].includes(typeof manifest.masterSeed) ||
    (typeof manifest.masterSeed === 'number' &&
      !Number.isFinite(manifest.masterSeed)) ||
    !Number.isInteger(manifest.saveFormatVersion) ||
    manifest.saveFormatVersion < 1 ||
    !manifest.generatorVersions ||
    typeof manifest.generatorVersions !== 'object' ||
    Array.isArray(manifest.generatorVersions) ||
    !manifest.configuration ||
    typeof manifest.configuration !== 'object' ||
    Array.isArray(manifest.configuration)
  ) {
    throw new TypeError('Save manifest is incomplete or invalid.');
  }
  validateTimestamp(manifest.createdAt, 'universe creation time');
  for (const [id, version] of Object.entries(manifest.generatorVersions)) {
    if (!id || typeof version !== 'string') {
      throw new TypeError(
        'Generator versions must map IDs to version strings.',
      );
    }
  }
  if (
    !manifest.configuration ||
    typeof manifest.configuration !== 'object' ||
    Array.isArray(manifest.configuration)
  ) {
    throw new TypeError('Universe configuration must be a plain object.');
  }
  cloneJson(manifest);
}

function validateWorldShape(world) {
  const ids = new Set();
  for (const entity of world.entities) {
    if (
      !entity ||
      typeof entity.id !== 'string' ||
      !entity.id.trim() ||
      ids.has(entity.id) ||
      (entity.name !== null && typeof entity.name !== 'string') ||
      !Array.isArray(entity.components)
    ) {
      throw new TypeError(
        'Save contains an invalid or duplicate persistent entity.',
      );
    }
    ids.add(entity.id);
    const componentTypes = new Set();
    for (const component of entity.components) {
      if (
        !component ||
        typeof component.type !== 'string' ||
        !component.type ||
        componentTypes.has(component.type) ||
        !Object.hasOwn(component, 'data')
      ) {
        throw new TypeError(
          `Persistent entity "${entity.id}" has an invalid component.`,
        );
      }
      componentTypes.add(component.type);
    }
  }
}

function validateDeltaShape(deltas) {
  const ids = new Set();
  for (const delta of deltas) {
    if (
      !delta ||
      typeof delta.id !== 'string' ||
      !delta.id.trim() ||
      ids.has(delta.id) ||
      !Object.hasOwn(delta, 'value')
    ) {
      throw new TypeError('Save contains an invalid or duplicate world delta.');
    }
    ids.add(delta.id);
  }
}

function validateTimestamp(value, name) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new TypeError(`Save ${name} must be a valid timestamp.`);
  }
}

function validateSaveId(id) {
  if (typeof id !== 'string' || !SAVE_ID_PATTERN.test(id)) {
    throw new TypeError(
      'Save IDs must be 1-48 alphanumeric, dash or underscore characters.',
    );
  }
  return id;
}

function normalizeDeltas(deltas) {
  if (Array.isArray(deltas)) return cloneJson(deltas);
  if (deltas && typeof deltas.serialize === 'function') {
    return cloneJson(deltas.serialize());
  }
  throw new TypeError('World deltas must be an array or WorldDeltaStore.');
}

function cloneJson(value) {
  assertJson(value);
  return structuredClone(value);
}

function assertJson(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || seen.has(value)) {
    throw new TypeError(
      'Save data must contain only finite, acyclic JSON values.',
    );
  }
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new TypeError(
      'Save data must contain only plain objects and arrays.',
    );
  }
  seen.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    assertJson(child, seen);
  }
  seen.delete(value);
}
