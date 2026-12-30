import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

test(
  'stellar shaders render an animated surface, distant flare and depth occlusion',
  { timeout: 60_000 },
  async () => {
    const server = await createServer({
      configFile: false,
      root: fileURLToPath(new URL('../', import.meta.url)),
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    try {
      const address = server.httpServer.address();
      const environment = { ...process.env };
      delete environment.ELECTRON_RUN_AS_NODE;
      const result = await new Promise((resolve, reject) => {
        const child = spawn(
          electron,
          [
            fileURLToPath(
              new URL(
                '../test-support/stellarRenderElectron.cjs',
                import.meta.url,
              ),
            ),
            `http://127.0.0.1:${address.port}/test-support/stellar-render.html`,
          ],
          { env: environment, windowsHide: true },
        );
        let output = '';
        let errors = '';
        const timeout = setTimeout(() => {
          child.kill();
          reject(new Error('Stellar renderer process timed out.'));
        }, 45_000);
        child.stdout.on('data', (data) => (output += data));
        child.stderr.on('data', (data) => (errors += data));
        child.on('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        child.on('exit', (code) => {
          clearTimeout(timeout);
          const line = output
            .split(/\r?\n/)
            .find((entry) => entry.startsWith('STELLAR_RENDER_RESULT='));
          if (code !== 0 || !line)
            reject(
              new Error(
                `Stellar render failed (${code}).\n${output}\n${errors}`,
              ),
            );
          else resolve(JSON.parse(line.slice('STELLAR_RENDER_RESULT='.length)));
        });
      });
      assert.ok(result.close.lit > 10_000);
      assert.ok(result.close.colors > 8);
      assert.ok(result.haloDifferences > 10, 'close corona must be visible');
      assert.ok(result.animationDifferences > 100);
      assert.equal(result.repeatDifferences, 0);
      assert.ok(
        result.far.lit > 10,
        'distant glow and flare extend beyond the point',
      );
      assert.ok(
        result.flareAxis > result.flareDiagonal,
        'distant flare must be brighter on its cross axis than the diagonal',
      );
      assert.equal(result.occluded.lit, 0);
    } finally {
      await server.close();
    }
  },
);
