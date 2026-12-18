/**
 * Aligns odd fine-edge vertices with the coarse neighbor's straight segments.
 * The original local positions are retained so a later merge can undo stitching.
 */
export function stitchSphericalTerrainEdges(
  positions,
  originalPositions,
  resolution,
  edges,
) {
  if (!Number.isInteger(resolution) || resolution < 2 || resolution % 2) {
    throw new RangeError('Terrain stitching requires an even resolution.');
  }

  positions.set(originalPositions);
  const stride = resolution + 1;
  const surfaceCount = stride * stride;
  const edgeIndices = {
    bottom: (i) => i,
    top: (i) => resolution * stride + i,
    left: (i) => i * stride,
    right: (i) => i * stride + resolution,
  };
  const edgeNumbers = { bottom: 0, top: 1, left: 2, right: 3 };
  for (const edge of edges) {
    const vertex = edgeIndices[edge];
    if (!vertex) throw new RangeError(`Unknown terrain edge: ${edge}`);
    for (let i = 1; i < resolution; i += 2) {
      for (let axis = 0; axis < 3; axis += 1) {
        positions[vertex(i) * 3 + axis] =
          (originalPositions[vertex(i - 1) * 3 + axis] +
            originalPositions[vertex(i + 1) * 3 + axis]) /
          2;
        const skirt = surfaceCount + edgeNumbers[edge] * stride;
        if (positions.length >= (skirt + stride) * 3) {
          positions[(skirt + i) * 3 + axis] =
            (originalPositions[(skirt + i - 1) * 3 + axis] +
              originalPositions[(skirt + i + 1) * 3 + axis]) /
            2;
        }
      }
    }
  }
}

/**
 * Removes fine-edge T-junctions by reusing the matching coarse endpoints.
 * Degenerate boundary triangles are harmless; remaining triangles cover the patch.
 */
export function stitchSphericalTerrainIndices(
  indices,
  originalIndices,
  resolution,
  edges,
) {
  if (!Number.isInteger(resolution) || resolution < 2 || resolution % 2) {
    throw new RangeError('Terrain stitching requires an even resolution.');
  }
  const stride = resolution + 1;
  const remap = new Map();
  for (const edge of edges) {
    for (let i = 1; i < resolution; i += 2) {
      let index;
      let previous;
      if (edge === 'bottom' || edge === 'top') {
        index = (edge === 'top' ? resolution * stride : 0) + i;
        previous = index - 1;
      } else if (edge === 'left' || edge === 'right') {
        index = i * stride + (edge === 'right' ? resolution : 0);
        previous = index - stride;
      } else {
        throw new RangeError(`Unknown terrain edge: ${edge}`);
      }
      remap.set(index, previous);
    }
  }
  for (let i = 0; i < originalIndices.length; i += 1) {
    indices[i] = remap.get(originalIndices[i]) ?? originalIndices[i];
  }
}
