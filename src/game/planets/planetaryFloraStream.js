import * as THREE from 'three';
import {
  cubeSphereDirection,
  directionToCubeSphere,
} from '../../engine/procedural/cubeSphere.js';
import { hashSeed } from '../../engine/procedural/index.js';
import { floraCellLevel } from './planetaryFlora.js';
import { projectFloraOnTerrain } from './planetaryFloraRenderer.js';

export const FLORA_VIEW_DISTANCE_METRES = 1000;
const RETENTION_METRES = 320;
const REGION_CELL_DIFFERENCE = 5;
const FULL_DETAIL_DISTANCE_METRES = 250;
const PLAN_MOVEMENT_METRES = 16;
const STREAM_BUDGET_MS = 4;
const distantCell = (id) => hashSeed(id) % 8 === 0;

/** Finds bounded flora regions around an observer, including cube-face edges. */
export function planFloraRegions(observer, radius, level) {
  const up = observer.clone().normalize();
  const reference =
    Math.abs(up.y) < 0.9
      ? new THREE.Vector3(0, 1, 0)
      : new THREE.Vector3(1, 0, 0);
  const east = new THREE.Vector3().crossVectors(reference, up).normalize();
  const north = new THREE.Vector3().crossVectors(up, east).normalize();
  const divisions = 2 ** level;
  const halfBound = (Math.SQRT2 * radius) / divisions;
  const maximumDistance =
    FLORA_VIEW_DISTANCE_METRES + halfBound + PLAN_MOVEMENT_METRES;
  const desired = new Map();
  const visited = new Set();
  const step = 80;
  const steps = Math.ceil((FLORA_VIEW_DISTANCE_METRES + step) / step);
  for (let x = -steps; x <= steps; x += 1) {
    for (let y = -steps; y <= steps; y += 1) {
      const direction = up
        .clone()
        .addScaledVector(east, (x * step) / radius)
        .addScaledVector(north, (y * step) / radius)
        .normalize();
      const mapped = directionToCubeSphere(direction.toArray());
      const cx = Math.min(
        divisions - 1,
        Math.max(0, Math.floor(((mapped.u + 1) * divisions) / 2)),
      );
      const cy = Math.min(
        divisions - 1,
        Math.max(0, Math.floor(((mapped.v + 1) * divisions) / 2)),
      );
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dy = -2; dy <= 2; dy += 1) {
          const rx = cx + dx;
          const ry = cy + dy;
          if (rx < 0 || ry < 0 || rx >= divisions || ry >= divisions) continue;
          const key = `${mapped.face}/${level}/${rx}/${ry}`;
          if (visited.has(key)) continue;
          visited.add(key);
          const centre = new THREE.Vector3(
            ...cubeSphereDirection(
              mapped.face,
              -1 + (2 * rx + 1) / divisions,
              -1 + (2 * ry + 1) / divisions,
            ),
          );
          const distance = centre.distanceTo(up) * radius;
          if (distance <= maximumDistance) {
            desired.set(key, {
              key,
              face: mapped.face,
              level,
              x: rx,
              y: ry,
              centre,
              distance,
              detailed: distance <= FULL_DETAIL_DISTANCE_METRES + halfBound,
            });
          }
        }
      }
    }
  }
  return [...desired.values()].sort(
    (a, b) => a.distance - b.distance || a.key.localeCompare(b.key),
  );
}

/** Streams stable flora regions independently of terrain LOD. */
export class PlanetaryFloraStream {
  constructor({ radiusMetres, sampleHeight, generate, renderer, parent }) {
    this.radius = radiusMetres;
    this.sampleHeight = sampleHeight;
    this.generate = generate;
    this.renderer = renderer;
    this.parent = parent;
    this.level = Math.max(
      0,
      floraCellLevel(radiusMetres) - REGION_CELL_DIFFERENCE,
    );
    this.regions = new Map();
    this.desired = [];
    this.pending = null;
    this.lastPlanPosition = null;
    this.elapsed = 0.25;
    this.reprojectionCursor = 0;
    this.blockedRegions = new Set();
    this.blockedCover = null;
  }

  update(observer, delta, leaves, meshes) {
    const up = observer.clone().normalize();
    const surfaceHeight = this.sampleHeight(up.toArray());
    const altitude = observer.length() - this.radius - surfaceHeight;
    if (altitude > 500 || altitude < -50) {
      this.clear();
      return;
    }
    if (!leaves.length) {
      for (const region of this.regions.values()) region.group.visible = false;
      return;
    }
    const cover = new Map();
    let maxLevel = 0;
    for (const leaf of leaves) {
      const value = meshes.get(leaf.id);
      if (!value) continue;
      cover.set(`${leaf.face}/${leaf.level}/${leaf.x}/${leaf.y}`, value);
      maxLevel = Math.max(maxLevel, leaf.level);
    }
    if (
      this.blockedCover &&
      (this.blockedCover.size !== cover.size ||
        [...this.blockedCover].some((key) => !cover.has(key)))
    ) {
      this.blockedRegions.clear();
      this.blockedCover = null;
    }
    this.elapsed += Math.max(0, delta);
    if (
      this.elapsed >= 0.25 &&
      (!this.lastPlanPosition ||
        this.lastPlanPosition.distanceToSquared(observer) >=
          PLAN_MOVEMENT_METRES ** 2)
    ) {
      this.elapsed = 0;
      this.lastPlanPosition = observer.clone();
      this.desired = planFloraRegions(observer, this.radius, this.level);
      this.blockedRegions.clear();
      this.blockedCover = null;
      const detailLimit =
        FULL_DETAIL_DISTANCE_METRES +
        (Math.SQRT2 * this.radius) / 2 ** this.level;
      for (const region of this.desired) {
        if (
          this.regions.get(region.key)?.detailed &&
          region.distance <= detailLimit + 80
        ) {
          region.detailed = true;
        }
      }
      const surfacePosition = up.multiplyScalar(this.radius + surfaceHeight);
      const retention =
        FLORA_VIEW_DISTANCE_METRES +
        RETENTION_METRES +
        (Math.SQRT2 * this.radius) / 2 ** this.level;
      for (const [key, region] of this.regions) {
        if (region.anchor.distanceTo(surfacePosition) <= retention) continue;
        this.disposeRegion(region);
        this.regions.delete(key);
      }
    }
    const started = performance.now();
    const stale = [];
    let reprojected = false;
    for (const region of this.regions.values()) {
      if (!region.chunk) continue;
      if (
        !region.group.visible ||
        [...region.sources].some(
          ([key, source]) =>
            cover.get(key) !== source.value ||
            source.version !==
              source.value.mesh.geometry.getAttribute('position').version,
        )
      ) {
        stale.push(region);
      }
    }
    if (stale.length) {
      // Rotate the retry order so uncovered regions cannot monopolize the budget.
      const start = this.reprojectionCursor % stale.length;
      let attempted = 0;
      let processed = 0;
      for (; processed < stale.length; processed += 1) {
        const region = stale[(start + processed) % stale.length];
        if (processed === 0 || performance.now() - started < STREAM_BUDGET_MS) {
          attempted += 1;
          region.group.visible = this.projectRegion(region, cover, maxLevel);
          reprojected ||= region.group.visible;
        } else {
          region.group.visible = false;
        }
      }
      this.reprojectionCursor = (start + attempted) % stale.length;
    } else {
      this.reprojectionCursor = 0;
    }
    if (reprojected) return;
    if (
      this.pending &&
      !this.desired.some(
        ({ key, detailed }) =>
          key === this.pending.next.key &&
          detailed === this.pending.next.detailed,
      )
    )
      this.pending = null;
    if (!this.pending) {
      const next = this.desired.find(
        ({ key, detailed }) =>
          !this.blockedRegions.has(key) &&
          (!this.regions.has(key) ||
            this.regions.get(key).detailed !== detailed),
      );
      if (!next) return;
      const childLevel = Math.min(floraCellLevel(this.radius), next.level + 1);
      this.pending = {
        next,
        childLevel,
        factor: 2 ** (childLevel - next.level),
        rowsPerTile: 2 ** Math.max(0, floraCellLevel(this.radius) - childLevel),
        index: 0,
        plants: [],
      };
    }
    const { next, childLevel, factor, rowsPerTile, plants } = this.pending;
    const first = this.pending.index;
    while (
      this.pending.index < factor * factor * rowsPerTile &&
      (this.pending.index === first ||
        performance.now() - started < STREAM_BUDGET_MS)
    ) {
      const rowIndex = this.pending.index++;
      const index = Math.floor(rowIndex / rowsPerTile);
      plants.push(
        ...this.generate(
          {
            face: next.face,
            level: childLevel,
            x: next.x * factor + (index % factor),
            y: next.y * factor + Math.floor(index / factor),
            maximumVertexSpacingMetres: 0,
          },
          {
            cellRow: rowIndex % rowsPerTile,
            ...(next.detailed ? {} : { acceptCell: distantCell }),
          },
        ),
      );
    }
    if (this.pending.index < factor * factor * rowsPerTile) return;
    const anchor = next.centre
      .clone()
      .multiplyScalar(this.radius + this.sampleHeight(next.centre.toArray()));
    const region = {
      anchor,
      plants,
      group: new THREE.Group(),
      chunk: null,
      sources: new Map(),
      detailed: next.detailed,
    };
    region.group.position.copy(anchor);
    if (!this.projectRegion(region, cover, maxLevel)) {
      this.blockedRegions.add(next.key);
      this.blockedCover ??= new Set(cover.keys());
      this.pending = null;
      return;
    }
    const previous = this.regions.get(next.key);
    if (previous) this.disposeRegion(previous);
    if (region.chunk) this.parent.add(region.group);
    this.regions.set(next.key, region);
    this.pending = null;
  }

  projectRegion(region, cover, maxLevel) {
    const locations = new Map();
    const sources = new Map();
    for (const plant of region.plants) {
      const mapped = directionToCubeSphere(plant.direction);
      let found = null;
      for (let level = maxLevel; level >= 0; level -= 1) {
        const divisions = 2 ** level;
        const x = Math.min(
          divisions - 1,
          Math.floor(((mapped.u + 1) * divisions) / 2),
        );
        const y = Math.min(
          divisions - 1,
          Math.floor(((mapped.v + 1) * divisions) / 2),
        );
        const key = `${mapped.face}/${level}/${x}/${y}`;
        const value = cover.get(key);
        if (!value) continue;
        const position = value.mesh.geometry.getAttribute('position');
        found = {
          value,
          u: ((mapped.u + 1) * divisions) / 2 - x,
          v: ((mapped.v + 1) * divisions) / 2 - y,
        };
        sources.set(key, { value, version: position.version });
        break;
      }
      if (!found) return false;
      locations.set(plant, found);
    }
    const project = (plant, point) => {
      const { value, u, v } = locations.get(plant);
      const geometry = value.mesh.geometry;
      if (
        !projectFloraOnTerrain(
          u,
          v,
          geometry.getAttribute('position').array,
          geometry.index.array,
          value.resolution,
          point,
        )
      )
        return false;
      point.add(value.mesh.position).sub(region.anchor);
      return true;
    };
    if (region.chunk) this.renderer.updateProjectedChunk(region.chunk, project);
    else if (region.plants.length)
      region.chunk = this.renderer.createProjectedChunk(
        region.group,
        region.plants,
        project,
      );
    region.sources = sources;
    return true;
  }

  disposeRegion(region) {
    if (region.chunk) this.renderer.disposeChunk(region.chunk);
    region.group.removeFromParent();
  }

  clear() {
    for (const region of this.regions.values()) this.disposeRegion(region);
    this.regions.clear();
    this.desired = [];
    this.pending = null;
    this.lastPlanPosition = null;
    this.elapsed = 0.25;
    this.reprojectionCursor = 0;
    this.blockedRegions.clear();
    this.blockedCover = null;
  }
}
