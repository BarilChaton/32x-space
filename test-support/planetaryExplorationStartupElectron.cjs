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
        const gameDeadline = performance.now() + 30000;
        while (!document.querySelector('.navigation-hud--game') && performance.now() < gameDeadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (!document.querySelector('.navigation-hud--game')) {
          throw new Error('Default GAME startup failed: ' + document.querySelector('#game-status').textContent);
        }
        const firstGameSeed = document.querySelector('#planetary-terrain-seed').value;
        const gameStartup = {
          defaultGame: true,
          diagnosticsCollapsed: document.querySelector('#planetary-terrain-panel').classList.contains('is-minimized'),
          hudDiagnosticsCollapsed: !document.querySelector('.navigation-hud__diagnostics').open,
          menuVisible: !document.querySelector('#game-controls').hidden,
          saveInGameMenu: document.querySelector('#game-save-container').contains(document.querySelector('#planetary-save-controls')),
        };
        document.querySelector('#new-game-button').click();
        await new Promise(resolve => setTimeout(resolve, 50));
        while (document.querySelector('#game-button').disabled && performance.now() < gameDeadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        gameStartup.newSeed = firstGameSeed !== document.querySelector('#planetary-terrain-seed').value;
        document.querySelector('#game-controls').open = true;
        document.querySelector('#planetary-save-slot').value = 'planetary-3';
        document.querySelector('#planetary-save').click();
        while (document.querySelector('#planetary-save').disabled && performance.now() < gameDeadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        gameStartup.flightSaved = document.querySelector('#planetary-save-status').textContent === 'SAVED PLANETARY-3';
        document.querySelector('#planetary-load').click();
        const loadGameDeadline = performance.now() + 30000;
        while (document.querySelector('#planetary-load').disabled && performance.now() < loadGameDeadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        gameStartup.flightRestored = document.querySelector('#planetary-save-status').textContent === 'LOADED PLANETARY-3' &&
          document.querySelector('.navigation-hud--game') !== null;
        document.querySelector('#planetary-save-slot').value = 'planetary-1';
        document.querySelector('#game-controls').open = false;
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
        await new Promise(resolve => setTimeout(resolve, 50));
        const started = await waitForButton();
        const panelVisible = !document.querySelector('#planetary-terrain-panel').hidden;
        let exited = null;
        let restarted = null;
        let pointerRequests = 0;
        let speed = null;
        let scale = '';
        let panelMinimize = null;
        let surfaceLoad = null;
        let generatedJump = null;
        let destinationLanding = null;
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
          const { GameEnvironment: PlanetaryExplorationDemo } = await import('/src/game/gameEnvironment.js');
          const { TransformComponent } = await import('/src/engine/ecs/components.js');
          const { AstronomicalPositionComponent } = await import('/src/engine/coordinates/astronomicalCoordinates.js');
          const { PROPULSION_STATES } = await import('/src/game/travel/propulsionState.js');
          const { supportsSolidTerrain } = await import('/src/game/planets/planetaryTerrain.js');
          const { SpaceshipStateComponent, VehicleCollisionComponent } = await import('/src/engine/controllers/flightSystem.js');
          const { evaluateLanding } = await import('/src/game/planets/planetaryLandingSystem.js');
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
            testDemo = await PlanetaryExplorationDemo.create(testEngine, elements, { seed: 'surface-load-test', planetaryTerrainVersion: '2', startAtSystemArrival: false });
            const sourceId = testDemo.travel.navigation.currentSystemId;
            const target = testDemo.travel.universe.systems.find(system => {
              if (system.id === testDemo.travel.navigation.currentSystemId) return false;
              if (!testDemo.travel.navigation.isWithinJumpRange(system.id)) return false;
              const solar = testDemo.travel.generator.generateSolarSystem(testDemo.travel.universe, system.id);
              return solar.planets.concat(solar.moons).some(supportsSolidTerrain);
            });
            if (!target) throw new Error('No reachable generated system with terrain.');
            const startingBody = testDemo.terrain.selectedBody;
            const startingRadius = testDemo.terrain.descriptor.radiusMetres +
              testDemo.terrain.heightSampler([0, 1, 0]);
            const startingUniverseId = testDemo.travel.universe.universeId;
            const startingDynamicsBody = testDemo.getDynamicsBody();
            const sourceLandingPose = evaluateLanding(startingDynamicsBody, {
              position: startingDynamicsBody.position.clone().add(
                new THREE.Vector3(0, startingRadius + 100, 0).applyQuaternion(startingDynamicsBody.rotation)),
              rotation: startingDynamicsBody.rotation.clone(),
            }, testEngine.world.getComponent(testDemo.travel.flight.entity, VehicleCollisionComponent), new THREE.Vector3());
            if (sourceLandingPose.reason) throw new Error('Source landing fixture unavailable: ' + sourceLandingPose.reason);
            const startingState = testDemo.travel.saveGameState({
              planetaryExploration: {
                version: 1, bodyId: startingBody.id,
                shipId: startingUniverseId + ':spaceship', playerId: startingUniverseId + ':player',
                ship: { position: sourceLandingPose.localPosition.toArray(), rotation: sourceLandingPose.rotation.toArray() },
                player: { position: [0, startingRadius + 1.5, 0], rotation: [0, 0, 0, 1] },
                onFoot: false, pitch: 0, crouched: false, camera: 'cockpit',
              },
            });
            await testDemo.restoreSurfaceGameState(startingState);
            const startingShipState = testEngine.world.getComponent(testDemo.travel.flight.entity, SpaceshipStateComponent);
            const startedLanded = startingShipState.state === SpaceshipStateComponent.LANDED;
            testDemo.landing.fixedUpdate(1 / 60, {
              getAction: name => ({ pressed: name === 'takeoff', held: false, value: 0 }),
            });
            const startingTakeoffMessage = testDemo.landing.message;
            for (let i = 0; i < 600 && startingShipState.state !== SpaceshipStateComponent.IN_FLIGHT; i++) {
              testEngine.input.beginStep();
              testEngine.world.fixedUpdate(1 / 60, testEngine.input);
              testEngine.input.endStep();
            }
            if (startingShipState.state !== SpaceshipStateComponent.IN_FLIGHT) throw new Error('Source planet takeoff failed: ' + startingShipState.state + ' / ' + startingTakeoffMessage + ' / ' + testDemo.landing.message);
            testEngine.input.beginStep();
            testEngine.world.fixedUpdate(1 / 60, testEngine.input);
            testEngine.input.endStep();
            const shipId = testDemo.travel.flight.entity;
            const playerId = testDemo.travel.flight.player;
            const attachedBeforeJump = testDemo.shipFrame.parent !== null;
            const shipTransform = testEngine.world.getComponent(shipId, TransformComponent);
            const starDirection = testDemo.travel.targeting.directions.get(target.id);
            shipTransform.rotation.setFromUnitVectors(new THREE.Vector3(0, 0, -1), starDirection);
            testDemo.shipFrame.commit();
            testDemo.travel.targeting.update(shipTransform.rotation);
            const candidateId = testDemo.travel.navigation.candidateId;
            testDemo.travel.navigation.confirmCandidate();
            if (!testDemo.travel.jump.engage(shipId)) {
              throw new Error('Jump rejected: ' + testDemo.travel.jump.getDrive(shipId).warning);
            }
            let transitionSaveRejected = false;
            try { testDemo.captureSaveState(); } catch (error) {
              transitionSaveRejected = /interstellar|propulsion|travel/i.test(error.message);
            }
            testDemo.travel.jump.fixedUpdate(4);
            testDemo.updateExploration();
            const transitionShown = !testDemo.transitionIndicator.hidden;
            const deadline = performance.now() + 30000;
            while (testDemo.travel.jump.pending && performance.now() < deadline) {
              await new Promise(resolve => setTimeout(resolve, 10));
              testDemo.travel.jump.fixedUpdate(5);
            }
            generatedJump = {
              sourceId, targetId: target.id, candidateId, attachedBeforeJump, startedLanded, transitionSaveRejected, transitionShown,
              currentId: testDemo.travel.navigation.currentSystemId,
              sameShip: testDemo.travel.flight.entity === shipId,
              samePlayer: testDemo.travel.flight.player === playerId,
              detached: testDemo.shipFrame.parent === null,
              sourceUnloaded: testEngine.environments.get(testDemo.travel.getEnvironmentId(sourceId)).state === 'Unloaded',
              starfieldSystem: testDemo.travel.starfield.currentSystemId,
              terrainStarfield: testDemo.terrain.backgroundStarfield !== null,
              activeEnvironment: testEngine.environments.get(testDemo.travel.currentEnvironmentId).state,
              systemVisible: testDemo.travel.currentPresentation.presentation.group.visible,
            };
            if (generatedJump.currentId !== target.id) {
              throw new Error('Generated jump failed: ' + JSON.stringify(generatedJump) + ' / ' + testDemo.travel.jump.getDrive(shipId).warning);
            }
            const presentation = testDemo.travel.currentPresentation.presentation;
            const solar = testDemo.travel.currentPresentation.solarSystem;
            const arrival = testDemo.travel.getArrival(target);
            const camera = testEngine.camera;
            camera.position.copy(shipTransform.position);
            camera.quaternion.copy(shipTransform.rotation);
            camera.updateMatrixWorld(true);
            presentation.update(testDemo.travel.currentPresentation.elapsed);
            presentation.updateProjectedSizes(camera, 270);
            const targets = testDemo.travel.currentPresentation.localTargeting.getTargets(
              camera.position, testDemo.travel.currentPresentation.elapsed);
            const primary = targets.find(item => item.primary);
            const { projectNavigationMarker } = await import('/src/game/navigation/navigationHud.js');
            const projected = projectNavigationMarker(primary.direction, camera, 480, 270);
            generatedJump.visibleTargets = targets.map(item => item.id);
            generatedJump.expectedTargets = solar.stars.concat(solar.planets, solar.moons).map(item => item.id);
            generatedJump.primaryInView = projected.onScreen;
            generatedJump.primaryName = primary.name;
            generatedJump.arrivalError = astronomicalPositionError();
            function astronomicalPositionError() {
              return testEngine.world.getComponent(shipId, AstronomicalPositionComponent).position.distanceTo(arrival.astronomicalPosition);
            }
            testDemo.travel.hud.update('keyboard', camera, testDemo.travel.targeting, shipTransform.rotation);
            generatedJump.primaryLabel = testDemo.travel.hud.localMarkers.get(primary.id).textContent;
            generatedJump.primaryMarkerVisible = !testDemo.travel.hud.localMarkers.get(primary.id).hidden;
            const renderer = testEngine.renderer.renderer;
            const renderTarget = new THREE.WebGLRenderTarget(480, 270);
            const visibility = testEngine.scene.children.map(object => [object, object.visible]);
            for (const [object] of visibility) object.visible = object === presentation.group;
            const readPixels = () => {
              renderer.setRenderTarget(renderTarget);
              renderer.render(testEngine.scene, camera);
              const pixels = new Uint8Array(480 * 270 * 4);
              renderer.readRenderTargetPixels(renderTarget, 0, 0, 480, 270, pixels);
              let count = 0;
              for (let y = 119; y < 151; y++) for (let x = 224; x < 256; x++) {
                const index = (y * 480 + x) * 4;
                if (pixels[index] > 25 || pixels[index + 1] > 25 || pixels[index + 2] > 25) count++;
              }
              return count;
            };
            try {
              generatedJump.primaryPixels = readPixels();
              const planet = targets.find(item => item.kind === 'PLANET');
              if (!planet) throw new Error('Visibility fixture has no planet.');
              camera.lookAt(camera.position.clone().add(planet.direction));
              presentation.updateProjectedSizes(camera, 270);
              for (const [id, mesh] of presentation.meshes) if (id !== planet.id) mesh.visible = false;
              for (const [id, point] of presentation.points) if (id !== planet.id) point.visible = false;
              generatedJump.planetPixels = readPixels();
            } finally {
              renderer.setRenderTarget(null);
              renderTarget.dispose();
              for (const [object, visible] of visibility) object.visible = visible;
              presentation.updateProjectedSizes(camera, 270);
            }
            testDemo.refreshSystem();
            const body = testDemo.terrain.selectedBody;
            const handoffTarget = new THREE.WebGLRenderTarget(480, 270);
            const handoffPosition = shipTransform.position.clone();
            const handoffRotation = shipTransform.rotation.clone();
            const handoffCameraPosition = camera.position.clone();
            const handoffCameraRotation = camera.quaternion.clone();
            const handoffVisibility = testEngine.scene.children.map(object => [object, object.visible]);
            const handoffEmissive = testDemo.terrain.material.emissive.clone();
            const handoffBodyPosition = testDemo.getBodyPosition(body.id);
            const handoffRadius = testDemo.terrain.descriptor.radiusMetres;
            generatedJump.planetHandoff = [];
            const sampleHandoff = (phase, distance) => {
              shipTransform.position.copy(handoffBodyPosition).add(new THREE.Vector3(0, 0, distance));
              camera.position.copy(shipTransform.position);
              camera.lookAt(handoffBodyPosition);
              camera.updateMatrixWorld(true);
              presentation.updateProjectedSizes(camera, 270);
              testDemo.updateExploration();
              for (const [object] of handoffVisibility) {
                object.visible = object === presentation.group || object === testDemo.terrain.group;
              }
              for (const [id, mesh] of presentation.meshes) if (id !== body.id) mesh.visible = false;
              for (const [id, point] of presentation.points) if (id !== body.id) point.visible = false;
              // Only solid representations count, not an atmosphere or cloud shell.
              if (testDemo.terrain.atmosphereRenderer) testDemo.terrain.atmosphereRenderer.mesh.visible = false;
              if (testDemo.terrain.cloudRenderer) testDemo.terrain.cloudRenderer.mesh.visible = false;
              testDemo.terrain.material.emissive.setHex(0xffffff);
              renderer.setRenderTarget(handoffTarget);
              renderer.render(testEngine.scene, camera);
              const pixels = new Uint8Array(480 * 270 * 4);
              renderer.readRenderTargetPixels(handoffTarget, 0, 0, 480, 270, pixels);
              let solidPixels = 0;
              for (let y = 119; y < 151; y++) for (let x = 224; x < 256; x++) {
                const index = (y * 480 + x) * 4;
                if (pixels[index] > 25 || pixels[index + 1] > 25 || pixels[index + 2] > 25) solidPixels++;
              }
              const distant = presentation.meshes.get(body.id).visible || presentation.points.get(body.id).visible;
              const terrainVisible = testDemo.terrain.terrainGroup.visible && testDemo.terrain.currentVisibleLeaves.length > 0;
              const sample = { phase, distance, solidPixels, distant, terrainVisible };
              generatedJump.planetHandoff.push(sample);
              if (solidPixels === 0 || Number(distant) + Number(terrainVisible) !== 1) {
                throw new Error('Planet handoff failed: ' + JSON.stringify(sample));
              }
            };
            try {
              sampleHandoff('approach-loading', handoffRadius * 8 + 1000);
              sampleHandoff('cancel-stop-loading', handoffRadius * 8 - 1000);
              sampleHandoff('stopped-loading', handoffRadius * 8 - 1000);
              sampleHandoff('retreat-loading', handoffRadius * 8 + 1000);
              sampleHandoff('16000-km', 16000000);
              sampleHandoff('approach', handoffRadius * 8 - 1000);
              const handoffDeadline = performance.now() + 30000;
              while (!testDemo.terrain.currentVisibleLeaves.length && performance.now() < handoffDeadline) {
                await new Promise(resolve => setTimeout(resolve, 20));
              }
              if (!testDemo.terrain.currentVisibleLeaves.length) throw new Error('Planet cover did not publish.');
              sampleHandoff('stopped-ready', handoffRadius * 8 - 1000);
              sampleHandoff('descent-ready', handoffRadius + 100000);
              sampleHandoff('retreat-ready', handoffRadius * 8 + 1000);
            } finally {
              renderer.setRenderTarget(null);
              handoffTarget.dispose();
              testDemo.terrain.material.emissive.copy(handoffEmissive);
              shipTransform.position.copy(handoffPosition);
              shipTransform.rotation.copy(handoffRotation);
              camera.position.copy(handoffCameraPosition);
              camera.quaternion.copy(handoffCameraRotation);
              camera.updateMatrixWorld(true);
              for (const [object, visible] of handoffVisibility) object.visible = visible;
              presentation.updateProjectedSizes(camera, 270);
              testDemo.updateExploration();
            }
            testDemo.travel.jump.fixedUpdate(10);
            testDemo.travel.jump.fixedUpdate(10);
            const cruiseTarget = testDemo.travel.getCruiseDestination(body.id);
            const safetyTarget = testDemo.travel.cruise.getSafetyBodies(0).find(candidate => candidate.id === body.id);
            generatedJump.safetyAltitude = safetyTarget.safetyRadiusMetres - safetyTarget.radiusMetres +
              testDemo.travel.cruise.getAdditionalClearance();
            const astronomical = testEngine.world.getComponent(shipId, AstronomicalPositionComponent);
            const approachDirection = cruiseTarget.position.relativeTo(astronomical.position).normalize();
            shipTransform.rotation.setFromUnitVectors(new THREE.Vector3(0, 0, -1), approachDirection);
            testDemo.travel.cruise.setDestination(shipId, body.id);
            if (!testDemo.travel.cruise.engage(shipId, { destinationId: body.id })) {
              throw new Error('Destination cruise rejected: ' + testDemo.travel.jump.getDrive(shipId).warning);
            }
            testDemo.travel.fixedUpdate(0, { getAction: () => ({ pressed: false }) });
            generatedJump.cruiseLock = testDemo.travel.getTravelStatus().cruiseLockName;
            generatedJump.cruiseMouseScale = testDemo.travel.flight.getMouseSteeringScale(shipId);
            for (let i = 0; i < 12000 && testDemo.travel.jump.getDrive(shipId).state !== PROPULSION_STATES.COOLDOWN; i++) {
              testDemo.travel.cruise.fixedUpdate(1 / 30);
            }
            generatedJump.postCruiseMouseScale = testDemo.travel.flight.getMouseSteeringScale(shipId);
            generatedJump.approachDistance = astronomical.position.distanceTo(cruiseTarget.position) - cruiseTarget.radiusMetres;
            generatedJump.approachState = testDemo.travel.jump.getDrive(shipId).state;
            if (generatedJump.approachState !== PROPULSION_STATES.COOLDOWN ||
                generatedJump.approachDistance < generatedJump.safetyAltitude - 1 ||
                generatedJump.approachDistance > generatedJump.safetyAltitude + 70000) {
              throw new Error('Destination approach failed: ' + JSON.stringify(generatedJump) + ' / ' + testDemo.travel.jump.getDrive(shipId).warning);
            }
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
            testDemo.surface.enter();
            const stateComponent = testEngine.world.getComponent(testDemo.travel.flight.entity, SpaceshipStateComponent);
            const assistAction = name => ({
              getAction: action => ({ pressed: action === name, held: false, value: 0 }),
            });
            const stepSimulation = () => {
              testEngine.input.beginStep();
              testEngine.world.fixedUpdate(1 / 60, testEngine.input);
              testEngine.input.endStep();
            };
            testDemo.landing.fixedUpdate(1 / 60, assistAction('takeoff'));
            for (let i = 0; i < 600 && stateComponent.state !== SpaceshipStateComponent.IN_FLIGHT; i++) stepSimulation();
            const tookOff = stateComponent.state === SpaceshipStateComponent.IN_FLIGHT;
            testDemo.landing.fixedUpdate(1 / 60, assistAction('landing'));
            for (let i = 0; i < 1200 && stateComponent.state === SpaceshipStateComponent.LANDING; i++) stepSimulation();
            const landed = stateComponent.state === SpaceshipStateComponent.LANDED;
            const landingMessage = testDemo.landing.message;
            if (landed) await testDemo.surface.requestExit();
            const exitedShip = testDemo.surface.onFoot;
            if (exitedShip) {
              await testEngine.saveManager.update('planetary-1', testDemo.captureSaveState());
            }
            if (exitedShip) testDemo.surface.enter();
            destinationLanding = {
              system: testDemo.travel.navigation.currentSystemId,
              body: testDemo.terrain.selectedBody.id,
              tookOff, landed, landingMessage, exitedShip,
              sameShip: testDemo.travel.flight.entity === shipId,
              samePlayer: testDemo.travel.flight.player === playerId,
              reboarded: !testDemo.surface.onFoot,
            };
            if (!tookOff || !landed || !exitedShip) {
              throw new Error('Destination landing loop failed: ' + JSON.stringify(destinationLanding));
            }
            testDemo.landing.fixedUpdate(1 / 60, assistAction('takeoff'));
            for (let i = 0; i < 600 && stateComponent.state !== SpaceshipStateComponent.IN_FLIGHT; i++) stepSimulation();
            if (stateComponent.state !== SpaceshipStateComponent.IN_FLIGHT) throw new Error('Second takeoff failed.');
            testDemo.travel.navigation.setDestination(sourceId);
            if (!testDemo.travel.jump.engage(testDemo.travel.flight.entity)) {
              throw new Error('Return jump rejected: ' + testDemo.travel.jump.getDrive(testDemo.travel.flight.entity).warning);
            }
            testDemo.travel.jump.fixedUpdate(4);
            const returnDeadline = performance.now() + 30000;
            while (testDemo.travel.jump.pending && performance.now() < returnDeadline) {
              await new Promise(resolve => setTimeout(resolve, 10));
              testDemo.travel.jump.fixedUpdate(5);
            }
            destinationLanding.returnSystem = testDemo.travel.navigation.currentSystemId;
            if (destinationLanding.returnSystem !== sourceId) {
              throw new Error('Return jump failed: ' + JSON.stringify(destinationLanding));
            }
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
        return { gameStartup, started, panelVisible, panelMinimize, exited, restarted, pointerRequests, speed, scale, surfaceControls, surfaceLoad, surfaceUi, generatedJump, destinationLanding, layout, uiKeyBlocked, errors };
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
