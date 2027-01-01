import * as THREE from 'three';
import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import {
  cubeSphereDirection,
  directionToCubeSphere,
} from '../../engine/procedural/cubeSphere.js';
import {
  createPlanetaryClimateDescriptor,
  createPlanetaryClimateSampler,
} from './planetaryClimate.js';
import {
  createPlanetaryFloraGenerator,
  floraCellLevel,
  isFloraClimate,
  isFloraEligibleBody,
} from './planetaryFlora.js';
import { evaluateLanding } from './planetaryLandingSystem.js';
import {
  isSurfaceRockRegion,
  surfaceRockLayout,
  surfaceRockLevel,
  surfaceRockVisual,
} from './planetarySurfaceRocks.js';
import {
  createPlanetTerrainDescriptor,
  createPlanetaryHeightSampler,
} from './planetaryTerrain.js';

const SEARCH_ATTEMPTS = 512;
const MINIMUM_PLANTS = 5;
// Below the character's 45-degree climb limit.
const MAXIMUM_WALK_SLOPE = Math.tan((35 * Math.PI) / 180);
const WALK_STEP_METRES = 1;
// Prefer landing beside the patch so the ship does not cover it.
const LANDING_DISTANCES_METRES = [30, 60, 0];
// Half of the player ship's 12 x 5 x 20 m bounds.
const SHIP_HALF_EXTENTS = new THREE.Vector3(6, 2.5, 10);
// Largest ore size multiplier and depth variation applied to a rock's width.
const ROCK_SIZE_MARGIN = 1.3;
const ROCK_DEPTH_MARGIN = 1.25;
const CHARACTER_CLEARANCE_METRES = 0.5;

function offsetDirection(direction, radiusMetres, angle, distanceMetres) {
  const up = new THREE.Vector3().fromArray(direction);
  const east = new THREE.Vector3(0, 1, 0);
  if (Math.abs(up.y) > 0.9) east.set(1, 0, 0);
  east.cross(up).normalize();
  const north = up.clone().cross(east);
  return up
    .addScaledVector(east, (Math.cos(angle) * distanceMetres) / radiusMetres)
    .addScaledVector(north, (Math.sin(angle) * distanceMetres) / radiusMetres)
    .normalize()
    .toArray();
}

/** Whether a streamed surface rock covers the given planet-relative point. */
export function createSurfaceRockTest(
  seed,
  radiusMetres,
  sampleHeight,
  placementVersion,
  giantRocks = false,
) {
  const level = surfaceRockLevel(radiusMetres);
  const cells = 2 ** level;
  const cellOf = (value) =>
    Math.min(cells - 1, Math.max(0, Math.floor(((value + 1) / 2) * cells)));
  const regions = new Map();
  let cachedDirection = null;
  let cachedNearby = null;
  return (direction, clearance = CHARACTER_CLEARANCE_METRES) => {
    let nearby = cachedNearby;
    const moved = cachedDirection
      ? Math.hypot(...direction.map((value, axis) => value - cachedDirection[axis])) *
        radiusMetres
      : Infinity;
    if (placementVersion !== '2' || moved > 4) {
      nearby = new Set();
      if (placementVersion === '2') {
        // Cover the largest rock plus ship footprint, including cell edges.
        for (let x = -48; x <= 48; x += 12) {
          for (let y = -48; y <= 48; y += 12) {
            const distance = Math.hypot(x, y);
            const point = distance
              ? offsetDirection(direction, radiusMetres, Math.atan2(y, x), distance)
              : direction;
            const { face, u, v } = directionToCubeSphere(point);
            const cellX = cellOf(u);
            const cellY = cellOf(v);
            for (let dx = -1; dx <= 1; dx += 1) {
              for (let dy = -1; dy <= 1; dy += 1) {
                const nextX = cellX + dx;
                const nextY = cellY + dy;
                if (nextX >= 0 && nextX < cells && nextY >= 0 && nextY < cells) {
                  nearby.add(`${face}/${nextX}/${nextY}`);
                }
              }
            }
          }
        }
        cachedDirection = direction.slice();
        cachedNearby = nearby;
      } else {
        // Legacy searches retain their original neighborhood and selection.
        for (const distance of giantRocks ? [0, 8, 32, 64] : [0, 8]) {
          for (let step = 0; step < (distance ? 8 : 1); step += 1) {
            const point = distance
              ? offsetDirection(
                  direction,
                  radiusMetres,
                  (step * Math.PI) / 4,
                  distance,
                )
              : direction;
            const { face, u, v } = directionToCubeSphere(point);
            nearby.add(`${face}/${cellOf(u)}/${cellOf(v)}`);
          }
        }
      }
    }
    for (const key of nearby) {
      if (!regions.has(key)) {
        const [face, x, y] = key.split('/');
        regions.set(
          key,
          isSurfaceRockRegion(
            seed, face, level, Number(x), Number(y), placementVersion,
          )
            ? surfaceRockLayout(seed, face, level, Number(x), Number(y), {
                version: placementVersion,
                radiusMetres,
                sampleHeight,
              }).map(
                (rock, index) => ({
                  direction: cubeSphereDirection(face, rock.u, rock.v),
                  radius:
                    Math.min(
                      12,
                      rock.width *
                        (giantRocks
                          ? surfaceRockVisual(
                              seed,
                              face,
                              level,
                              Number(x),
                              Number(y),
                              index,
                            ).giant
                            ? Math.max(
                                surfaceRockVisual(
                                  seed,
                                  face,
                                  level,
                                  Number(x),
                                  Number(y),
                                  index,
                                ).multiplier,
                                40 / (rock.height * 1.3),
                              )
                            : 2.4
                          : 1),
                    ) *
                    ROCK_SIZE_MARGIN *
                    Math.max(1, rock.depth * ROCK_DEPTH_MARGIN),
                }),
              )
            : [],
        );
      }
      const covered = regions
        .get(key)
        .some(
          (rock) =>
            Math.hypot(
              ...rock.direction.map((value, axis) => value - direction[axis]),
            ) *
              radiusMetres <
            rock.radius + clearance,
        );
      if (covered) return true;
    }
    return false;
  };
}

function isWalkable(from, to, radiusMetres, sampleHeight, isRockCovered) {
  const distance =
    Math.hypot(...to.map((value, axis) => value - from[axis])) * radiusMetres;
  const steps = Math.max(1, Math.ceil(distance / WALK_STEP_METRES));
  if (isRockCovered?.(from, 1)) return false;
  let previous = sampleHeight(from);
  for (let step = 1; step <= steps; step += 1) {
    const point = from.map(
      (value, axis) => value + ((to[axis] - value) * step) / steps,
    );
    const length = Math.hypot(...point);
    const direction = point.map((value) => value / length);
    if (isRockCovered?.(direction, 1)) return false;
    const height = sampleHeight(direction);
    if (Math.abs(height - previous) > (MAXIMUM_WALK_SLOPE * distance) / steps) {
      return false;
    }
    previous = height;
  }
  return true;
}

/** Finds a ship landing site from which the player can walk to the plant. */
function findLandingSite(target, descriptor, sampleHeight, isRockCovered) {
  const radius = descriptor.radiusMetres;
  const body = {
    position: new THREE.Vector3(),
    rotation: new THREE.Quaternion(),
    descriptor,
    heightSampler: sampleHeight,
  };
  for (const distance of LANDING_DISTANCES_METRES) {
    for (let step = 0; step < (distance ? 8 : 1); step += 1) {
      const direction = offsetDirection(
        target,
        radius,
        (step * Math.PI) / 4,
        distance,
      );
      const site = evaluateLanding(
        body,
        {
          position: new THREE.Vector3()
            .fromArray(direction)
            .multiplyScalar(radius + sampleHeight(direction) + 10),
          rotation: new THREE.Quaternion(),
        },
        { halfExtents: SHIP_HALF_EXTENTS },
        new THREE.Vector3(),
      );
      if (
        !site.reason &&
        !isRockCovered?.(direction, SHIP_HALF_EXTENTS.length()) &&
        isWalkable(direction, target, radius, sampleHeight, isRockCovered)
      ) {
        return direction;
      }
    }
  }
  return null;
}

/**
 * Deterministically searches a generated body for a patch of real flora that
 * is clear of surface rocks and can be walked to from a ship landing site.
 * Only height and climate are sampled; no terrain meshes are built. Returns
 * null when the bounded search finds none, which does not prove the body is
 * barren.
 */
export function findFloraPatch(
  body,
  { terrainVersion, placementVersion = '1', giantRocks = false } = {},
) {
  if (!isFloraEligibleBody(body)) return null;
  const descriptor = createPlanetTerrainDescriptor(body, {
    isMoon: Boolean(body.parentPlanetId),
    version: terrainVersion,
  });
  const radiusMetres = descriptor.radiusMetres;
  const climate = createPlanetaryClimateDescriptor(body);
  const sampleClimate = createPlanetaryClimateSampler(climate);
  const sampleHeight = createPlanetaryHeightSampler(descriptor);
  const generate = createPlanetaryFloraGenerator({
    seed: body.seed,
    radiusMetres,
    climate,
    sampleClimate,
    sampleHeight,
    placementVersion,
  });
  const isRockCovered = createSurfaceRockTest(
    descriptor.seed,
    radiusMetres,
    sampleHeight,
    placementVersion,
    giantRocks,
  );
  // Tiles of 4 x 4 flora cells keep a patch within a short walk.
  const level = Math.max(0, floraCellLevel(radiusMetres) - 2);
  const divisions = 2 ** level;
  const tileOf = (value) =>
    Math.min(
      divisions - 1,
      Math.max(0, Math.floor(((value + 1) / 2) * divisions)),
    );
  const random = new SeededRandom(
    deriveSeed(body.seed, 'flora-start-patch-v1'),
  );
  for (let attempt = 0; attempt < SEARCH_ATTEMPTS; attempt += 1) {
    const y = random.float(-1, 1);
    const angle = random.float(0, Math.PI * 2);
    const ring = Math.sqrt(1 - y * y);
    const direction = [ring * Math.cos(angle), y, ring * Math.sin(angle)];
    if (!isFloraClimate(sampleClimate(direction, sampleHeight(direction)))) {
      continue;
    }
    const { face, u, v } = directionToCubeSphere(direction);
    const plants = generate({
      face,
      level,
      x: tileOf(u),
      y: tileOf(v),
      maximumVertexSpacingMetres: 2,
    }).filter((plant) => !isRockCovered(plant.direction));
    if (plants.length < MINIMUM_PLANTS) continue;
    const landingDirection = findLandingSite(
      plants[0].direction,
      descriptor,
      sampleHeight,
      placementVersion === '2' ? isRockCovered : null,
    );
    if (!landingDirection) continue;
    return {
      bodyId: body.id,
      direction: plants[0].direction,
      landingDirection,
      plantIds: plants.map(({ id }) => id),
    };
  }
  return null;
}
