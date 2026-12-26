import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

test(
  'planetary exploration starts and exits from the application button',
  { timeout: 150_000 },
  async () => {
    const server = await createServer({
      configFile: false,
      root: fileURLToPath(new URL('../', import.meta.url)),
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    try {
      const { port } = server.httpServer.address();
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const result = await new Promise((resolve, reject) => {
        const child = spawn(
          electron,
          [
            fileURLToPath(
              new URL(
                '../test-support/planetaryExplorationStartupElectron.cjs',
                import.meta.url,
              ),
            ),
            `http://127.0.0.1:${port}/`,
          ],
          { env, windowsHide: true },
        );
        let output = '';
        let errors = '';
        const timeout = setTimeout(() => {
          child.kill();
          reject(
            new Error(`Electron startup timed out.\n${output}\n${errors}`),
          );
        }, 120_000);
        child.stdout.on('data', (data) => {
          output += data;
        });
        child.stderr.on('data', (data) => {
          errors += data;
        });
        child.on('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        child.on('exit', (code) => {
          clearTimeout(timeout);
          const prefix = 'PLANETARY_EXPLORATION_STARTUP=';
          const line = output
            .split(/\r?\n/)
            .find((entry) => entry.startsWith(prefix));
          if (code !== 0 || !line) {
            reject(
              new Error(
                `Electron startup failed (${code}).\n${output}\n${errors}`,
              ),
            );
          } else {
            resolve(JSON.parse(line.slice(prefix.length)));
          }
        });
      });
      assert.equal(
        result.started,
        'EXIT PLANETARY EXPLORATION',
        result.errors.join('\n'),
      );
      assert.equal(result.panelVisible, true);
      assert.deepEqual(result.surfaceControls, {
        visible: true,
        label: 'EXPLORATION SAVE SLOT',
        save: 'SAVE FLIGHT/SHIP',
        load: 'LOAD FLIGHT/SHIP',
      });
      assert.equal(result.panelMinimize.collapsed.expanded, 'false');
      assert.equal(result.panelMinimize.collapsed.label, 'EXPAND');
      assert.equal(result.panelMinimize.collapsed.controlsHidden, true);
      assert.equal(result.panelMinimize.collapsed.overlayHidden, true);
      assert.equal(result.panelMinimize.collapsed.exitVisible, true);
      assert.ok(
        result.panelMinimize.collapsed.height <
          result.panelMinimize.expandedHeight,
      );
      assert.equal(result.panelMinimize.expanded, 'true');
      assert.equal(result.panelMinimize.label, 'MINIMIZE');
      assert.equal(result.panelMinimize.controlsVisible, true);
      assert.equal(result.panelMinimize.overlayRestored, true);
      assert.equal(result.panelMinimize.seed, 'retained value');
      assert.equal(result.layout.menuClosed, true);
      assert.equal(result.uiKeyBlocked, true);
      for (const layout of [
        result.layout.desktop,
        result.layout.small,
        result.layout.browserSmall,
      ]) {
        assert.deepEqual(layout, {
          separate: true,
          belowHeader: true,
          panelScrollable: true,
          withinGame: true,
        });
      }
      assert.ok(
        result.layout.reference.includes(`SURFACE ${result.layout.bodyName}`),
        result.layout.reference,
      );
      assert.equal(result.exited, 'PLANETARY EXPLORATION DEMO');
      assert.equal(result.restarted, 'EXIT PLANETARY EXPLORATION');
      assert.equal(result.pointerRequests, 1, 'canvas click captures mouse');
      assert.ok(result.speed > 0, `thrust should accelerate: ${result.speed}`);
      const altitude = result.scale.match(/SURFACE ALTITUDE ([\d.]+) (M|KM)/);
      assert.ok(altitude, `planetary altitude unavailable: ${result.scale}`);
      const altitudeMetres =
        Number(altitude[1]) * (altitude[2] === 'KM' ? 1_000 : 1);
      assert.ok(
        altitudeMetres >= 50_000 && altitudeMetres < 1_000_000,
        `expected a close, above-surface start: ${result.scale}`,
      );
      assert.equal(result.surfaceLoad.onFoot, true);
      assert.equal(result.surfaceLoad.input, 'demo.planetary-walk');
      assert.equal(result.surfaceLoad.time, 1234);
      assert.equal(result.surfaceLoad.body, result.surfaceLoad.expectedBody);
      assert.equal(
        result.surfaceLoad.system,
        result.surfaceLoad.expectedSystem,
      );
      assert.ok(result.surfaceLoad.positionError < 0.01);
      assert.equal(result.surfaceLoad.covered, true);
      assert.equal(result.surfaceLoad.landedAfterStep, true);
      assert.ok(
        result.surfaceLoad.stepDistance < 0.1,
        JSON.stringify(result.surfaceLoad),
      );
      assert.match(result.surfaceUi.loaded, /^LOADED PLANETARY-1/);
      assert.match(result.surfaceUi.saved, /^SAVED PLANETARY-1/);
      assert.match(
        result.surfaceUi.reloaded,
        /^LOADED PLANETARY-1/,
        result.surfaceUi.stats,
      );
      assert.equal(result.surfaceUi.onFoot, true);
      assert.equal(result.surfaceUi.system, result.surfaceLoad.expectedSystem);
      assert.equal(result.surfaceUi.seed, 'surface-load-test');
      assert.equal(result.surfaceUi.terrainVersion, '2');
      assert.deepEqual(result.errors, []);
    } finally {
      await server.close();
    }
  },
);
