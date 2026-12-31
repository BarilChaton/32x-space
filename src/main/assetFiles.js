import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { parseDocument, serializeDocument } from '../game/editor/design.js';

const MAX_BYTES = 2 * 1024 * 1024;
const filters = [{ name: '32X Space asset JSON', extensions: ['json'] }];

/** Dialog-selected asset files only; callers cannot supply filesystem paths. */
export function createAssetFiles(dialog, getWindow) {
  return {
    async open() {
      const result = await dialog.showOpenDialog(getWindow(), {
        title: 'Import asset design or part',
        properties: ['openFile'],
        filters,
      });
      if (result.canceled) return null;
      const handle = await open(result.filePaths[0], 'r');
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES)
          throw new RangeError(
            'Asset file must be a regular file no larger than 2 MB.',
          );
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let total = 0;
        while (total < buffer.length) {
          const { bytesRead } = await handle.read(
            buffer,
            total,
            buffer.length - total,
            total,
          );
          if (!bytesRead) break;
          total += bytesRead;
        }
        if (total > MAX_BYTES) throw new RangeError('Asset file exceeds 2 MB.');
        return parseDocument(buffer.subarray(0, total).toString('utf8'));
      } finally {
        await handle.close();
      }
    },
    async save(document) {
      const text = serializeDocument(document);
      if (Buffer.byteLength(text, 'utf8') > MAX_BYTES)
        throw new RangeError('Asset file exceeds 2 MB.');
      const result = await dialog.showSaveDialog(getWindow(), {
        title: 'Export asset design or part',
        defaultPath: '32x-asset.json',
        filters,
      });
      if (result.canceled) return false;
      const temporary = `${result.filePath}.${randomUUID()}.tmp`;
      let handle;
      try {
        handle = await open(temporary, 'wx', 0o600);
        await handle.writeFile(text, 'utf8');
        await handle.sync();
        await handle.close();
        handle = null;
        await rename(temporary, result.filePath);
      } catch (error) {
        if (handle) await handle.close();
        await rm(temporary, { force: true });
        throw error;
      }
      return true;
    },
  };
}
