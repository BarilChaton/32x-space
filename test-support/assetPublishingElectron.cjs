const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app
  .whenReady()
  .then(async () => {
    const { url, root, preload } = JSON.parse(
      process.env.SPACE_PUBLISHING_TEST,
    );
    const moduleAt = (filename) =>
      import(
        pathToFileURL(path.join(__dirname, '..', 'src', 'main', filename)).href
      );
    const { createAssetPublisher } = await moduleAt('assetPublisher.js');
    const { createAssetFiles } = await moduleAt('assetFiles.js');
    const publisher = createAssetPublisher({
      sourceRoot: root,
      isPackaged: false,
    });
    const window = new BrowserWindow({
      width: 1280,
      height: 900,
      show: false,
      webPreferences: {
        preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    let imported = 0;
    let saved = 0;
    const categories = ['rocks', 'flora', 'cockpits', 'ships'];
    const files = createAssetFiles(
      {
        showOpenDialog: async () => ({
          canceled: false,
          filePaths: [path.join(root, `${categories[imported++]}.json`)],
        }),
        showSaveDialog: async () => ({
          canceled: false,
          filePath: path.join(root, `export-${saved++}.json`),
        }),
      },
      () => window,
    );
    const secure =
      (operation) =>
      (event, ...args) => {
        if (
          event.sender !== window.webContents ||
          event.senderFrame !== window.webContents.mainFrame
        )
          throw new Error('Asset file access denied.');
        return operation(...args);
      };
    ipcMain.handle(
      'assets:open',
      secure(() => files.open()),
    );
    ipcMain.handle(
      'assets:save',
      secure((document) => files.save(document)),
    );
    ipcMain.handle(
      'assets:publish-status',
      secure(() => publisher.status()),
    );
    ipcMain.handle(
      'assets:publish',
      secure((document, settings) => publisher.publish(document, settings)),
    );
    await window.loadURL(url);
    const messages = await window.webContents.executeJavaScript(
      'window.runPublishing()',
    );
    const catalogue = JSON.parse(
      await fs.readFile(
        path.join(root, 'src', 'game', 'assets', 'officialCatalogue.json'),
        'utf8',
      ),
    );
    const exports = await Promise.all(
      categories.map((_, index) =>
        fs
          .readFile(path.join(root, `export-${index}.json`), 'utf8')
          .then(JSON.parse),
      ),
    );
    console.log(
      `ASSET_PUBLISHING=${JSON.stringify({ messages, catalogue, exports })}`,
    );
    window.destroy();
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
