import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

test(
  'asteroid instances produce visible pixels in Electron',
  { timeout: 120_000 },
  async (t) => {
    const server = await createServer({
      configFile: false,
      root: fileURLToPath(new URL('../', import.meta.url)),
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    try {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const { stdout } = await promisify(execFile)(
        electron,
        [
          fileURLToPath(
            new URL(
              '../test-support/asteroidFieldElectron.cjs',
              import.meta.url,
            ),
          ),
          `http://127.0.0.1:${server.httpServer.address().port}/test-support/asteroid-field-render.html`,
        ],
        { env, windowsHide: true, timeout: 100_000 },
      );
      const prefix = 'ASTEROID_RENDER_RESULT=';
      const line = stdout
        .split(/\r?\n/)
        .find((item) => item.startsWith(prefix));
      assert.ok(line, stdout);
      const result = JSON.parse(line.slice(prefix.length));
      assert.ok(
        result.changedPixels > 20,
        `Changed pixels: ${result.changedPixels}`,
      );
      assert.ok(result.abovePixels > 100, JSON.stringify(result));
      assert.ok(result.belowPixels > 100, JSON.stringify(result));
      assert.ok(result.edgePixels > 5, JSON.stringify(result));
      assert.ok(result.planetRingPixels > 100, JSON.stringify(result));
      assert.equal(result.occluderDifference, 0);
      assert.equal(result.nearSheet, 0);
      assert.ok(result.middleSheet > result.nearSheet, JSON.stringify(result));
      assert.ok(result.farSheet > result.middleSheet, JSON.stringify(result));
      t.diagnostic(JSON.stringify(result));
    } finally {
      await server.close();
    }
  },
);
