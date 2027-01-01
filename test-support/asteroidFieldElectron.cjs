const { app, BrowserWindow } = require('electron');
const os = require('node:os');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    width: 640,
    height: 360,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      offscreen: true,
    },
  });
  try {
    await window.loadURL(process.argv[2]);
    const result = await window.webContents.executeJavaScript(
      'window.asteroidGpuProbe',
    );
    console.log(
      `ASTEROID_RENDER_RESULT=${JSON.stringify({
        ...result,
        cpu: os.cpus()[0].model,
        ramGiB: os.totalmem() / 2 ** 30,
      })}`,
    );
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
