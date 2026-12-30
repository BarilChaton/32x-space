import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

test(
  'cockpit HUD hides readouts but retains prompts and restores them on exit',
  { timeout: 30_000 },
  async () => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(
      electron,
      [
        fileURLToPath(
          new URL('../test-support/cockpitHudElectron.cjs', import.meta.url),
        ),
      ],
      { env, windowsHide: true },
    );
    let output = '';
    let errors = '';
    child.stdout.on('data', (data) => {
      output += data;
    });
    child.stderr.on('data', (data) => {
      errors += data;
    });
    const timer = setTimeout(() => child.kill(), 20_000);
    let code;
    try {
      code = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', resolve);
      });
    } finally {
      clearTimeout(timer);
    }
    assert.equal(code, 0, errors);
    const line = output
      .split(/\r?\n/)
      .find((entry) => entry.startsWith('COCKPIT_HUD='));
    assert.ok(line, errors);
    const { chase, cockpit, walking } = JSON.parse(
      line.slice('COCKPIT_HUD='.length),
    );
    for (const name of [
      'title',
      'travel',
      'readout',
      'device',
      'help',
      'clear',
    ]) {
      assert.equal(chase[name], true, name);
      assert.equal(cockpit[name], false, name);
      assert.equal(walking[name], true, name);
    }
    for (const name of ['prompt', 'markers', 'steering', 'transition']) {
      assert.equal(cockpit[name], true, name);
    }
    assert.equal(chase.warning, false);
    assert.equal(cockpit.warning, true);
    assert.equal(walking.warning, false);
    assert.equal(chase.railPointerEvents, 'auto');
    assert.equal(cockpit.railPointerEvents, 'none');
    assert.equal(walking.railPointerEvents, 'auto');
  },
);
