import './index.css';
import { Engine } from './engine/engine.js';
import { CubeDemo } from './game/cubeDemo.js';
import { ProceduralDemo } from './game/proceduralDemo.js';

const canvas = document.querySelector('#game-canvas');
const fpsElement = document.querySelector('#fps-counter');
const fullscreenButton = document.querySelector('#fullscreen-button');
const proceduralButton = document.querySelector('#procedural-button');
const proceduralClose = document.querySelector('#procedural-close');
const proceduralPanel = document.querySelector('#procedural-demo');
const seedForm = document.querySelector('#seed-form');
const seedInput = document.querySelector('#seed-input');

if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('The game canvas was not found.');
}
if (!(fullscreenButton instanceof HTMLButtonElement)) {
  throw new Error('The fullscreen button was not found.');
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

const engine = new Engine({ canvas, fpsElement });
const cubeDemo = new CubeDemo(engine.world, engine.scene);
let proceduralDemo;
const openProcedural = () => {
  if (!proceduralDemo) {
    proceduralDemo = new ProceduralDemo();
    proceduralDemo.regenerate(seedInput.value);
  }
  proceduralPanel.hidden = false;
  proceduralButton.setAttribute('aria-expanded', 'true');
  seedInput.focus();
};
const closeProcedural = () => {
  proceduralPanel.hidden = true;
  proceduralButton.setAttribute('aria-expanded', 'false');
  proceduralButton.focus();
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
const handleKeyDown = (event) => {
  if (
    event.code === 'KeyF' &&
    !event.repeat &&
    !(event.target instanceof HTMLInputElement)
  ) {
    event.preventDefault();
    toggleFullscreen();
  }
};
const dispose = () => {
  fullscreenButton.removeEventListener('click', toggleFullscreen);
  proceduralButton.removeEventListener('click', openProcedural);
  proceduralClose.removeEventListener('click', closeProcedural);
  seedForm.removeEventListener('submit', regenerate);
  window.removeEventListener('keydown', handleKeyDown);
  cubeDemo.dispose();
  engine.dispose();
};

fullscreenButton.addEventListener('click', toggleFullscreen);
proceduralButton.addEventListener('click', openProcedural);
proceduralClose.addEventListener('click', closeProcedural);
seedForm.addEventListener('submit', regenerate);
window.addEventListener('keydown', handleKeyDown);
window.addEventListener('pagehide', dispose, { once: true });
engine.start({ update: (delta) => cubeDemo.update(delta) });
