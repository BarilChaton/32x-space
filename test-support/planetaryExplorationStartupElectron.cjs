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
        const errors = [];
        const originalError = console.error;
        console.error = (...args) => {
          errors.push(args.map(value => value?.stack ?? String(value)).join(' '));
          originalError.apply(console, args);
        };
        window.addEventListener('error', event => {
          errors.push(event.error?.stack ?? event.message);
        });
        window.addEventListener('unhandledrejection', event => {
          errors.push(event.reason?.stack ?? String(event.reason));
        });
        const button = document.querySelector('#planetary-exploration-button');
        const { InputManager } = await import('/src/engine/input/inputManager.js');
        const testInput = new InputManager(document.createElement('canvas'));
        const summary = document.querySelector('#demo-menu summary');
        summary.focus();
        summary.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
        const uiKeyBlocked = !testInput.isKeyDown('KeyW');
        testInput.dispose();
        summary.blur();
        const waitForButton = async () => {
          const deadline = performance.now() + 30000;
          while (button.disabled && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          if (button.disabled) throw new Error('Demo startup timed out.');
          return button.textContent.trim();
        };
        document.querySelector('#demo-menu').open = true;
        button.click();
        const started = await waitForButton();
        const panelVisible = !document.querySelector('#planetary-terrain-panel').hidden;
        let exited = null;
        let restarted = null;
        let pointerRequests = 0;
        let speed = null;
        let scale = '';
        let panelMinimize = null;
        let surfaceLoad = null;
        let surfaceControls = null;
        let surfaceUi = null;
        let layout = null;
        if (started === 'EXIT PLANETARY EXPLORATION') {
          await new Promise(resolve => setTimeout(resolve, 500));
          surfaceControls = {
            visible: !document.querySelector('#planetary-save-controls').hidden,
            label: document.querySelector('label[for="planetary-save-slot"]').textContent.trim(),
            save: document.querySelector('#planetary-save').textContent.trim(),
            load: document.querySelector('#planetary-load').textContent.trim(),
          };
          const panel = document.querySelector('#planetary-terrain-panel');
          const minimize = document.querySelector('#planetary-terrain-minimize');
          const seed = document.querySelector('#planetary-terrain-seed');
          const overlayToggle = document.querySelector('#planetary-performance-toggle');
          const overlay = document.querySelector('#planetary-performance-panel');
          const graph = document.querySelector('#planetary-frame-graph');
          const rail = document.querySelector('.navigation-hud__rail');
          const travelReadout = document.querySelector('.navigation-hud__travel');
          const menu = document.querySelector('#demo-menu');
          const game = document.querySelector('#game');
          const measure = () => {
            const left = rail.getBoundingClientRect();
            const right = panel.getBoundingClientRect();
            const header = document.querySelector('.hud-header').getBoundingClientRect();
            return {
              separate: left.right <= right.left,
              belowHeader: left.top >= header.bottom && right.top >= header.bottom,
              panelScrollable: panel.scrollHeight > panel.clientHeight,
              withinGame: right.right <= game.getBoundingClientRect().right,
            };
          };
          layout = { desktop: measure(), menuClosed: !menu.open,
            reference: travelReadout.textContent, bodyName: document.querySelector('#planetary-terrain-body').selectedOptions[0].textContent.split(' / ')[1] };
          game.style.width = '600px';
          game.style.height = '500px';
          layout.small = measure();
          game.style.width = '';
          game.style.height = '';
          seed.value = 'retained value';
          overlayToggle.click();
          const expandedHeight = panel.getBoundingClientRect().height;
          minimize.click();
          const collapsed = {
            expanded: minimize.getAttribute('aria-expanded'),
            label: minimize.textContent.trim(),
            controlsHidden: seed.getClientRects().length === 0,
            overlayHidden: overlay.getClientRects().length === 0,
            height: panel.getBoundingClientRect().height,
            exitVisible: document.querySelector('#planetary-terrain-exit').getClientRects().length > 0,
          };
          minimize.click();
          panelMinimize = {
            expandedHeight,
            collapsed,
            expanded: minimize.getAttribute('aria-expanded'),
            label: minimize.textContent.trim(),
            controlsVisible: seed.getClientRects().length > 0,
            overlayRestored: !overlay.hidden && overlay.getClientRects().length > 0 && !graph.hidden,
            seed: seed.value,
          };
          overlayToggle.click();
          const canvas = document.querySelector('#game-canvas');
          canvas.requestPointerLock = () => { pointerRequests++; };
          canvas.click();
          scale = document.querySelector('.navigation-hud__scale').textContent;
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
          await new Promise(resolve => setTimeout(resolve, 700));
          const travel = document.querySelector('.navigation-hud__travel').textContent;
          speed = Number(travel.match(/VELOCITY ([\\d.]+)/)?.[1]);
          window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }));
          button.click();
          exited = await waitForButton();
          button.click();
          restarted = await waitForButton();
          if (restarted === 'EXIT PLANETARY EXPLORATION') {
            await new Promise(resolve => setTimeout(resolve, 250));
            button.click();
          }
          const THREE = await import('/node_modules/three/build/three.module.js');
          const { Engine } = await import('/src/engine/core/engine.js');
          const { PlanetaryExplorationDemo } = await import('/src/demos/planetaryExplorationDemo.js');
          const { TransformComponent } = await import('/src/engine/ecs/components.js');
          const { supportsSolidTerrain } = await import('/src/game/planets/planetaryTerrain.js');
          const { SpaceshipStateComponent } = await import('/src/engine/controllers/flightSystem.js');
          const testCanvas = document.createElement('canvas');
          document.querySelector('#game').append(testCanvas);
          const testEngine = new Engine({ canvas: testCanvas });
          testEngine.start();
          testEngine.pauseSimulation();
          let testDemo;
          const elements = {
            seedForm: document.querySelector('#planetary-terrain-seed-form'),
            seedInput: document.querySelector('#planetary-terrain-seed'),
            systemSelect: document.querySelector('#planetary-terrain-system'),
            bodySelect: document.querySelector('#planetary-terrain-body'),
            stats: document.querySelector('#planetary-terrain-stats'),
          };
          try {
            testDemo = await PlanetaryExplorationDemo.create(testEngine, elements, { seed: 'surface-load-test', planetaryTerrainVersion: '2' });
            const target = testDemo.travel.universe.systems.find(system => {
              if (system.id === testDemo.travel.navigation.currentSystemId) return false;
              const solar = testDemo.travel.generator.generateSolarSystem(testDemo.travel.universe, system.id);
              return solar.planets.concat(solar.moons).some(supportsSolidTerrain);
            });
            await testDemo.travel.debugRelocate(target.id);
            testDemo.refreshSystem();
            const body = testDemo.terrain.selectedBody;
            const radius = testDemo.terrain.descriptor.radiusMetres;
            const shipRadius = radius + testDemo.terrain.heightSampler([0, 1, 0]) + 3.55;
            const direction = new THREE.Vector3(30, radius, 0).normalize();
            const playerRadius = radius + testDemo.terrain.heightSampler(direction.toArray()) + 1.5;
            const playerRotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
            const universeId = testDemo.travel.universe.universeId;
            const state = testDemo.travel.saveGameState({
              planetaryExploration: {
                version: 1, bodyId: body.id,
                shipId: universeId + ':spaceship', playerId: universeId + ':player',
                ship: { position: [0, shipRadius, 0], rotation: [0, 0, 0, 1] },
                player: { position: direction.multiplyScalar(playerRadius).toArray(), rotation: playerRotation.toArray() },
                onFoot: true, pitch: 0.2, crouched: false, camera: 'cockpit',
              },
            });
            state.travel.solarTimeSeconds = 1234;
            await testEngine.saveManager.create('planetary-1', {
              manifest: testDemo.travel.universe.manifest,
              world: { entities: [] },
              gameState: state,
            });
            testDemo.dispose();
            testDemo = await PlanetaryExplorationDemo.create(testEngine, elements, { seed: 'surface-load-test', planetaryTerrainVersion: '2' });
            await testDemo.restoreSurfaceGameState(state);
            const player = testEngine.world.getComponent(testDemo.travel.flight.player, TransformComponent);
            const local = player.position.clone().sub(testDemo.getDynamicsBody().position)
              .applyQuaternion(testDemo.getDynamicsBody().rotation.clone().invert());
            surfaceLoad = {
              onFoot: testDemo.surface.onFoot,
              input: testEngine.input.activeContext,
              time: testDemo.travel.currentPresentation.elapsed,
              body: testDemo.terrain.selectedBody.id,
              expectedBody: body.id,
              system: testDemo.travel.navigation.currentSystemId,
              expectedSystem: target.id,
              positionError: local.distanceTo(new THREE.Vector3(...state.planetaryExploration.player.position)),
              covered: testDemo.colliders.covers(local, 1),
            };
            testEngine.input.beginStep();
            testEngine.world.fixedUpdate(1 / 60, testEngine.input);
            testEngine.input.endStep();
            surfaceLoad.landedAfterStep = testEngine.world.getComponent(testDemo.travel.flight.entity, SpaceshipStateComponent).state === SpaceshipStateComponent.LANDED;
            const steppedBody = testDemo.getDynamicsBody();
            const steppedLocal = player.position.clone().sub(steppedBody.position)
              .applyQuaternion(steppedBody.rotation.clone().invert());
            surfaceLoad.stepDistance = steppedLocal.distanceTo(local);
            if (surfaceLoad.stepDistance >= 0.1) throw new Error('Surface frame step: ' + JSON.stringify(surfaceLoad));
          } finally {
            testDemo?.dispose();
            testEngine.dispose();
            testCanvas.remove();
          }
          button.click();
          await waitForButton();
          const load = document.querySelector('#planetary-load');
          const save = document.querySelector('#planetary-save');
          const status = document.querySelector('#planetary-save-status');
          const waitForSaveControls = async () => {
            const deadline = performance.now() + 100000;
            while (load.disabled && performance.now() < deadline) {
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            if (load.disabled) throw new Error('Surface save controls timed out.');
          };
          load.click();
          await waitForSaveControls();
          const loaded = status.textContent;
          await new Promise(resolve => setTimeout(resolve, 1500));
          save.click();
          await waitForSaveControls();
          const saved = status.textContent;
          const savedDocument = await window.saveSlots.read('planetary-1');
          load.click();
          await waitForSaveControls();
          const reloaded = status.textContent;
          surfaceUi = {
            loaded, saved, reloaded,
            stats: document.querySelector('#planetary-terrain-stats').textContent,
            onFoot: savedDocument.gameState.planetaryExploration.onFoot,
            system: savedDocument.gameState.navigation.currentSystemId,
            seed: savedDocument.manifest.masterSeed,
            terrainVersion: savedDocument.manifest.generatorVersions.planetaryTerrain,
          };
          button.click();
        }
        return { started, panelVisible, panelMinimize, exited, restarted, pointerRequests, speed, scale, surfaceControls, surfaceLoad, surfaceUi, layout, uiKeyBlocked, errors };
      })()
    `);
    window.setContentSize(600, 500);
    result.layout.browserSmall = await window.webContents.executeJavaScript(`
      (async () => {
        const button = document.querySelector('#planetary-exploration-button');
        button.click();
        const deadline = performance.now() + 30000;
        while (button.disabled && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (button.textContent.trim() !== 'EXIT PLANETARY EXPLORATION')
          throw new Error('Small-window demo startup failed.');
        const rail = document.querySelector('.navigation-hud__rail').getBoundingClientRect();
        const panel = document.querySelector('#planetary-terrain-panel');
        const rect = panel.getBoundingClientRect();
        const header = document.querySelector('.hud-header').getBoundingClientRect();
        return {
          separate: rail.right <= rect.left,
          belowHeader: rail.top >= header.bottom && rect.top >= header.bottom,
          panelScrollable: panel.scrollHeight > panel.clientHeight,
          withinGame: rect.right <= document.querySelector('#game').getBoundingClientRect().right,
        };
      })()
    `);
    console.log(`PLANETARY_EXPLORATION_STARTUP=${JSON.stringify(result)}`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
