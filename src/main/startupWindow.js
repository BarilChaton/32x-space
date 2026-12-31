const ABORTED_LOAD = -3;

/**
 * Keeps a window created with `show: false` hidden until its first styled paint.
 * `onFailure(message)` is called at most once, for problems the page itself
 * cannot report.
 */
export function revealWhenReady(window, { onFailure, timeoutMs = 15000 }) {
  const { webContents } = window;
  let documentReady = false;
  let failed = false;

  const reveal = () => {
    clearTimeout(timer);
    if (!window.isDestroyed() && !window.isVisible()) window.show();
  };
  const fail = (message) => {
    clearTimeout(timer);
    if (failed || window.isDestroyed()) return;
    failed = true;
    onFailure(message);
  };
  const timer = setTimeout(() => {
    // A parsed document has its own loading screen, so it is safe to show.
    if (documentReady) reveal();
    else fail('The game interface did not load in time.');
  }, timeoutMs);

  window.once('ready-to-show', () => {
    if (!failed) reveal();
  });
  window.once('closed', () => clearTimeout(timer));
  webContents.once('dom-ready', () => {
    documentReady = true;
  });
  webContents.on(
    'did-fail-load',
    (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== ABORTED_LOAD) {
        fail(`The game interface could not be loaded: ${description} (${code}).`);
      }
    },
  );
  webContents.on('preload-error', (_event, _path, error) => {
    fail(`The desktop bridge failed to start: ${error.message}`);
  });
  webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') {
      fail(`The game window stopped unexpectedly (${details.reason}).`);
    }
  });
}
