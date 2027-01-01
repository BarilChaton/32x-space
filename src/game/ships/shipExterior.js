import * as THREE from 'three';
import { validateDocument } from '../editor/design.js';
import { createPartGeometry } from '../editor/partGeometry.js';

/** Centred collision box including padding; metres, matching small-ship gameplay. */
export const SHIP_EXTERIOR_LIMITS = Object.freeze({
  maxParts: 64,
  maxHalfExtents: [10, 6, 12],
  padding: 0.15,
});

function partMatrix(part) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...part.position),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...part.rotation.map(THREE.MathUtils.degToRad)),
    ),
    new THREE.Vector3(...part.scale),
  );
}

/** Uses every transformed vertex, including taper, shear, scale and rotation. */
export function inspectShipExterior(document) {
  validateDocument(document);
  const issues = [];
  const add = (message, partId = null) => issues.push({ message, partId });
  if (document.category !== 'ships' || document.kind !== 'design')
    add('Ship publishing requires a complete ship design.');
  if (
    !document.parts.length ||
    document.parts.length > SHIP_EXTERIOR_LIMITS.maxParts
  )
    add(`Ship designs require 1-${SHIP_EXTERIOR_LIMITS.maxParts} parts.`);
  for (const type of ['hull', 'engine'])
    if (!document.parts.some((part) => part.type === type))
      add(`Add at least one ${type} part.`);
  const cockpits = document.parts.filter((part) => part.type === 'cockpit');
  if (cockpits.length !== 1)
    add(
      'Use exactly one cockpit part: its transformed centre anchors the pilot seat and camera.',
    );
  const parts = [];
  const bounds = new THREE.Box3();
  for (const part of document.parts) {
    const geometry = createPartGeometry(part);
    try {
      const matrix = partMatrix(part);
      const positions = geometry.getAttribute('position');
      const vertex = new THREE.Vector3();
      const box = new THREE.Box3();
      for (let i = 0; i < positions.count; i++)
        box.expandByPoint(
          vertex.fromBufferAttribute(positions, i).applyMatrix4(matrix),
        );
      parts.push({ id: part.id, type: part.type, bounds: box });
      bounds.union(box);
    } finally {
      geometry.dispose();
    }
  }
  if (bounds.isEmpty()) return { issues, parts, bounds };
  const verticalOffset = -(bounds.min.y + bounds.max.y) / 2;
  const offset = new THREE.Vector3(0, verticalOffset, 0);
  bounds.translate(offset);
  const halfExtents = new THREE.Vector3();
  for (const [index, axis] of ['x', 'y', 'z'].entries()) {
    halfExtents[axis] =
      Math.max(Math.abs(bounds.min[axis]), Math.abs(bounds.max[axis])) +
      SHIP_EXTERIOR_LIMITS.padding;
    if (
      !Number.isFinite(halfExtents[axis]) ||
      halfExtents[axis] > SHIP_EXTERIOR_LIMITS.maxHalfExtents[index] + 1e-6
    ) {
      for (const part of parts) {
        const box = part.bounds.clone().translate(offset);
        if (
          Math.max(Math.abs(box.min[axis]), Math.abs(box.max[axis])) +
            SHIP_EXTERIOR_LIMITS.padding >
          SHIP_EXTERIOR_LIMITS.maxHalfExtents[index] + 1e-6
        )
          add(
            `Complete ship collision ${axis.toUpperCase()} half-extent ${halfExtents[axis].toFixed(2)} m exceeds the supported small-ship gameplay envelope: at most ${SHIP_EXTERIOR_LIMITS.maxHalfExtents[index]} m including 0.15 m padding (20 x 12 x 24 m full padded box). Reduce or re-centre this part.`,
            part.id,
          );
      }
    }
  }
  if (
    bounds
      .getSize(new THREE.Vector3())
      .toArray()
      .some((size) => size < 0.3)
  )
    add('Complete ship geometry must span at least 0.3 m on every axis.');
  const cockpit = parts.find((part) => part.type === 'cockpit');
  const seatPosition = cockpit?.bounds
    .getCenter(new THREE.Vector3())
    .add(offset);
  if (seatPosition) {
    seatPosition.y += 0.2;
    if (
      !bounds
        .clone()
        .expandByScalar(SHIP_EXTERIOR_LIMITS.padding)
        .containsPoint(seatPosition)
    )
      add(
        'Enlarge or move the cockpit so its eye anchor (centre + 0.2 m up) fits inside the ship collision box.',
        cockpit.id,
      );
    const engines = parts.filter((part) => part.type === 'engine');
    if (
      engines.length &&
      seatPosition.z >=
        engines.reduce(
          (sum, part) => sum + part.bounds.getCenter(new THREE.Vector3()).z,
          0,
        ) /
          engines.length
    )
      add(
        'Cockpit must be ahead of the engines along game forward (-Z). Use ROTATE WHOLE SHIP 180 Y for a +Z-facing design, then validate again; nothing is reversed automatically.',
        cockpit.id,
      );
  }
  return { issues, parts, bounds, halfExtents, verticalOffset, seatPosition };
}

export function validateShipExterior(document) {
  const report = inspectShipExterior(document);
  if (report.issues.length) throw new RangeError(report.issues[0].message);
  return report;
}

/** Explicit author action; attachments remain logical, design-local links. */
export function rotateShipExterior(document) {
  if (document.category !== 'ships')
    throw new TypeError('Whole-ship rotation requires a ship design.');
  const turn = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI,
  );
  for (const part of document.parts) {
    part.position = new THREE.Vector3(...part.position)
      .applyQuaternion(turn)
      .toArray();
    const rotation = new THREE.Quaternion()
      .setFromEuler(
        new THREE.Euler(...part.rotation.map(THREE.MathUtils.degToRad)),
      )
      .premultiply(turn);
    part.rotation = new THREE.Euler()
      .setFromQuaternion(rotation)
      .toArray()
      .slice(0, 3)
      .map(THREE.MathUtils.radToDeg);
  }
}

/** Owned meshes in authored metres, vertically centred for player and AI alike. */
export function createShipExteriorMesh(asset, design) {
  const report = validateShipExterior(asset.document);
  const root = new THREE.Group();
  root.name = asset.document.name;
  try {
    for (const part of asset.document.parts) {
      const color = asset.compatibility.preserveAuthoredColors
        ? part.color
        : part.type === 'cockpit'
          ? 0x24788a
          : part.type === 'hull'
            ? design.hullColor
            : design.accentColor;
      const mesh = new THREE.Mesh(
        createPartGeometry(part),
        new THREE.MeshStandardMaterial({
          color,
          flatShading: true,
          roughness: 1,
        }),
      );
      mesh.name = part.type === 'cockpit' ? 'ship-cockpit-canopy' : part.id;
      mesh.position.fromArray(part.position);
      mesh.position.y += report.verticalOffset;
      mesh.rotation.set(...part.rotation.map(THREE.MathUtils.degToRad));
      mesh.scale.fromArray(part.scale);
      root.add(mesh);
    }
    return root;
  } catch (error) {
    root.traverse((mesh) => {
      mesh.geometry?.dispose();
      mesh.material?.dispose();
    });
    throw error;
  }
}
