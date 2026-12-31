import * as THREE from 'three';
import {
  COCKPIT_LIMITS,
  visibilityHalfExtents,
} from '../ships/cockpitDesign.js';

const PASS = 0x5be38a;
const CONFLICT = 0xff5d5d;
const VIEW = 0x49b8ff;

function lines(geometry, color, opacity = 1) {
  const object = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthTest: false,
    }),
  );
  object.renderOrder = 2;
  return object;
}

function edges(source) {
  const geometry = new THREE.EdgesGeometry(source);
  source.dispose();
  return geometry;
}

function visibilityPyramid() {
  const depth = COCKPIT_LIMITS.visibilityDistance;
  const { x, y } = visibilityHalfExtents(depth);
  const apex = [0, 0, 0];
  const corners = [
    [-x, -y, -depth],
    [x, -y, -depth],
    [x, y, -depth],
    [-x, y, -depth],
  ];
  const geometry = (points) =>
    new THREE.Float32BufferAttribute(points.flat(), 3);
  const outline = new THREE.BufferGeometry().setAttribute(
    'position',
    geometry(
      corners.flatMap((corner, i) => [apex, corner, corner, corners[(i + 1) % 4]]),
    ),
  );
  const faces = new THREE.BufferGeometry().setAttribute(
    'position',
    geometry(
      corners.flatMap((corner, i) => [apex, corner, corners[(i + 1) % 4]]),
    ),
  );
  return { outline, faces };
}

/**
 * Editor-only drawing of an inspectCockpitDesign() report. The caller owns all
 * geometries and materials. Pilot view keeps outlines that do not cover the
 * screen: the view limits and conflicting or selected bounds.
 */
export function createValidationOverlay(
  report,
  { selectedId = null, pilotView = false } = {},
) {
  // The group is the eye frame, so report bounds are used without conversion.
  const root = new THREE.Group();
  root.position.copy(report.pose.position);
  root.quaternion.copy(report.pose.rotation);
  const add = (name, object) => {
    object.name = name;
    root.add(object);
    return object;
  };
  const { outline, faces } = visibilityPyramid();
  add('visibility', lines(outline, VIEW));
  if (pilotView) faces.dispose();
  else {
    add(
      'visibility-faces',
      new THREE.Mesh(
        faces,
        new THREE.MeshBasicMaterial({
          color: VIEW,
          transparent: true,
          opacity: 0.08,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
    add(
      'eye-clearance',
      new THREE.Mesh(
        new THREE.SphereGeometry(COCKPIT_LIMITS.eyeClearance, 16, 10),
        new THREE.MeshBasicMaterial({
          color: 0xffd166,
          wireframe: true,
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
        }),
      ),
    );
    const size = COCKPIT_LIMITS.envelope * 2;
    add(
      'envelope',
      lines(edges(new THREE.BoxGeometry(size, size, size)), 0x8899aa, 0.25),
    );
  }
  for (const part of report.parts) {
    const selected = part.id === selectedId;
    if (pilotView && !part.conflicting && !selected) continue;
    if (part.bounds.isEmpty()) continue;
    const size = part.bounds.getSize(new THREE.Vector3());
    const box = add(
      `bounds:${part.id}`,
      lines(
        edges(new THREE.BoxGeometry(size.x, size.y, size.z)),
        part.conflicting ? CONFLICT : PASS,
        selected ? 1 : 0.55,
      ),
    );
    part.bounds.getCenter(box.position);
  }
  return root;
}
