import * as THREE from 'three';
import { SegmentedPosition } from '../../engine/coordinates/astronomicalCoordinates.js';
import { TransformComponent } from '../../engine/ecs/components.js';
import {
  asteroidFields,
  closestFieldPoint,
  fieldToWorld,
  nearbyAsteroids,
  worldToField,
} from '../universe/asteroidField.js';
import {
  createPlanetTerrainDescriptor,
  supportsSolidTerrain,
  terrainReliefBound,
} from '../planets/planetaryTerrain.js';
import { getStationDestination } from '../stations/stationPositions.js';

/** Lists fields by distance to their current inclined bounds. */
export function debugAsteroidFields(demo) {
  const record = demo.travel.currentPresentation;
  if (!record) return [];
  const ship = demo.engine.world.getComponent(
    demo.travel.flight.entity,
    TransformComponent,
  );
  if (!ship) throw new Error('Ship position unavailable.');
  const origin = demo.travel.floatingOrigin.origin;
  return asteroidFields(record.solarSystem)
    .map((field) => {
      const center = field.parentId
        ? record.presentation.renderPosition(field.parentId, record.elapsed)
        : origin.clone().negate();
      const closest = closestFieldPoint(
        field,
        ship.position.clone().sub(center).toArray(),
      );
      const parent = field.parentId
        ? record.solarSystem.planets.find((body) => body.id === field.parentId)
        : null;
      return {
        field,
        distance: closest.distance,
        point: new THREE.Vector3(...closest.point).add(center).toArray(),
        label: parent
          ? `Planetary ring / ${parent.name ?? parent.id} / ${field.id}`
          : `Stellar belt / ${field.id}`,
      };
    })
    .sort(
      (a, b) => a.distance - b.distance || a.field.id.localeCompare(b.field.id),
    );
}

/** Selects the nearest field by its actual inclined bounds, not its centre. */
export function nearestDebugAsteroidField(demo) {
  return debugAsteroidFields(demo)[0] ?? null;
}

/**
 * Finds a clear position facing a generated rock. All checks use the same
 * deterministic fields as rendering, including fields that overlap the target.
 */
export function debugAsteroidArrival(demo, nearest, clearance) {
  const { travel } = demo;
  const record = travel.currentPresentation;
  const { field } = nearest;
  const origin = travel.floatingOrigin.origin;
  const center = field.parentId
    ? record.presentation.destination(field.parentId, record.elapsed)?.position
    : new SegmentedPosition([0, 0, 0], {
        segmentSize: demo.engine.coordinates.segmentSize,
      });
  if (!center) throw new Error('Asteroid field centre unavailable.');
  const observer = new THREE.Vector3(...nearest.point)
    .add(origin)
    .sub(center.toVector3());
  const local = worldToField(field, observer.toArray());
  local[1] = Math.max(-3000, Math.min(3000, local[1]));
  const radial = Math.hypot(local[0], local[2]);
  const radius = Math.max(
    field.innerRadius + 500,
    Math.min(field.outerRadius - 500, radial),
  );
  if (radius <= 0 || field.outerRadius - field.innerRadius < 1000) {
    throw new Error('Asteroid field is too narrow for a safe arrival.');
  }
  if (radial > 0) {
    local[0] *= radius / radial;
    local[2] *= radius / radial;
  } else local[0] = radius;
  const rocks = nearbyAsteroids(field, local).sort(
    (a, b) =>
      Math.hypot(...a.position.map((value, i) => value - local[i])) -
      Math.hypot(...b.position.map((value, i) => value - local[i])),
  );
  const bodies = record.presentation.safetyBodies(
    record.elapsed,
    record.elapsed,
  );
  const generated = record.solarSystem.planets.concat(record.solarSystem.moons);
  for (const body of bodies) {
    const descriptor = generated.find((item) => item.id === body.id);
    if (descriptor && supportsSolidTerrain(descriptor)) {
      body.radiusMetres += terrainReliefBound(
        createPlanetTerrainDescriptor(descriptor, {
          isMoon: Boolean(descriptor.parentPlanetId),
          version: travel.universe?.generatorVersions?.planetaryTerrain,
        }),
      );
    }
  }
  for (const station of travel.universe.stations ?? []) {
    if (station.systemId !== travel.navigation.currentSystemId) continue;
    const visual =
      demo.starterStation?.id === station.id
        ? demo.starterStation
        : demo.stationVisuals.visuals.find(
            (item) => item.group.userData.stationId === station.id,
          );
    if (!visual)
      throw new Error('Station visual unavailable for safety check.');
    const destination = getStationDestination(record, station, record.elapsed);
    if (!destination)
      throw new Error('Station position unavailable for safety check.');
    bodies.push({
      position: destination.position,
      radiusMetres: visual.solidParts.reduce(
        (value, part) =>
          Math.max(value, part.position.length() + part.halfExtents.length()),
        0,
      ),
    });
  }
  const fields = asteroidFields(record.solarSystem);
  const directions = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0, 1, 0],
    [0, -1, 0],
  ];
  for (const rock of rocks.slice(0, 16)) {
    for (const direction of directions) {
      const offset = direction.map(
        (value, i) => rock.position[i] + value * (rock.size + clearance + 300),
      );
      const worldOffset = new THREE.Vector3(...fieldToWorld(field, offset));
      if (closestFieldPoint(field, worldOffset.toArray()).distance > 0.001)
        continue;
      const position = center.clone().addMeters(worldOffset);
      if (
        bodies.some(
          (body) =>
            position.distanceTo(body.position) <=
            body.radiusMetres + clearance + 1000,
        )
      )
        continue;
      let blocked = false;
      for (const other of fields) {
        const otherCenter = other.parentId
          ? record.presentation.destination(other.parentId, record.elapsed)
              ?.position
          : new SegmentedPosition([0, 0, 0], {
              segmentSize: center.segmentSize,
            });
        if (!otherCenter) throw new Error('Asteroid field centre unavailable.');
        const relative = position.relativeTo(otherCenter);
        if (
          closestFieldPoint(other, relative.toArray()).distance >
          clearance + 270
        )
          continue;
        const inField = worldToField(other, relative.toArray());
        if (
          nearbyAsteroids(other, inField).some(
            (item) =>
              Math.hypot(
                ...item.position.map((value, i) => value - inField[i]),
              ) <
              item.size + clearance + 50,
          )
        ) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const toward = new THREE.Vector3(
        ...fieldToWorld(field, direction),
      ).negate();
      return {
        position,
        rotation: new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, -1),
          toward,
        ),
      };
    }
  }
  throw new Error('No safe asteroid field arrival position found.');
}
