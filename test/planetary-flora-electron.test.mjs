import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { createServer } from 'vite';

test('real game flora collision', { timeout: 150_000 }, async () => {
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
    const output = await new Promise((resolve, reject) => {
      const child = spawn(
        electron,
        [
          fileURLToPath(
            new URL(
              '../test-support/floraCollisionElectron.cjs',
              import.meta.url,
            ),
          ),
          `http://127.0.0.1:${port}/test-support/flora-collision.html`,
        ],
        { env, windowsHide: true, timeout: 125_000 },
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
          : reject(new Error(`Electron exited ${code}:\n${stdout}\n${stderr}`)),
      );
    });
    const line = output
      .split(/\r?\n/)
      .find((item) => item.startsWith('FLORA_COLLISION_RESULT='));
    assert.ok(line, `Missing Electron result: ${output}`);
    const result = JSON.parse(line.slice('FLORA_COLLISION_RESULT='.length));
    assert.equal(result.multipartFloraParts, 3);
    assert.equal(result.multipartRockVertices, 336);
    assert.equal(result.multipartRockVertexColors, true);
    assert.equal(result.body, 'Velaorum V Boreal');
    assert.equal(result.treeForm, 'tree');
    assert.equal(result.treeVisible, true);
    assert.equal(result.groundForm, 'ground');
    assert.ok(
      result.positionError < 0.01,
      `Collider placement error: ${result.positionError}`,
    );
    assert.notEqual(result.treeGroups & result.characterGroups, 0);
    assert.equal(result.blocked.hitTarget, true, JSON.stringify(result));
    assert.equal(result.blocked.reprojected, true);
    assert.ok(result.blocked.distance < 3, JSON.stringify(result.blocked));
    assert.match(result.trunkHint, /^TREE: \d+ M AWAY/);
    assert.ok(
      result.withoutTrunk.distance > 5,
      JSON.stringify(result.withoutTrunk),
    );
    assert.equal(result.groundHasCollider, false);
    assert.ok(result.passable.distance > 5, JSON.stringify(result.passable));
    assert.ok(result.activeBeforeUnload > 0);
    assert.equal(result.unloaded, true);
    assert.equal(result.boardingTarget, true);
    assert.ok(result.activeBeforeBoarding > 0);
    assert.equal(result.boarded, true, JSON.stringify(result));
    assert.equal(result.clearedOnBoarding, true);
  } finally {
    await server.close();
  }
});
