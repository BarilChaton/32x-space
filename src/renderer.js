import './index.css';
import { Engine } from './engine/core/engine.js';
import { CubeDemo } from './demos/cubeDemo.js';
import { ProceduralDemo } from './demos/proceduralDemo.js';
import { FlightDemo } from './demos/flightDemo.js';
import { CharacterDemo } from './demos/characterDemo.js';
import { IntegratedDemo } from './demos/integratedDemo.js';
import { ResourceDemo } from './demos/resourceDemo.js';
import { StreamingDemo } from './demos/streamingDemo.js';
import { EnvironmentDemo } from './demos/environmentDemo.js';
import { AstronomicalDemo } from './demos/astronomicalDemo.js';
import { SectorDemo } from './demos/sectorDemo.js';
import { SectorNavigationDemo } from './demos/sectorNavigationDemo.js';
import { SolarSystemDemo } from './demos/solarSystemDemo.js';
import { PlanetaryTerrainDemo } from './demos/planetaryTerrainDemo.js';
import { PlanetaryExplorationDemo } from './demos/planetaryExplorationDemo.js';
import { GameEnvironment } from './game/gameEnvironment.js';
import { validatePlanetaryExplorationSave } from './demos/planetaryExplorationPersistence.js';
import { savedStartingSystemVersion } from './game/stations/stationGenerator.js';
import { savedFloraAppearanceVersion } from './game/planets/planetaryFlora.js';
import { savedSurfacePlacementVersion } from './game/planets/planetarySurfacePlacement.js';
import { PhysicsSystem } from './engine/physics/physicsSystem.js';
import { isUiControl } from './engine/input/inputManager.js';
import { MainMenuBackground } from './game/mainMenuBackground.js';
import { GamePauseMenu } from './game/ui/gamePauseMenu.js';
import { NewGameSettings } from './game/ui/newGameSettings.js';
import { AssetEditor } from './game/editor/assetEditor.js';
import {
  loadAssetCatalogue,
  savedAssetCatalogueVersion,
} from './game/assets/assetCatalogue.js';
import {
  validateCatalogueFloraAssets,
} from './game/planets/planetaryFloraRenderer.js';
import { validateCatalogueRockAssets } from './game/planets/planetaryCatalogueRocks.js';
import { resolveShipExterior } from './game/ships/gameShip.js';

const canvas = document.querySelector('#game-canvas');
const fpsElement = document.querySelector('#fps-counter');
const fullscreenButton = document.querySelector('#fullscreen-button');
const demoMenu = document.querySelector('#demo-menu');
const gameButton = document.querySelector('#game-button');
const gameControls = document.querySelector('#game-controls');
const gameStatus = document.querySelector('#game-status');
const proceduralButton = document.querySelector('#procedural-button');
const proceduralClose = document.querySelector('#procedural-close');
const proceduralPanel = document.querySelector('#procedural-demo');
const seedForm = document.querySelector('#seed-form');
const seedInput = document.querySelector('#seed-input');
const demoButton = document.querySelector('#demo-button');
const characterButton = document.querySelector('#character-button');
const integratedButton = document.querySelector('#integrated-button');
const environmentButton = document.querySelector('#environment-button');
const resourceButton = document.querySelector('#resource-button');
const streamingButton = document.querySelector('#streaming-button');
const astronomicalButton = document.querySelector('#astronomical-button');
const sectorButton = document.querySelector('#sector-button');
const navigationButton = document.querySelector('#navigation-button');
const solarSystemButton = document.querySelector('#solar-system-button');
const solarSystemPanel = document.querySelector('#solar-system-panel');
const solarSystemExit = document.querySelector('#solar-system-exit');
const planetaryTerrainButton = document.querySelector(
  '#planetary-terrain-button',
);
const planetaryExplorationButton = document.querySelector(
  '#planetary-exploration-button',
);
const planetaryTerrainPanel = document.querySelector(
  '#planetary-terrain-panel',
);
const planetaryTerrainExit = document.querySelector('#planetary-terrain-exit');
const planetaryTerrainMinimize = document.querySelector(
  '#planetary-terrain-minimize',
);
const planetarySaveControls = document.querySelector(
  '#planetary-save-controls',
);
const planetarySaveSlot = document.querySelector('#planetary-save-slot');
const planetarySave = document.querySelector('#planetary-save');
const planetaryLoad = document.querySelector('#planetary-load');
const planetarySaveStatus = document.querySelector('#planetary-save-status');
const sectorPanel = document.querySelector('#sector-demo');
const resourceDebug = document.querySelector('#resource-debug');
const streamingDebug = document.querySelector('#streaming-debug');
const environmentDebug = document.querySelector('#environment-debug');
const environmentStats = document.querySelector('#environment-stats');
const saveSlot = document.querySelector('#save-slot');
const saveSlotSave = document.querySelector('#save-slot-save');
const saveSlotLoad = document.querySelector('#save-slot-load');
const saveTestModify = document.querySelector('#save-test-modify');
const saveSlotReload = document.querySelector('#save-slot-reload');
const saveSlotStatus = document.querySelector('#save-slot-status');
const resourceStats = document.querySelector('#resource-stats');
const streamingStats = document.querySelector('#streaming-stats');
const astronomicalDebug = document.querySelector('#astronomical-debug');
const astronomicalStats = document.querySelector('#astronomical-stats');
const astronomicalTravelScale = document.querySelector(
  '#astronomical-travel-scale',
);
const astronomicalAutoRebase = document.querySelector(
  '#astronomical-auto-rebase',
);
const astronomicalManualRebase = document.querySelector(
  '#astronomical-manual-rebase',
);
const astronomicalHelp = document.querySelector('#astronomical-help');
const navigationHelp = document.querySelector('#navigation-help');
const resourceDynamicToggle = document.querySelector(
  '#resource-dynamic-toggle',
);
const characterHud = document.querySelector('#character-hud');
const integratedHud = document.querySelector('#integrated-hud');
const integratedHelp = document.querySelector('#integrated-help');
const environmentHelp = document.querySelector('#environment-help');
const streamingHelp = document.querySelector('#streaming-help');
const integratedStatus = {
  speed: document.querySelector('#integrated-speed'),
  state: document.querySelector('#integrated-state'),
  device: document.querySelector('#integrated-device'),
  prompt: document.querySelector('#integrated-prompt'),
};
const toggleResourceDemo = async () => {
  if (resourceDemo) {
    resourceDemo.dispose();
    resourceDemo = null;
    resourceDebug.hidden = true;
    resourceButton.textContent = 'RESOURCE DEMO';
    demoButton.disabled = false;
    characterButton.disabled = false;
    integratedButton.disabled = false;
    environmentButton.disabled = false;
    proceduralButton.disabled = false;
    astronomicalButton.disabled = false;
    planetaryTerrainButton.disabled = false;
    if (resourceReturnMode === 'cube') {
      cubeDemo = new CubeDemo(engine.world, engine.scene);
      flightHelp.hidden = false;
      flightHud.hidden = true;
      demoButton.textContent = 'FLIGHT DEMO';
    } else {
      flightDemo = new FlightDemo(engine, flightStatus);
      flightHud.hidden = false;
      flightHelp.hidden = false;
      streamingHelp.hidden = true;
      demoButton.textContent = 'CUBE DEMO';
    }
    characterHud.hidden = true;
    integratedHud.hidden = true;
    characterHelp.hidden = true;
    integratedHelp.hidden = true;
    streamingHelp.hidden = true;
    characterButton.textContent = 'CHARACTER DEMO';
    integratedButton.textContent = 'INTEGRATED DEMO';
    return;
  }

  resourceReturnMode = cubeDemo ? 'cube' : 'flight';
  resourceButton.disabled = true;
  demoButton.disabled = true;
  characterButton.disabled = true;
  integratedButton.disabled = true;
  environmentButton.disabled = true;
  proceduralButton.disabled = true;
  astronomicalButton.disabled = true;
  try {
    const nextDemo = await ResourceDemo.create(engine, {
      stats: resourceStats,
      toggleDynamic: resourceDynamicToggle,
    });
    if (disposed) {
      nextDemo.dispose();
      return;
    }
    flightDemo?.dispose();
    characterDemo?.dispose();
    integratedDemo?.dispose();
    cubeDemo?.dispose();
    flightDemo = null;
    characterDemo = null;
    integratedDemo = null;
    cubeDemo = null;
    resourceDemo = nextDemo;
    flightHud.hidden = true;
    characterHud.hidden = true;
    integratedHud.hidden = true;
    flightHelp.hidden = true;
    characterHelp.hidden = true;
    integratedHelp.hidden = true;
    resourceDebug.hidden = false;
    proceduralPanel.hidden = true;
    proceduralButton.setAttribute('aria-expanded', 'false');
    resourceButton.textContent = 'EXIT RESOURCE DEMO';
    demoButton.disabled = true;
    characterButton.disabled = true;
    integratedButton.disabled = true;
    environmentButton.disabled = true;
    proceduralButton.disabled = true;
    astronomicalButton.disabled = true;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start the resource demo:', error);
    resourceButton.textContent = 'RESOURCE DEMO ERROR';
    demoButton.disabled = false;
    characterButton.disabled = false;
    integratedButton.disabled = false;
    environmentButton.disabled = false;
    proceduralButton.disabled = false;
    astronomicalButton.disabled = false;
  } finally {
    resourceButton.disabled = false;
  }
};
const flightHelp = document.querySelector('#flight-help');
const characterHelp = document.querySelector('#character-help');
const characterStatus = {
  speed: document.querySelector('#character-speed'),
  grounded: document.querySelector('#character-grounded'),
  frame: document.querySelector('#character-frame'),
};
const flightHud = document.querySelector('#flight-hud');
const flightStatus = {
  speed: document.querySelector('#speed'),
  thrust: document.querySelector('#thrust'),
  boost: document.querySelector('#boost'),
  device: document.querySelector('#device'),
};

if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('The game canvas was not found.');
}
if (!(fullscreenButton instanceof HTMLButtonElement)) {
  throw new Error('The fullscreen button was not found.');
}
if (
  !(demoButton instanceof HTMLButtonElement) ||
  !(characterButton instanceof HTMLButtonElement) ||
  !(integratedButton instanceof HTMLButtonElement) ||
  !(environmentButton instanceof HTMLButtonElement) ||
  !(resourceButton instanceof HTMLButtonElement) ||
  !(streamingButton instanceof HTMLButtonElement) ||
  !(astronomicalButton instanceof HTMLButtonElement) ||
  !(navigationButton instanceof HTMLButtonElement) ||
  !(solarSystemButton instanceof HTMLButtonElement) ||
  !(solarSystemPanel instanceof HTMLElement) ||
  !(solarSystemExit instanceof HTMLButtonElement) ||
  !(resourceDebug instanceof HTMLElement) ||
  !(streamingDebug instanceof HTMLElement) ||
  !(environmentDebug instanceof HTMLElement) ||
  !(environmentStats instanceof HTMLElement) ||
  !(saveSlot instanceof HTMLSelectElement) ||
  !(saveSlotSave instanceof HTMLButtonElement) ||
  !(saveSlotLoad instanceof HTMLButtonElement) ||
  !(saveTestModify instanceof HTMLButtonElement) ||
  !(saveSlotReload instanceof HTMLButtonElement) ||
  !(saveSlotStatus instanceof HTMLOutputElement) ||
  !(environmentHelp instanceof HTMLElement) ||
  !(resourceStats instanceof HTMLElement) ||
  !(streamingStats instanceof HTMLElement) ||
  !(astronomicalDebug instanceof HTMLElement) ||
  !(astronomicalStats instanceof HTMLElement) ||
  !(astronomicalTravelScale instanceof HTMLSelectElement) ||
  !(astronomicalAutoRebase instanceof HTMLButtonElement) ||
  !(astronomicalManualRebase instanceof HTMLButtonElement) ||
  !(astronomicalHelp instanceof HTMLElement) ||
  !(navigationHelp instanceof HTMLElement) ||
  !(resourceDynamicToggle instanceof HTMLButtonElement) ||
  !(characterHud instanceof HTMLElement) ||
  !(integratedHud instanceof HTMLElement) ||
  !(integratedHelp instanceof HTMLElement) ||
  !(streamingHelp instanceof HTMLElement) ||
  !(flightHelp instanceof HTMLElement) ||
  !(characterHelp instanceof HTMLElement) ||
  Object.values(characterStatus).some((element) => !element) ||
  !(flightHud instanceof HTMLElement) ||
  Object.values(flightStatus).some((element) => !element) ||
  Object.values(integratedStatus).some((element) => !element)
) {
  throw new Error('Flight demo controls were not found.');
}
if (
  !(proceduralButton instanceof HTMLButtonElement) ||
  !(proceduralClose instanceof HTMLButtonElement) ||
  !(proceduralPanel instanceof HTMLElement) ||
  !(seedForm instanceof HTMLFormElement) ||
  !(seedInput instanceof HTMLInputElement)
) {
  throw new Error('Procedural demo controls were not found.');
}
if (
  !(sectorButton instanceof HTMLButtonElement) ||
  !(sectorPanel instanceof HTMLElement)
) {
  throw new Error('Sector demo controls were not found.');
}

const engine = new Engine({
  canvas,
  fpsElement,
  fullscreenHandler: window.appControls?.toggleFullscreen ?? null,
});
let cubeDemo;
let flightDemo = new FlightDemo(engine, flightStatus);
let characterDemo;
let integratedDemo;
let environmentDemo;
let resourceDemo;
let streamingDemo;
let astronomicalDemo;
let navigationDemo;
let solarSystemDemo;
let planetaryTerrainDemo;
let planetaryExplorationDemo;
let isGameMode = false;
let newGameSettings;
const pauseMenu = new GamePauseMenu({
  engine,
  controls: document.querySelector('.hud-controls'),
  isGameMode: () => isGameMode,
  getGame: () => planetaryExplorationDemo,
  isBusy: () => gameButton.disabled || newGameSettings?.busy,
  onBack: () => {
    if (newGameSettings && !newGameSettings.root.hidden) {
      newGameSettings.close();
      return true;
    }
    return planetaryExplorationDemo?.surface?.requestStationConsoleBack() ?? false;
  },
});
let resourceReturnMode = 'flight';
let disposed = false;
const toggleAstronomical = async () => {
  if (astronomicalDemo) {
    astronomicalDemo.dispose();
    astronomicalDemo = null;
    astronomicalDebug.hidden = true;
    astronomicalHelp.hidden = true;
    astronomicalButton.textContent = 'ASTRONOMICAL DEMO';
    flightDemo = new FlightDemo(engine, flightStatus);
    flightHud.hidden = false;
    flightHelp.hidden = false;
    demoButton.disabled = false;
    characterButton.disabled = false;
    integratedButton.disabled = false;
    environmentButton.disabled = false;
    resourceButton.disabled = false;
    streamingButton.disabled = false;
    proceduralButton.disabled = false;
    astronomicalButton.disabled = false;
    return;
  }

  const otherButtons = [
    demoButton,
    characterButton,
    integratedButton,
    environmentButton,
    resourceButton,
    streamingButton,
    proceduralButton,
    planetaryTerrainButton,
    planetaryExplorationButton,
  ];
  astronomicalButton.disabled = true;
  for (const button of otherButtons) button.disabled = true;
  let started = false;
  flightDemo?.dispose();
  flightDemo = null;
  cubeDemo?.dispose();
  cubeDemo = null;
  try {
    const nextDemo = await AstronomicalDemo.create(engine, {
      stats: astronomicalStats,
      travelScaleSelect: astronomicalTravelScale,
      automaticButton: astronomicalAutoRebase,
      manualButton: astronomicalManualRebase,
    });
    if (disposed) {
      nextDemo.dispose();
      return;
    }
    characterDemo?.dispose();
    integratedDemo?.dispose();
    environmentDemo?.dispose();
    resourceDemo?.dispose();
    streamingDemo?.dispose();
    characterDemo = null;
    integratedDemo = null;
    environmentDemo = null;
    resourceDemo = null;
    streamingDemo = null;
    cubeDemo = null;
    astronomicalDemo = nextDemo;
    flightHud.hidden = true;
    characterHud.hidden = true;
    integratedHud.hidden = true;
    flightHelp.hidden = true;
    characterHelp.hidden = true;
    integratedHelp.hidden = true;
    environmentHelp.hidden = true;
    streamingHelp.hidden = true;
    astronomicalHelp.hidden = false;
    resourceDebug.hidden = true;
    streamingDebug.hidden = true;
    environmentDebug.hidden = true;
    astronomicalDebug.hidden = false;
    proceduralPanel.hidden = true;
    proceduralButton.setAttribute('aria-expanded', 'false');
    demoButton.textContent = 'CUBE DEMO';
    characterButton.textContent = 'CHARACTER DEMO';
    integratedButton.textContent = 'INTEGRATED DEMO';
    environmentButton.textContent = 'ENVIRONMENT DEMO';
    resourceButton.textContent = 'RESOURCE DEMO';
    streamingButton.textContent = 'STREAMING DEMO';
    astronomicalButton.textContent = 'EXIT ASTRONOMICAL DEMO';
    started = true;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start the astronomical demo:', error);
    astronomicalButton.textContent = 'ASTRONOMICAL DEMO ERROR';
    if (!disposed) {
      flightDemo = new FlightDemo(engine, flightStatus);
      flightHud.hidden = false;
      flightHelp.hidden = false;
    }
  } finally {
    astronomicalButton.disabled = false;
    for (const button of otherButtons) button.disabled = started;
  }
};
const toggleStreamingDemo = async () => {
  if (streamingDemo) {
    streamingDemo.dispose();
    streamingDemo = null;
    streamingDebug.hidden = true;
    streamingButton.textContent = 'STREAMING DEMO';
    flightDemo = new FlightDemo(engine, flightStatus);
    flightHud.hidden = false;
    flightHelp.hidden = false;
    flightDemo.enabled = proceduralPanel.hidden;
    streamingHelp.hidden = true;
    demoButton.textContent = 'CUBE DEMO';
    characterButton.textContent = 'CHARACTER DEMO';
    integratedButton.textContent = 'INTEGRATED DEMO';
    demoButton.disabled = false;
    characterButton.disabled = false;
    integratedButton.disabled = false;
    environmentButton.disabled = false;
    resourceButton.disabled = false;
    proceduralButton.disabled = false;
    astronomicalButton.disabled = false;
    resourceButton.textContent = 'RESOURCE DEMO';
    return;
  }
  streamingButton.disabled = true;
  demoButton.disabled = true;
  characterButton.disabled = true;
  integratedButton.disabled = true;
  environmentButton.disabled = true;
  resourceButton.disabled = true;
  astronomicalButton.disabled = true;
  proceduralButton.disabled = true;
  let started = false;
  try {
    const nextDemo = await StreamingDemo.create(engine, {
      stats: streamingStats,
    });
    if (disposed) {
      nextDemo.dispose();
      return;
    }
    flightDemo?.dispose();
    characterDemo?.dispose();
    integratedDemo?.dispose();
    resourceDemo?.dispose();
    cubeDemo?.dispose();
    flightDemo = null;
    characterDemo = null;
    integratedDemo = null;
    resourceDemo = null;
    cubeDemo = null;
    streamingDemo = nextDemo;
    flightHud.hidden = true;
    characterHud.hidden = true;
    integratedHud.hidden = true;
    characterHelp.hidden = true;
    integratedHelp.hidden = true;
    streamingHelp.hidden = false;
    flightHelp.hidden = true;
    resourceDebug.hidden = true;
    resourceButton.textContent = 'RESOURCE DEMO';
    streamingDebug.hidden = false;
    proceduralPanel.hidden = true;
    proceduralButton.setAttribute('aria-expanded', 'false');
    streamingButton.textContent = 'EXIT STREAMING DEMO';
    demoButton.textContent = 'CUBE DEMO';
    characterButton.textContent = 'CHARACTER DEMO';
    integratedButton.textContent = 'INTEGRATED DEMO';
    started = true;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start the streaming demo:', error);
    streamingButton.textContent = 'STREAMING DEMO ERROR';
  } finally {
    streamingButton.disabled = false;
    astronomicalButton.disabled = started;
    demoButton.disabled = started;
    characterButton.disabled = started;
    integratedButton.disabled = started;
    environmentButton.disabled = started;
    resourceButton.disabled = started;
    proceduralButton.disabled = started;
  }
};
const toggleDemo = () => {
  if (flightDemo || characterDemo || integratedDemo) {
    flightDemo?.dispose();
    characterDemo?.dispose();
    integratedDemo?.dispose();
    flightDemo = null;
    characterDemo = null;
    integratedDemo = null;
    cubeDemo = new CubeDemo(engine.world, engine.scene);
    engine.camera.position.fromArray(engine.config.camera.initialPosition);
    engine.camera.quaternion.identity();
    flightHud.hidden = true;
    characterHud.hidden = true;
    integratedHud.hidden = true;
    characterHelp.hidden = true;
    integratedHelp.hidden = true;
    flightHelp.hidden = false;
    characterButton.textContent = 'CHARACTER DEMO';
    integratedButton.textContent = 'INTEGRATED DEMO';
    demoButton.textContent = 'FLIGHT DEMO';
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } else {
    cubeDemo.dispose();
    cubeDemo = null;
    flightDemo = new FlightDemo(engine, flightStatus);
    flightDemo.enabled = proceduralPanel.hidden;
    flightHud.hidden = false;
    demoButton.textContent = 'CUBE DEMO';
  }
};
const toggleCharacter = async () => {
  if (characterDemo) {
    characterDemo.dispose();
    characterDemo = null;
    flightDemo = new FlightDemo(engine, flightStatus);
    flightDemo.enabled = proceduralPanel.hidden;
    characterHud.hidden = true;
    flightHud.hidden = false;
    characterHelp.hidden = true;
    flightHelp.hidden = false;
    characterButton.textContent = 'CHARACTER DEMO';
    integratedButton.textContent = 'INTEGRATED DEMO';
    demoButton.textContent = 'CUBE DEMO';
    astronomicalButton.disabled = false;
    return;
  }
  characterButton.disabled = true;
  demoButton.disabled = true;
  environmentButton.disabled = true;
  astronomicalButton.disabled = true;
  let physics;
  try {
    physics = await PhysicsSystem.create();
  } catch (error) {
    console.error('Unable to start the character demo:', error);
    characterButton.textContent = 'CHARACTER DEMO ERROR';
    return;
  } finally {
    characterButton.disabled = false;
    demoButton.disabled = false;
    environmentButton.disabled = false;
    astronomicalButton.disabled = false;
  }
  if (disposed) {
    physics.dispose();
    return;
  }
  flightDemo?.dispose();
  integratedDemo?.dispose();
  cubeDemo?.dispose();
  flightDemo = null;
  integratedDemo = null;
  cubeDemo = null;
  characterDemo = new CharacterDemo(engine, characterStatus, physics);
  astronomicalButton.disabled = true;
  characterDemo.characterSystem.enabled = proceduralPanel.hidden;
  flightHud.hidden = true;
  characterHud.hidden = false;
  characterHelp.hidden = false;
  integratedHud.hidden = true;
  integratedHelp.hidden = true;
  flightHelp.hidden = true;
  demoButton.textContent = 'CUBE DEMO';
  characterButton.textContent = 'FLIGHT DEMO';
  integratedButton.textContent = 'INTEGRATED DEMO';
};
const toggleIntegrated = async () => {
  if (integratedDemo) {
    integratedDemo.dispose();
    integratedDemo = null;
    flightDemo = new FlightDemo(engine, flightStatus);
    flightDemo.enabled = proceduralPanel.hidden;
    integratedHud.hidden = true;
    integratedHelp.hidden = true;
    flightHud.hidden = false;
    flightHelp.hidden = false;
    integratedButton.textContent = 'INTEGRATED DEMO';
    demoButton.textContent = 'CUBE DEMO';
    astronomicalButton.disabled = false;
    return;
  }
  integratedButton.disabled = true;
  demoButton.disabled = true;
  characterButton.disabled = true;
  environmentButton.disabled = true;
  astronomicalButton.disabled = true;
  let physics;
  try {
    physics = await PhysicsSystem.create();
  } catch (error) {
    console.error('Unable to start the integrated demo:', error);
    integratedButton.textContent = 'INTEGRATED DEMO ERROR';
    return;
  } finally {
    integratedButton.disabled = false;
    demoButton.disabled = false;
    characterButton.disabled = false;
    environmentButton.disabled = false;
    astronomicalButton.disabled = false;
  }
  if (disposed) {
    physics.dispose();
    return;
  }
  flightDemo?.dispose();
  characterDemo?.dispose();
  cubeDemo?.dispose();
  flightDemo = null;
  characterDemo = null;
  cubeDemo = null;
  integratedDemo = new IntegratedDemo(engine, integratedStatus, physics);
  astronomicalButton.disabled = true;
  integratedDemo.characterSystem.enabled = proceduralPanel.hidden;
  flightHud.hidden = true;
  characterHud.hidden = true;
  integratedHud.hidden = false;
  flightHelp.hidden = true;
  characterHelp.hidden = true;
  integratedHelp.hidden = false;
  integratedButton.textContent = 'FLIGHT DEMO';
  characterButton.textContent = 'CHARACTER DEMO';
  demoButton.textContent = 'CUBE DEMO';
};
const toggleEnvironment = async () => {
  if (environmentDemo) {
    environmentDemo.dispose();
    environmentDemo = null;
    environmentDebug.hidden = true;
    environmentHelp.hidden = true;
    integratedHud.hidden = true;
    flightDemo = new FlightDemo(engine, flightStatus);
    flightHud.hidden = false;
    flightHelp.hidden = false;
    environmentButton.textContent = 'ENVIRONMENT DEMO';
    for (const button of [
      demoButton,
      characterButton,
      integratedButton,
      resourceButton,
      streamingButton,
      proceduralButton,
      astronomicalButton,
      planetaryTerrainButton,
      planetaryExplorationButton,
    ])
      button.disabled = false;
    return;
  }
  const otherButtons = [
    demoButton,
    characterButton,
    integratedButton,
    resourceButton,
    streamingButton,
    proceduralButton,
    astronomicalButton,
    planetaryTerrainButton,
    planetaryExplorationButton,
  ];
  environmentButton.disabled = true;
  for (const button of otherButtons) button.disabled = true;
  let physics;
  try {
    physics = await PhysicsSystem.create();
    if (disposed) {
      physics.dispose();
      return;
    }
    flightDemo?.dispose();
    characterDemo?.dispose();
    integratedDemo?.dispose();
    cubeDemo?.dispose();
    flightDemo = null;
    characterDemo = null;
    integratedDemo = null;
    cubeDemo = null;
    environmentDemo = new EnvironmentDemo(
      engine,
      integratedStatus,
      physics,
      environmentStats,
      {
        slot: saveSlot,
        save: saveSlotSave,
        load: saveSlotLoad,
        modify: saveTestModify,
        reload: saveSlotReload,
        status: saveSlotStatus,
      },
    );
    await environmentDemo.initialize();
    if (disposed) return;
    flightHud.hidden = true;
    characterHud.hidden = true;
    integratedHud.hidden = false;
    flightHelp.hidden = true;
    characterHelp.hidden = true;
    integratedHelp.hidden = true;
    environmentHelp.hidden = false;
    environmentDebug.hidden = false;
    proceduralPanel.hidden = true;
    proceduralButton.setAttribute('aria-expanded', 'false');
    environmentButton.textContent = 'EXIT ENVIRONMENT DEMO';
    demoButton.textContent = 'CUBE DEMO';
    characterButton.textContent = 'CHARACTER DEMO';
    integratedButton.textContent = 'INTEGRATED DEMO';
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start the environment demo:', error);
    if (environmentDemo) {
      environmentDemo.dispose();
      environmentDemo = null;
    } else if (physics) {
      physics.dispose();
    }
    if (
      !disposed &&
      !flightDemo &&
      !characterDemo &&
      !integratedDemo &&
      !cubeDemo
    ) {
      flightDemo = new FlightDemo(engine, flightStatus);
    }
    for (const button of otherButtons) button.disabled = false;
    environmentButton.textContent = 'ENVIRONMENT DEMO ERROR';
  } finally {
    environmentButton.disabled = false;
  }
};
const captureMouse = () => {
  if (isUiControl(document.activeElement)) document.activeElement.blur();
  if (
    (flightDemo ||
      navigationDemo ||
      solarSystemDemo ||
      characterDemo ||
      integratedDemo ||
      streamingDemo ||
      environmentDemo ||
      astronomicalDemo ||
      planetaryTerrainDemo ||
      planetaryExplorationDemo) &&
    proceduralPanel.hidden &&
    document.pointerLockElement !== canvas
  ) {
    Promise.resolve(canvas.requestPointerLock()).catch((error) =>
      console.error('Unable to capture mouse:', error),
    );
  }
};
let proceduralDemo;
let sectorDemo;
const toggleNavigation = async () => {
  const otherButtons = [
    demoButton,
    characterButton,
    integratedButton,
    environmentButton,
    resourceButton,
    streamingButton,
    astronomicalButton,
    sectorButton,
    proceduralButton,
    planetaryTerrainButton,
    planetaryExplorationButton,
  ];
  if (navigationDemo) {
    navigationDemo.dispose();
    navigationDemo = null;
    flightDemo = new FlightDemo(engine, flightStatus);
    flightHud.hidden = false;
    flightHelp.hidden = false;
    navigationHelp.hidden = true;
    navigationButton.textContent = 'INTERSTELLAR TRAVEL DEMO';
    for (const button of otherButtons) button.disabled = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    return;
  }
  if (
    characterDemo ||
    integratedDemo ||
    environmentDemo ||
    resourceDemo ||
    streamingDemo ||
    astronomicalDemo ||
    cubeDemo ||
    !sectorPanel.hidden ||
    !proceduralPanel.hidden
  ) {
    return;
  }
  flightDemo?.dispose();
  flightDemo = null;
  navigationButton.disabled = true;
  try {
    navigationDemo = await SectorNavigationDemo.create(engine);
    flightHud.hidden = true;
    flightHelp.hidden = true;
    navigationHelp.hidden = false;
    navigationButton.textContent = 'EXIT TRAVEL DEMO';
    for (const button of otherButtons) button.disabled = true;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start the interstellar travel demo:', error);
    flightDemo = new FlightDemo(engine, flightStatus);
    navigationButton.textContent = 'TRAVEL DEMO ERROR';
  } finally {
    navigationButton.disabled = false;
  }
};
const toggleSolarSystem = () => {
  const otherButtons = [
    demoButton,
    characterButton,
    integratedButton,
    environmentButton,
    resourceButton,
    streamingButton,
    astronomicalButton,
    navigationButton,
    sectorButton,
    proceduralButton,
    planetaryTerrainButton,
    planetaryExplorationButton,
  ];
  if (solarSystemDemo) {
    solarSystemDemo.dispose();
    solarSystemDemo = null;
    solarSystemPanel.hidden = true;
    flightDemo = new FlightDemo(engine, flightStatus);
    flightHud.hidden = false;
    flightHelp.hidden = false;
    solarSystemButton.textContent = 'SOLAR SYSTEM DEMO';
    for (const button of otherButtons) button.disabled = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    return;
  }
  if (
    characterDemo ||
    integratedDemo ||
    environmentDemo ||
    resourceDemo ||
    streamingDemo ||
    astronomicalDemo ||
    navigationDemo ||
    cubeDemo ||
    !sectorPanel.hidden ||
    !proceduralPanel.hidden
  ) {
    return;
  }
  solarSystemButton.disabled = true;
  for (const button of otherButtons) button.disabled = true;
  flightDemo?.dispose();
  flightDemo = null;
  try {
    solarSystemDemo = new SolarSystemDemo(engine, {
      seedInput: document.querySelector('#solar-system-seed'),
      seedForm: document.querySelector('#solar-system-seed-form'),
      systemSelect: document.querySelector('#solar-system-select'),
      bodySelect: document.querySelector('#solar-body-select'),
      timeScale: document.querySelector('#solar-time-scale'),
      orbits: document.querySelector('#solar-orbits'),
      target: document.querySelector('#solar-system-target'),
      details: document.querySelector('#solar-system-details'),
      stats: document.querySelector('#solar-system-stats'),
    });
    solarSystemPanel.hidden = false;
    flightHud.hidden = true;
    flightHelp.hidden = true;
    solarSystemButton.textContent = 'EXIT SOLAR SYSTEM DEMO';
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start the solar-system demo:', error);
    solarSystemDemo?.dispose();
    solarSystemDemo = null;
    flightDemo = new FlightDemo(engine, flightStatus);
    solarSystemButton.textContent = 'SOLAR SYSTEM DEMO ERROR';
    for (const button of otherButtons) button.disabled = false;
  } finally {
    solarSystemButton.disabled = false;
  }
};
const planetaryTerrainElements = () => ({
  seedInput: document.querySelector('#planetary-terrain-seed'),
  seedForm: document.querySelector('#planetary-terrain-seed-form'),
  systemSelect: document.querySelector('#planetary-terrain-system'),
  bodySelect: document.querySelector('#planetary-terrain-body'),
  baseline: document.querySelector('#planetary-baseline'),
  altitude: document.querySelector('#planetary-altitude'),
  wireframe: document.querySelector('#planetary-wireframe'),
  colliders: document.querySelector('#planetary-colliders'),
  oblique: document.querySelector('#planetary-oblique'),
  stars: document.querySelector('#planetary-stars'),
  frustum: document.querySelector('#planetary-frustum'),
  horizon: document.querySelector('#planetary-horizon'),
  stats: document.querySelector('#planetary-terrain-stats'),
  atmosphereEnabled: document.querySelector('#atmosphere-enabled'),
  atmosphereDensity: document.querySelector('#atmosphere-density'),
  atmosphereThickness: document.querySelector('#atmosphere-thickness'),
  atmosphereRayleigh: document.querySelector('#atmosphere-rayleigh'),
  atmosphereMie: document.querySelector('#atmosphere-mie'),
  atmosphereExposure: document.querySelector('#atmosphere-exposure'),
  atmosphereHaze: document.querySelector('#atmosphere-haze'),
  atmospherePreset: document.querySelector('#atmosphere-preset'),
  atmosphereTimeOfDay: document.querySelector('#atmosphere-time-of-day'),
  atmosphereStellarElevationOverride: document.querySelector(
    '#atmosphere-stellar-elevation-override',
  ),
  atmosphereStellarElevation: document.querySelector(
    '#atmosphere-stellar-elevation',
  ),
  atmosphereLightAngle: document.querySelector('#atmosphere-light-angle'),
  atmosphereQuality: document.querySelector('#atmosphere-quality'),
  cloudEnabled: document.querySelector('#cloud-enabled'),
  cloudPreset: document.querySelector('#cloud-preset'),
  cloudCoverage: document.querySelector('#cloud-coverage'),
  cloudDensity: document.querySelector('#cloud-density'),
  cloudAltitude: document.querySelector('#cloud-altitude'),
  cloudThickness: document.querySelector('#cloud-thickness'),
  cloudSpeed: document.querySelector('#cloud-speed'),
  cloudDirection: document.querySelector('#cloud-direction'),
  cloudQuality: document.querySelector('#cloud-quality'),
  spawn: document.querySelector('#planetary-spawn'),
  orbit: document.querySelector('#planetary-orbit'),
  qualityPreset: document.querySelector('#planetary-quality-preset'),
  screenError: document.querySelector('#planetary-screen-error'),
  buildsPerFrame: document.querySelector('#planetary-builds-per-frame'),
  buildBudget: document.querySelector('#planetary-build-budget'),
  workerCount: document.querySelector('#planetary-worker-count'),
  maxChunks: document.querySelector('#planetary-max-chunks'),
  meshResolution: document.querySelector('#planetary-mesh-resolution'),
  detailRadius: document.querySelector('#planetary-detail-radius'),
  collisionRadius: document.querySelector('#planetary-collision-radius'),
  collisionResolution: document.querySelector(
    '#planetary-collision-resolution',
  ),
  cacheLimit: document.querySelector('#planetary-cache-limit'),
  performanceToggle: document.querySelector('#planetary-performance-toggle'),
  performancePanel: document.querySelector('#planetary-performance-panel'),
  performanceGraph: document.querySelector('#planetary-frame-graph'),
});

const togglePlanetaryTerrain = () => {
  if (planetaryExplorationDemo) {
    togglePlanetaryExploration();
    return;
  }
  const otherButtons = [
    demoButton,
    characterButton,
    integratedButton,
    environmentButton,
    resourceButton,
    streamingButton,
    astronomicalButton,
    navigationButton,
    solarSystemButton,
    sectorButton,
    proceduralButton,
    planetaryExplorationButton,
  ];
  if (planetaryTerrainDemo) {
    const player = planetaryTerrainDemo.player;
    planetaryTerrainDemo.dispose();
    planetaryTerrainDemo = null;
    planetaryTerrainPanel.hidden = true;
    flightDemo = new FlightDemo(engine, flightStatus, { player });
    flightHud.hidden = false;
    flightHelp.hidden = false;
    planetaryTerrainButton.textContent = 'PLANETARY TERRAIN DEMO';
    for (const button of otherButtons) button.disabled = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    return;
  }
  if (
    characterDemo ||
    integratedDemo ||
    environmentDemo ||
    resourceDemo ||
    streamingDemo ||
    astronomicalDemo ||
    navigationDemo ||
    solarSystemDemo ||
    cubeDemo ||
    !sectorPanel.hidden ||
    !proceduralPanel.hidden
  ) {
    return;
  }
  planetaryTerrainButton.disabled = true;
  for (const button of otherButtons) button.disabled = true;
  const player = flightDemo?.player ?? null;
  flightDemo?.dispose({ preservePlayer: true });
  flightDemo = null;
  try {
    planetaryTerrainDemo = new PlanetaryTerrainDemo(
      engine,
      planetaryTerrainElements(),
      { player, cloudBaseline: true },
    );
    planetaryTerrainPanel.hidden = false;
    flightHud.hidden = true;
    flightHelp.hidden = true;
    planetaryTerrainButton.textContent = 'EXIT PLANETARY TERRAIN DEMO';
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start the planetary terrain demo:', error);
    planetaryTerrainDemo?.dispose();
    planetaryTerrainDemo = null;
    flightDemo = new FlightDemo(engine, flightStatus, { player });
    planetaryTerrainButton.textContent = 'PLANETARY TERRAIN DEMO ERROR';
    for (const button of otherButtons) button.disabled = false;
  } finally {
    planetaryTerrainButton.disabled = false;
  }
};
const configureGameUi = (active) => {
  gameControls.hidden = !active;
  document.querySelector('#application-mode').textContent = active
    ? 'GAME / PROCEDURAL EXPLORATION'
    : 'DEVELOPMENT DEMONSTRATIONS';
  planetaryTerrainExit.hidden = active;
  planetaryTerrainPanel.querySelector('h2').textContent = active
    ? 'DIAGNOSTICS'
    : 'PLANETARY TERRAIN INSPECTION';
  if (active) {
    document
      .querySelector('#game-save-container')
      .append(planetarySaveControls);
    planetaryTerrainPanel.classList.add('is-minimized');
    planetaryTerrainMinimize.setAttribute('aria-expanded', 'false');
    planetaryTerrainMinimize.textContent = 'EXPAND';
  } else {
    planetaryTerrainPanel.insertBefore(
      planetarySaveControls,
      document.querySelector('#planetary-terrain-seed-form'),
    );
    planetaryTerrainPanel.classList.remove('is-minimized');
    planetaryTerrainMinimize.setAttribute('aria-expanded', 'true');
    planetaryTerrainMinimize.textContent = 'MINIMIZE';
  }

  pauseMenu.setGameMode(active);
};
const togglePlanetaryExploration = async (options = {}) => {
  const game = options.game === true;
  const otherButtons = [
    demoButton,
    characterButton,
    integratedButton,
    environmentButton,
    resourceButton,
    streamingButton,
    astronomicalButton,
    navigationButton,
    solarSystemButton,
    planetaryTerrainButton,
    sectorButton,
    proceduralButton,
  ];
  if (planetaryExplorationDemo) {
    pauseMenu.close(true);
    planetaryExplorationDemo.dispose();
    planetaryExplorationDemo = null;
    isGameMode = false;
    configureGameUi(false);
    engine.resumeSimulation();
    planetarySaveControls.hidden = true;
    planetaryTerrainPanel.hidden = true;
    flightDemo = new FlightDemo(engine, flightStatus);
    flightHud.hidden = false;
    flightHelp.hidden = false;
    navigationHelp.hidden = true;
    planetaryExplorationButton.textContent = 'PLANETARY EXPLORATION DEMO';
    for (const button of otherButtons) button.disabled = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    return;
  }
  if (
    characterDemo ||
    integratedDemo ||
    environmentDemo ||
    resourceDemo ||
    streamingDemo ||
    astronomicalDemo ||
    navigationDemo ||
    solarSystemDemo ||
    planetaryTerrainDemo ||
    cubeDemo ||
    !sectorPanel.hidden ||
    !proceduralPanel.hidden
  ) {
    return;
  }
  planetaryExplorationButton.disabled = true;
  gameButton.disabled = true;
  if (game) gameStatus.textContent = 'PREPARING UNIVERSE...';
  for (const button of otherButtons) button.disabled = true;
  flightDemo?.dispose();
  flightDemo = null;
  try {
    const Environment = game ? GameEnvironment : PlanetaryExplorationDemo;
    planetaryExplorationDemo = await Environment.create(
      engine,
      planetaryTerrainElements(),
      game
        ? {
            stationStartMode: 'generated',
            spawnAtHomeStation: true,
            ...options.gameOptions,
          }
        : {},
    );
    isGameMode = game;
    configureGameUi(game);
    planetaryTerrainPanel.hidden = false;
    planetarySaveControls.hidden = false;
    planetarySaveStatus.textContent = engine.saveManager
      ? 'SAVES AVAILABLE DURING FLIGHT OR WHEN LANDED.'
      : 'SAVES REQUIRE THE ELECTRON APPLICATION.';
    flightHud.hidden = true;
    flightHelp.hidden = true;
    navigationHelp.hidden = false;
    planetaryExplorationButton.textContent = 'EXIT PLANETARY EXPLORATION';
    if (game) {
      gameStatus.textContent = '';
      for (const button of otherButtons) button.disabled = false;
    }
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  } catch (error) {
    console.error('Unable to start planetary exploration:', error);
    planetaryExplorationDemo?.dispose();
    planetaryExplorationDemo = null;
    isGameMode = false;
    configureGameUi(false);
    flightDemo = new FlightDemo(engine, flightStatus);
    planetaryExplorationButton.textContent = 'PLANETARY EXPLORATION ERROR';
    if (game) gameStatus.textContent = `GAME FAILED: ${error.message}`;
    for (const button of otherButtons) button.disabled = false;
  } finally {
    planetaryExplorationButton.disabled = false;
    gameButton.disabled = false;
  }
};
const startGame = async (gameOptions = {}) => {
  if (isGameMode || gameButton.disabled) return;
  if (planetaryExplorationDemo) await togglePlanetaryExploration();
  if (
    characterDemo ||
    integratedDemo ||
    environmentDemo ||
    resourceDemo ||
    streamingDemo ||
    astronomicalDemo ||
    navigationDemo ||
    solarSystemDemo ||
    planetaryTerrainDemo ||
    cubeDemo ||
    !sectorPanel.hidden ||
    !proceduralPanel.hidden
  ) {
    gameStatus.textContent = 'EXIT THE CURRENT DEMO BEFORE SELECTING GAME.';
    return;
  }
  await togglePlanetaryExploration({ game: true, gameOptions });
};
const newGame = () => {
  if (!isGameMode || gameButton.disabled) return;
  newGameSettings.open(pauseMenu.root, document.querySelector('#new-game-button'));
};
const openGameSettings = () => {
  if (gameButton.disabled) return;
  newGameSettings.open(document.querySelector('.hud-controls'), gameButton);
};
const leaveGameForDemo = async (event) => {
  const button = event.target.closest('button');
  if (!button || !isGameMode) return;
  event.stopImmediatePropagation();
  await togglePlanetaryExploration();
  button.click();
};
const withPlanetarySaveControls = async (operation) => {
  if (!planetaryExplorationDemo) return;
  planetarySave.disabled = true;
  planetaryLoad.disabled = true;
  planetarySaveSlot.disabled = true;
  planetaryTerrainExit.disabled = true;
  planetaryExplorationButton.disabled = true;
  gameButton.disabled = true;
  document.querySelector('#new-game-button').disabled = true;
  demoMenu.inert = true;
  try {
    if (!engine.saveManager)
      throw new Error('Saves require the Electron application.');
    await operation();
  } catch (error) {
    console.error('Planetary save operation failed:', error);
    planetarySaveStatus.textContent = `SAVE/LOAD FAILED: ${error.message}`;
  } finally {
    planetarySave.disabled = false;
    planetaryLoad.disabled = false;
    planetarySaveSlot.disabled = false;
    planetaryTerrainExit.disabled = false;
    planetaryExplorationButton.disabled = false;
    gameButton.disabled = false;
    document.querySelector('#new-game-button').disabled = false;
    demoMenu.inert = false;
    // Loading resumes the engine internally. Keep the menu paused.
    if (pauseMenu.open && isGameMode) {
      engine.pauseSimulation();
    }
  }
};
const handlePlanetarySave = () =>
  withPlanetarySaveControls(async () => {
    if (engine.simulationPaused && !pauseMenu.open)
      throw new Error('Exit or reload the demo before saving.');
    const snapshot = planetaryExplorationDemo.captureSaveState();
    const id = planetarySaveSlot.value;
    const existing = (await engine.saveManager.list()).some(
      (slot) => slot.id === id,
    );
    if (existing) {
      const previous = await engine.saveManager.load(id, { restore: false });
      validatePlanetaryExplorationSave(
        previous.save.gameState?.planetaryExploration,
      );
      await engine.saveManager.update(id, snapshot);
    } else {
      await engine.saveManager.create(id, snapshot);
    }
    planetarySaveStatus.textContent = `SAVED ${id.toUpperCase()}`;
  });
const handlePlanetaryLoad = () =>
  withPlanetarySaveControls(async () => {
    const id = planetarySaveSlot.value;
    const result = await engine.saveManager.load(id, { restore: false });
    if (disposed) return;
    const { save } = result;
    const snapshot = validatePlanetaryExplorationSave(
      save.gameState?.planetaryExploration,
    );
    if (save.gameState?.navigation?.universeId !== save.manifest.universeId) {
      throw new Error('Saved universe identity is inconsistent.');
    }
    const terrainVersion = save.manifest.generatorVersions.planetaryTerrain;
    const surfacePlacementVersion = savedSurfacePlacementVersion(
      save.manifest.generatorVersions,
      save.gameState.navigation.generatorVersions,
    );
    const floraAppearanceVersion = savedFloraAppearanceVersion(save.gameState);
    const assetCatalogueVersion = savedAssetCatalogueVersion(
      save.manifest.generatorVersions,
      save.gameState.navigation.generatorVersions,
    );
    const catalogue = loadAssetCatalogue(assetCatalogueVersion);
    validateCatalogueFloraAssets(catalogue);
    validateCatalogueRockAssets(catalogue);
    if (save.gameState?.playerShip?.design)
      resolveShipExterior(save.gameState.playerShip.design, catalogue);
    if (
      typeof terrainVersion !== 'string' ||
      save.gameState.navigation.generatorVersions?.planetaryTerrain !==
      terrainVersion
    ) {
      throw new Error('Saved terrain generator version is inconsistent.');
    }
    planetarySaveStatus.textContent =
      snapshot.mode === 'flight'
        ? 'RESTORING FLIGHT AND COLLISION COVER...'
        : 'LOADING SURFACE TERRAIN AND COLLISION...';
    engine.pauseSimulation();
    planetaryExplorationDemo.dispose();
    planetaryExplorationDemo = null;
    try {
      const Environment = isGameMode
        ? GameEnvironment
        : PlanetaryExplorationDemo;
      planetaryExplorationDemo = await Environment.create(
        engine,
        planetaryTerrainElements(),
        {
          seed: save.manifest.masterSeed,
          universeConfig: save.manifest.configuration,
          planetaryTerrainVersion: terrainVersion,
          surfacePlacementVersion,
          solarSystemVersion:
            save.manifest.generatorVersions.solarSystems ?? '2',
          floraAppearanceVersion,
          stationGeneratorVersion: save.manifest.generatorVersions.stations,
          assetCatalogueVersion,
          stationLayoutVersion: save.gameState?.stationLayoutVersion ?? 1,
          stationStartMode: save.gameState?.stationStartMode ?? 'legacy',
          startingSystemVersion: savedStartingSystemVersion(save.gameState),
          homeStationId: save.gameState?.homeStationId ?? null,

          // New saves restore their exact design.
          shipDesign: save.gameState?.playerShip?.design ?? null,

          // Older saves did not record a ship design. Use the
          // last fixed preview ship as their fallback.
          shipSeed: 'ship-666',
          shipFamily: 'articulated-striker',
        },
      );
      await planetaryExplorationDemo.restorePlanetaryExplorationGameState(
        save.gameState,
      );
      engine.resumeSimulation();
      planetarySaveStatus.textContent = `LOADED ${id.toUpperCase()}${result.recoveredFromBackup ? ' / RECOVERED BACKUP' : ''}`;
    } catch (error) {
      if (disposed) return;
      if (!planetaryExplorationDemo) {
        const Environment = isGameMode
          ? GameEnvironment
          : PlanetaryExplorationDemo;
        planetaryExplorationDemo = await Environment.create(
          engine,
          planetaryTerrainElements(),
        );
        engine.resumeSimulation();
      }
      throw error;
    }
  });
const openSector = () => {
  sectorPanel.hidden = false;
  if (!sectorDemo) {
    sectorDemo = new SectorDemo(engine, {
      canvas: document.querySelector('#sector-canvas'),
      stats: document.querySelector('#sector-stats'),
      selected: document.querySelector('#sector-selected'),
      seedInput: document.querySelector('#sector-seed'),
      brightness: document.querySelector('#sector-brightness'),
      markerSize: document.querySelector('#sector-marker-size'),
      networkToggle: document.querySelector('#sector-network'),
      copyButton: document.querySelector('#sector-copy'),
      randomButton: document.querySelector('#sector-random'),
    });
  }
  const seedInput = document.querySelector('#sector-seed');
  sectorDemo.regenerate(seedInput.value);
  sectorButton.setAttribute('aria-expanded', 'true');
  if (flightDemo) flightDemo.enabled = false;
  if (astronomicalDemo) astronomicalDemo.enabled = false;
  if (characterDemo) characterDemo.characterSystem.enabled = false;
  if (integratedDemo) {
    integratedDemo.characterSystem.enabled = false;
    integratedDemo.enabled = false;
  }
  proceduralPanel.hidden = true;
  seedInput.focus();
};
const closeSector = () => {
  sectorPanel.hidden = true;
  sectorButton.setAttribute('aria-expanded', 'false');
  sectorDemo?.disposeUniverse();
  if (flightDemo) flightDemo.enabled = true;
  if (astronomicalDemo) astronomicalDemo.enabled = true;
  if (characterDemo) characterDemo.characterSystem.enabled = true;
  if (integratedDemo) {
    integratedDemo.characterSystem.enabled = true;
    integratedDemo.enabled = true;
  }
  demoMenu.querySelector('summary').focus();
};
const toggleSector = () => {
  if (sectorPanel.hidden) openSector();
  else closeSector();
};
const openProcedural = () => {
  if (!proceduralDemo) {
    proceduralDemo = new ProceduralDemo();
    proceduralDemo.regenerate(seedInput.value);
  }
  proceduralPanel.hidden = false;
  if (flightDemo) flightDemo.enabled = false;
  if (astronomicalDemo) astronomicalDemo.enabled = false;
  if (characterDemo) characterDemo.characterSystem.enabled = false;
  if (integratedDemo) {
    integratedDemo.characterSystem.enabled = false;
    integratedDemo.enabled = false;
  }
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  proceduralButton.setAttribute('aria-expanded', 'true');
  seedInput.focus();
};
const closeProcedural = () => {
  proceduralPanel.hidden = true;
  if (flightDemo) flightDemo.enabled = true;
  if (astronomicalDemo) astronomicalDemo.enabled = true;
  if (characterDemo) characterDemo.characterSystem.enabled = true;
  if (integratedDemo) {
    integratedDemo.characterSystem.enabled = true;
    integratedDemo.enabled = true;
  }
  proceduralButton.setAttribute('aria-expanded', 'false');
  demoMenu.querySelector('summary').focus();
};
const regenerate = (event) => {
  event.preventDefault();
  proceduralDemo.regenerate(seedInput.value);
};
const toggleFullscreen = () => {
  engine.toggleFullscreen().catch((error) => {
    console.error('Unable to toggle fullscreen:', error);
  });
};
const togglePlanetaryTerrainPanel = () => {
  const minimized = planetaryTerrainPanel.classList.toggle('is-minimized');
  planetaryTerrainMinimize.setAttribute('aria-expanded', String(!minimized));
  planetaryTerrainMinimize.textContent = minimized ? 'EXPAND' : 'MINIMIZE';
};
const handleDemoMenuClick = (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  demoMenu.open = false;
  if (document.activeElement === button)
    demoMenu.querySelector('summary').focus();
};
const handleKeyDown = (event) => {
  if (
    event.code === 'KeyF' &&
    !event.repeat &&
    !isUiControl(event.target) &&
    !navigationDemo?.mapOpen
  ) {
    event.preventDefault();
    toggleFullscreen();
  }
};
const dispose = () => {
  disposed = true;
  pauseMenu.dispose();
  newGameSettings?.dispose();
  fullscreenButton.removeEventListener('click', toggleFullscreen);
  gameButton.removeEventListener('click', openGameSettings);
  document
    .querySelector('#new-game-button')
    .removeEventListener('click', newGame);
  demoMenu.removeEventListener('click', leaveGameForDemo, true);
  demoMenu.removeEventListener('click', handleDemoMenuClick);
  demoButton.removeEventListener('click', toggleDemo);
  characterButton.removeEventListener('click', toggleCharacter);
  integratedButton.removeEventListener('click', toggleIntegrated);
  environmentButton.removeEventListener('click', toggleEnvironment);
  resourceButton.removeEventListener('click', toggleResourceDemo);
  streamingButton.removeEventListener('click', toggleStreamingDemo);
  astronomicalButton.removeEventListener('click', toggleAstronomical);
  navigationButton.removeEventListener('click', toggleNavigation);
  solarSystemButton.removeEventListener('click', toggleSolarSystem);
  solarSystemExit.removeEventListener('click', toggleSolarSystem);
  planetaryTerrainButton.removeEventListener('click', togglePlanetaryTerrain);
  planetaryTerrainExit.removeEventListener('click', togglePlanetaryTerrain);
  planetaryTerrainMinimize.removeEventListener(
    'click',
    togglePlanetaryTerrainPanel,
  );
  planetaryExplorationButton.removeEventListener(
    'click',
    togglePlanetaryExploration,
  );
  planetarySave.removeEventListener('click', handlePlanetarySave);
  planetaryLoad.removeEventListener('click', handlePlanetaryLoad);
  sectorButton.removeEventListener('click', toggleSector);
  canvas.removeEventListener('click', captureMouse);
  proceduralButton.removeEventListener('click', openProcedural);
  proceduralClose.removeEventListener('click', closeProcedural);
  seedForm.removeEventListener('submit', regenerate);
  window.removeEventListener('keydown', handleKeyDown);
  flightDemo?.dispose();
  characterDemo?.dispose();
  integratedDemo?.dispose();
  environmentDemo?.dispose();
  resourceDemo?.dispose();
  streamingDemo?.dispose();
  astronomicalDemo?.dispose();
  navigationDemo?.dispose();
  solarSystemDemo?.dispose();
  planetaryTerrainDemo?.dispose();
  planetaryExplorationDemo?.dispose();
  sectorDemo?.dispose();
  cubeDemo?.dispose();
  engine.dispose();
};

fullscreenButton.addEventListener('click', toggleFullscreen);
gameButton.addEventListener('click', openGameSettings);
document.querySelector('#new-game-button').addEventListener('click', newGame);
demoMenu.addEventListener('click', leaveGameForDemo, true);
demoMenu.addEventListener('click', handleDemoMenuClick);
demoButton.addEventListener('click', toggleDemo);
characterButton.addEventListener('click', toggleCharacter);
integratedButton.addEventListener('click', toggleIntegrated);
environmentButton.addEventListener('click', toggleEnvironment);
resourceButton.addEventListener('click', toggleResourceDemo);
streamingButton.addEventListener('click', toggleStreamingDemo);
astronomicalButton.addEventListener('click', toggleAstronomical);
navigationButton.addEventListener('click', toggleNavigation);
solarSystemButton.addEventListener('click', toggleSolarSystem);
solarSystemExit.addEventListener('click', toggleSolarSystem);
planetaryTerrainButton.addEventListener('click', togglePlanetaryTerrain);
planetaryTerrainExit.addEventListener('click', togglePlanetaryTerrain);
planetaryTerrainMinimize.addEventListener('click', togglePlanetaryTerrainPanel);
planetaryExplorationButton.addEventListener(
  'click',
  togglePlanetaryExploration,
);
planetarySave.addEventListener('click', handlePlanetarySave);
planetaryLoad.addEventListener('click', handlePlanetaryLoad);
sectorButton.addEventListener('click', toggleSector);
document.querySelector('#sector-close').addEventListener('click', closeSector);
document
  .querySelector('#sector-seed-form')
  .addEventListener('submit', (event) => {
    event.preventDefault();
    sectorDemo?.regenerate(document.querySelector('#sector-seed').value);
  });
document.querySelector('#sector-random').addEventListener('click', () => {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  const seed = `sector-${value[0].toString(16).padStart(8, '0')}`;
  sectorDemo?.regenerate(seed);
});
document.querySelector('#sector-copy').addEventListener('click', async () => {
  await navigator.clipboard?.writeText(
    document.querySelector('#sector-seed').value,
  );
});
document
  .querySelector('#sector-reset')
  .addEventListener('click', () => sectorDemo?.resetView());
document
  .querySelector('#sector-focus')
  .addEventListener('click', () => sectorDemo?.focusSelected());
document.querySelector('#sector-brightness').addEventListener('input', () => {
  sectorDemo?.disposeUniverse();
  sectorDemo?.buildMarkers();
  sectorDemo?.buildNetwork();
  sectorDemo?.selectSystem(sectorDemo.selectedSystem);
});
document.querySelector('#sector-marker-size').addEventListener('input', () => {
  sectorDemo?.disposeUniverse();
  sectorDemo?.buildMarkers();
  sectorDemo?.buildNetwork();
  sectorDemo?.selectSystem(sectorDemo.selectedSystem);
});
document.querySelector('#sector-network').addEventListener('change', () => {
  sectorDemo?.disposeUniverse();
  sectorDemo?.buildMarkers();
  sectorDemo?.buildNetwork();
  sectorDemo?.selectSystem(sectorDemo.selectedSystem);
});
canvas.addEventListener('click', captureMouse);
proceduralButton.addEventListener('click', openProcedural);
proceduralClose.addEventListener('click', closeProcedural);
seedForm.addEventListener('submit', regenerate);
window.addEventListener('keydown', handleKeyDown);
window.addEventListener('pagehide', dispose, { once: true });
engine.start({
  update: (delta) => {
    cubeDemo?.update(delta);
    resourceDemo?.update(delta);
  },
});
const mainMenu = document.querySelector('#main-menu');
const mainMenuCanvas = document.querySelector('#main-menu-canvas');
const mainMenuStatus = document.querySelector('#main-menu-status');
const mainMenuSlot = document.querySelector('#main-menu-slot');

const mainMenuNew = document.querySelector('#main-menu-new');
const mainMenuLoad = document.querySelector('#main-menu-load');
const mainMenuDemos = document.querySelector('#main-menu-demos');
const mainMenuEditor = document.querySelector('#main-menu-editor');
const assetEditorElement = document.querySelector('#asset-editor');
const mainMenuExit = document.querySelector('#main-menu-exit');

const returnToMainMenu = document.querySelector('#return-to-main-menu');

// One seed per application launch. Returning to the menu keeps the same planet.
const menuSeed = globalThis.crypto?.randomUUID?.() ??
  `menu-${Date.now()}-${Math.random()}`;

let mainMenuBackground = null;
let menuBusy = false;
let assetEditor = null;

function setMainMenuBusy(busy) {
  menuBusy = busy;

  mainMenuNew.disabled = busy;
  mainMenuLoad.disabled = busy;
  mainMenuDemos.disabled = busy;
  mainMenuEditor.disabled = busy;
  mainMenuSlot.disabled = busy;
}

function showMainMenu() {
  mainMenu.hidden = false;
  mainMenuStatus.textContent = '';

  if (flightDemo) {
    flightDemo.enabled = false;
  }

  try {
    mainMenuBackground = new MainMenuBackground(
      mainMenuCanvas,
      menuSeed,
    );
  } catch (error) {
    console.error('Unable to generate menu planet:', error);
    mainMenuStatus.textContent =
      'BACKGROUND UNAVAILABLE — MENU CONTROLS ARE STILL AVAILABLE.';
  }

  mainMenuNew.focus();
}

function hideMainMenu() {
  mainMenu.hidden = true;

  mainMenuBackground?.dispose();
  mainMenuBackground = null;
}

newGameSettings = new NewGameSettings(
  document.querySelector('#new-game-settings'),
  {
    start: async (options) => {
      // The pause overlay is removed during replacement; keep the loading UI visible.
      document.body.append(newGameSettings.root);
      const replacingGame = isGameMode;
      try {
        if (isGameMode) {
          gameControls.open = false;
          await togglePlanetaryExploration();
        }
        await startGame(options);
        if (!isGameMode) {
          throw new Error(gameStatus.textContent || 'Unable to start game.');
        }
        if (!mainMenu.hidden) hideMainMenu();
        engine.pauseSimulation();
        try {
          newGameSettings.setStatus('PREPARING STARTING SYSTEM...');
          await planetaryExplorationDemo.waitForNewGameReady();
        } finally {
          engine.resumeSimulation();
        }
      } catch (error) {
        if (replacingGame && !isGameMode && mainMenu.hidden) showMainMenu();
        if (!mainMenu.hidden && flightDemo) flightDemo.enabled = false;
        throw error;
      }
    },
    back: () => {},
  },
);

mainMenuNew.addEventListener('click', () => {
  if (!menuBusy) {
    newGameSettings.open(mainMenu.querySelector('.main-menu__panel'), mainMenuNew);
  }
});

mainMenuLoad.addEventListener('click', async () => {
  if (menuBusy) return;

  setMainMenuBusy(true);
  mainMenuStatus.textContent = 'LOADING SAVE...';

  try {
    if (!engine.saveManager) {
      throw new Error('Save slots require the Electron application.');
    }

    const slotId = mainMenuSlot.value;
    const slots = await engine.saveManager.list();

    if (!slots.some((slot) => slot.id === slotId)) {
      throw new Error('That save slot is empty.');
    }

    planetarySaveSlot.value = slotId;

    if (!isGameMode) {
      await startGame();
    }

    if (!isGameMode) {
      throw new Error(gameStatus.textContent || 'Unable to start game.');
    }

    await handlePlanetaryLoad();

    if (!planetarySaveStatus.textContent.startsWith('LOADED ')) {
      throw new Error(
        planetarySaveStatus.textContent || 'Unable to load save.',
      );
    }

    hideMainMenu();
  } catch (error) {
    console.error('Unable to load from main menu:', error);
    mainMenuStatus.textContent = `LOAD FAILED: ${error.message}`;

    if (flightDemo) flightDemo.enabled = false;
  } finally {
    setMainMenuBusy(false);
  }
});

mainMenuDemos.addEventListener('click', async () => {
  if (menuBusy) return;

  setMainMenuBusy(true);

  try {
    if (isGameMode) {
      await togglePlanetaryExploration();
    }

    configureGameUi(false);

    if (flightDemo) {
      flightDemo.enabled = true;
    }

    hideMainMenu();
  } finally {
    setMainMenuBusy(false);
  }
});

mainMenuEditor.addEventListener('click', () => {
  if (menuBusy) return;
  const wasPaused = engine.simulationPaused;
  const siblings = [...assetEditorElement.parentElement.children]
    .filter((element) => element !== assetEditorElement)
    .map((element) => ({ element, inert: element.inert }));
  const restoreInput = () => {
    for (const { element, inert } of siblings) element.inert = inert;
  };
  try {
    engine.pauseSimulation();
    hideMainMenu();
    for (const { element } of siblings) element.inert = true;
    assetEditorElement.hidden = false;
    assetEditor = new AssetEditor(assetEditorElement, () => {
      assetEditor.dispose();
      assetEditor = null;
      assetEditorElement.hidden = true;
      restoreInput();
      if (!wasPaused) engine.resumeSimulation();
      showMainMenu();
    });
  } catch (error) {
    assetEditorElement.hidden = true;
    restoreInput();
    if (!wasPaused) engine.resumeSimulation();
    showMainMenu();
    mainMenuStatus.textContent = `EDITOR FAILED: ${error.message}`;
    console.error('Unable to open asset editor:', error);
  }
});

mainMenuExit.addEventListener('click', () => {
  if (window.appControls?.quit) {
    window.appControls.quit();
  } else {
    window.close();
  }
});

returnToMainMenu.addEventListener('click', async () => {
  if (!isGameMode || gameButton.disabled) return;

  gameControls.open = false;

  await togglePlanetaryExploration();
  showMainMenu();
});

window.addEventListener(
  'pagehide',
  () => { mainMenuBackground?.dispose(); assetEditor?.dispose(); },
  { once: true },
);

if (!new URLSearchParams(window.location.search).has('demos')) {
  showMainMenu();
} else {
  configureGameUi(false);
}

// Two frames let the first image paint beneath the loading screen.
requestAnimationFrame(() =>
  requestAnimationFrame(() => window.bootScreen?.complete()),
);
