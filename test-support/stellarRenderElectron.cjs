const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: true,
    },
  });
  try {
    await window.loadURL(process.argv[2]);
    const result = await window.webContents.executeJavaScript(`
      new Promise((resolve, reject) => {
        const start = Date.now();
        function check() {
          if (window.stellarRenderResult) resolve(window.stellarRenderResult);
          else if (Date.now() - start > 30000) reject(new Error('Stellar render timed out'));
          else setTimeout(check, 50);
        }
        check();
      })
    `);
    console.log(`STELLAR_RENDER_RESULT=${JSON.stringify(result)}`);
    app.exit(result.error ? 1 : 0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
