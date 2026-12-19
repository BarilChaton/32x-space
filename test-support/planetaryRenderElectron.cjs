const { app, BrowserWindow } = require('electron');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    useContentSize: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      offscreen: true,
    },
  });
  const captureFrame = async () => {
    await window.webContents.executeJavaScript(
      'new Promise(resolve => requestAnimationFrame(() => { const {demo,engine}=window.terrainInspection; demo.update(0); demo.updateStats(); engine.renderer.render(engine.scene); requestAnimationFrame(resolve); }))',
    );
    return new Promise((resolve, reject) => {
      const onPaint = (_event, _dirty, image) => {
        clearTimeout(timeout);
        resolve(image);
      };
      const timeout = setTimeout(() => {
        window.webContents.removeListener('paint', onPaint);
        reject(
          new Error('Timed out waiting for an Electron screenshot frame.'),
        );
      }, 10_000);
      window.webContents.once('paint', onPaint);
      window.webContents.invalidate();
    });
  };
  try {
    await window.loadURL(process.argv[2]);
    if (process.env.TERRAIN_PERFORMANCE_PROFILE) {
      const result = await window.webContents.executeJavaScript(
        `import('/test-support/planetaryRender.js').then(() => window.terrainInspection.runPerformanceBenchmark(${JSON.stringify(
          {
            continuousApproachOnly: Boolean(
              process.env.TERRAIN_CONTINUOUS_APPROACH_ONLY,
            ),
            approachProfile: process.env.TERRAIN_APPROACH_PROFILE ?? null,
          },
        )}))`,
      );
      console.log(`TERRAIN_PERFORMANCE_RESULT=${JSON.stringify(result)}`);
      app.exit(0);
      return;
    }
    const surfaceScreenshot = process.env.TERRAIN_SURFACE_SMOKE_SCREENSHOT;
    if (surfaceScreenshot) {
      await window.webContents.executeJavaScript(
        'window.terrainInspection.settle(2).then(() => window.terrainInspection.demo.spawnOnSurface())',
      );
      const image = await captureFrame();
      await writeFile(surfaceScreenshot, image.toPNG());
      await window.webContents.executeJavaScript(
        'window.terrainInspection.demo.returnToOrbit()',
      );
    }
    const screenshotDirectory = process.env.TERRAIN_SCREENSHOT_DIR;
    if (screenshotDirectory) {
      const measurements = [];
      for (const [altitude, label] of [
        [10_000_000, '10000km'],
        [1_000_000, '1000km'],
        [100_000, '100km'],
        [10_000, '10km'],
        [1_000, '1km'],
        [100, '100m'],
        [2, '2m'],
      ]) {
        const diagnostics = await window.webContents.executeJavaScript(
          `window.terrainInspection.settle(${altitude})`,
        );
        measurements.push(diagnostics);
        const image = await captureFrame();
        await writeFile(
          path.join(screenshotDirectory, `terrain-resolution-${label}.png`),
          image.toPNG(),
        );
      }
      await window.webContents.executeJavaScript(
        'window.terrainInspection.elements.wireframe.checked = true; new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      );
      const image = await captureFrame();
      await writeFile(
        path.join(screenshotDirectory, 'terrain-resolution-wireframe.png'),
        image.toPNG(),
      );
      await window.webContents.executeJavaScript(
        'window.terrainInspection.elements.wireframe.checked = false',
      );
      console.log(`TERRAIN_ALTITUDES=${JSON.stringify(measurements)}`);
    }
    const result = await window.webContents.executeJavaScript(
      "import('/test-support/planetaryRender.js').then(module => module.runRenderingRegression())",
    );
    console.log(`TERRAIN_RENDER_RESULT=${JSON.stringify(result)}`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
