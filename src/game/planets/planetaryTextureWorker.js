import { createPlanetarySurfaceTextureData } from './planetarySurfaceAppearance.js';

self.addEventListener('message', ({ data: { taskId, payload } }) => {
  try {
    const result = createPlanetarySurfaceTextureData(payload.body, {
      version: payload.version,
    });
    self.postMessage({ kind: 'result', taskId, result }, [result.data.buffer]);
  } catch (error) {
    self.postMessage({
      kind: 'error',
      taskId,
      error: { name: error.name, message: error.message, stack: error.stack },
    });
  }
});
