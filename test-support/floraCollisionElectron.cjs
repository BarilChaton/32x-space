const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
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
    const result = await window.webContents.executeJavaScript(`
      (async () => {
        const deadline = performance.now() + 30000;
        while (!window.floraCollisionProbe && performance.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 50));
        if (!window.floraCollisionProbe) throw new Error('Flora probe did not start');
        return await window.floraCollisionProbe;
      })()
    `);
    console.log(`FLORA_COLLISION_RESULT=${JSON.stringify(result)}`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
