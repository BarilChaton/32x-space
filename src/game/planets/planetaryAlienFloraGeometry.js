import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EXPANDED_FLORA_FORMS } from './planetaryFloraForms.js';
import {
  floraCollisionBox,
  floraCollisionRing,
  mergeFloraCollisionParts,
} from './planetaryFloraCollisionGeometry.js';

function color(geometry, shade = 1) {
  const values = new Float32Array(geometry.getAttribute('position').count * 3);
  values.fill(shade);
  geometry.setAttribute('color', new THREE.BufferAttribute(values, 3));
  return geometry;
}

function segment(a, b, bottom = 0.16, top = 0.06, shade = 0.65) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const direction = to.clone().sub(from);
  const geometry = new THREE.CylinderGeometry(
    top,
    bottom,
    direction.length(),
    5,
  );
  floraCollisionBox(
    geometry,
    from.clone().add(to).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction.clone().normalize(),
    ),
    new THREE.Vector3(
      (bottom + top) * 0.4,
      direction.length() / 2,
      (bottom + top) * 0.4,
    ),
  );
  geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction.normalize(),
    ),
  );
  geometry.translate(...from.add(to).multiplyScalar(0.5).toArray());
  return color(geometry, shade);
}

function bulb(at, radii, shade = 1) {
  const geometry = new THREE.SphereGeometry(1, 7, 5);
  geometry.scale(...radii);
  geometry.translate(...at);
  return color(geometry, shade);
}

function cone(at, radius, height, inverted = false, shade = 1) {
  const geometry = new THREE.ConeGeometry(radius, height, 7);
  if (inverted) geometry.rotateZ(Math.PI);
  geometry.translate(...at);
  return color(geometry, shade);
}

function ring(at, radius, vertical = false) {
  const geometry = new THREE.TorusGeometry(radius, 0.12, 4, 10);
  floraCollisionRing(
    geometry,
    new THREE.Vector3(...at),
    radius,
    0.08,
    vertical,
  );
  if (!vertical) geometry.rotateX(Math.PI / 2);
  geometry.translate(...at);
  return color(geometry, 0.9);
}

function tube(at, radius, height) {
  const outer = new THREE.CylinderGeometry(
    radius,
    radius * 0.8,
    height,
    7,
    1,
    true,
  );
  const inner = new THREE.CylinderGeometry(
    radius * 0.72,
    radius * 0.58,
    height,
    7,
    1,
    true,
  );
  floraCollisionRing(
    outer,
    new THREE.Vector3(...at),
    radius * 0.92,
    radius * 0.13,
    false,
    height,
  );
  inner.userData.floraCollisionParts = [];
  const index = inner.index;
  for (let i = 0; i < index.count; i += 3) {
    const first = index.getX(i);
    index.setX(i, index.getX(i + 2));
    index.setX(i + 2, first);
  }
  const normals = inner.getAttribute('normal');
  for (let i = 0; i < normals.count; i += 1) {
    normals.setXYZ(i, -normals.getX(i), -normals.getY(i), -normals.getZ(i));
  }
  outer.translate(...at);
  inner.translate(...at);
  const top = new THREE.RingGeometry(radius * 0.72, radius, 7);
  top.rotateX(-Math.PI / 2);
  top.translate(at[0], at[1] + height / 2, at[2]);
  const bottom = new THREE.RingGeometry(radius * 0.58, radius * 0.8, 7);
  top.userData.floraCollisionParts = [];
  bottom.userData.floraCollisionParts = [];
  bottom.rotateX(Math.PI / 2);
  bottom.translate(at[0], at[1] - height / 2, at[2]);
  return [
    color(outer, 0.9),
    color(inner, 0.55),
    color(top, 0.85),
    color(bottom, 0.65),
  ];
}

function radial(count, y, radius, rise = 0, thickness = 0.15) {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i * Math.PI * 2) / count;
    return segment(
      [0, y, 0],
      [Math.cos(angle) * radius, y + rise, Math.sin(angle) * radius],
      thickness,
      0.03,
      0.95,
    );
  });
}

function stalk(height = 2, radius = 0.18) {
  return segment([0, 0, 0], [0, height, 0], radius, radius * 0.65);
}

function path(points, radius = 0.15) {
  return points
    .slice(1)
    .map((point, index) => segment(points[index], point, radius, radius * 0.9));
}

function spiral(offset = 0, radius = 0.42) {
  const points = Array.from({ length: 10 }, (_, index) => {
    const angle = offset + (index * Math.PI * 2) / 5;
    return [
      Math.cos(angle) * radius,
      0.35 + index * 0.22,
      Math.sin(angle) * radius,
    ];
  });
  return [segment([0, 0, 0], points[0]), ...path(points, 0.12)];
}

const builders = {
  fork: () => [
    stalk(1.15),
    ...path(
      [
        [0, 1, 0],
        [-0.8, 2.2, 0],
      ],
      0.2,
    ),
    ...path(
      [
        [0, 1, 0],
        [0.8, 2.2, 0],
      ],
      0.2,
    ),
  ],
  antler: () => [
    stalk(1.25),
    ...radial(4, 1.1, 0.65, 0.6, 0.16),
    ...[
      [-0.65, 0],
      [0.65, 0],
      [0, -0.65],
      [0, 0.65],
    ].map(([x, z]) =>
      segment([x, 1.65, z], [x * 1.25, 2.25, z * 1.25], 0.1, 0.02),
    ),
  ],
  trident: () => [
    stalk(2.4),
    segment([0, 0.8, 0], [-0.65, 1.4, 0]),
    segment([-0.65, 1.4, 0], [-0.65, 2.25, 0]),
    segment([0, 0.8, 0], [0.65, 1.4, 0]),
    segment([0.65, 1.4, 0], [0.65, 2.25, 0]),
  ],
  candelabra: () => [
    stalk(2.3),
    ...radial(5, 1.1, 0.75, 0.25),
    ...Array.from({ length: 5 }, (_, i) => {
      const a = (i * Math.PI * 2) / 5;
      return segment(
        [Math.cos(a) * 0.75, 1.35, Math.sin(a) * 0.75],
        [Math.cos(a) * 0.75, 2.1, Math.sin(a) * 0.75],
        0.12,
        0.04,
      );
    }),
  ],
  zigzag: () =>
    path(
      [
        [0, 0, 0],
        [0.45, 0.65, 0],
        [-0.35, 1.25, 0],
        [0.45, 1.85, 0],
        [0, 2.5, 0],
      ],
      0.2,
    ),
  spiral: () => spiral(),
  'double-spiral': () => [
    ...spiral(0),
    ...spiral(Math.PI),
    segment([-0.42, 1.45, 0], [0.42, 1.45, 0], 0.08, 0.08),
  ],
  ladder: () => [
    segment([0, 0, 0], [-0.45, 0.4, 0]),
    segment([0, 0, 0], [0.45, 0.4, 0]),
    segment([-0.45, 0.4, 0], [-0.45, 2.4, 0]),
    segment([0.45, 0.4, 0], [0.45, 2.4, 0]),
    ...[0.6, 1.1, 1.6, 2.1].map((y) =>
      segment([-0.45, y, 0], [0.45, y, 0], 0.09, 0.09),
    ),
  ],
  coral: () => [
    stalk(1.8, 0.25),
    ...radial(5, 0.7, 0.8, 0.6),
    ...radial(4, 1.4, 0.6, 0.7),
  ],
  chandelier: () => [
    stalk(2.4),
    ...radial(5, 2.1, 0.9),
    ...Array.from({ length: 5 }, (_, i) => {
      const a = (i * Math.PI * 2) / 5;
      return segment(
        [Math.cos(a) * 0.9, 2.1, Math.sin(a) * 0.9],
        [Math.cos(a) * 0.9, 1.4, Math.sin(a) * 0.9],
        0.12,
        0.06,
      );
    }),
  ],
  'pod-cluster': () => [
    stalk(1.4),
    ...radial(4, 1.15, 0.65, 0.25),
    ...[
      [0.65, 0],
      [-0.65, 0],
      [0, 0.65],
      [0, -0.65],
    ].map(([x, z]) => bulb([x, 1.45, z], [0.35, 0.5, 0.35])),
  ],
  'berry-stalk': () => [
    stalk(2.4),
    ...[0.8, 1.3, 1.8, 2.3].map((y, i) =>
      bulb([i % 2 ? 0.2 : -0.2, y, 0], [0.35, 0.32, 0.35]),
    ),
  ],
  lantern: () => [
    stalk(1.2),
    bulb([0, 1.65, 0], [0.65, 0.7, 0.65]),
    cone([0, 2.4, 0], 0.5, 0.6),
  ],
  'double-bulb': () => [
    stalk(2.4),
    bulb([0, 0.9, 0], [0.55, 0.5, 0.55]),
    bulb([0, 1.9, 0], [0.42, 0.5, 0.42]),
  ],
  'hanging-pods': () => [
    stalk(2),
    ...radial(3, 1.9, 0.75),
    ...[
      [0.75, 0],
      [-0.375, 0.65],
      [-0.375, -0.65],
    ].map(([x, z]) => bulb([x, 1.65, z], [0.3, 0.5, 0.3])),
  ],
  'organ-pipes': () => [
    bulb([0, 0.25, 0], [0.8, 0.35, 0.8]),
    ...[
      [0, 0, 2.4],
      [0.55, 0, 1.5],
      [-0.55, 0, 1.9],
      [0, 0.55, 1.25],
      [0, -0.55, 1.65],
    ].flatMap(([x, z, h]) => tube([x, h / 2, z], 0.22, h)),
  ],
  horns: () => [
    stalk(0.6, 0.45),
    ...[
      [0.7, 0],
      [-0.7, 0],
      [0, 0.7],
    ].map(([x, z]) => segment([0, 0.4, 0], [x, 2.1, z], 0.32, 0.02, 0.9)),
  ],
  'tube-cluster': () => [
    bulb([0, 0.25, 0], [0.8, 0.35, 0.8]),
    ...[
      [0, 0, 1.8],
      [0.45, 0.3, 1.3],
      [-0.45, 0.3, 1.6],
      [0, -0.5, 1.2],
    ].flatMap(([x, z, h]) => tube([x, h / 2, z], 0.3, h)),
  ],
  'flared-tube': () => [
    stalk(0.6, 0.3),
    bulb([0, 0.5, 0], [0.5, 0.18, 0.5], 0.65),
    ...tube([0, 1.25, 0], 0.55, 1.5),
    ring([0, 2, 0], 0.52),
  ],
  chimney: () => [
    stalk(0.4, 0.4),
    ...tube([0, 1.25, 0], 0.4, 2),
    ring([0, 0.7, 0], 0.38),
    ring([0, 1.4, 0], 0.38),
  ],
  sail: () => [
    stalk(2.4),
    segment([0, 0.4, 0], [1, 1.2, 0], 0.14, 0.05),
    cone([0.42, 1.45, 0], 0.65, 1.7),
  ],
  'double-sail': () => [
    stalk(2.2),
    ...[-1, 1].map((s) =>
      segment([0, 0.7, 0], [s * 0.85, 1.35, 0], 0.18, 0.08),
    ),
    ...[-1, 1].map((s) => bulb([s * 0.55, 1.55, 0], [0.5, 0.85, 0.12])),
  ],
  starburst: () => [stalk(1.25), ...radial(8, 1.3, 1.05, 0.15, 0.22)],
  wheel: () => [
    stalk(1.45),
    ring([0, 1.5, 0], 0.85, true),
    ...radial(5, 1.5, 0.8, 0, 0.1),
  ],
  'cross-frond': () => [stalk(1.3), ...radial(4, 1.25, 1.15, 0.45, 0.3)],
  palm: () => [stalk(2.1), ...radial(6, 2, 1.05, -0.35, 0.22)],
  fern: () => [
    stalk(2.3, 0.13),
    ...[0.7, 1.05, 1.4, 1.75, 2.1].flatMap((y, i) =>
      [-1, 1].map((s) =>
        segment(
          [0, y, 0],
          [s * (0.85 - i * 0.1), y + 0.35, 0],
          0.16,
          0.02,
          0.95,
        ),
      ),
    ),
  ],
  feather: () => [
    segment([0, 0, 0], [0.7, 2.2, 0]),
    ...[0.5, 0.9, 1.3, 1.7].flatMap((y) =>
      [-1, 1].map((s) =>
        segment(
          [y * 0.32, y, 0],
          [y * 0.32 + s * 0.55, y + 0.25, 0],
          0.13,
          0.02,
          0.95,
        ),
      ),
    ),
  ],
  pinwheel: () => [
    stalk(1.5),
    segment([0, 1.5, 0], [0.3, 1.5, 0], 0.08, 0.08),
    ...radial(5, 1.5, 1.1, 0.45, 0.25),
    ring([0, 1.5, 0], 0.3),
  ],
  rosette: () => [stalk(0.4, 0.3), ...radial(9, 0.35, 1.05, 0.4, 0.28)],
  mushroom: () => [stalk(1.6, 0.25), bulb([0, 1.65, 0], [1, 0.45, 1])],
  'tiered-cap': () => [
    stalk(2.3),
    ...[1.1, 1.65, 2.2].map((y, i) => cone([0, y, 0], 1 - i * 0.2, 0.65)),
  ],
  bell: () => [
    stalk(1.9),
    bulb([0, 1.75, 0], [0.7, 0.65, 0.7]),
    ring([0, 1.35, 0], 0.55),
  ],
  'inverted-bell': () => [
    stalk(1.5),
    cone([0, 1.75, 0], 0.85, 1, true),
    ring([0, 2.2, 0], 0.75),
  ],
  parasol: () => [
    stalk(2.1, 0.14),
    cone([0, 2.15, 0], 1.3, 0.45),
    ...radial(6, 1.96, 1.15, 0, 0.08),
  ],
  'stacked-discs': () => [
    stalk(2.4),
    ...[0.75, 1.35, 1.95].map((y) => bulb([0, y, 0], [0.8, 0.17, 0.8])),
  ],
  'shelf-fungus': () => [
    stalk(2.3, 0.25),
    ...[0.75, 1.3, 1.85].map((y, i) =>
      bulb([i % 2 ? -0.42 : 0.42, y, 0], [0.7, 0.17, 0.55]),
    ),
  ],
  'triple-cap': () => [
    stalk(1.1),
    ...radial(3, 1, 0.7, 0.5),
    ...[
      [0.7, 0],
      [-0.35, 0.61],
      [-0.35, -0.61],
    ].map(([x, z]) => bulb([x, 1.55, z], [0.5, 0.25, 0.5])),
  ],
  'jelly-cap': () => [
    stalk(1.8),
    bulb([0, 1.85, 0], [0.9, 0.5, 0.9]),
    ...radial(7, 1.65, 0.75, -0.65, 0.09),
  ],
  pagoda: () => [
    stalk(2.6),
    ...[0.85, 1.4, 1.95, 2.5].map((y, i) =>
      cone([0, y, 0], 1 - i * 0.18, 0.45),
    ),
  ],
  arch: () =>
    path(
      [
        [0, 0, 0],
        [-0.7, 0.45, 0],
        [-0.7, 1.45, 0],
        [0, 1.9, 0],
        [0.7, 1.45, 0],
        [0.7, 0.2, 0],
      ],
      0.2,
    ),
  'double-arch': () => [
    stalk(0.45),
    ...path(
      [
        [0, 0.35, 0],
        [-0.8, 0.9, 0],
        [-1.1, 0.15, 0],
      ],
      0.18,
    ),
    ...path(
      [
        [0, 0.35, 0],
        [0.8, 0.9, 0],
        [1.1, 0.15, 0],
      ],
      0.18,
    ),
  ],
  loop: () => [stalk(0.55), ring([0, 1.35, 0], 0.85, true)],
  'ring-stack': () => [
    stalk(2.3),
    ...[0.65, 1.25, 1.85].flatMap((y) => [
      segment([0, y, 0], [0.65, y, 0], 0.1, 0.1),
      ring([0, y, 0], 0.65),
    ]),
  ],
  'ground-ring': () => [
    stalk(0.3, 0.3),
    segment([0, 0.2, 0], [0.8, 0.2, 0], 0.12, 0.12),
    ring([0, 0.2, 0], 0.8),
  ],
  creeper: () => [
    ...path(
      [
        [0, 0, 0],
        [0.55, 0.2, 0],
        [1.1, 0.25, 0.3],
        [1.55, 0.2, 0],
      ],
      0.16,
    ),
    ...[0.55, 1.1, 1.55].map((x) =>
      bulb([x, 0.3, x === 1.1 ? 0.3 : 0], [0.3, 0.3, 0.3]),
    ),
  ],
  bridge: () => [
    stalk(0.35, 0.25),
    ...path(
      [
        [0, 0.25, 0],
        [0.65, 0.8, 0],
        [1.2, 0.8, 0],
        [1.8, 0.1, 0],
      ],
      0.18,
    ),
    ...[0.65, 1.2].map((x) => cone([x, 1.05, 0], 0.25, 0.55)),
  ],
  spider: () => [
    bulb([0, 0.45, 0], [0.45, 0.4, 0.45]),
    stalk(0.5, 0.25),
    ...radial(8, 0.45, 1.25, -0.35, 0.18),
  ],
  crown: () => [
    stalk(0.5, 0.4),
    segment([0, 0.45, 0], [0.55, 0.45, 0], 0.1, 0.1),
    ring([0, 0.45, 0], 0.55),
    ...radial(7, 0.45, 0.9, 0.85, 0.22),
  ],
  cup: () => [
    stalk(0.55, 0.3),
    bulb([0, 0.45, 0], [0.65, 0.2, 0.65], 0.65),
    ...tube([0, 0.95, 0], 0.75, 1),
    ring([0, 1.45, 0], 0.72),
  ],
};

/** Builds one shared, flat-shaded geometry; callers own and dispose it. */
export function createAlienFloraGeometry(form) {
  if (!EXPANDED_FLORA_FORMS.includes(form) || !Object.hasOwn(builders, form)) {
    throw new RangeError(`Unknown alien flora form: ${form}`);
  }
  const parts = builders[form]();
  const geometry = mergeGeometries(parts);
  if (geometry) mergeFloraCollisionParts(geometry, parts);
  for (const part of parts) part.dispose();
  if (!geometry) throw new Error(`Unable to merge flora geometry: ${form}`);
  return geometry;
}
