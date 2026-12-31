import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import electron from 'electron';
import { revealWhenReady } from '../src/main/startupWindow.js';

function fakeWindow() {
  const window = new EventEmitter();
  window.webContents = new EventEmitter();
  window.shows = 0;
  window.isDestroyed = () => false;
  window.isVisible = () => window.shows > 0;
  window.show = () => {
    window.shows += 1;
  };
  return window;
}

function start(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const window = fakeWindow();
  const failures = [];
  revealWhenReady(window, {
    onFailure: (message) => failures.push(message),
    timeoutMs: 1000,
  });
  return { window, failures };
}

test('window stays hidden until its first paint', (t) => {
  const { window, failures } = start(t);
  assert.equal(window.shows, 0);
  window.webContents.emit('dom-ready');
  assert.equal(window.shows, 0);
  window.emit('ready-to-show');
  t.mock.timers.tick(1000);
  assert.equal(window.shows, 1);
  assert.deepEqual(failures, []);
});

test('a parsed page without a paint signal is shown after the timeout', (t) => {
  const { window, failures } = start(t);
  window.webContents.emit('dom-ready');
  t.mock.timers.tick(1000);
  assert.equal(window.shows, 1);
  assert.deepEqual(failures, []);
});

test('a page that never loads is reported', (t) => {
  const { window, failures } = start(t);
  t.mock.timers.tick(1000);
  assert.equal(window.shows, 0);
  assert.equal(failures.length, 1);
});

test('main-frame load failures are reported once', (t) => {
  const { window, failures } = start(t);
  const failLoad = (code, isMainFrame) =>
    window.webContents.emit(
      'did-fail-load', {}, code, 'ERR', 'url', isMainFrame,
    );
  failLoad(-3, true);
  failLoad(-6, false);
  assert.deepEqual(failures, []);
  failLoad(-6, true);
  window.emit('ready-to-show');
  t.mock.timers.tick(1000);
  assert.equal(failures.length, 1);
  assert.equal(window.shows, 0);
});

test('preload errors and renderer crashes are reported', (t) => {
  const { window, failures } = start(t);
  window.webContents.emit('render-process-gone', {}, { reason: 'clean-exit' });
  assert.deepEqual(failures, []);
  window.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.match(failures[0], /crashed/);

  const second = fakeWindow();
  revealWhenReady(second, { onFailure: (message) => failures.push(message) });
  second.webContents.emit('preload-error', {}, 'preload', new Error('bridge'));
  assert.match(failures[1], /bridge/);
  second.emit('closed');
});

test(
  'loading screen is styled without the bundle and shows startup errors',
  { timeout: 30_000 },
  async () => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const { stdout } = await promisify(execFile)(
      electron,
      [fileURLToPath(
        new URL('../test-support/bootScreenElectron.cjs', import.meta.url),
      )],
      { env, timeout: 20_000, windowsHide: true },
    );
    const line = stdout
      .split(/\r?\n/)
      .find((entry) => entry.startsWith('BOOT_SCREEN='));
    const { loading, ready, thrown, missing } = JSON.parse(
      line.slice('BOOT_SCREEN='.length),
    );

    assert.equal(loading.covers, true);
    assert.equal(loading.onTop, true);
    assert.equal(loading.background, 'rgb(5, 7, 13)');
    assert.equal(loading.actions, 'none');
    assert.equal(ready.present, false);
    for (const failure of [thrown, missing]) {
      assert.equal(failure.present, true);
      assert.match(failure.status, /^STARTUP FAILED/);
      assert.notEqual(failure.actions, 'none');
    }
    assert.match(thrown.status, /renderer broke/);
  },
);
