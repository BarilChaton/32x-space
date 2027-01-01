import { Color, SRGBColorSpace } from 'three';
import { WorkerPool } from '../../engine/streaming/workerPool.js';
import { createPlanetaryTextureWorker } from '../planets/planetaryTextureWorkerFactory.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const byOrbit = (a, b) =>
  (a.orbit?.semiMajorAxisAu ?? 0) - (b.orbit?.semiMajorAxisAu ?? 0);

function discRadius(body, kind) {
  if (kind === 'STAR')
    return clamp(42 * Math.sqrt(body.radiusSolar ?? 1), 34, 48);
  if (kind === 'MOON')
    return clamp(12 * Math.sqrt((body.radiusKm ?? 1_737) / 1_737), 10, 18);
  return clamp(18 * Math.sqrt((body.radiusKm ?? 6_000) / 6_000), 18, 38);
}

/** Fixed schematic spacing, independent of simulation time and orbital phase. */
export function createLocalSystemOverviewLayout(system, stations) {
  const entries = [];
  const links = [];
  const sections = [];
  const includedStations = new Set();
  let rowY = 85;
  let previousPrimary = null;
  const add = (body, kind, x, y, parentId = null) => {
    const radius = kind === 'STATION' ? 5 : discRadius(body, kind);
    const labelWidth = kind === 'STATION' ? 100 : 140;
    const entry = {
      body,
      kind,
      x,
      y,
      radius,
      parentId,
      labelWidth,
      bounds: {
        left: x - labelWidth / 2,
        right: x + labelWidth / 2,
        top: kind === 'STATION' ? y - 24 : y - radius - 5,
        bottom: kind === 'STATION' ? y + 24 : y + radius + 34,
      },
    };
    entries.push(entry);
    return entry;
  };
  const group = (body, kind, x, parentId = null) => {
    const entry = add(body, kind, x, rowY, parentId);
    let stationIndex = 0;
    for (const station of stations.filter((item) => item.bodyId === body.id)) {
      const child = add(
        station,
        'STATION',
        x + 128 + stationIndex * 104,
        rowY - 55,
        body.id,
      );
      includedStations.add(station.id);
      links.push({ from: entry, to: child, station: true });
      stationIndex += 1;
    }
    return { entry, nextX: x + 180 + stationIndex * 104 };
  };
  const primary = (body, kind) => {
    const result = group(body, kind, 72);
    if (previousPrimary)
      links.push({ from: previousPrimary, to: result.entry });
    previousPrimary = result.entry;
    return result;
  };
  for (const star of system.stars) {
    primary(star, 'STAR');
    rowY += 166;
  }
  for (const planet of [...system.planets].sort(byOrbit)) {
    const result = primary(planet, 'PLANET');
    let x = result.nextX;
    for (const moon of system.moons
      .filter((item) => item.parentPlanetId === planet.id)
      .sort(byOrbit)) {
      const child = group(moon, 'MOON', x, planet.id);
      links.push({ from: result.entry, to: child.entry });
      x = child.nextX;
    }
    rowY += 166;
  }
  const systemStations = stations.filter(
    (station) => !includedStations.has(station.id),
  );
  if (systemStations.length) {
    sections.push({
      label: 'SYSTEM STATIONS / NO LOCAL BODY',
      x: 12,
      y: rowY - 45,
    });
    systemStations.forEach((station, index) =>
      add(station, 'STATION', 72 + index * 104, rowY),
    );
  }
  return {
    entries,
    links,
    sections,
    width: Math.max(180, ...entries.map((entry) => entry.bounds.right + 12)),
    height: Math.max(1, ...entries.map((entry) => entry.bounds.bottom + 12)),
  };
}

export function clampOverviewPan(layout, viewport, pan) {
  pan.x = clamp(pan.x, Math.min(0, viewport.width - layout.width), 0);
  pan.y = clamp(pan.y, Math.min(0, viewport.height - layout.height), 0);
}

function shortLabel(text, width) {
  const length = Math.floor(width / 6);
  return text.length > length ? `${text.slice(0, length - 3)}...` : text;
}

/** Flat images and relationship drawing; never creates a WebGL renderer. */
export class LocalSystemOverview {
  constructor({
    system,
    stations,
    terrainVersion,
    getSurfaceTexture = () => null,
    workerFactory = createPlanetaryTextureWorker,
  }) {
    this.layout = createLocalSystemOverviewLayout(system, stations);
    this.terrainVersion = terrainVersion;
    this.getSurfaceTexture = getSurfaceTexture;
    this.workerFactory = workerFactory;
    this.workers = null;
    this.textures = new Map();
    this.disposed = false;
  }

  textureFor(body) {
    return this.textures.get(body.id)?.promise ?? null;
  }

  imageFor(body) {
    const cached = this.textures.get(body.id);
    if (cached) return cached.image;
    if (body.seed === undefined) return null;
    let promise = this.getSurfaceTexture(body);
    if (!promise && this.workerFactory) {
      this.workers ??= new WorkerPool({
        workerCount: 1,
        workerFactory: this.workerFactory,
      });
      promise = this.workers.submit('planet.texture', {
        body,
        version: this.terrainVersion,
      }).promise;
    }
    const entry = { promise, image: null };
    this.textures.set(body.id, entry);
    if (promise) {
      promise
        .then((texture) => {
          if (!this.disposed)
            entry.image = this.createTextureImage(body, texture);
        })
        .catch((error) => {
          if (!this.disposed)
            console.warn(
              `System overview texture unavailable for ${body.id}:`,
              error,
            );
        });
    }
    return null;
  }

  createTextureImage(body, texture) {
    const image = document.createElement('canvas');
    image.width = texture.width;
    image.height = texture.height;
    const context = image.getContext('2d');
    if (!context)
      throw new Error('System overview requires a 2D texture canvas.');
    const pixels = context.createImageData(image.width, image.height);
    const giant = ['gasGiant', 'iceGiant'].includes(body.classification);
    const color = new Color();
    const display = { r: 0, g: 0, b: 0 };
    for (let row = 0; row < image.height; row += 1) {
      for (let column = 0; column < image.width; column += 1) {
        const source = (row * image.width + column) * 4;
        const target = ((image.height - row - 1) * image.width + column) * 4;
        if (giant) {
          pixels.data.set(texture.data.subarray(source, source + 4), target);
        } else {
          color.setRGB(
            texture.data[source] / 255,
            texture.data[source + 1] / 255,
            texture.data[source + 2] / 255,
          );
          color.getRGB(display, SRGBColorSpace);
          pixels.data[target] = Math.round(display.r * 255);
          pixels.data[target + 1] = Math.round(display.g * 255);
          pixels.data[target + 2] = Math.round(display.b * 255);
          pixels.data[target + 3] = 255;
        }
      }
    }
    context.putImageData(pixels, 0, 0);
    return image;
  }

  scrollSelectionIntoView(id, viewport, pan) {
    const entry = this.layout.entries.find(({ body }) => body.id === id);
    if (!entry) return;
    const { bounds } = entry;
    if (bounds.left + pan.x < 0) pan.x = -bounds.left;
    if (bounds.right + pan.x > viewport.width)
      pan.x = viewport.width - bounds.right;
    if (bounds.top + pan.y < 0) pan.y = -bounds.top;
    if (bounds.bottom + pan.y > viewport.height)
      pan.y = viewport.height - bounds.bottom;
    clampOverviewPan(this.layout, viewport, pan);
  }

  draw(context, viewport, pan, selectedId) {
    clampOverviewPan(this.layout, viewport, pan);
    const offsetX = viewport.left + pan.x;
    const offsetY = viewport.top + pan.y;
    const projected = [];
    context.save();
    context.beginPath();
    context.rect(viewport.left, viewport.top, viewport.width, viewport.height);
    context.clip();
    context.strokeStyle = '#234451';
    context.lineWidth = 1;
    for (const { from, to, station } of this.layout.links) {
      context.beginPath();
      context.moveTo(from.x + offsetX, from.y + offsetY);
      if (station) context.lineTo(from.x + offsetX, to.y + offsetY);
      context.lineTo(to.x + offsetX, to.y + offsetY);
      context.stroke();
    }
    context.font = '10px monospace';
    context.textAlign = 'left';
    context.fillStyle = '#87a9bb';
    for (const section of this.layout.sections) {
      context.fillText(section.label, section.x + offsetX, section.y + offsetY);
    }
    for (const entry of this.layout.entries) {
      const { body, kind, radius, labelWidth } = entry;
      const x = entry.x + offsetX;
      const y = entry.y + offsetY;
      const bounds = {
        left: Math.max(viewport.left, entry.bounds.left + offsetX),
        right: Math.min(
          viewport.left + viewport.width,
          entry.bounds.right + offsetX,
        ),
        top: Math.max(viewport.top, entry.bounds.top + offsetY),
        bottom: Math.min(
          viewport.top + viewport.height,
          entry.bounds.bottom + offsetY,
        ),
      };
      if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) continue;
      const selected = body.id === selectedId;
      context.fillStyle =
        kind === 'STAR'
          ? (body.color ?? '#ffcf79')
          : kind === 'STATION'
            ? '#ffffff'
            : (body.baseColorPalette?.[0] ??
              (body.composition === 'icy' ? '#92cad4' : '#9b8c76'));
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();
      const image =
        kind === 'PLANET' || kind === 'MOON' ? this.imageFor(body) : null;
      if (image) {
        context.save();
        context.clip();
        context.imageSmoothingEnabled = false;
        context.drawImage(
          image,
          x - radius,
          y - radius,
          radius * 2,
          radius * 2,
        );
        context.restore();
      }
      context.strokeStyle = selected ? '#ffffff' : '#347184';
      context.beginPath();
      context.arc(x, y, radius + (selected ? 5 : 2), 0, Math.PI * 2);
      context.stroke();
      const labelY = kind === 'STATION' ? y - 12 : y + radius + 18;
      if (selected) {
        context.fillStyle = '#153b48';
        context.fillRect(x - labelWidth / 2, labelY - 11, labelWidth, 15);
      }
      context.textAlign = 'center';
      context.fillStyle = selected ? '#ffffff' : '#b8dce2';
      context.fillText(shortLabel(body.name ?? body.id, labelWidth), x, labelY);
      context.fillStyle = '#71f6dc';
      context.fillText(kind, x, kind === 'STATION' ? y + 20 : labelY + 13);
      projected.push({ system: body, x, y, radius, bounds });
    }
    context.restore();
    this.drawScrollbars(context, viewport, pan);
    return projected;
  }

  drawScrollbars(context, viewport, pan) {
    context.fillStyle = '#347184';
    if (this.layout.height > viewport.height) {
      const size = Math.min(
        viewport.height,
        Math.max(12, viewport.height ** 2 / this.layout.height),
      );
      const offset =
        (-pan.y / (this.layout.height - viewport.height)) *
        (viewport.height - size);
      context.fillRect(
        viewport.left + viewport.width - 3,
        viewport.top + offset,
        2,
        size,
      );
    }
    if (this.layout.width > viewport.width) {
      const size = Math.min(
        viewport.width,
        Math.max(12, viewport.width ** 2 / this.layout.width),
      );
      const offset =
        (-pan.x / (this.layout.width - viewport.width)) *
        (viewport.width - size);
      context.fillRect(
        viewport.left + offset,
        viewport.top + viewport.height - 3,
        size,
        2,
      );
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.workers?.dispose();
    for (const { image } of this.textures.values()) {
      if (image) image.width = image.height = 0;
    }
    this.textures.clear();
  }
}
