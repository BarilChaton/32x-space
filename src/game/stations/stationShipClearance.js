import * as THREE from 'three';

function segmentHitsBox(start, end, box) {
  if (box.containsPoint(start) || box.containsPoint(end)) return true;
  const direction = end.clone().sub(start);
  const length = direction.length();
  if (length === 0) return false;
  const hit = new THREE.Ray(start, direction.divideScalar(length))
    .intersectBox(box, new THREE.Vector3());
  return hit !== null && hit.distanceTo(start) <= length;
}

/** Station-local swept box check independent of streamed physics colliders. */
export function stationShipMovementIsClear(station, start, end, halfExtents, rotation = new THREE.Quaternion()) {
  if (!Array.isArray(station.solidParts))
    throw new Error('Station collision geometry is unavailable.');
  if (![...start.toArray(), ...end.toArray(), ...rotation.toArray()].every(Number.isFinite) ||
    !halfExtents.toArray().every((value) => Number.isFinite(value) && value > 0))
    throw new TypeError('Station clearance requires finite poses and positive ship bounds.');
  const extent = new THREE.Box3(
    halfExtents.clone().negate(), halfExtents.clone(),
  ).applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(rotation))
    .getSize(new THREE.Vector3()).multiplyScalar(0.5);
  return !station.solidParts.some((part) => {
    const box = new THREE.Box3(
      part.position.clone().sub(part.halfExtents).sub(extent),
      part.position.clone().add(part.halfExtents).add(extent),
    );
    return segmentHitsBox(start, end, box);
  });
}

/** Checks the real vertical docking shaft and declared port capacity before entry. */
export function stationDockingClearanceIssue(station, port, halfExtents, {
  dockHeight = halfExtents.y + 2,
  offset = new THREE.Vector3(),
  approachStart = null,
} = {}) {
  const maxSize = station.portReservations?.ports.get(port.id)?.maxSize ?? port.maxSize;
  if (!Array.isArray(maxSize) || maxSize.length !== 3 ||
    !maxSize.every((value) => Number.isFinite(value) && value > 0))
    return 'PORT SIZE LIMITS UNAVAILABLE';
  if (port.operational === false) return 'PORT IS NOT OPERATIONAL';
  const gateHeight = port.gateHeight ?? station.dockingGateHeight;
  if (!Array.isArray(port.position) || port.position.length !== 3 ||
    !port.position.every(Number.isFinite) || !Number.isFinite(gateHeight) || gateHeight <= 0)
    return 'PORT DOCKING GEOMETRY UNAVAILABLE';
  if (halfExtents.toArray().some((value, index) => value * 2 > maxSize[index]))
    return 'SHIP EXCEEDS PORT SIZE LIMIT';
  if (!Array.isArray(station.solidParts)) return 'STATION COLLISION GEOMETRY UNAVAILABLE';
  const pad = new THREE.Vector3(...port.position);
  const entry = pad.clone().add(new THREE.Vector3(0, gateHeight + 80, 0));
  const dock = pad.clone().add(new THREE.Vector3(0, dockHeight, 0));
  if (!stationShipMovementIsClear(station, entry.clone().add(offset), dock.add(offset), halfExtents))
    return 'DOCKING SHAFT BLOCKED FOR THIS SHIP';
  if (approachStart) {
    const radius = halfExtents.length() + offset.length();
    if (!stationShipMovementIsClear(station, approachStart, entry, new THREE.Vector3(radius, radius, radius)))
      return 'DOCKING APPROACH BLOCKED FOR THIS SHIP';
  }
  return null;
}
