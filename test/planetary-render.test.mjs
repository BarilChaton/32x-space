import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

test(
  'rendered planetary terrain occludes background stars and conserves visible coverage',
  { timeout: 360_000 },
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
                '../test-support/planetaryRenderElectron.cjs',
                import.meta.url,
              ),
            ),
            `http://127.0.0.1:${address.port}/test-support/planetary-render.html`,
          ],
          { env: environment, windowsHide: true },
        );
        let output = '';
        let errors = '';
        const timeout = setTimeout(() => {
          child.kill();
          reject(
            new Error(
              `Electron rendering regression timed out.\n${output}\n${errors}`,
            ),
          );
        }, 330_000);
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
          const line = output
            .split(/\r?\n/)
            .find((entry) => entry.startsWith('TERRAIN_RENDER_RESULT='));
          if (code !== 0 || !line) {
            reject(
              new Error(
                `Electron rendering regression failed (${code}).\n${output}\n${errors}`,
              ),
            );
          } else {
            resolve(JSON.parse(line.slice('TERRAIN_RENDER_RESULT='.length)));
          }
        });
      });
      assert.ok(result.orbitOcclusion.centralUnobstructedStars > 0);
      assert.equal(result.orbitOcclusion.centralStars, 0);
      assert.ok(
        result.orbitOcclusion.visibleStars > 0,
        'off-limb stars must remain visible',
      );
      assert.ok(result.nearOcclusion.unobstructedStars > 100);
      assert.equal(
        result.nearOcclusion.visibleStars,
        0,
        'solid terrain must hide every background star',
      );
      assert.ok(result.near.maximumVertexSpacingMetres >= 1);
      assert.ok(result.near.maximumVertexSpacingMetres <= 5);
      assert.equal(result.near.pendingRefinementTasks, 0);
      assert.equal(result.cullingPixelDifferences, 0);
      assert.equal(
        result.obliqueUncoveredPixels,
        0,
        'the oblique foreground must remain solid at screenshot resolution',
      );
      assert.equal(
        result.uncoveredPixels,
        0,
        'approach and retreat must retain solid foreground coverage',
      );
      assert.equal(
        result.nearUncoveredPixels,
        0,
        'the entire nadir surface view must be covered',
      );
      assert.equal(result.resourcesAfterDisposal, 0);
      assert.ok(result.colliderCount > 0);
      assert.match(result.colliderProbe, /^HIT /);
      assert.equal(result.colliderError, null);
      assert.ok(result.colliderPixelDifferences > 0);
      assert.equal(result.collisionWorldDisposed, true);
      assert.equal(result.collisionPhysicsDisposed, true);
      assert.equal(result.colliderSwitchClean, true);
      assert.ok(result.surfaceMovementMetres > 0.5);
      assert.equal(result.surfaceGrounded, true);
      assert.ok(result.surfacePixelDifferences > 0);
      assert.equal(result.surfaceExitClean, true);
      assert.equal(result.repeatedSurfaceEntry, true);
      assert.ok(result.maximumSprintSpeed > 4);
      assert.equal(result.surfaceCrouched, true);
      assert.ok(result.surfaceJumpMetres > 0.2);
      assert.ok(
        result.atmospherePixelDifferences > 100,
        'atmospheric scattering must alter the rendered view',
      );
      assert.ok(
        result.atmosphereDayNightDifferences > 100,
        'scattering must respond to the stellar direction',
      );
      assert.ok(
        result.outsideAtmosphereDifferences > 100,
        'scattering must be visible from outside the atmosphere',
      );
      const { day, night, haze } = result.atmosphereBoundary;
      assert.ok(
        day < 2 && night < 2,
        `crossing the atmosphere top must not pop (${day}, ${night})`,
      );
      assert.ok(haze > 1, `terrain haze must reach the ground (${haze})`);
      assert.ok(
        result.atmosphereExtinctionPixels > 100,
        'atmosphere must attenuate the background',
      );
      assert.equal(result.atmosphereDensityMatchesReference, true);
      assert.ok(
        result.cameraRadialUpDot > 0.9,
        'camera orientation must follow local radial up',
      );
      assert.equal(result.dayCycleEndpointDifference, 0);
      assert.ok(
        result.dayCycleMaximumStep < 80,
        'sky brightness must change gradually across the full rotation',
      );
      assert.equal(result.airlessSwitchClean, true);
      assert.equal(result.atmosphereRecreated, true);
    } finally {
      await server.close();
    }
  },
);
