const { app, BrowserWindow } = require('electron');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const html = readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const bundleTag = '<script type="module" src="/src/renderer.js"></script>';

const snapshot = `(() => {
  const screen = document.querySelector('#boot-screen');
  if (!screen) return { present: false };
  const style = getComputedStyle(screen);
  const bounds = screen.getBoundingClientRect();
  return {
    present: true,
    covers: bounds.left === 0 && bounds.top === 0 &&
      Math.abs(bounds.width - innerWidth) < 1 &&
      Math.abs(bounds.height - innerHeight) < 1,
    onTop: screen.contains(document.elementFromPoint(5, 5)),
    background: style.backgroundColor,
    status: document.querySelector('#boot-status').textContent,
    actions: getComputedStyle(document.querySelector('#boot-actions')).display,
  };
})()`;

async function run(window, bundle, complete) {
  const page = html.replace(bundleTag, () => bundle);
  await window.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(page)}`,
  );
  if (complete) {
    await window.webContents.executeJavaScript('window.bootScreen.complete()');
  }
  return window.webContents.executeJavaScript(snapshot);
}

app.whenReady().then(async () => {
  if (!html.includes(bundleTag)) throw new Error('Bundle tag not found.');
  const window = new BrowserWindow({ show: false });
  const report = {
    loading: await run(window, '', false),
    ready: await run(window, '', true),
    thrown: await run(
      window,
      '<script type="module">throw new Error("renderer broke")</script>',
      true,
    ),
    missing: await run(
      window,
      '<script type="module" src="data:text/plain,nope"></script>',
      true,
    ),
  };
  console.log(`BOOT_SCREEN=${JSON.stringify(report)}`);
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
