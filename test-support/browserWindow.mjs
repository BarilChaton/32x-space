export function createBrowserWindow() {
  return Object.assign(new EventTarget(), {
    crypto: globalThis.crypto,
    navigator: globalThis.navigator,
    performance: globalThis.performance,
  });
}
