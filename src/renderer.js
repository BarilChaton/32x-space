import './index.css';
import { Engine } from './engine/engine.js';
import { CubeDemo } from './game/cubeDemo.js';

const canvas = document.querySelector('#game-canvas');
const fpsElement = document.querySelector('#fps-counter');
const fullscreenButton = document.querySelector('#fullscreen-button');

if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('The game canvas was not found.');
}
if (!(fullscreenButton instanceof HTMLButtonElement)) {
  throw new Error('The fullscreen button was not found.');
}

const engine = new Engine({ canvas, fpsElement });
const cubeDemo = new CubeDemo(engine.world, engine.scene);
const toggleFullscreen = () => {
  engine.toggleFullscreen().catch((error) => {
    console.error('Unable to toggle fullscreen:', error);
  });
};
const handleKeyDown = (event) => {
  if (event.code === 'KeyF' && !event.repeat) {
    event.preventDefault();
    toggleFullscreen();
  }
};
const dispose = () => {
  fullscreenButton.removeEventListener('click', toggleFullscreen);
  window.removeEventListener('keydown', handleKeyDown);
  cubeDemo.dispose();
  engine.dispose();
};

fullscreenButton.addEventListener('click', toggleFullscreen);
window.addEventListener('keydown', handleKeyDown);
window.addEventListener('pagehide', dispose, { once: true });
engine.start({ update: (delta) => cubeDemo.update(delta) });
