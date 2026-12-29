import * as THREE from 'three';
import { getStationVisualOffset } from './stationVisuals.js';
import { starterStationId } from './stationGenerator.js';
import { METRES_PER_UNIT } from '../../engine/coordinates/astronomicalCoordinates.js';

/** Returns the starter station's body-relative offset in system axes. */
export function getStarterStationOffset(body, star) {
  if (!body || !star || !Number.isFinite(body.radiusMetres)) return null;
  const towardStar = star.position.relativeTo(body.position).normalize();
  if (towardStar.lengthSq() < 0.5) return null;
  const reference =
    Math.abs(towardStar.y) < 0.9
      ? new THREE.Vector3(0, 1, 0)
      : new THREE.Vector3(1, 0, 0);
  const tangent = new THREE.Vector3()
    .crossVectors(towardStar, reference)
    .normalize();
  return towardStar
    .multiplyScalar(body.radiusMetres + 100_000)
    .addScaledVector(tangent, 2_000);
}

/** Resolves a station at the same physical position as its visual. */
export function getStationDestination(record, station, time) {
  if (!record || !station || station.systemId !== record.system.id) return null;
  const bodies = record.solarSystem.stars.concat(
    record.solarSystem.planets,
    record.solarSystem.moons,
  );
  const body = bodies.find((item) => item.id === station.bodyId);
  const parent = record.presentation.destination(station.bodyId, time);
  if (!body || !parent) {
    throw new RangeError(`Station ${station.id} references an unknown body.`);
  }
  const offset =
    station.id === starterStationId(station.systemId, station.bodyId)
      ? getStarterStationOffset(
          parent,
          record.presentation.destination(
            record.solarSystem.stars[0]?.id,
            time,
          ),
        )
      : getStationVisualOffset(station, record.system, body);
  if (!offset) return null;
  const position = parent.position.clone().addMeters(offset);
  return {
    id: station.id,
    name: station.name,
    frameId: parent.frameId,
    position,
    positionAu: position.toVector3().divideScalar(METRES_PER_UNIT.au).toArray(),
    radiusMetres: 0,
    cruiseSupported: false,
  };
}
