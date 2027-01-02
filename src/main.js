import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import { createSaveStorage } from './main/saveStorage.js';
import { createAssetFiles } from './main/assetFiles.js';
import { createAssetPublisher } from './main/assetPublisher.js';
import { revealWhenReady } from './main/startupWindow.js';
import { toggleNativeFullscreen } from './main/windowControls.js';

const failStartup = (message) => {
  console.error(message);
  dialog.showErrorBox('32X Space could not start', message);
  app.quit();
};

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

const createWindow = () => {
  const isDebug = !app.isPackaged && process.env.SPACE_DEBUG === '1';

  // Start fullscreen normally, but keep the debug window windowed.
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    fullscreen: !isDebug,
    show: false,
    backgroundColor: '#05070d',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged && process.env.SPACE_DEBUG === '1',
    },
  });

  assetWindow = mainWindow;

  if (!app.isPackaged && process.env.SPACE_DEBUG === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  revealWhenReady(mainWindow, { onFailure: failStartup });

  // and load the index.html of the app.
  const loading = MAIN_WINDOW_VITE_DEV_SERVER_URL
    ? mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL)
    : mainWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
      );
  // Load failures are reported through did-fail-load.
  loading.catch(() => {});
};

let assetWindow = null;

const registerSaveHandlers = () => {
  const saves = createSaveStorage(app.getPath('userData'));
  ipcMain.handle('saves:list', () => saves.list());
  ipcMain.handle('saves:read', (_event, id) => saves.read(id));
  ipcMain.handle('saves:read-backup', (_event, id) => saves.readBackup(id));
  ipcMain.handle('saves:write', (_event, id, document) =>
    saves.write(id, document),
  );
  ipcMain.handle('saves:backup', (_event, id) => saves.backup(id));
  ipcMain.handle('saves:remove', (_event, id) => saves.remove(id));
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app
  .whenReady()
  .then(() => {
    registerSaveHandlers();
    const assetFiles = createAssetFiles(dialog, () => assetWindow);
    const assetPublisher = createAssetPublisher({
      sourceRoot: app.getAppPath(),
      isPackaged: app.isPackaged,
    });
    const requireAssetWindow = (event) => {
      if (
        !assetWindow ||
        event.sender !== assetWindow.webContents ||
        event.senderFrame !== assetWindow.webContents.mainFrame
      ) {
        throw new Error('Asset file access denied.');
      }
    };
    ipcMain.handle('assets:open', (event) => {
      requireAssetWindow(event);
      return assetFiles.open();
    });
    ipcMain.handle('assets:save', (event, document) => {
      requireAssetWindow(event);
      return assetFiles.save(document);
    });
    ipcMain.handle('assets:publish-status', (event) => {
      requireAssetWindow(event);
      return assetPublisher.status();
    });
    ipcMain.handle('assets:catalogue', (event) => {
      requireAssetWindow(event);
      return assetPublisher.browse();
    });
    ipcMain.handle('assets:publish', (event, document, settings) => {
      requireAssetWindow(event);
      return assetPublisher.publish(document, settings);
    });
    ipcMain.handle('assets:retire', (event, request) => {
      requireAssetWindow(event);
      return assetPublisher.retire(request);
    });
    ipcMain.on('app:quit', () => app.quit());
    ipcMain.handle('app:toggle-fullscreen', (event) =>
      toggleNativeFullscreen(assetWindow, event),
    );
    createWindow();

    // On OS X it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  })
  .catch((error) => failStartup(error.message));

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
