import { createNoise, deriveSeed, fractalNoise } from './index.js';
import { SeededRandom } from './random.js';

/** Generates deterministic indexed terrain data without rendering dependencies. */
export async function generateTerrain(
  {
    seed,
    chunkX,
    chunkZ,
    size,
    segments,
    heightScale = 1,
    decorationCount = 18,
    skirtDepth = 2,
  },
  { signal, onProgress = () => {}, yieldControl = yieldToWorker } = {},
) {
  if (
    !['string', 'number'].includes(typeof seed) ||
    (typeof seed === 'number' && !Number.isFinite(seed)) ||
    !Number.isInteger(chunkX) ||
    !Number.isInteger(chunkZ) ||
    !Number.isFinite(size) ||
    size <= 0 ||
    !Number.isInteger(segments) ||
    segments < 2 ||
    !Number.isFinite(heightScale) ||
    heightScale < 0 ||
    !Number.isInteger(decorationCount) ||
    decorationCount < 0 ||
    !Number.isFinite(skirtDepth) ||
    skirtDepth <= 0
  ) {
    throw new TypeError('Invalid terrain generation parameters.');
  }
  if (typeof onProgress !== 'function' || typeof yieldControl !== 'function') {
    throw new TypeError('Terrain generation callbacks must be functions.');
  }

  const noise = createNoise(deriveSeed(seed, 'terrain'));
  const rowLength = segments + 1;
  const surfaceVertices = rowLength * rowLength;
  const skirtVertices = rowLength * 4;
  const positions = new Float32Array((surfaceVertices + skirtVertices) * 3);
  const normals = new Float32Array(positions.length);
  const surfaceIndexCount = segments * segments * 6;
  const indices = new Uint32Array(surfaceIndexCount + segments * 4 * 6);
  const step = size / segments;
  const originX = chunkX * size;
  const originZ = chunkZ * size;
  let indexOffset = 0;

  for (let z = 0; z <= segments; z++) {
    throwIfAborted(signal);
    for (let x = 0; x <= segments; x++) {
      const worldX = originX + x * step;
      const worldZ = originZ + z * step;
      const height =
        heightScale * sampleHeight(noise.gradient2D, worldX, worldZ);
      const vertex = z * rowLength + x;
      const offset = vertex * 3;
      positions[offset] = x * step;
      positions[offset + 1] = height;
      positions[offset + 2] = z * step;
      const slopeX =
        (sampleHeight(noise.gradient2D, worldX + 0.1, worldZ) -
          sampleHeight(noise.gradient2D, worldX - 0.1, worldZ)) *
        heightScale;
      const slopeZ =
        (sampleHeight(noise.gradient2D, worldX, worldZ + 0.1) -
          sampleHeight(noise.gradient2D, worldX, worldZ - 0.1)) *
        heightScale;
      const inverseLength = 1 / Math.hypot(slopeX, 1, slopeZ);
      normals[offset] = -slopeX * inverseLength;
      normals[offset + 1] = inverseLength;
      normals[offset + 2] = -slopeZ * inverseLength;
      if (x < segments && z < segments) {
        const a = vertex;
        const b = vertex + 1;
        const c = vertex + rowLength;
        const d = c + 1;
        indices.set([a, c, b, b, c, d], indexOffset);
        indexOffset += 6;
      }
    }
    if (z % 4 === 0) {
      onProgress({
        completed: z,
        total: segments + 1,
        percent: Math.round((z / segments) * 100),
      });
      await yieldControl();
    }
  }

  const edges = [
    Array.from({ length: rowLength }, (_, index) => index),
    Array.from(
      { length: rowLength },
      (_, index) => segments * rowLength + index,
    ),
    Array.from({ length: rowLength }, (_, index) => index * rowLength),
    Array.from(
      { length: rowLength },
      (_, index) => index * rowLength + segments,
    ),
  ];
  let skirtVertex = surfaceVertices;
  for (const [edgeIndex, edge] of edges.entries()) {
    for (let index = 0; index < edge.length; index += 1) {
      const source = edge[index];
      const sourceOffset = source * 3;
      const targetOffset = skirtVertex * 3;
      positions[targetOffset] = positions[sourceOffset];
      positions[targetOffset + 1] = positions[sourceOffset + 1] - skirtDepth;
      positions[targetOffset + 2] = positions[sourceOffset + 2];
      const outward = [
        [0, 0, -1],
        [0, 0, 1],
        [-1, 0, 0],
        [1, 0, 0],
      ][edgeIndex];
      normals.set(outward, targetOffset);
      if (index + 1 < edge.length) {
        const nextSource = edge[index + 1];
        const nextSkirt = skirtVertex + 1;
        indices.set(
          [source, nextSource, skirtVertex, nextSource, nextSkirt, skirtVertex],
          indexOffset,
        );
        indexOffset += 6;
      }
      skirtVertex += 1;
    }
  }

  const random = new SeededRandom(
    deriveSeed(seed, 'decorations', chunkX, chunkZ),
  );
  const decorations = new Float32Array(decorationCount * 4);
  for (let index = 0; index < decorationCount; index += 1) {
    throwIfAborted(signal);
    const x = random.float(0.5, size - 0.5);
    const z = random.float(0.5, size - 0.5);
    const height =
      heightScale * sampleHeight(noise.gradient2D, originX + x, originZ + z);
    const offset = index * 4;
    decorations[offset] = x;
    decorations[offset + 1] = height;
    decorations[offset + 2] = z;
    decorations[offset + 3] = random.float(0.4, 1.2);
  }

  throwIfAborted(signal);
  onProgress({ completed: segments + 1, total: segments + 1, percent: 100 });
  return {
    positions,
    normals,
    indices,
    surfaceIndices: indices.subarray(0, surfaceIndexCount),
    decorations,
    surfaceVertices,
    segments,
  };
}

function sampleHeight(noise, x, z) {
  return fractalNoise(noise, [x * 0.045, z * 0.045], {
    octaves: 4,
    frequency: 1,
    amplitude: 0.6,
    persistence: 0.5,
  });
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw (
      signal.reason ??
      new DOMException('The operation was aborted.', 'AbortError')
    );
  }
}

function yieldToWorker() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
