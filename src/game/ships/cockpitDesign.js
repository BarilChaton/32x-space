import * as THREE from 'three';
import {
  hasPilotViewpoint,
  PILOT_VIEWPOINT_ID,
  validateDocument,
} from '../editor/design.js';
import { createPartGeometry } from '../editor/partGeometry.js';
import { displayScreenCorners } from './cockpitDisplays.js';

/** Metres and degrees, measured in the pilot's eye frame (-Z forward). */
export const COCKPIT_LIMITS = Object.freeze({
  maxParts: 32,
  forwardToleranceDegrees: 30,
  eyeClearance: 0.35,
  envelope: 6,
  visibilityHalfWidthDegrees: 20,
  visibilityHalfHeightDegrees: 12,
  visibilityDistance: 6,
});

/**
 * Half extents of the protected forward view at `depth` metres ahead of the
 * eyes. The protected shape is a rectangular pyramid with its apex at the eyes.
 */
export function visibilityHalfExtents(depth) {
  return {
    x:
      Math.tan(
        THREE.MathUtils.degToRad(COCKPIT_LIMITS.visibilityHalfWidthDegrees),
      ) * depth,
    y:
      Math.tan(
        THREE.MathUtils.degToRad(COCKPIT_LIMITS.visibilityHalfHeightDegrees),
      ) * depth,
  };
}

/** Cockpit-local metres, XYZ Euler degrees; origin is the legacy canopy eye anchor. */
export function pilotViewpointPose(document, anchor = new THREE.Vector3()) {
  validateDocument(document);
  if (
    document.category !== 'cockpits' ||
    !hasPilotViewpoint(document.version)
  )
    throw new TypeError(
      'Gameplay cockpits require a version-2, version-3 or version-5 cockpit design with a pilot viewpoint.',
    );
  return {
    position: new THREE.Vector3(...document.pilotViewpoint.position).add(
      anchor,
    ),
    rotation: new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        ...document.pilotViewpoint.rotation.map(THREE.MathUtils.degToRad),
        'XYZ',
      ),
    ),
  };
}

/** The caller owns every geometry and material; live screens are added separately. */
export function createCockpitDesignMeshes(document, palette = null) {
  const root = new THREE.Group();
  for (const part of document.parts) {
    const mesh = new THREE.Mesh(
      createPartGeometry(part),
      new THREE.MeshBasicMaterial({
        color: palette
          ? part.type === 'frame'
            ? palette.trim
            : part.type === 'seat'
              ? palette.edge
              : palette.body
          : part.color,
        toneMapped: false,
      }),
    );
    mesh.name = part.id;
    mesh.position.fromArray(part.position);
    mesh.rotation.set(...part.rotation.map(THREE.MathUtils.degToRad));
    mesh.scale.fromArray(part.scale);
    root.add(mesh);
  }
  return root;
}

export function disposeCockpitDesignMeshes(root) {
  for (const mesh of root.children) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  root.clear();
}

/**
 * Lists every automatic clearance conflict. Parts are tested by their
 * axis-aligned box in the eye frame, not their mesh, so results are
 * conservative. Issues are in the order registration would reject them.
 * These checks do not certify peripheral visibility or instrument readability.
 */
export function inspectCockpitDesign(document) {
  const pose = pilotViewpointPose(document);
  const issues = [];
  const parts = [];
  const report = (partId, rule, reason, message) =>
    issues.push({ partId, rule, reason, message });
  const { maxParts, forwardToleranceDegrees, eyeClearance, envelope } =
    COCKPIT_LIMITS;
  if (!document.parts.length || document.parts.length > maxParts) {
    const message = `Gameplay cockpit must have 1–${maxParts} parts.`;
    report(null, 'part-count', message, message);
  }
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(pose.rotation);
  if (
    forward.z >
    -Math.cos(THREE.MathUtils.degToRad(forwardToleranceDegrees)) + 1e-12
  ) {
    const message = `Pilot forward direction must be within ${forwardToleranceDegrees} degrees of ship forward (-Z).`;
    report(PILOT_VIEWPOINT_ID, 'forward-direction', message, message);
  }
  const root = createCockpitDesignMeshes(document);
  const inverseEye = new THREE.Matrix4()
    .compose(pose.position, pose.rotation, new THREE.Vector3(1, 1, 1))
    .invert();
  try {
    root.updateMatrixWorld(true);
    for (const mesh of root.children) {
      const geometry = mesh.geometry.clone();
      let bounds;
      try {
        geometry.applyMatrix4(
          new THREE.Matrix4().multiplyMatrices(inverseEye, mesh.matrixWorld),
        );
        geometry.computeBoundingBox();
        bounds = geometry.boundingBox.clone();
      } finally {
        geometry.dispose();
      }
      const part = document.parts.find((item) => item.id === mesh.name);
      if (part.mesh && part.instrument) {
        const matrix = new THREE.Matrix4().multiplyMatrices(inverseEye, mesh.matrixWorld);
        for (const corner of displayScreenCorners(part).corners)
          bounds.expandByPoint(new THREE.Vector3(...corner).applyMatrix4(matrix));
      }
      const first = issues.length;
      const conflict = (rule, reason, message) =>
        report(mesh.name, rule, reason, `Cockpit part ${mesh.name} ${message}`);
      if (
        ![...bounds.min.toArray(), ...bounds.max.toArray()].every(
          Number.isFinite,
        ) ||
        bounds.min.toArray().some((value) => value < -envelope) ||
        bounds.max.toArray().some((value) => value > envelope)
      )
        conflict(
          'envelope',
          `Extends beyond ${envelope} m from the eyes.`,
          `must fit within ${envelope} metres of the eyes on every eye-local axis.`,
        );
      if (bounds.distanceToPoint(new THREE.Vector3()) < eyeClearance)
        conflict(
          'eye-clearance',
          `Enters the ${eyeClearance} m eye clearance.`,
          `obstructs the ${eyeClearance}-metre eye/sway clearance.`,
        );
      // The pyramid widens with depth, so the box's farthest face decides.
      const depth = Math.min(COCKPIT_LIMITS.visibilityDistance, -bounds.min.z);
      if (depth > 0) {
        const view = visibilityHalfExtents(depth);
        if (
          bounds.min.x <= view.x &&
          bounds.max.x >= -view.x &&
          bounds.min.y <= view.y &&
          bounds.max.y >= -view.y
        )
          conflict(
            'forward-visibility',
            'Blocks the central forward view.',
            'obstructs the central forward visibility cone.',
          );
      }
      parts.push({
        id: mesh.name,
        bounds,
        conflicting: issues.length > first,
      });
    }
  } finally {
    disposeCockpitDesignMeshes(root);
  }
  return { pose, parts, issues };
}

/** Registration and runtime gate: rejects with the first inspected issue. */
export function validateCockpitDesign(document) {
  const [issue] = inspectCockpitDesign(document).issues;
  if (issue) throw new RangeError(issue.message);
  return document;
}
