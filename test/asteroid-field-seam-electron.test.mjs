import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

test(
  'local and distant asteroid sheets render without a seam',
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
          `http://127.0.0.1:${server.httpServer.address().port}/test-support/asteroid-field-seam.html`,
        ],
        { env, windowsHide: true, timeout: 100_000 },
      );
      const prefix = 'ASTEROID_RENDER_RESULT=';
      const line = stdout
        .split(/\r?\n/)
        .find((item) => item.startsWith(prefix));
      assert.ok(line, stdout);
      const result = JSON.parse(line.slice(prefix.length));
      t.diagnostic(
        JSON.stringify({
          oblique: result.oblique,
          blend: result.blend,
          away: result.away,
          distantRim: result.distantRim.slice(300, 341),
        }),
      );
      for (const view of [result.oblique, result.obliqueBelow]) {
        assert.equal(
          view.nearOverlap,
          0,
          'distant sheet must not leak into the local patch',
        );
        assert.ok(view.localOverlap > 600);
        assert.equal(view.aboveHorizon, 0);
      }
      assert.ok(result.down.both.every((value) => value > 0));
      assert.ok(result.oblique.both.every((value) => value > 0));
      assert.ok(result.blend.both.every((value) => value > 0));
      for (const index of [0, 6]) {
        assert.ok(result.blend.local[index] > 0);
        assert.ok(result.blend.distant[index] > 0);
      }
      assert.ok(result.away.distant.filter((value) => value > 0).length >= 5);
      for (const rim of [result.innerRim, result.outerRim]) {
        const centre = rim.slice(270, 370);
        const steps = centre
          .slice(1)
          .map((value, index) => Math.abs(value - centre[index]));
        assert.ok(Math.max(...steps) < 20, `hard rim: ${centre}`);
      }
      assert.ok(result.innerWide[500] > 30);
      assert.ok(result.outerWide[100] > 30);
      const distantRim = result.distantRim.slice(300, 341);
      const distantSteps = distantRim
        .slice(1)
        .map((value, index) => Math.abs(value - distantRim[index]));
      assert.ok(
        Math.max(...distantSteps) < 20,
        `hard distant rim: ${distantRim}`,
      );
      assert.ok(distantRim.at(-1) > 30);
    } finally {
      await server.close();
    }
  },
);
