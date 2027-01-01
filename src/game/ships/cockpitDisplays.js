import * as THREE from 'three';

/** Purposes a version-3 cockpit design may give a display part. */
export const DISPLAY_PURPOSES = Object.freeze({
  flight: 'Flight (speed, throttle, altitude)',
  navigation: 'Navigation (target, distance)',
});

const CANVAS_WIDTH = 256;
const FACE_FILL = 0.92;
const SURFACE_OFFSET_METRES = 0.003;

/** Picks the rows of cockpitReadouts() shown by a display purpose. */
export function displayRows(purpose, readouts) {
  return purpose === 'flight' ? readouts.left : readouts.right;
}

/** True when the pilot's eyes are behind the display's +Z screen face. */
export function screenFacesAway(part, viewpoint) {
  const normal = new THREE.Vector3(0, 0, 1).applyEuler(
    new THREE.Euler(...part.rotation.map(THREE.MathUtils.degToRad)),
  );
  const toEye = new THREE.Vector3(...viewpoint.position).sub(
    new THREE.Vector3(...part.position),
  );
  return normal.dot(toEye) <= 0;
}

/**
 * Screen corners in the part's local space, on its +Z face, ordered
 * bottom-left, bottom-right, top-left, top-right. Follows taper and angle.
 */
export function displayScreenCorners(part) {
  const { width, height, length, taper, angle } = part.shape;
  const shear = Math.tan(THREE.MathUtils.degToRad(angle));
  const rows = [-0.5 * FACE_FILL, 0.5 * FACE_FILL].map((y) => {
    const factor = 1 + (taper - 1) * (y + 0.5);
    return { y: y * height, factor };
  });
  const faceWidth = width * Math.min(...rows.map((row) => row.factor));
  // Keep glyphs from stretching on faces far from the canvas proportions.
  const scale = part.scale;
  const aspect = (faceWidth * scale[0]) / (height * scale[1]);
  const clamped = THREE.MathUtils.clamp(aspect, 1, 8 / 3);
  const fitX = Math.min(1, clamped / aspect) * FACE_FILL;
  const fitY = Math.min(1, aspect / clamped);
  const halfWidth = (faceWidth * fitX) / 2;
  const corners = [];
  for (const row of rows) {
    const y = row.y * fitY;
    const factor = 1 + (taper - 1) * (y / height + 0.5);
    const z = (length / 2) * factor + SURFACE_OFFSET_METRES / scale[2];
    for (const x of [-halfWidth, halfWidth])
      corners.push([x + y * shear, y, z]);
  }
  return { corners, aspect: clamped };
}

function draw(screen, rows) {
  const next = JSON.stringify(rows);
  if (screen.previous === next) return;
  screen.previous = next;
  const { context, canvas, texture } = screen;
  context.fillStyle = '#070e18';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#55f4dc';
  const rowHeight = canvas.height / rows.length;
  context.font = `bold ${Math.round(Math.min(32, rowHeight * 0.8))}px monospace`;
  context.textBaseline = 'middle';
  for (const [index, [label, value]] of rows.entries()) {
    const y = rowHeight * (index + 0.5);
    context.textAlign = 'left';
    context.fillText(label, 8, y, value ? 136 : 240);
    if (value) {
      context.textAlign = 'right';
      context.fillText(value, 248, y, 104);
    }
  }
  texture.needsUpdate = true;
}

/**
 * Builds a live screen as a child of an authored display part's mesh, so it
 * inherits the part's position, rotation and scale. The caller owns dispose().
 */
export function createDisplayScreen(
  part,
  createCanvas = () => document.createElement('canvas'),
) {
  const { corners, aspect } = displayScreenCorners(part);
  const canvas = createCanvas();
  canvas.width = CANVAS_WIDTH;
  canvas.height = Math.round(CANVAS_WIDTH / aspect);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Cockpit screen canvas is unavailable.');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(corners.flat(), 3),
  );
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2),
  );
  geometry.setIndex([0, 1, 3, 0, 3, 2]);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `screen:${part.id}`;
  const screen = { mesh, canvas, context, texture, previous: null };
  return {
    mesh,
    canvas,
    purpose: part.instrument,
    draw: (readouts) => draw(screen, displayRows(part.instrument, readouts)),
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
