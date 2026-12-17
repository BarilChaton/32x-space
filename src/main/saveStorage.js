import { randomUUID } from 'node:crypto';
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  copyFile,
  rm,
} from 'node:fs/promises';
import path from 'node:path';

const SAVE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;
const MAX_SAVE_BYTES = 16 * 1024 * 1024;
const SAVE_SCHEMA_ID = '32x-space-save';

/** Installs a narrow save-slot file API rooted in Electron's user-data folder. */
export function createSaveStorage(userDataPath) {
  const root = path.resolve(userDataPath, 'saves');

  const resolveFile = async (id, suffix = '.json') => {
    validateSaveId(id);
    await mkdir(root, { recursive: true });
    const file = path.resolve(root, `${id}${suffix}`);
    if (path.dirname(file) !== root) {
      throw new TypeError(
        'Save path is outside the application save directory.',
      );
    }
    return file;
  };

  return {
    async list() {
      await mkdir(root, { recursive: true });
      const entries = await readdir(root, { withFileTypes: true });
      const saves = [];
      for (const entry of entries) {
        const match = /^([a-zA-Z0-9][a-zA-Z0-9_-]{0,47})\.json$/.exec(
          entry.name,
        );
        if (!entry.isFile() || !match) continue;
        try {
          const document = await readDocument(await resolveFile(match[1]));
          saves.push({ id: match[1], updatedAt: document.updatedAt });
        } catch {
          saves.push({ id: match[1], updatedAt: null });
        }
      }
      return saves.sort((left, right) => left.id.localeCompare(right.id));
    },

    async read(id) {
      return readDocument(await resolveFile(id));
    },

    async readBackup(id) {
      return readDocument(await resolveFile(id, '.json.bak'));
    },

    async backup(id) {
      const source = await resolveFile(id);
      const document = await readDocument(source);
      validateSaveDocument(document, id);
      const destination = await resolveFile(id, '.json.bak');
      const temporary = `${destination}.${randomUUID()}.tmp`;
      await copyFile(source, temporary);
      await rename(temporary, destination);
      return true;
    },

    async write(id, document) {
      validateSaveDocument(document, id);
      const destination = await resolveFile(id);
      const temporary = `${destination}.${randomUUID()}.tmp`;
      const backup = await resolveFile(id, '.json.bak');
      const contents = JSON.stringify(document);
      if (Buffer.byteLength(contents, 'utf8') > MAX_SAVE_BYTES) {
        throw new RangeError('Save file exceeds the 16 MB limit.');
      }
      let handle;
      try {
        handle = await open(temporary, 'wx', 0o600);
        await handle.writeFile(contents, 'utf8');
        await handle.sync();
        await handle.close();
        handle = null;
        const verified = await readDocument(temporary);
        validateSaveDocument(verified, id);

        let previous = null;
        try {
          previous = await readDocument(destination);
          validateSaveDocument(previous, id);
        } catch (error) {
          if (
            error.code !== 'ENOENT' &&
            !(error instanceof TypeError) &&
            !(error instanceof RangeError) &&
            !error.message.startsWith('Save file is corrupted JSON:')
          ) {
            throw error;
          }
          previous = null;
        }
        if (previous) {
          const backupTemporary = `${backup}.${randomUUID()}.tmp`;
          try {
            await copyFile(destination, backupTemporary);
            await rename(backupTemporary, backup);
          } catch (error) {
            await rm(backupTemporary, { force: true });
            throw error;
          }
        }
        await rename(temporary, destination);
        return true;
      } catch (error) {
        if (handle) await handle.close();
        await rm(temporary, { force: true });
        throw error;
      }
    },

    async remove(id) {
      const destination = await resolveFile(id);
      const backup = await resolveFile(id, '.json.bak');
      await rm(destination, { force: true });
      await rm(backup, { force: true });
      return true;
    },
  };
}

async function readDocument(file) {
  const contents = await readFile(file, 'utf8');
  if (Buffer.byteLength(contents, 'utf8') > MAX_SAVE_BYTES) {
    throw new RangeError('Save file exceeds the 16 MB limit.');
  }
  try {
    return JSON.parse(contents);
  } catch (error) {
    throw new Error(`Save file is corrupted JSON: ${error.message}`, {
      cause: error,
    });
  }
}

function validateSaveDocument(document, id) {
  if (
    !document ||
    typeof document !== 'object' ||
    document.schema !== SAVE_SCHEMA_ID ||
    !Number.isInteger(document.schemaVersion) ||
    document.schemaVersion < 1 ||
    document.saveId !== id ||
    !document.manifest ||
    typeof document.manifest.universeId !== 'string' ||
    !document.manifest.universeId ||
    !['string', 'number'].includes(typeof document.manifest.masterSeed) ||
    (typeof document.manifest.masterSeed === 'number' &&
      !Number.isFinite(document.manifest.masterSeed)) ||
    !Number.isInteger(document.manifest.saveFormatVersion) ||
    document.manifest.saveFormatVersion < 1 ||
    !document.manifest.generatorVersions ||
    typeof document.manifest.generatorVersions !== 'object' ||
    Array.isArray(document.manifest.generatorVersions) ||
    !document.manifest.configuration ||
    typeof document.manifest.configuration !== 'object' ||
    Array.isArray(document.manifest.configuration) ||
    !Number.isFinite(Date.parse(document.manifest.createdAt)) ||
    !Number.isFinite(Date.parse(document.createdAt)) ||
    !Number.isFinite(Date.parse(document.updatedAt)) ||
    !Array.isArray(document.world?.entities) ||
    !Array.isArray(document.worldDeltas) ||
    (document.coordinates !== undefined &&
      document.coordinates !== null &&
      (!Number.isFinite(document.coordinates.segmentSize) ||
        document.coordinates.segmentSize <= 0 ||
        !Array.isArray(document.coordinates.frames))) ||
    (document.floatingOrigin !== undefined &&
      document.floatingOrigin !== null &&
      (!Array.isArray(document.floatingOrigin.origin) ||
        !Array.isArray(document.floatingOrigin.lastShift) ||
        !Number.isInteger(document.floatingOrigin.shiftCount)))
  ) {
    throw new TypeError('Refusing to read or write an invalid save document.');
  }
  const entityIds = new Set();
  for (const entity of document.world.entities) {
    if (
      !entity ||
      typeof entity.id !== 'string' ||
      !entity.id.trim() ||
      entityIds.has(entity.id) ||
      (entity.name !== null && typeof entity.name !== 'string') ||
      !Array.isArray(entity.components)
    ) {
      throw new TypeError('Save contains an invalid persistent entity.');
    }
    for (const version of Object.values(document.manifest.generatorVersions)) {
      if (typeof version !== 'string') {
        throw new TypeError(
          'Save manifest contains an invalid generator version.',
        );
      }
    }
    entityIds.add(entity.id);
    const componentTypes = new Set();
    for (const component of entity.components) {
      if (
        !component ||
        typeof component.type !== 'string' ||
        !component.type ||
        componentTypes.has(component.type) ||
        !Object.hasOwn(component, 'data')
      ) {
        throw new TypeError('Save contains an invalid persistent component.');
      }
      componentTypes.add(component.type);
    }
  }
  const deltaIds = new Set();
  for (const delta of document.worldDeltas) {
    if (
      !delta ||
      typeof delta.id !== 'string' ||
      !delta.id.trim() ||
      deltaIds.has(delta.id) ||
      !Object.hasOwn(delta, 'value')
    ) {
      throw new TypeError('Save contains an invalid world delta.');
    }
    deltaIds.add(delta.id);
  }
  assertPlainJson(document);
  JSON.stringify(document);
}

function assertPlainJson(value, seen = new Set()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return;
  }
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
    assertPlainJson(child, seen);
  }
  seen.delete(value);
}

function validateSaveId(id) {
  if (typeof id !== 'string' || !SAVE_ID_PATTERN.test(id)) {
    throw new TypeError('Invalid save identifier.');
  }
}
