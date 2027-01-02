import assert from 'node:assert/strict';
import test from 'node:test';
import { Engine } from '../src/engine/core/engine.js';
import { toggleNativeFullscreen } from '../src/main/windowControls.js';

function windowFixture() {
  const window = {
    webContents: { mainFrame: {} },
    fullscreen: false,
    isDestroyed: () => false,
    isFullScreen() { return this.fullscreen; },
    setFullScreen(enabled) { this.fullscreen = enabled; },
  };
  const event = {
    sender: window.webContents,
    senderFrame: window.webContents.mainFrame,
  };
  return { window, event };
}

test('native fullscreen enters and exits using the application window state', () => {
  const { window, event } = windowFixture();
  toggleNativeFullscreen(window, event);
  assert.equal(window.fullscreen, true);
  toggleNativeFullscreen(window, event);
  assert.equal(window.fullscreen, false);
});

test('native fullscreen rejects other windows, subframes and destroyed windows', () => {
  const { window, event } = windowFixture();
  for (const invalid of [
    { ...event, sender: {} },
    { ...event, senderFrame: {} },
  ]) {
    assert.throws(() => toggleNativeFullscreen(window, invalid), /access denied/);
    assert.equal(window.fullscreen, false);
  }
  window.isDestroyed = () => true;
  assert.throws(() => toggleNativeFullscreen(window, event), /access denied/);
  assert.throws(() => toggleNativeFullscreen(null, event), /access denied/);
});

test('engine delegates fullscreen to the host and preserves host failures', async () => {
  const { window, event } = windowFixture();
  const engine = {
    fullscreenHandler: async () => toggleNativeFullscreen(window, event),
  };
  await Engine.prototype.toggleFullscreen.call(engine);
  assert.equal(window.fullscreen, true);
  await Engine.prototype.toggleFullscreen.call(engine);
  assert.equal(window.fullscreen, false);
  const failure = new Error('Native fullscreen failed');
  engine.fullscreenHandler = async () => { throw failure; };
  await assert.rejects(Engine.prototype.toggleFullscreen.call(engine), error => error === failure);
});

test('engine retains browser fullscreen when no host handler is supplied', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const document = {
    fullscreenElement: null,
    documentElement: {
      async requestFullscreen() { document.fullscreenElement = this; },
    },
    async exitFullscreen() { this.fullscreenElement = null; },
  };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const engine = { fullscreenHandler: null };
  await Engine.prototype.toggleFullscreen.call(engine);
  assert.equal(document.fullscreenElement, document.documentElement);
  await Engine.prototype.toggleFullscreen.call(engine);
  assert.equal(document.fullscreenElement, null);
});
