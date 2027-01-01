import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { build, createServer } from 'vite';
import official from '../src/game/assets/officialAssets.json' with { type: 'json' };
import initial from '../src/game/assets/officialCatalogue.json' with { type: 'json' };
import { loadAssetCatalogue } from '../src/game/assets/assetCatalogue.js';
import phantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };
import { editablePartMesh } from '../src/game/editor/partGeometry.js';
import { applyVertexTransform } from '../src/game/editor/assetEditor.js';

test(
  'Electron editor imports, validates, publishes four categories, revises and exports through isolated preload IPC',
  { timeout: 60000 },
  async (t) => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), '32x-publish-electron-'),
    );
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const assets = path.join(root, 'src', 'game', 'assets');
    await fs.mkdir(assets, { recursive: true });
    await fs.writeFile(
      path.join(assets, 'officialAssets.json'),
      JSON.stringify(official),
    );
    await fs.writeFile(
      path.join(assets, 'officialCatalogue.json'),
      JSON.stringify(initial),
    );
    const designs = ['rocks', 'flora', 'cockpits', 'ships'].map((category) => {
      const document = structuredClone(
        category === 'ships' ? phantom : official.find(
          (asset) =>
            asset.category === category &&
            asset.compatibility.usage ===
              {
                rocks: 'surface-rock-v2',
                flora: 'visual-flora-v2',
                cockpits: 'ship-cockpit-v1',
              }[category],
        ).document,
      );
      document.id = `electron-${category}`;
      const part = document.parts.find((item) => !item.instrument);
      const mesh = editablePartMesh(part);
      if (category === 'ships') {
        for (const offset of [2, 6, 10]) {
          const [a, b, d] = mesh.triangles[offset];
          const [, , c] = mesh.triangles[offset + 1];
          mesh.triangles[offset] = [a, b, c];
          mesh.triangles[offset + 1] = [b, d, c];
        }
      }
      mesh.vertices[0][0] += 0.01;
      applyVertexTransform(document, { userData: { partId: part.id, meshData: mesh } });
      return document;
    });
    await Promise.all(
      designs.map((document) =>
        fs.writeFile(
          path.join(root, `${document.category}.json`),
          JSON.stringify(document),
        ),
      ),
    );
    await build({
      configFile: false,
      logLevel: 'error',
      build: {
        outDir: path.join(root, 'preload'),
        lib: {
          entry: fileURLToPath(new URL('../src/preload.js', import.meta.url)),
          formats: ['cjs'],
          fileName: () => 'preload.cjs',
        },
        rolldownOptions: { external: ['electron'] },
      },
    });
    const server = await createServer({
      configFile: fileURLToPath(
        new URL('../vite.renderer.config.mjs', import.meta.url),
      ),
      root: fileURLToPath(new URL('../', import.meta.url)),
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    try {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      env.SPACE_PUBLISHING_TEST = JSON.stringify({
        url: `http://127.0.0.1:${server.httpServer.address().port}/test-support/asset-publishing.html`,
        root,
        preload: path.join(root, 'preload', 'preload.cjs'),
      });
      const output = await new Promise((resolve, reject) => {
        const child = spawn(
          electron,
          [
            fileURLToPath(
              new URL(
                '../test-support/assetPublishingElectron.cjs',
                import.meta.url,
              ),
            ),
          ],
          { env, windowsHide: true, timeout: 45000 },
        );
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => {
          stdout += data;
        });
        child.stderr.on('data', (data) => {
          stderr += data;
        });
        child.on('error', reject);
        child.on('exit', (code) =>
          code === 0
            ? resolve(stdout)
            : reject(
                new Error(`Electron exited ${code}:\n${stdout}\n${stderr}`),
              ),
        );
      });
      const line = output
        .split(/\r?\n/)
        .find((item) => item.startsWith('ASSET_PUBLISHING='));
      assert.ok(line, output);
      const result = JSON.parse(line.slice('ASSET_PUBLISHING='.length));
      assert.equal(result.messages.length, 5);
      for (const message of result.messages)
        assert.match(
          message,
          /^Published: electron-(rocks|flora|cockpits|ships)@[12]; catalogue \d+; package 32x-space-official/,
        );
      assert.deepEqual(result.exports, designs);
      assert.equal(result.catalogue.records.length, initial.records.length + 5);
      const current = loadAssetCatalogue(
        result.catalogue.currentVersion,
        [...official, ...result.catalogue.records],
        result.catalogue,
      );
      assert.equal(
        current.find((asset) => asset.id === 'electron-rocks').version,
        '2',
      );
      assert.equal(
        current.find((asset) => asset.id === 'electron-flora').version,
        '1',
      );
      assert.equal(
        current.find((asset) => asset.id === 'electron-cockpits').version,
        '1',
      );
      assert.deepEqual(
        current.find((asset) => asset.id === 'electron-ships').compatibility,
        { usage: 'ship-exterior-v1', floraAppearanceVersions: [],
          shipFamilies: ['articulated-striker'], preserveAuthoredColors: true },
      );
      assert.deepEqual(
        loadAssetCatalogue(
          '7',
          [...official, ...result.catalogue.records],
          result.catalogue,
        ),
        loadAssetCatalogue('7'),
      );
    } finally {
      await server.close();
    }
  },
);
