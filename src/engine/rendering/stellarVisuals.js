import * as THREE from 'three';
import { SeededRandom } from '../procedural/index.js';

/**
 * Creates a seeded emissive surface and camera-facing halo. Radius is in
 * world units and color is any Three.js color value. The caller updates the
 * returned time, haloRadius and distant uniforms, positions and orients the
 * billboard, and disposes both meshes' geometry and materials.
 */
export function createStellarVisuals({ seed, color, radius }) {
  const random = new SeededRandom(seed);
  const phase = random.float(0, Math.PI * 2);
  const offset = new THREE.Vector3(
    random.float(0, 100),
    random.float(0, 100),
    random.float(0, 100),
  );
  const tint = new THREE.Color(color);
  const time = { value: 0 };
  const surface = new THREE.MeshBasicMaterial({
    color: tint,
    transparent: true,
    toneMapped: false,
  });
  surface.onBeforeCompile = (shader) => {
    shader.uniforms.stellarOffset = { value: offset };
    shader.uniforms.stellarTime = time;
    shader.vertexShader =
      'varying vec3 stellarDirection;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nstellarDirection = normalize(position);',
      );
    shader.fragmentShader =
      `varying vec3 stellarDirection;
       uniform vec3 stellarOffset;
       uniform float stellarTime;
       float stellarHash(vec3 p) {
         return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
       }
       float stellarNoise(vec3 p) {
         vec3 cell = floor(p);
         vec3 f = fract(p);
         f = f * f * (3.0 - 2.0 * f);
         return mix(
           mix(mix(stellarHash(cell), stellarHash(cell + vec3(1, 0, 0)), f.x),
               mix(stellarHash(cell + vec3(0, 1, 0)), stellarHash(cell + vec3(1, 1, 0)), f.x), f.y),
           mix(mix(stellarHash(cell + vec3(0, 0, 1)), stellarHash(cell + vec3(1, 0, 1)), f.x),
               mix(stellarHash(cell + vec3(0, 1, 1)), stellarHash(cell + vec3(1, 1, 1)), f.x), f.y), f.z);
       }\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 d = floor(normalize(stellarDirection) * 55.0) / 55.0;
         vec3 motion = vec3(cos(stellarTime), sin(stellarTime), cos(stellarTime * 2.0)) * 0.18;
         float broad = stellarNoise(d * 5.0 + stellarOffset + motion);
         float detail = stellarNoise(d * 13.0 + stellarOffset * 0.6 - motion);
         float pattern = floor(clamp(broad * 0.72 + detail * 0.28, 0.0, 0.999) * 7.0) / 6.0;
         diffuseColor.rgb *= mix(0.32, 1.65, pattern);`,
      );
  };
  surface.customProgramCacheKey = () => 'stellar-surface-v1';
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 48, 24),
    surface,
  );

  const haloRadius = { value: 1 / 1.5 };
  const distant = { value: 0 };
  const halo = new THREE.MeshBasicMaterial({
    color: tint,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  halo.onBeforeCompile = (shader) => {
    shader.uniforms.stellarRadius = haloRadius;
    shader.uniforms.stellarDistant = distant;
    shader.uniforms.stellarPhase = { value: phase };
    shader.uniforms.stellarTime = time;
    shader.vertexShader =
      'varying vec2 stellarUv;\n' +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        '#include <uv_vertex>\nstellarUv = uv;',
      );
    shader.fragmentShader =
      `varying vec2 stellarUv;
       uniform float stellarRadius;
       uniform float stellarDistant;
       uniform float stellarPhase;
       uniform float stellarTime;\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec2 p = (floor(stellarUv * 80.0) + 0.5) / 40.0 - 1.0;
         float r = length(p);
         float relativeRadius = r / max(stellarRadius, 0.00001);
         float corona = (1.0 - smoothstep(1.0, 1.48, relativeRadius)) * 0.24;
         corona = floor(corona * 12.0) / 12.0;
         float angle = mod(atan(p.y, p.x) + stellarPhase + 6.2831853, 6.2831853);
         float sector = angle * (6.0 / 6.2831853);
         float arcSeed = fract(sin(floor(sector) * 91.7 + stellarPhase * 23.1) * 43758.5453);
         float arcPosition = (fract(sector) - 0.15) / 0.55;
         float arcHeight = (0.12 + arcSeed * 0.13) * (0.92 + 0.08 * sin(stellarTime));
         float arcRadius = 1.0 + arcHeight * sin(clamp(arcPosition, 0.0, 1.0) * 3.14159265);
         float prominence = step(0.4, arcSeed) * step(0.0, arcPosition) *
           step(arcPosition, 1.0) * (1.0 - smoothstep(0.02, 0.04, abs(relativeRadius - arcRadius))) * 0.42;
         float glow = floor(pow(max(0.0, 1.0 - r), 2.5) * 5.0) / 5.0 * 0.24;
         float cross = max(
           (1.0 - smoothstep(0.02, 0.055, abs(p.x))) * (1.0 - smoothstep(0.05, 0.62, abs(p.y))),
           (1.0 - smoothstep(0.02, 0.055, abs(p.y))) * (1.0 - smoothstep(0.05, 0.62, abs(p.x)))) * 0.32;
         diffuseColor.a *= mix(corona + prominence, glow + cross, stellarDistant);
         if (diffuseColor.a < 0.004) discard;`,
      );
  };
  halo.customProgramCacheKey = () => 'stellar-halo-v1';
  const billboard = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), halo);
  billboard.frustumCulled = false;
  return { mesh, billboard, time, haloRadius, distant };
}
