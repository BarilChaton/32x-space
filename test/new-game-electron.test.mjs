import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

test(
  'main and paused new-game settings, confirmation and save/load work in Electron',
  { timeout: 240_000 },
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
            new URL('../test-support/newGameElectron.cjs', import.meta.url),
          ),
          `http://127.0.0.1:${server.httpServer.address().port}/`,
        ],
        { env, windowsHide: true, timeout: 220_000 },
      );
      const prefix = 'NEW_GAME_RESULT=';
      const line = stdout
        .split(/\r?\n/)
        .find((item) => item.startsWith(prefix));
      assert.ok(line, stdout);
      const result = JSON.parse(line.slice(prefix.length));
      t.diagnostic(
        `Electron full startup at 1500 systems: ${result.firstStartupMs} ms`,
      );
      t.diagnostic(
        `Electron full startup at 2500 systems: ${result.defaultStartupMs} ms`,
      );
      assert.equal(result.mainOpened, true);
      assert.equal(result.defaultCount, '2500');
      assert.equal(result.mainBack, true);
      assert.match(result.invalid, /whole number/);
      assert.equal(result.recoveredFromError, true);
      assert.match(result.loading, /GENERATING/);
      assert.equal(result.started, true);
      assert.equal(result.inGameOpened, true);
      assert.equal(result.escapeBack, true);
      assert.equal(result.inGameBack, true);
      assert.match(result.saveStatus, /^SAVED /);
      assert.equal(result.savedSeed, 'electron-user-seed');
      assert.equal(result.savedCount, 1500);
      assert.equal(result.savedRule, '5');
      assert.equal(result.savedShipSeed, 'electron-user-seed:player-ship');
      assert.equal(result.replaced, true);
      assert.match(result.loadStatus, /^LOADED /);
      assert.equal(result.restoredSeed, 'electron-user-seed');
    } finally {
      await server.close();
    }
  },
);
