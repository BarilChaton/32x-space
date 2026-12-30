const { app, BrowserWindow } = require('electron');
const { readFileSync } = require('node:fs');
const path = require('node:path');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true, contextIsolation: true },
  });
  try {
    const css = readFileSync(
      path.join(__dirname, '..', 'src', 'index.css'),
      'utf8',
    );
    const html = `<style>${css}</style>
      <main id="game">
        <section class="hud"><header class="hud-header">
          <div id="title">TITLE</div><div class="hud-controls">CONTROLS</div>
        </header></section>
        <section class="navigation-hud">
          <div class="navigation-hud__markers">TARGET</div>
          <div class="mouse-steering-indicator">STEERING</div>
          <div class="game-transition">TRANSITION</div>
          <div class="navigation-hud__rail">
            <output class="planetary-walk-hud">EXIT SHIP</output>
            <output class="navigation-hud__cockpit-warning">WARNING</output>
            <output class="navigation-hud__travel">TRAVEL</output>
            <output class="navigation-hud__readout">READOUT</output>
            <output class="navigation-hud__device">DEVICE</output>
            <output class="navigation-hud__hint">HELP</output>
            <button class="navigation-hud__clear">CLEAR</button>
          </div>
        </section>
      </main>`;
    await window.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
    );
    const result = await window.webContents.executeJavaScript(`(() => {
      const root = document.querySelector('.navigation-hud');
      const game = document.querySelector('#game');
      const selectors = {
        title: '#title', travel: '.navigation-hud__travel',
        readout: '.navigation-hud__readout', device: '.navigation-hud__device',
        help: '.navigation-hud__hint', clear: '.navigation-hud__clear',
        prompt: '.planetary-walk-hud', warning: '.navigation-hud__cockpit-warning',
        markers: '.navigation-hud__markers', steering: '.mouse-steering-indicator',
        transition: '.game-transition',
      };
      const snapshot = () => Object.fromEntries(Object.entries(selectors).map(([name, selector]) =>
        [name, document.querySelector(selector).getClientRects().length > 0]));
      const chase = snapshot();
      chase.railPointerEvents = getComputedStyle(document.querySelector('.navigation-hud__rail')).pointerEvents;
      root.classList.add('navigation-hud--cockpit');
      game.classList.add('is-cockpit-view');
      const cockpit = snapshot();
      cockpit.railPointerEvents = getComputedStyle(document.querySelector('.navigation-hud__rail')).pointerEvents;
      root.classList.remove('navigation-hud--cockpit');
      game.classList.remove('is-cockpit-view');
      const walking = snapshot();
      walking.railPointerEvents = getComputedStyle(document.querySelector('.navigation-hud__rail')).pointerEvents;
      return { chase, cockpit, walking };
    })()`);
    console.log(`COCKPIT_HUD=${JSON.stringify(result)}`);
    app.quit();
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
