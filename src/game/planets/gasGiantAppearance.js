import {
  createNoise,
  deriveSeed,
  SeededRandom,
} from '../../engine/procedural/index.js';

const PALETTES = [
  ['#d6c6a3', '#af9369', '#a15f37', '#783e2d', '#527574', '#344e4d'],
  ['#d5d4bd', '#aebba4', '#718f89', '#405e66', '#bb9c70', '#79644f'],
  ['#d5c6db', '#aa91b5', '#806384', '#503b64', '#b9b8cb', '#687c98'],
  ['#e0d1a2', '#b9ad72', '#84915d', '#4b634d', '#b07d4f', '#7b503c'],
  ['#d1dce0', '#9db9ca', '#6486ab', '#3b537b', '#a995ad', '#6c597f'],
  ['#e0bea4', '#c18e78', '#a26462', '#70414e', '#a3a99b', '#606f6b'],
];
const ICE_PALETTES = [
  ['#c5eced', '#9dd2df', '#73b5cf', '#5795b9', '#387497', '#285574'],
  ['#e1e9ee', '#b9cedd', '#87a8c4', '#657eaa', '#4b5e8a', '#353f70'],
  ['#d3eddf', '#acd9d1', '#79bdbd', '#4d9d9f', '#347b85', '#285e72'],
  ['#e6e2eb', '#cbcde2', '#a8b2d2', '#8597bf', '#66799f', '#485878'],
  ['#d6f0ed', '#aedcdb', '#81bfcc', '#609fbd', '#477f9f', '#315d80'],
];
const POLAR_CAP_LATITUDE = 0.9;

/** Derives render-only gas bands and storms without consuming generation streams. */
export function createGasGiantAppearance(body) {
  if (body?.classification !== 'gasGiant' || body.seed === undefined) {
    throw new TypeError('Gas giant appearance requires a seeded gas giant.');
  }
  return createGiantAppearance(body, false);
}

/** Derives cool, seeded ice-giant weather independently of gas-giant streams. */
export function createIceGiantAppearance(body) {
  if (body?.classification !== 'iceGiant' || body.seed === undefined) {
    throw new TypeError('Ice giant appearance requires a seeded ice giant.');
  }
  return createGiantAppearance(body, true);
}

function createGiantAppearance(body, ice) {
  const atmosphereSeed =
    body.proceduralSeeds?.atmosphere ?? deriveSeed(body.seed, 'atmosphere');
  const seed = deriveSeed(
    atmosphereSeed,
    ice ? 'ice-giant-appearance' : 'gas-giant-appearance',
    'v1',
  );
  const random = new SeededRandom(seed);
  const palette = [...random.pick(ice ? ICE_PALETTES : PALETTES)];
  const widths = Array.from({ length: random.integer(10, 16) }, () =>
    random.float(0.6, 1.5),
  );
  const total = widths.reduce((sum, width) => sum + width, 0);
  let upper = -1;
  let previousColor = -1;
  const bands = widths.map((width, index) => {
    const color =
      (previousColor + random.integer(1, palette.length - 1)) % palette.length;
    previousColor = color;
    upper += (2 * width) / total;
    return {
      upper: index === widths.length - 1 ? 1 : upper,
      color,
      edgeColor: (color + 1) % palette.length,
      edgeWidth: random.float(0.08, 0.25),
    };
  });
  const storms = Array.from(
    { length: random.boolean(0.85) ? random.integer(1, 3) : 0 },
    () => {
      const latitude = random.float(-0.7, 0.7);
      const longitude = random.float(-Math.PI, Math.PI);
      const sinLat = Math.sin(latitude);
      const cosLat = Math.cos(latitude);
      const sinLon = Math.sin(longitude);
      const cosLon = Math.cos(longitude);
      return {
        center: [cosLat * cosLon, sinLat, cosLat * sinLon],
        east: [-sinLon, 0, cosLon],
        north: [-sinLat * cosLon, cosLat, -sinLat * sinLon],
        width: random.float(0.2, 0.4),
        height: random.float(0.07, 0.15),
        twist: random.float(10, 18) * (random.boolean() ? 1 : -1),
        phase: random.float(0, Math.PI * 2),
        color: random.integer(0, palette.length - 1),
      };
    },
  );
  return {
    version: '1',
    seed,
    palette,
    bands,
    storms,
    warp: random.float(0.015, 0.035),
  };
}

/** Samples a palette index in planet-relative directions, including both poles. */
export function createGasGiantSurfaceSampler(appearance) {
  const noise = createNoise(appearance.seed);
  const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;
  return (direction) => {
    const length = Math.hypot(...direction);
    if (!Number.isFinite(length) || length === 0) {
      throw new RangeError('Gas giant sampling requires a finite direction.');
    }
    const x = direction[0] / length;
    const y = direction[1] / length;
    const z = direction[2] / length;
    const baseLatitude =
      (Math.asin(Math.max(-1, Math.min(1, y))) * 2) / Math.PI;
    if (baseLatitude < -POLAR_CAP_LATITUDE) {
      return appearance.bands[0].color;
    }
    if (baseLatitude > POLAR_CAP_LATITUDE) {
      return appearance.bands[appearance.bands.length - 1].color;
    }
    const polarFade = 1 - y * y;
    const flow = noise.value3D(x * 5, y * 12, z * 5);
    const detail = noise.value3D(x * 36, y * 90, z * 36);
    const latitude =
      baseLatitude + polarFade * (flow * appearance.warp + detail * 0.006);
    let lower = -1;
    let color = appearance.bands[0].color;
    for (const band of appearance.bands) {
      if (latitude <= band.upper) {
        const fraction = (latitude - lower) / (band.upper - lower);
        color =
          fraction < band.edgeWidth ||
          Math.abs(fraction - 0.65 - flow * 0.15) < 0.025 + detail * 0.02
            ? band.edgeColor
            : band.color;
        break;
      }
      lower = band.upper;
    }
    for (const storm of appearance.storms) {
      if (dot(storm.center, x, y, z) < 0.7) continue;
      const east = dot(storm.east, x, y, z) / storm.width;
      const north = dot(storm.north, x, y, z) / storm.height;
      const radius = Math.hypot(east, north);
      if (radius > 1 + detail * 0.03) continue;
      const spiral = Math.sin(
        Math.atan2(north, east) * 2 + (1 - radius) * storm.twist + storm.phase,
      );
      const stripe =
        radius < 0.12 ? 2 : spiral > 0.25 ? 0 : spiral < -0.3 ? 2 : 1;
      color = (storm.color + stripe) % appearance.palette.length;
    }
    return color;
  };
}

/** Bakes a small equirectangular RGBA map; it is transient and never saved. */
export function createGasGiantTextureData(
  appearance,
  { width = 512, height = 256 } = {},
) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 4 ||
    height < 2
  ) {
    throw new RangeError(
      'Gas giant texture dimensions must be positive integers.',
    );
  }
  const sample = createGasGiantSurfaceSampler(appearance);
  const palette = appearance.palette.map((color) => [
    parseInt(color.slice(1, 3), 16),
    parseInt(color.slice(3, 5), 16),
    parseInt(color.slice(5, 7), 16),
  ]);
  const data = new Uint8Array(width * height * 4);
  const averageColor = [0, 0, 0];
  const direction = [0, 0, 0];
  let totalWeight = 0;
  for (let row = 0; row < height; row += 1) {
    const latitude = ((row + 0.5) / height - 0.5) * Math.PI;
    const weight = Math.cos(latitude);
    direction[1] = Math.sin(latitude);
    for (let column = 0; column < width; column += 1) {
      const longitude = ((column + 0.5) / width) * Math.PI * 2;
      direction[0] = -Math.cos(longitude) * weight;
      direction[2] = Math.sin(longitude) * weight;
      const color = palette[sample(direction)];
      const offset = (row * width + column) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        data[offset + channel] = color[channel];
        averageColor[channel] += color[channel] * weight;
      }
      data[offset + 3] = 255;
      totalWeight += weight;
    }
  }
  return {
    width,
    height,
    data,
    averageColor: averageColor.map((value) => value / totalWeight / 255),
  };
}
