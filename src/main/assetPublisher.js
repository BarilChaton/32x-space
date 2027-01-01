import * as fs from 'node:fs/promises';
import path from 'node:path';
import {
  loadAssetCatalogue,
  RELEASED_ASSET_SNAPSHOTS,
  validateAssetRecord,
} from '../game/assets/assetCatalogue.js';
import {
  OFFICIAL_PACKAGE_ID,
  planAssetPublication,
  planAssetRetirement,
  PUBLISH_CATEGORIES,
  inspectCatalogueBrowser,
} from '../game/assets/assetPublishing.js';

const DEVELOPMENT_ONLY =
  'Official publishing is available only in development. Run npm start from the source checkout; packaged builds can import/export designs but cannot publish official content.';

/** Check every frozen release, not just the current selection. */
export function validatePublishingCatalogue(data, released) {
  if (
    !data ||
    Object.keys(data).sort().join(',') !==
      'currentVersion,packageId,records,snapshots' ||
    data.packageId !== OFFICIAL_PACKAGE_ID ||
    typeof data.currentVersion !== 'string' ||
    !/^[1-9][0-9]*$/.test(data.currentVersion) ||
    !Array.isArray(data.records) ||
    !data.snapshots ||
    typeof data.snapshots !== 'object' ||
    Array.isArray(data.snapshots)
  )
    throw new TypeError('Invalid official publishing catalogue.');
  const keys = Object.keys(data.snapshots);
  if (
    keys.some(
      (version) => !/^[1-9][0-9]*$/.test(version) || BigInt(version) <= 7n,
    ) ||
    data.currentVersion !==
      keys.reduce(
        (latest, version) =>
          BigInt(version) > BigInt(latest) ? version : latest,
        '7',
      )
  )
    throw new Error(
      'Invalid catalogue version or attempt to replace a released snapshot.',
    );
  const source = [...released, ...data.records];
  const recordKeys = new Set();
  for (const record of data.records) validateAssetRecord(record);
  for (const record of source) {
    const key = `${record.id}@${record.version}`;
    if (recordKeys.has(key))
      throw new Error(`Duplicate official asset: ${key}.`);
    recordKeys.add(key);
  }
  const snapshots = { ...RELEASED_ASSET_SNAPSHOTS, ...data.snapshots };
  for (const [version, snapshot] of Object.entries(snapshots)) {
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      Array.isArray(snapshot) ||
      Object.values(snapshot).some(
        (value) => typeof value !== 'string' || !/^[0-9a-f]{8}$/.test(value),
      )
    )
      throw new Error(`Invalid catalogue snapshot ${version}.`);
    const members = loadAssetCatalogue(version, source, { snapshots });
    if (new Set(members.map((record) => record.id)).size !== members.length)
      throw new Error(
        `Catalogue ${version} contains multiple versions of the same ID.`,
      );
  }
  return { ...data, snapshots };
}

/** Fixed source-checkout destination only. No renderer-controlled file paths. */
export function createAssetPublisher({ sourceRoot, isPackaged, io = fs }) {
  const directory = path.join(sourceRoot, 'src', 'game', 'assets');
  const filename = path.join(directory, 'officialCatalogue.json');
  const pending = `${filename}.pending`;
  const lockfile = `${filename}.lock`;
  let busy = false;
  const requireDevelopment = () => {
    if (isPackaged) throw new Error(DEVELOPMENT_ONLY);
  };
  const read = async () => {
    const released = JSON.parse(
      await io.readFile(path.join(directory, 'officialAssets.json'), 'utf8'),
    );
    const data = JSON.parse(await io.readFile(filename, 'utf8'));
    return {
      released,
      data,
      effective: validatePublishingCatalogue(data, released),
    };
  };
  const commit = async (result, released, warnings, action) => {
    if (!result.ok) return result;
    if (!result.unchanged) {
      const next = {
        ...result.state,
        snapshots: Object.fromEntries(
          Object.entries(result.state.snapshots).filter(
            ([version]) => !Object.hasOwn(RELEASED_ASSET_SNAPSHOTS, version),
          ),
        ),
      };
      validatePublishingCatalogue(next, released);
      let handle;
      try {
        handle = await io.open(pending, 'wx', 0o600);
        await handle.writeFile(`${JSON.stringify(next, null, 2)}\n`, 'utf8');
        await handle.sync();
        await handle.close();
        handle = null;
        await io.rename(pending, filename);
      } catch (error) {
        if (handle) await handle.close();
        await io.rm(pending, { force: true });
        throw new Error(
          `${action} failed; the previous catalogue is unchanged. ${error.message}`,
          { cause: error },
        );
      }
    }
    const { state: _state, ...response } = result;
    return { ...response, packageId: OFFICIAL_PACKAGE_ID, warnings };
  };
  const withLock = async (operation) => {
    requireDevelopment();
    if (busy)
      throw new Error(
        'Another publish is in progress. Retry when it finishes.',
      );
    busy = true;
    let lock;
    const warnings = [];
    try {
      try {
        lock = await io.open(lockfile, 'wx', 0o600);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        // Serialize stale-lock recovery too: two recovering processes must not
        // unlink a new live lock created by the other.
        let recovery;
        const recoveryFile = `${lockfile}.recovery`;
        try {
          try {
            recovery = await io.open(recoveryFile, 'wx', 0o600);
          } catch (recoveryError) {
            if (recoveryError.code !== 'EEXIST') throw recoveryError;
            throw new Error(
              'Catalogue recovery is in progress or was interrupted. Close all authoring instances before removing officialCatalogue.json.lock.recovery and retrying.',
            );
          }
          const owner = Number(await io.readFile(lockfile, 'utf8'));
          if (!Number.isSafeInteger(owner) || owner <= 0)
            throw new Error(
              'Publishing lock is incomplete. Close all authoring instances and remove officialCatalogue.json.lock before retrying.',
            );
          try {
            process.kill(owner, 0);
            throw new Error(
              'Another authoring process holds the catalogue lock. Close it or retry later.',
            );
          } catch (probeError) {
            if (probeError.code !== 'ESRCH') throw probeError;
          }
          await io.unlink(lockfile);
          lock = await io.open(lockfile, 'wx', 0o600);
          warnings.push('Recovered an interrupted publishing session.');
        } finally {
          if (recovery) {
            await recovery.close();
            await io.unlink(recoveryFile);
          }
        }
      }
      await lock.writeFile(String(process.pid));
      await lock.sync();
      const contents = await read();
      try {
        await io.unlink(pending);
        warnings.push(
          'Discarded an uncommitted interrupted write; the committed catalogue is intact. Publish again to retry.',
        );
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      return await operation(contents, warnings);
    } finally {
      try {
        if (lock) {
          await lock.close();
          await io.unlink(lockfile);
        }
      } finally {
        busy = false;
      }
    }
  };
  return {
    async browse() {
      requireDevelopment();
      return withLock(async ({ data, released, effective }, warnings) => ({
        ...inspectCatalogueBrowser(effective, [...released, ...data.records]),
        catalogueVersion: data.currentVersion,
        warnings,
      }));
    },
    async status() {
      if (isPackaged) return { available: false, message: DEVELOPMENT_ONLY };
      return withLock(async ({ data, released, effective }, warnings) => ({
        available: true,
        packageId: OFFICIAL_PACKAGE_ID,
        catalogueVersion: data.currentVersion,
        message:
          'Development official-content authoring. Output is bundled by future builds. Existing saves do not change.',
        warnings,
        assets: [...new Map([...released, ...data.records]
          .filter((record) => record.document && PUBLISH_CATEGORIES.includes(record.category))
          .map((record) => [record.id, record])).values()].map((record) => ({
            id: record.id,
            name: record.document.name,
            category: record.category,
            retired: !Object.keys(effective.snapshots[effective.currentVersion])
              .some((key) => key.startsWith(`${record.id}@`)),
          })),
      }));
    },
    async publish(document, settings) {
      requireDevelopment();
      if (
        Buffer.byteLength(JSON.stringify({ document, settings }), 'utf8') >
        2 * 1024 * 1024
      )
        throw new RangeError('Publishing input exceeds 2 MiB.');
      return withLock(async ({ released, data, effective }, warnings) => {
        const result = planAssetPublication(
          effective,
          [...released, ...data.records],
          document,
          settings,
        );
        return commit(result, released, warnings, 'Publish');
      });
    },
    async retire(request) {
      requireDevelopment();
      return withLock(async ({ released, data, effective }, warnings) =>
        commit(
          planAssetRetirement(effective, [...released, ...data.records], request),
          released, warnings, 'Retirement',
        ),
      );
    },
  };
}
