import {
  deriveSeed,
  SeededRandom,
  createNoise,
} from '../../engine/procedural/index.js';
import { UniverseConfig } from '../config/universeConfig.js';
import { StarSystemGenerator } from './starSystemGenerator.js';
import { createProceduralObjectId } from '../../engine/persistence/worldPersistence.js';

export class SectorGenerator {
  constructor(config = new UniverseConfig()) {
    this.config =
      config instanceof UniverseConfig ? config : new UniverseConfig(config);
  }

  generate(seed, config) {
    if (config)
      this.config =
        config instanceof UniverseConfig ? config : new UniverseConfig(config);
    if (seed === undefined) throw new TypeError('Universe seed is required.');
    const random = new SeededRandom(seed);
    const count = this.config.starSystemCount;
    const radius = this.config.sectorDiameterLy / 2;
    const separation = this.config.minimumSystemSeparationLy;
    const points = this.generatePositions(random, radius, separation, count);
    const noise = createNoise(deriveSeed(seed, 'sector-clusters'));
    const namingRandom = new SeededRandom(deriveSeed(seed, 'names'));
    const names = this.generateNames(namingRandom, count);
    const universeSeed = deriveSeed(seed, 'universe');
    const systemGenerator = new StarSystemGenerator(this.config);
    const systems = points.map((position, index) => {
      const systemSeed = deriveSeed(universeSeed, 'star-system', index);
      const id = createProceduralObjectId({
        generatorId: '32x-space.star-system',
        generatorVersion: '1',
        seed,
        path: { type: 'star-system', index },
      });
      return systemGenerator.generate({
        id,
        proceduralId: id,
        seed: systemSeed,
        index,
        position,
        name: names[index],
      });
    });
    return {
      seed,
      universeSeed,
      positions: points,
      systems,
      sector: {
        diameterLy: this.config.sectorDiameterLy,
        radiusLy: radius,
        minimumSystemSeparationLy: separation,
        baselineJumpRangeLy: this.config.baselineJumpRangeLy,
      },
      noiseSeed: noise ? deriveSeed(seed, 'noise') : null,
    };
  }

  generatePositions(random, radius, separation, count) {
    const jumpRange = this.config.baselineJumpRangeLy;
    const points = [[0, 0, 0]];

    // Seeded cluster centres are distributed throughout the sector.
    const clusterCount = Math.max(
      4,
      Math.round(Math.cbrt(count) * 1.5),
    );

    const clusterCentres = Array.from(
      { length: clusterCount },
      () => random.sphereVolume(radius * 0.8),
    );

    let attempts = 0;
    const maxAttempts = Math.max(20_000, count * 1_000);

    while (points.length < count && attempts < maxAttempts) {
      attempts += 1;

      let target;

      if (random.float() < 0.45) {
        // Some systems grow around clusters.
        const centre = random.pick(clusterCentres);
        const offset = random.sphereVolume(radius * 0.18);

        target = centre.map((value, axis) => value + offset[axis]);

        // Keep the entire layout within the sector boundary.
        if (Math.hypot(...target) > radius) continue;
      } else {
        // The remaining systems spread through the whole sector.
        target = random.sphereVolume(radius);
      }

      // Grow toward the target from the nearest existing system.
      let nearest = points[0];
      let nearestDistance = Infinity;

      for (const point of points) {
        const currentDistance = distance(point, target);

        if (currentDistance < nearestDistance) {
          nearest = point;
          nearestDistance = currentDistance;
        }
      }

      if (nearestDistance < 0.000001) continue;

      const step = Math.min(
        nearestDistance,
        random.float(0.55, 0.95) * jumpRange,
      );

      const candidate = nearest.map(
        (value, axis) =>
          value + ((target[axis] - value) / nearestDistance) * step,
      );

      // Every new system is within jump range of its parent, and
      // must also respect the minimum separation from all systems.
      const tooClose = points.some(
        (point) => distance(point, candidate) < separation,
      );

      if (!tooClose) points.push(candidate);
    }

    if (points.length < count) {
      throw new RangeError(
        `Unable to place ${count} connected systems with the current settings.`,
      );
    }

    return points;
  }

  generateNames(random, count) {
    const used = new Set();
    const names = [];
    const naming = this.config.naming;
    while (names.length < count) {
      const prefix = random.pick(naming.prefixes);
      const middle = random.pick(naming.syllables);
      const tail = random.pick(naming.syllables);
      const suffix = random.pick(naming.suffixes);
      const name = `${prefix}${middle}${tail}${suffix}`;
      if (!used.has(name)) {
        used.add(name);
        names.push(name);
      }
    }
    return names;
  }

  getConnectivity(systems, jumpRange) {
    if (!Array.isArray(systems) || systems.length === 0)
      return { connected: true, edges: [], components: [] };
    const parent = systems.map((_, index) => index);
    const find = (value) =>
      parent[value] === value ? value : (parent[value] = find(parent[value]));
    const union = (left, right) => {
      const a = find(left);
      const b = find(right);
      if (a !== b) parent[b] = a;
    };
    const edges = [];
    const candidateEdges = [];
    for (let i = 0; i < systems.length; i += 1) {
      for (let j = i + 1; j < systems.length; j += 1) {
        const length = distance(systems[i].positionLy, systems[j].positionLy);
        if (length <= jumpRange)
          candidateEdges.push({
            from: systems[i].id,
            to: systems[j].id,
            i,
            j,
            length,
          });
      }
    }
    candidateEdges.sort((a, b) => a.length - b.length);
    for (const edge of candidateEdges) {
      if (find(edge.i) !== find(edge.j)) {
        union(edge.i, edge.j);
        edges.push({ from: edge.from, to: edge.to, distanceLy: edge.length });
      }
    }
    return {
      connected: new Set(systems.map((_, index) => find(index))).size === 1,
      edges,
    };
  }
}

function distance(left, right) {
  let sum = 0;
  for (let axis = 0; axis < 3; axis += 1)
    sum += (left[axis] - right[axis]) ** 2;
  return Math.sqrt(sum);
}
