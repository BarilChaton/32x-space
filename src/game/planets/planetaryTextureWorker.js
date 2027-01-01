import { createPlanetarySurfaceTextureData } from './planetarySurfaceAppearance.js';
import {
  createGasGiantAppearance,
  createIceGiantAppearance,
  createGasGiantTextureData,
} from './gasGiantAppearance.js';

self.addEventListener('message', ({ data: { taskId, payload } }) => {
  try {
    const giant = ['gasGiant', 'iceGiant'].includes(
      payload.body.classification,
    );
    const result = giant
      ? createGasGiantTextureData(
          payload.body.classification === 'iceGiant'
            ? createIceGiantAppearance(payload.body)
            : createGasGiantAppearance(payload.body),
          { width: 128, height: 64 },
        )
      : createPlanetarySurfaceTextureData(payload.body, {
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
