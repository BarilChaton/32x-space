import {
  createNoise,
  deriveSeed,
  fractalNoise,
  SeededRandom,
} from '../engine/procedural/index.js';

function contextFor(id) {
  const canvas = document.querySelector(id);
  if (!(canvas instanceof HTMLCanvasElement))
    throw new Error(`Missing preview canvas: ${id}`);
  const context = canvas.getContext('2d');
  if (!context) throw new Error(`Unable to create preview context: ${id}`);
  return context;
}

/** Canvas-only visual test of the rendering-independent procedural library. */
export class ProceduralDemo {
  constructor() {
    this.points = contextFor('#points-preview');
    this.noise = contextFor('#noise-preview');
    this.terrain = contextFor('#terrain-preview');
    this.sphere = contextFor('#sphere-preview');
  }

  regenerate(seed) {
    const random = new SeededRandom(deriveSeed(seed, 'points'));
    const noise = createNoise(deriveSeed(seed, 'noise'));
    const points = this.points;
    const width = points.canvas.width;
    const height = points.canvas.height;
    points.fillStyle = '#080f1c';
    points.fillRect(0, 0, width, height);
    points.fillStyle = '#8fffea';
    for (let i = 0; i < 500; i++) {
      points.fillRect(
        random.integer(0, width - 1),
        random.integer(0, height - 1),
        1,
        1,
      );
    }

    this.paint(this.noise, (x, y) => (noise.value2D(x * 5, y * 5) + 1) / 2);
    this.paint(this.terrain, (x, y) => {
      const heightValue = fractalNoise(noise.gradient2D, [x * 4, y * 4], {
        octaves: 5,
      });
      return 0.5 + heightValue;
    });
    this.paint(this.sphere, (x, y) => {
      const sx = x * 2 - 1;
      const sy = y * 2 - 1;
      const distance = sx * sx + sy * sy;
      if (distance > 0.88 * 0.88) return null;
      const sz = Math.sqrt(0.88 * 0.88 - distance);
      const value = fractalNoise(noise.gradient3D, [sx * 3, sy * 3, sz * 3], {
        octaves: 4,
      });
      return (0.5 + value) * (0.4 + (0.6 * sz) / 0.88);
    });
  }

  paint(context, sample) {
    const { width, height } = context.canvas;
    const image = context.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const value = sample((x + 0.5) / width, (y + 0.5) / height);
        const offset = (y * width + x) * 4;
        const shade =
          value === null
            ? 8
            : Math.round(Math.max(0, Math.min(1, value)) * 255);
        image.data[offset] = shade;
        image.data[offset + 1] = value === null ? 15 : shade;
        image.data[offset + 2] = value === null ? 28 : shade;
        image.data[offset + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }
}
