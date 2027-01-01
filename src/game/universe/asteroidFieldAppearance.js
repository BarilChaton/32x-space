import * as THREE from 'three';
import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { ASTEROID_STREAM_RADIUS_METRES } from './asteroidField.js';

export const FIELD_TRANSITION_START_METRES =
  ASTEROID_STREAM_RADIUS_METRES * 0.7;
export const FIELD_TRANSITION_END_METRES = ASTEROID_STREAM_RADIUS_METRES * 0.94;
/** Minimum sheet density: rocks fill the whole annulus, so no band is empty. */
export const FIELD_DENSITY_FLOOR = 0.3;
/** The camera-local patch replaces the far sheet within this radius. */
export const FIELD_PATCH_RADIUS_METRES = 20_000_000;
const FIELD_PATCH_BLEND_START = 0.6;
const FIELD_RIM_FADE_METRES = ASTEROID_STREAM_RADIUS_METRES * 2;
const FIELD_RIM_FADE_PIXELS = 12;
// Power-of-two octaves divide the period, so wrapped noise has no seams.
const FIELD_NOISE_PERIOD_METRES = 2 ** 27;
const FIELD_DETAIL_OCTAVES_METRES = [2 ** 11, 2 ** 14, 2 ** 17, 2 ** 20, 2 ** 23];
// Each octave fades out once its cells shrink towards a low-resolution pixel.
const FIELD_DETAIL_FADE_START = 40;
const FIELD_DETAIL_FADE_END = 120;

/** Seeded radial bands and periodic azimuthal clusters, packed as RGBA pixels. */
export function createAsteroidFieldTextureData(seed) {
  const width = 256;
  const height = 128;
  const random = new SeededRandom(seed);
  const bands = Array.from({ length: 65 }, () => random.float());
  const clusters = Array.from({ length: 33 * 32 }, () => random.float());
  const smooth = (value) => value * value * (3 - 2 * value);
  const sampleBands = (x) => {
    const index = Math.floor(x);
    const t = smooth(x - index);
    return THREE.MathUtils.lerp(bands[index], bands[index + 1], t);
  };
  const sampleClusters = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const tx = smooth(x - ix);
    const ty = smooth(y - iy);
    const at = (u, v) => clusters[u * 32 + (v % 32)];
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(at(ix, iy), at(ix + 1, iy), tx),
      THREE.MathUtils.lerp(at(ix, iy + 1), at(ix + 1, iy + 1), tx),
      ty,
    );
  };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const radial = (x + 0.5) / width;
      const band = sampleBands(radial * 63);
      const cluster = sampleClusters(radial * 31, ((y + 0.5) / height) * 32);
      const density =
        FIELD_DENSITY_FLOOR +
        (1 - FIELD_DENSITY_FLOOR) *
          THREE.MathUtils.smoothstep(0.72 * band + 0.28 * cluster, 0.22, 0.75);
      const brightness = Math.round(160 + 95 * cluster);
      const offset = (y * width + x) * 4;
      data[offset] = brightness;
      data[offset + 1] = brightness;
      data[offset + 2] = brightness;
      data[offset + 3] = Math.round(255 * density);
    }
  }
  return { data, width, height };
}

/** Shared opaque-rock and distant-sheet crossfade, evaluated in metres. */
export function asteroidFieldTransition(distanceMetres) {
  return THREE.MathUtils.smoothstep(
    distanceMetres,
    FIELD_TRANSITION_START_METRES,
    FIELD_TRANSITION_END_METRES,
  );
}


const FIELD_NOISE_GLSL = `
  uniform vec2 fieldNoiseOrigin;
  uniform float fieldNoiseSeed;
  float fieldHash(vec2 cell) {
    return fract(sin(dot(cell + fieldNoiseSeed, vec2(127.1, 311.7))) * 43758.5453);
  }
  float fieldValueNoise(vec2 point, float period) {
    vec2 cell = floor(point);
    vec2 t = fract(point);
    t = t * t * (3.0 - 2.0 * t);
    float a = fieldHash(mod(cell, period));
    float b = fieldHash(mod(cell + vec2(1.0, 0.0), period));
    float c = fieldHash(mod(cell + vec2(0.0, 1.0), period));
    float d = fieldHash(mod(cell + vec2(1.0, 1.0), period));
    return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
  }
`;

const glslFloat = (value) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

function fieldFragment(patch) {
  const period = FIELD_NOISE_PERIOD_METRES;
  const position = patch
    ? `vec2 fieldOffset = vPatchOffset;
       float fieldFootDistance = length(fieldOffset);
       vec2 fieldPosition = fieldFoot + fieldOffset / fieldOuterRadius;`
    // Interpolating AU-scale vertices near the horizon loses the view ray.
    : `vec2 fieldPosition = vFieldPosition;
       vec2 fieldNdc = (gl_FragCoord.xy - fieldViewport.xy) /
         fieldViewport.zw * 2.0 - 1.0;
       vec3 fieldRay = normalize((fieldProjectionInverse *
         vec4(fieldNdc, 1.0, 1.0)).xyz);
       float fieldRayNormal = dot(fieldRay, fieldViewNormal);
       if (fieldPlaneHeight * fieldRayNormal >= 0.0) discard;
       vec2 fieldOffset = (-fieldPlaneHeight / fieldRayNormal) *
         vec2(dot(fieldRay, fieldViewAxisX), dot(fieldRay, fieldViewAxisY));
       float fieldFootDistance = length(fieldOffset);`;
  // Both sheets evaluate the same world-anchored octaves, so their seam matches.
  // The far sheet's float32 coordinates are only coarse, but it is drawn only
  // where the fine octaves have already faded by distance.
  const weight = `float fieldWeight = ${patch ? 'fieldPatchWeight' : '1.0 - fieldPatchWeight'};
    vec2 fieldNoisePoint = mod(${
      patch
        ? 'fieldNoiseOrigin + fieldOffset'
        : 'vFieldPosition * fieldOuterRadius'
    }, ${glslFloat(period)});
    float fieldViewDistance = length(vFieldView);
    ${FIELD_DETAIL_OCTAVES_METRES.map(
      (cell) => `fieldWeight *= mix(1.0,
      0.5 + smoothstep(0.2, 0.8, fieldValueNoise(fieldNoisePoint / ${glslFloat(cell)},
        ${glslFloat(period / cell)})),
      1.0 - smoothstep(${glslFloat(cell * FIELD_DETAIL_FADE_START)},
        ${glslFloat(cell * FIELD_DETAIL_FADE_END)}, fieldViewDistance));`,
    ).join('\n')}`;
  return `${position}
    vec2 fieldFootPoint = fieldFootDirection * fieldFootRadius;
    // Radial offset from the foot without cancelling astronomical radii.
    float fieldRadialOffset =
      (2.0 * dot(fieldFootPoint, fieldOffset) + dot(fieldOffset, fieldOffset)) /
      max(length(fieldFootPoint + fieldOffset) + fieldFootRadius, 1.0);
    float fieldInnerDistance = fieldFootInnerDistance + fieldRadialOffset;
    float fieldOuterDistance = fieldFootOuterDistance - fieldRadialOffset;
    float rimDistance = min(fieldInnerDistance, fieldOuterDistance);
    float rimWidth = min(
      max(${glslFloat(FIELD_RIM_FADE_METRES)}, fwidth(rimDistance) * ${glslFloat(FIELD_RIM_FADE_PIXELS)}),
      (fieldInnerDistance + fieldOuterDistance) * 0.1);
    if (fieldInnerDistance < 0.0 || fieldOuterDistance < 0.0) discard;
    float radial = fieldInnerDistance / max(fieldInnerDistance + fieldOuterDistance, 1.0);
    float angle = atan(fieldPosition.y, fieldPosition.x) / 6.28318530718 + 0.5;
    vec4 fieldSample = texture2D(map, vec2(radial, angle));
    float fieldPatchWeight = 1.0 - smoothstep(fieldPatchRadius * ${glslFloat(FIELD_PATCH_BLEND_START)},
      fieldPatchRadius, fieldFootDistance);
    ${weight}
    float planeDistance = abs(fieldPlaneHeight) /
      max(abs(dot(${patch ? 'normalize(vFieldView)' : 'fieldRay'}, fieldViewNormal)), 0.000001);
    float coverage = smoothstep(fieldTransitionStart, fieldTransitionEnd, planeDistance);
    float rimFade = smoothstep(0.0, rimWidth, rimDistance);
    diffuseColor *= vec4(fieldSample.rgb, fieldSample.a * coverage * fieldWeight * rimFade);`;
}

/**
 * Distant field sheet. The global mode draws the astronomical annulus. The
 * patch mode (created with `source`) draws a camera-local disc positioned in
 * float64 on the CPU, because float32 vertices of an AU-scale ring are
 * kilometres out near the camera. Both share texture and uniforms, and their
 * weights sum to one so the overlap never double-darkens.
 */
export class AsteroidFieldMaterial extends THREE.MeshBasicMaterial {
  constructor({
    seed,
    kind,
    composition,
    innerRadius,
    outerRadius,
    source = null,
  }) {
    let map = source?.map;
    if (!map) {
      const { data, width, height } = createAsteroidFieldTextureData(seed);
      map = new THREE.DataTexture(data, width, height);
      map.wrapS = THREE.ClampToEdgeWrapping;
      map.wrapT = THREE.RepeatWrapping;
      map.magFilter = THREE.NearestFilter;
      map.minFilter = THREE.LinearMipmapLinearFilter;
      map.generateMipmaps = true;
      map.needsUpdate = true;
    }
    super({
      map,
      color:
        composition === 'icy'
          ? 0xc3cbd0
          : kind === 'belt'
            ? 0xa99984
            : 0xb9a98b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: kind === 'belt' ? 0.7 : 0.6,
      depthWrite: false,
      toneMapped: false,
    });
    this.fieldMode = source ? 'patch' : 'global';
    this.fieldOptions = { seed, kind, composition, innerRadius, outerRadius };
    this.ownsMap = !source;
    this.fieldUniforms = source?.fieldUniforms ?? {
      fieldInnerRatio: { value: innerRadius / outerRadius },
      fieldInnerRadius: { value: innerRadius },
      fieldOuterRadius: { value: outerRadius },
      fieldPlaneHeight: { value: 0 },
      fieldViewNormal: { value: new THREE.Vector3(0, 1, 0) },
      fieldViewAxisX: { value: new THREE.Vector3(1, 0, 0) },
      fieldViewAxisY: { value: new THREE.Vector3(0, 0, 1) },
      fieldTransitionStart: { value: FIELD_TRANSITION_START_METRES },
      fieldTransitionEnd: { value: FIELD_TRANSITION_END_METRES },
      fieldFoot: { value: new THREE.Vector2(1e6, 0) },
      fieldFootDirection: { value: new THREE.Vector2(1, 0) },
      fieldFootRadius: { value: 0 },
      fieldFootInnerDistance: { value: 0 },
      fieldFootOuterDistance: { value: 0 },
      fieldPatchRadius: {
        value: Math.min(FIELD_PATCH_RADIUS_METRES, outerRadius * 0.5),
      },
      fieldNoiseOrigin: { value: new THREE.Vector2() },
      fieldViewport: { value: new THREE.Vector4(0, 0, 1, 1) },
      fieldProjectionInverse: { value: new THREE.Matrix4() },
      fieldNoiseSeed: {
        value: new SeededRandom(
          deriveSeed(seed, 'asteroid-field-detail-v1'),
        ).float(0, 64),
      },
    };
    const patch = this.fieldMode === 'patch';
    this.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.fieldUniforms);
      shader.vertexShader =
        `${patch ? 'varying vec2 vPatchOffset;' : 'varying vec2 vFieldPosition;'}
         varying vec3 vFieldView;
         uniform float fieldOuterRadius;\n` +
        shader.vertexShader
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>\n${
              patch
                ? 'vPatchOffset = position.xy;'
                : 'vFieldPosition = position.xy / fieldOuterRadius;'
            }`,
          )
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvFieldView = mvPosition.xyz;',
          );
      shader.fragmentShader =
        `${patch ? 'varying vec2 vPatchOffset;' : 'varying vec2 vFieldPosition;'}
         varying vec3 vFieldView;
         uniform float fieldInnerRatio;
         uniform float fieldOuterRadius;
         uniform float fieldPlaneHeight;
         uniform vec3 fieldViewNormal;
         uniform vec3 fieldViewAxisX;
         uniform vec3 fieldViewAxisY;
         uniform float fieldTransitionStart;
         uniform float fieldTransitionEnd;
         uniform vec2 fieldFoot;
         uniform vec2 fieldFootDirection;
         uniform float fieldFootRadius;
         uniform float fieldFootInnerDistance;
         uniform float fieldFootOuterDistance;
         uniform float fieldPatchRadius;
         uniform vec4 fieldViewport;
         uniform mat4 fieldProjectionInverse;
         ${FIELD_NOISE_GLSL}\n` +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          fieldFragment(patch),
        );
    };
  }

  customProgramCacheKey() {
    return `asteroid-field-distant-v4-${this.fieldMode}`;
  }

  dispose() {
    if (this.ownsMap) this.map.dispose();
    super.dispose();
  }
}

/** Geometric rings keep the camera-local disc fine near its centre. */
export function createAsteroidFieldPatchGeometry(
  radius,
  { rings = 48, segments = 48, innerRadius = 50 } = {},
) {
  if (!(radius > innerRadius)) {
    throw new RangeError('Field patch radius must exceed its inner radius.');
  }
  const positions = [0, 0, 0];
  const indices = [];
  for (let ring = 0; ring <= rings; ring++) {
    const r = innerRadius * (radius / innerRadius) ** (ring / rings);
    for (let segment = 0; segment < segments; segment++) {
      const angle = (segment / segments) * Math.PI * 2;
      positions.push(Math.cos(angle) * r, Math.sin(angle) * r, 0);
    }
  }
  const vertex = (ring, segment) => 1 + ring * segments + (segment % segments);
  for (let segment = 0; segment < segments; segment++) {
    indices.push(0, vertex(0, segment), vertex(0, segment + 1));
  }
  for (let ring = 0; ring < rings; ring++) {
    for (let segment = 0; segment < segments; segment++) {
      const a = vertex(ring, segment);
      const b = vertex(ring, segment + 1);
      const c = vertex(ring + 1, segment);
      const d = vertex(ring + 1, segment + 1);
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  return geometry;
}

/** A camera-local sheet sharing the far sheet's texture, plane and weights. */
export function createAsteroidFieldPatch(fieldMesh) {
  const source = fieldMesh.material;
  const material = new AsteroidFieldMaterial({
    ...source.fieldOptions,
    source,
  });
  const patch = new THREE.Mesh(
    createAsteroidFieldPatchGeometry(
      source.fieldUniforms.fieldPatchRadius.value,
    ),
    material,
  );
  patch.name = 'Asteroid field near sheet';
  patch.matrixAutoUpdate = false;
  patch.matrixWorldAutoUpdate = false;
  patch.frustumCulled = false;
  return patch;
}

const viewScratch = {
  center: new THREE.Vector3(),
  observer: new THREE.Vector3(),
  axisX: new THREE.Vector3(),
  axisY: new THREE.Vector3(),
  normal: new THREE.Vector3(),
  foot: new THREE.Vector3(),
};

const positiveModulo = (value, period) => ((value % period) + period) % period;

/**
 * Updates shared plane data in float64 from the far sheet's world matrix. When
 * a patch is given, it is placed at the camera's foot point on the field plane.
 * Pass the active renderer during rendering to calculate the far-sheet blend.
 */
export function updateAsteroidFieldView(
  mesh,
  camera,
  patch = null,
  renderer = null,
) {
  const { center, observer, axisX, axisY, normal, foot } = viewScratch;
  center.setFromMatrixPosition(mesh.matrixWorld);
  axisX.setFromMatrixColumn(mesh.matrixWorld, 0).normalize();
  axisY.setFromMatrixColumn(mesh.matrixWorld, 1).normalize();
  normal.setFromMatrixColumn(mesh.matrixWorld, 2).normalize();
  observer.setFromMatrixPosition(camera.matrixWorld);
  const relative = foot.copy(observer).sub(center);
  const height = relative.dot(normal);
  const localX = relative.dot(axisX);
  const localY = relative.dot(axisY);
  const uniforms = (patch ?? mesh).material.fieldUniforms;
  const outer = uniforms.fieldOuterRadius.value;
  const footRadius = Math.hypot(localX, localY);
  uniforms.fieldPlaneHeight.value = height;
  if (renderer) {
    renderer.getCurrentViewport(uniforms.fieldViewport.value);
    uniforms.fieldProjectionInverse.value.copy(camera.projectionMatrixInverse);
  }
  uniforms.fieldViewNormal.value
    .copy(normal)
    .transformDirection(camera.matrixWorldInverse);
  uniforms.fieldViewAxisX.value
    .copy(axisX)
    .transformDirection(camera.matrixWorldInverse);
  uniforms.fieldViewAxisY.value
    .copy(axisY)
    .transformDirection(camera.matrixWorldInverse);
  uniforms.fieldFoot.value.set(localX / outer, localY / outer);
  if (footRadius > 0) {
    uniforms.fieldFootDirection.value.set(
      localX / footRadius,
      localY / footRadius,
    );
  }
  uniforms.fieldFootRadius.value = footRadius;
  uniforms.fieldFootInnerDistance.value =
    footRadius - uniforms.fieldInnerRadius.value;
  uniforms.fieldFootOuterDistance.value = outer - footRadius;
  uniforms.fieldNoiseOrigin.value.set(
    positiveModulo(localX, FIELD_NOISE_PERIOD_METRES),
    positiveModulo(localY, FIELD_NOISE_PERIOD_METRES),
  );
  if (patch) {
    foot.copy(observer).addScaledVector(normal, -height);
    patch.matrixWorld.makeBasis(axisX, axisY, normal).setPosition(foot);
  }
  return { height, foot: [localX, localY] };
}
