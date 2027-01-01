const { app, BrowserWindow } = require('electron');
const path = require('node:path');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'planetaryExplorationSavePreload.cjs'),
      backgroundThrottling: false,
      offscreen: true,
    },
  });
  try {
    await window.loadURL(process.argv[2]);
    const result = await window.webContents.executeJavaScript(`
      (async () => {
        const $ = (selector) => document.querySelector(selector);
        const wait = async (predicate, label) => {
          const end = performance.now() + 60000;
          while (!predicate() && performance.now() < end)
            await new Promise(resolve => setTimeout(resolve, 50));
          if (!predicate()) throw new Error('Timed out: ' + label + ' / ' + $('#new-game-settings output').textContent);
        };
        await wait(() => !$('#main-menu').hidden, 'main menu');
        $('#main-menu-new').click();
        const mainOpened = !$('#new-game-settings').hidden;
        const defaultCount = $('#new-game-count').value;
        $('#new-game-back').click();
        const mainBack = $('#new-game-settings').hidden && !$('#main-menu').hidden;
        $('#main-menu-new').click();
        $('#new-game-count').value = '1499';
        $('#new-game-settings form').requestSubmit();
        const invalid = $('#new-game-settings output').textContent;
        $('#new-game-seed').value = 'electron-user-seed';
        $('#new-game-count').value = '1500';
        const requestFrame = window.requestAnimationFrame;
        window.requestAnimationFrame = () => { throw new Error('test startup failure'); };
        $('#new-game-settings form').requestSubmit();
        window.requestAnimationFrame = requestFrame;
        await wait(() => $('#new-game-settings output').textContent.startsWith('START FAILED'), 'startup error');
        const recoveredFromError = !$('#new-game-settings').hidden &&
          !$('#new-game-settings [type="submit"]').disabled && !$('#new-game-back').disabled;
        const firstStart = performance.now();
        $('#new-game-settings form').requestSubmit();
        const loading = $('#new-game-settings output').textContent;
        await wait(() => $('#new-game-settings').hidden || $('#new-game-settings output').textContent.startsWith('START FAILED'), 'start game');
        if (!$('#new-game-settings').hidden) throw new Error($('#new-game-settings output').textContent);
        const firstStartupMs = Math.round(performance.now() - firstStart);
        const started = !$('#main-menu').hidden ? false : !!$('.navigation-hud--game');
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
        await wait(() => !$('.game-pause-overlay').hidden, 'pause');
        $('#new-game-button').click();
        const inGameOpened = !$('#new-game-settings').hidden;
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
        const escapeBack = $('#new-game-settings').hidden && !$('.game-pause-overlay').hidden;
        $('#new-game-button').click();
        Object.defineProperty(navigator, 'getGamepads', {
          configurable: true,
          value: () => [{ connected: true, mapping: 'standard', axes: [0, 0],
            buttons: Array.from({ length: 16 }, (_, index) => ({ value: index === 1 ? 1 : 0 })) }],
        });
        await wait(() => $('#new-game-settings').hidden, 'gamepad back');
        delete navigator.getGamepads;
        const inGameBack = $('#new-game-settings').hidden && !$('.game-pause-overlay').hidden &&
          $('#planetary-terrain-seed').value === 'electron-user-seed';
        $('#planetary-save-slot').value = 'planetary-1';
        $('#planetary-save').click();
        await wait(() => !$('#planetary-save').disabled, 'save');
        const saved = await window.saveSlots.read('planetary-1');
        const saveStatus = $('#planetary-save-status').textContent;
        $('#new-game-button').click();
        $('#new-game-seed').value = 'replacement';
        $('#new-game-count').value = '2500';
        const secondStart = performance.now();
        $('#new-game-settings form').requestSubmit();
        await wait(() => $('#new-game-settings').hidden || $('#new-game-settings output').textContent.startsWith('START FAILED'), 'replacement');
        if (!$('#new-game-settings').hidden) throw new Error($('#new-game-settings output').textContent);
        const defaultStartupMs = Math.round(performance.now() - secondStart);
        const replaced = $('#planetary-terrain-seed').value === 'replacement';
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
        await wait(() => !$('.game-pause-overlay').hidden, 'pause after replacement');
        $('#planetary-load').click();
        await wait(() => !$('#planetary-load').disabled, 'load');
        const loadStatus = $('#planetary-save-status').textContent;
        const restoredSeed = $('#planetary-terrain-seed').value;
        return { mainOpened, defaultCount, mainBack, invalid, recoveredFromError, loading, firstStartupMs, started,
          inGameOpened, escapeBack, inGameBack, saveStatus, savedSeed: saved.manifest.masterSeed,
          savedCount: saved.manifest.configuration.starSystemCount,
          savedRule: saved.gameState.startingSystemVersion,
          savedShipSeed: saved.gameState.playerShip.design.seed, replaced, defaultStartupMs, loadStatus, restoredSeed };
      })()
    `);
    console.log(`NEW_GAME_RESULT=${JSON.stringify(result)}`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
