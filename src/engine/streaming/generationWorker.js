import { generateTerrain } from '../procedural/terrain.js';
import { generateSphericalTerrainChunk } from '../procedural/sphericalTerrain.js';

const activeTasks = new Map();

self.addEventListener('message', (event) => {
  const message = event.data;
  if (message?.kind === 'cancel') {
    activeTasks.get(message.taskId)?.abort();
    return;
  }
  if (message?.kind !== 'task') return;

  const controller = new AbortController();
  activeTasks.set(message.taskId, controller);
  runTask(message, controller.signal)
    .then((result) => {
      if (controller.signal.aborted) return;
      self.postMessage(
        { kind: 'result', taskId: message.taskId, result },
        collectTransferables(result),
      );
    })
    .catch((error) => {
      if (controller.signal.aborted) return;
      self.postMessage({
        kind: 'error',
        taskId: message.taskId,
        error: { name: error.name, message: error.message, stack: error.stack },
      });
    })
    .finally(() => activeTasks.delete(message.taskId));
});

async function runTask(message, signal) {
  if (message.type === 'terrain.generate') {
    return generateTerrain(message.payload, {
      signal,
      onProgress: (progress) =>
        self.postMessage({
          kind: 'progress',
          taskId: message.taskId,
          progress,
        }),
    });
  }
  if (message.type === 'terrain.spherical.generate') {
    return generateSphericalTerrainChunk(message.payload, { signal });
  }
  throw new Error(`Unknown generation task type: ${message.type}`);
}

function collectTransferables(value, result = new Set()) {
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) result.add(value.buffer);
  } else if (value instanceof ArrayBuffer) {
    result.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectTransferables(item, result);
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value))
      collectTransferables(child, result);
  }
  return [...result];
}
