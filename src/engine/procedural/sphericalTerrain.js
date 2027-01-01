import { clamp, lerp, smoothstep } from './math.js';
import { createNoise, domainWarp, fractalNoise, ridgedNoise } from './noise.js';
import { cubeSphereDirection } from './cubeSphere.js';

/** Creates a deterministic planet-relative sampler from plain profile data. */
export function createSphericalHeightSampler(profile) {
  validateProfile(profile);
  const continents = createNoise(profile.seeds.continents);
  const regions = createNoise(profile.seeds.regions);
  const mountains = createNoise(profile.seeds.mountains);
  const detail = createNoise(profile.seeds.detail);
  const landforms = profile.landforms;
  const landformNoise = landforms
    ? {
      region: createNoise(landforms.regionSeed).value3D,
      hills: createNoise(landforms.hillSeed).gradient3D,
      mountains: createNoise(landforms.mountainSeed).gradient3D,
      canyons: createNoise(landforms.canyonSeed).gradient3D,
    }
    : null;
  const erosion = profile.erosion;
  const erosionNoise = erosion
    ? {
      ridges: createNoise(erosion.ridgeSeed).gradient3D,
      ground: createNoise(erosion.groundSeed).gradient3D,
    }
    : null;
  const bands = (profile.surfaceBands ?? []).map((band) => ({
    ...band,
    noise: createNoise(band.seed).gradient3D,
  }));
  const craterCenters = profile.craters.map(({ direction, radius, depth }) => ({
    direction,
    radius,
    depth,
  }));
  return (direction) => {
    const unit = normalizeDirection(direction);
    const warped = unit.map((value) => value * profile.continentFrequency);
    const continentalNoise = domainWarp(continents.gradient3D, warped, {
      strength: profile.warpStrength,
      frequency: 0.8,
    });
    let elevation =
      continentalNoise * profile.continentalAmplitudeMetres +
      fractalNoise(regions.gradient3D, scale(unit, profile.regionalFrequency), {
        octaves: 4,
        amplitude: profile.regionalAmplitudeMetres,
        persistence: 0.48,
        lacunarity: 2.15,
      }) +
      ridgedNoise(
        mountains.gradient3D,
        scale(unit, profile.mountainFrequency),
        {
          octaves: 4,
          amplitude: profile.mountainAmplitudeMetres,
          persistence: 0.52,
          lacunarity: 2,
        },
      ) +
      fractalNoise(detail.value3D, scale(unit, profile.localFrequency), {
        octaves: 3,
        amplitude: profile.localAmplitudeMetres,
        persistence: 0.42,
        lacunarity: 2.1,
      });

    let surfaceDetailScale = 1;
    if (landforms) {
      const region = landformNoise.region(
        ...scale(unit, landforms.regionFrequency),
      );
      const mountainMask = smoothstep(-0.15, 0.45, region);
      const plainsMask = 1 - smoothstep(-0.55, -0.05, region);
      const mountainNoise = Math.abs(
        landformNoise.mountains(...scale(unit, landforms.mountainFrequency)),
      );
      const ridge = 1 - smoothstep(0, 0.3, mountainNoise);
      const rounded = ridge * ridge * (3 - 2 * ridge);
      const sharp = ridge ** 3;

      // Version 4 alpine terrain uses separate noise peaks rather than
      // the continuous ridges produced by the version 3 formula.
      const peakNoise = landformNoise.mountains(
        ...scale(unit, landforms.mountainFrequency * 0.55),
      );

      const isolatedPeak = smoothstep(0.1, 0.35, peakNoise) ** 2;

      const mountainShape =
        (profile.version === '4' || profile.version === '5') &&
        landforms.style === 'alpine'
          ? isolatedPeak
          : lerp(rounded, sharp, landforms.sharpness);

      const hills = landformNoise.hills(
        ...scale(unit, landforms.hillFrequency),
      );
      const canyonNoise = Math.abs(
        landformNoise.canyons(...scale(unit, landforms.canyonFrequency)),
      );
      const canyon = 1 - smoothstep(0, landforms.canyonWidth, canyonNoise);
      const valley =
        1 -
        smoothstep(
          landforms.canyonWidth,
          landforms.canyonWidth * 4,
          canyonNoise,
        );
      elevation +=
        hills * landforms.hillAmplitudeMetres * (1 - plainsMask * 0.8) +
        mountainShape *
        mountainMask *
        landforms.mountainAmplitudeMetres -
        (canyon + valley * 0.2) *
        (1 - plainsMask * 0.7) *
        landforms.canyonDepthMetres;
      surfaceDetailScale = 1 - plainsMask * 0.75;
      if (erosion) {
        const ridgeNoise = erosionNoise.ridges(
          ...scale(unit, erosion.ridgeFrequency),
        );
        const gully = 1 - smoothstep(0, 0.18, Math.abs(ridgeNoise));
        const erodedRelief =
          (1 - plainsMask * 0.8) * (0.45 + mountainMask * 0.55);
        elevation +=
          (ridgeNoise * erosion.ridgeAmplitudeMetres -
            gully * erosion.gullyDepthMetres) * erodedRelief +
          erosionNoise.ground(...scale(unit, erosion.groundFrequency)) *
            erosion.groundAmplitudeMetres *
            surfaceDetailScale;
      }
    }
    for (const band of bands) {
      elevation +=
        band.noise(...scale(unit, band.frequency)) *
        band.amplitudeMetres *
        surfaceDetailScale;
    }
    for (const crater of craterCenters) {
      const cosine = clamp(dot(unit, crater.direction), -1, 1);
      const angularDistance = Math.acos(cosine);
      const normalizedDistance = angularDistance / crater.radius;
      if (normalizedDistance < 1.25) {
        const bowl = 1 - smoothstep(0.55, 1, normalizedDistance);
        const rim =
          Math.exp(-(((normalizedDistance - 0.82) / 0.12) ** 2)) *
          (landforms ? 1 - smoothstep(1.1, 1.25, normalizedDistance) : 1);
        elevation += crater.depth * (rim * 0.28 - bowl);
      }
    }
    return elevation;
  };
}

/** Samples a continuous spherical surface and estimates its differential normal. */
export function sampleSphericalSurface(profile, radiusMetres, direction) {
  if (!Number.isFinite(radiusMetres) || radiusMetres <= 0) {
    throw new RangeError('Planet radius must be positive and finite metres.');
  }
  const up = normalizeDirection(direction);
  const sampleHeight = createSphericalHeightSampler(profile);
  return sampleWithSampler(
    sampleHeight,
    radiusMetres,
    up,
    profile.normalSampleStepMetres,
  );
}

function sampleWithSampler(
  sampleHeight,
  radiusMetres,
  direction,
  normalSampleStepMetres,
) {
  const up = normalizeDirection(direction);
  const elevationMetres = sampleHeight(up);
  const tangent = normalizeDirection(
    Math.abs(up[1]) < 0.9 ? cross(up, [0, 1, 0]) : cross(up, [1, 0, 0]),
  );
  const bitangent = normalizeDirection(cross(up, tangent));
  const angularStep =
    normalSampleStepMetres === undefined
      ? 1e-5
      : normalSampleStepMetres / radiusMetres;
  const tangentSlope =
    (sampleHeight(normalizeDirection(add(up, tangent, angularStep))) -
      sampleHeight(normalizeDirection(add(up, tangent, -angularStep)))) /
    (2 * angularStep * radiusMetres);
  const bitangentSlope =
    (sampleHeight(normalizeDirection(add(up, bitangent, angularStep))) -
      sampleHeight(normalizeDirection(add(up, bitangent, -angularStep)))) /
    (2 * angularStep * radiusMetres);
  const normal = normalizeDirection([
    up[0] - tangent[0] * tangentSlope - bitangent[0] * bitangentSlope,
    up[1] - tangent[1] * tangentSlope - bitangent[1] * bitangentSlope,
    up[2] - tangent[2] * tangentSlope - bitangent[2] * bitangentSlope,
  ]);
  const alignment = clamp(dot(normal, up), -1, 1);
  const coordinates = directionToFaceCoordinates(up);
  return {
    elevationMetres,
    surfacePositionMetres: up.map(
      (component) => component * (radiusMetres + elevationMetres),
    ),
    surfaceNormal: normal,
    localUp: up,
    slopeRadians: Math.acos(alignment),
    surfaceCoordinates: coordinates,
  };
}

/** Produces a transferable low-poly mesh for one spherical quadtree tile. */
export async function generateSphericalTerrainChunk(
  {
    face,
    level,
    x,
    y,
    radiusMetres,
    profile,
    resolution = 16,
    skirtDepthMetres = 20,
  },
  { signal, yieldControl = yieldToWorker } = {},
) {
  validateChunk({
    face,
    level,
    x,
    y,
    radiusMetres,
    profile,
    resolution,
    skirtDepthMetres,
  });
  const divisions = 2 ** level;
  const u0 = -1 + (2 * x) / divisions;
  const v0 = -1 + (2 * y) / divisions;
  const patchSize = 2 / divisions;
  const sampler = createSphericalHeightSampler(profile);
  const vertexCount = (resolution + 1) ** 2;
  const edgeCount = skirtDepthMetres > 0 ? (resolution + 1) * 4 : 0;
  const positions = new Float64Array((vertexCount + edgeCount) * 3);
  const normals = new Float32Array(positions.length);
  const colors = new Float32Array(positions.length);
  const indices = new Uint32Array(
    resolution * resolution * 6 + (edgeCount ? resolution * 4 * 6 : 0),
  );
  const centerDirection = cubeSphereDirection(
    face,
    u0 + patchSize / 2,
    v0 + patchSize / 2,
  );
  const centerHeight = sampler(centerDirection);
  const localOrigin = centerDirection.map(
    (component) => component * (radiusMetres + centerHeight),
  );
  const surfaceSamples = Array.from({ length: vertexCount });
  let minimumElevationMetres = Infinity;
  let maximumElevationMetres = -Infinity;
  let minimumVertexSpacingMetres = Infinity;
  let maximumVertexSpacingMetres = 0;
  let indexOffset = 0;
  for (let row = 0; row <= resolution; row += 1) {
    throwIfAborted(signal);
    for (let column = 0; column <= resolution; column += 1) {
      const direction = cubeSphereDirection(
        face,
        u0 + (patchSize * column) / resolution,
        v0 + (patchSize * row) / resolution,
      );
      const sample = sampleWithSampler(
        sampler,
        radiusMetres,
        direction,
        profile.normalSampleStepMetres,
      );
      const index = row * (resolution + 1) + column;
      surfaceSamples[index] = sample;
      minimumElevationMetres = Math.min(
        minimumElevationMetres,
        sample.elevationMetres,
      );
      maximumElevationMetres = Math.max(
        maximumElevationMetres,
        sample.elevationMetres,
      );
      writeVertex(
        positions,
        normals,
        colors,
        index,
        sample,
        localOrigin,
        radiusMetres,
        profile.colors,
      );
      for (const neighbor of [
        ...(column > 0 ? [index - 1] : []),
        ...(row > 0 ? [index - resolution - 1] : []),
      ]) {
        const spacing = Math.hypot(
          ...[0, 1, 2].map(
            (axis) =>
              positions[index * 3 + axis] - positions[neighbor * 3 + axis],
          ),
        );
        minimumVertexSpacingMetres = Math.min(
          minimumVertexSpacingMetres,
          spacing,
        );
        maximumVertexSpacingMetres = Math.max(
          maximumVertexSpacingMetres,
          spacing,
        );
      }
      if (column < resolution && row < resolution) {
        const a = index;
        const b = index + 1;
        const c = index + resolution + 1;
        const d = c + 1;
        indices.set([a, b, c, b, d, c], indexOffset);
        indexOffset += 6;
      }
    }
    if (row % 4 === 0) {
      await yieldControl();
    }
  }

  const edges = [
    Array.from({ length: resolution + 1 }, (_, index) => index),
    Array.from(
      { length: resolution + 1 },
      (_, index) => resolution * (resolution + 1) + index,
    ),
    Array.from(
      { length: resolution + 1 },
      (_, index) => index * (resolution + 1),
    ),
    Array.from(
      { length: resolution + 1 },
      (_, index) => index * (resolution + 1) + resolution,
    ),
  ];
  let skirtVertex = vertexCount;
  for (const [edgeNumber, edge] of (edgeCount ? edges : []).entries()) {
    for (let edgeIndex = 0; edgeIndex < edge.length; edgeIndex += 1) {
      const sourceIndex = edge[edgeIndex];
      const sourceOffset = sourceIndex * 3;
      const targetOffset = skirtVertex * 3;
      const direction = surfaceSamples[sourceIndex].localUp;
      positions[targetOffset] =
        positions[sourceOffset] - direction[0] * skirtDepthMetres;
      positions[targetOffset + 1] =
        positions[sourceOffset + 1] - direction[1] * skirtDepthMetres;
      positions[targetOffset + 2] =
        positions[sourceOffset + 2] - direction[2] * skirtDepthMetres;
      normals.set(
        normals.subarray(sourceOffset, sourceOffset + 3),
        targetOffset,
      );
      colors.set(colors.subarray(sourceOffset, sourceOffset + 3), targetOffset);
      if (edgeIndex + 1 < edge.length) {
        const nextSource = edge[edgeIndex + 1];
        const triangles =
          edgeNumber === 0 || edgeNumber === 3
            ? [
              sourceIndex,
              skirtVertex,
              nextSource,
              nextSource,
              skirtVertex,
              skirtVertex + 1,
            ]
            : [
              sourceIndex,
              nextSource,
              skirtVertex,
              nextSource,
              skirtVertex + 1,
              skirtVertex,
            ];
        indices.set(triangles, indexOffset);
        indexOffset += 6;
      }
      skirtVertex += 1;
    }
  }
  throwIfAborted(signal);
  return {
    positions,
    normals,
    colors,
    indices,
    localOrigin: new Float64Array(localOrigin),
    surfaceVertexCount: vertexCount,
    triangleCount: indices.length / 3,
    minimumElevationMetres,
    maximumElevationMetres,
    minimumVertexSpacingMetres,
    maximumVertexSpacingMetres,
  };
}

function writeVertex(
  positions,
  normals,
  colors,
  index,
  sample,
  origin,
  radius,
  palette,
) {
  const offset = index * 3;
  for (let axis = 0; axis < 3; axis += 1) {
    positions[offset + axis] =
      sample.surfacePositionMetres[axis] - origin[axis];
    normals[offset + axis] = sample.surfaceNormal[axis];
  }
  const elevation = clamp(
    (sample.elevationMetres / Math.max(radius * 0.03, 1) + 1) / 2,
    0,
    1,
  );
  const base = mixColor(
    parseColor(palette[0]),
    parseColor(palette[1]),
    elevation,
  );
  const color = mixColor(
    base,
    parseColor(palette[2]),
    clamp(sample.slopeRadians / 1.1, 0, 1) * 0.55,
  );
  colors.set(color, offset);
}

function directionToFaceCoordinates(direction) {
  const absolute = direction.map(Math.abs);
  let face;
  let u;
  let v;
  if (absolute[0] >= absolute[1] && absolute[0] >= absolute[2]) {
    face = direction[0] >= 0 ? 'positive-x' : 'negative-x';
    const scale = 1 / absolute[0];
    u = (direction[0] >= 0 ? -direction[2] : direction[2]) * scale;
    v = direction[1] * scale;
  } else if (absolute[1] >= absolute[2]) {
    face = direction[1] >= 0 ? 'positive-y' : 'negative-y';
    const scale = 1 / absolute[1];
    u = direction[0] * scale;
    v = (direction[1] >= 0 ? -direction[2] : direction[2]) * scale;
  } else {
    face = direction[2] >= 0 ? 'positive-z' : 'negative-z';
    const scale = 1 / absolute[2];
    u = (direction[2] >= 0 ? direction[0] : -direction[0]) * scale;
    v = direction[1] * scale;
  }
  return { face, u, v };
}

function validateProfile(profile) {
  if (
    !profile ||
    !profile.seeds ||
    !Array.isArray(profile.craters) ||
    !Array.isArray(profile.colors) ||
    profile.colors.length < 3
  ) {
    throw new TypeError('Invalid spherical terrain profile.');
  }
  if (profile.landforms !== undefined) {
    const landforms = profile.landforms;
    if (
      !landforms ||
      ['regionSeed', 'hillSeed', 'mountainSeed', 'canyonSeed'].some(
        (key) => landforms[key] === undefined,
      ) ||
      [
        'regionFrequency',
        'hillFrequency',
        'mountainFrequency',
        'canyonFrequency',
        'canyonWidth',
      ].some(
        (key) => !Number.isFinite(landforms[key]) || landforms[key] <= 0,
      ) ||
      [
        'hillAmplitudeMetres',
        'mountainAmplitudeMetres',
        'canyonDepthMetres',
      ].some((key) => !Number.isFinite(landforms[key]) || landforms[key] < 0) ||
      !Number.isFinite(landforms.sharpness) ||
      landforms.sharpness < 0 ||
      landforms.sharpness > 1
    ) {
      throw new RangeError('Invalid spherical terrain landforms.');
    }
  }
  if (profile.erosion !== undefined) {
    const erosion = profile.erosion;
    if (
      !profile.landforms ||
      !erosion ||
      erosion.ridgeSeed === undefined ||
      erosion.groundSeed === undefined ||
      ['ridgeFrequency', 'groundFrequency'].some(
        (key) => !Number.isFinite(erosion[key]) || erosion[key] <= 0,
      ) ||
      [
        'ridgeAmplitudeMetres',
        'gullyDepthMetres',
        'groundAmplitudeMetres',
      ].some((key) => !Number.isFinite(erosion[key]) || erosion[key] < 0)
    ) {
      throw new RangeError('Invalid spherical terrain erosion detail.');
    }
  }
  for (const key of [
    'continentFrequency',
    'regionalFrequency',
    'mountainFrequency',
    'localFrequency',
    'continentalAmplitudeMetres',
    'regionalAmplitudeMetres',
    'mountainAmplitudeMetres',
    'localAmplitudeMetres',
    'warpStrength',
  ]) {
    if (!Number.isFinite(profile[key]) || profile[key] < 0) {
      throw new RangeError(
        `Terrain profile ${key} must be finite and nonnegative.`,
      );
    }
    if (
      profile.normalSampleStepMetres !== undefined &&
      (!Number.isFinite(profile.normalSampleStepMetres) ||
        profile.normalSampleStepMetres <= 0)
    ) {
      throw new RangeError(
        'Terrain normal sampling step must be positive finite metres.',
      );
    }
    if (profile.surfaceBands !== undefined) {
      if (
        !Array.isArray(profile.surfaceBands) ||
        profile.surfaceBands.some(
          (band) =>
            !band ||
            !Number.isFinite(band.frequency) ||
            band.frequency <= 0 ||
            !Number.isFinite(band.amplitudeMetres) ||
            band.amplitudeMetres < 0 ||
            band.seed === undefined,
        )
      ) {
        throw new RangeError(
          'Terrain surface bands require a frequency, amplitude and seed.',
        );
      }
    }
  }
}

function validateChunk(chunk) {
  validateProfile(chunk.profile);
  if (
    !Number.isInteger(chunk.level) ||
    chunk.level < 0 ||
    chunk.level > 30 ||
    !Number.isInteger(chunk.x) ||
    !Number.isInteger(chunk.y) ||
    chunk.x < 0 ||
    chunk.y < 0 ||
    chunk.x >= 2 ** chunk.level ||
    chunk.y >= 2 ** chunk.level ||
    !Number.isFinite(chunk.radiusMetres) ||
    chunk.radiusMetres <= 0 ||
    !Number.isInteger(chunk.resolution) ||
    chunk.resolution < 2 ||
    !Number.isFinite(chunk.skirtDepthMetres) ||
    chunk.skirtDepthMetres < 0
  ) {
    throw new RangeError('Invalid spherical terrain chunk request.');
  }
}

function normalizeDirection(direction) {
  if (
    !Array.isArray(direction) ||
    direction.length !== 3 ||
    !direction.every(Number.isFinite) ||
    Math.hypot(...direction) === 0
  ) {
    throw new TypeError('Surface sampling requires a nonzero 3D direction.');
  }
  const length = Math.hypot(...direction);
  return direction.map((value) => value / length);
}

function scale(vector, amount) {
  return vector.map((value) => value * amount);
}

function add(vector, direction, amount) {
  return vector.map((value, axis) => value + direction[axis] * amount);
}

function cross(left, right) {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
}

function dot(left, right) {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function parseColor(hex) {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

function mixColor(left, right, amount) {
  return left.map((value, axis) => lerp(value, right[axis], amount));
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
