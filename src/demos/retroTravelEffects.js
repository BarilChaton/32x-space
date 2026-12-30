import * as THREE from 'three';
import { SeededRandom } from '../engine/procedural/index.js';
import { PROPULSION_STATES } from '../game/travel/propulsionState.js';

const ACTIVE_STATES = new Set([
  PROPULSION_STATES.CRUISE_CHARGING,
  PROPULSION_STATES.CRUISE_ACCELERATION,
  PROPULSION_STATES.CRUISE_TRAVEL,
  PROPULSION_STATES.CRUISE_DECELERATION,
  PROPULSION_STATES.JUMP_CHARGING,
  PROPULSION_STATES.JUMP_TRANSIT,
  PROPULSION_STATES.JUMP_ARRIVAL,
]);

/** Original shader-based pixel streak feedback for cruise and jump sequences. */
export class RetroTravelEffects {
  constructor(
    scene,
    { seed = '32x-retro-travel', intensity = 1, reducedFlashing = false } = {},
  ) {
    if (
      !scene?.isScene ||
      !Number.isFinite(intensity) ||
      intensity < 0 ||
      intensity > 1
    ) {
      throw new TypeError(
        'Travel effects require a scene and intensity in [0, 1].',
      );
    }
    this.scene = scene;
    this.intensity = intensity;
    this.reducedFlashing = Boolean(reducedFlashing);
    this.time = 0;
    this.group = new THREE.Group();
    this.group.name = 'Procedural travel effect';
    const random = new SeededRandom(seed);
    const positions = [];
    for (let index = 0; index < 360; index += 1) {
      positions.push(
        random.float(-55, 55),
        random.float(-32, 32),
        random.float(-500, 500),
      );
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    );
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uMode: { value: 0 },
        uColor: { value: new THREE.Color(0x56e6f4) },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uIntensity;
        uniform float uMode;
        varying float vBrightness;
        void main() {
          vec3 point = position;
          float rate = uMode > 1.5 ? 3.8 : 1.0;
          point.z = mod(position.z + uTime * rate * 70.0 + 500.0, 1000.0) - 500.0;
          float depthFactor = clamp((500.0 - abs(point.z)) / 500.0, 0.0, 1.0);
          point.xy *= 1.0 + uIntensity * depthFactor * (uMode > 1.5 ? 2.8 : 0.6);
          vec4 viewPosition = modelViewMatrix * vec4(point, 1.0);
          gl_Position = projectionMatrix * viewPosition;
          gl_PointSize = (1.0 + uIntensity * (uMode > 1.5 ? 2.0 : 0.7)) *
            (100.0 / max(1.0, -viewPosition.z));
          vBrightness = depthFactor * uIntensity;
        }
      `,
      fragmentShader: `
        uniform float uIntensity;
        uniform vec3 uColor;
        varying float vBrightness;
        void main() {
          vec2 pixel = floor(gl_PointCoord * 4.0);
          float mask = step(0.5, 1.0 - mod(pixel.x + pixel.y, 2.0) * 0.22);
          gl_FragColor = vec4(uColor, vBrightness * mask * uIntensity);
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.renderOrder = 1000;
    this.points.frustumCulled = false;
    this.group.add(this.points);
    this.tunnel = new THREE.Mesh(
      new THREE.SphereGeometry(250, 32, 20),
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uColor: { value: new THREE.Color(0xb394ff) },
        },
        vertexShader: `
          #include <common>
          varying vec3 vDirection;
          #include <logdepthbuf_pars_vertex>
          void main() {
            vDirection = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            #include <logdepthbuf_vertex>
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uIntensity;
          uniform vec3 uColor;
          varying vec3 vDirection;
          #include <logdepthbuf_pars_fragment>
          void main() {
            vec3 direction = normalize(vDirection);
            vec2 projected = direction.xy / max(abs(direction.z), 0.035);
            projected = floor(projected * 48.0 + 0.5) / 48.0;
            vec2 axes = abs(projected);
            float radius = max(max(axes.x, axes.y), (axes.x + axes.y) * 0.7071);
            float sector = (atan(projected.y, projected.x + 0.0001) + 3.14159265) *
              (8.0 / 6.2831853);
            float band = step(0.82, fract(0.5 / max(radius, 0.1) + uTime * 0.9)) *
              (1.0 - step(2.5, radius));
            float rail = step(0.9, fract(sector));
            float shade = mod(floor(sector), 2.0) < 1.0 ? 0.035 : 0.06;
            if (band > 0.5) shade = 0.15;
            if (rail > 0.5) shade = band > 0.5 ? 0.28 : 0.19;
            if (radius < 0.1) shade = 0.045;
            vec3 color = uColor * shade;
            gl_FragColor = vec4(color, min(0.96, uIntensity * 1.1));
            #include <logdepthbuf_fragment>
            #include <colorspace_fragment>
          }
        `,
        side: THREE.BackSide,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.tunnel.name = 'Jump tunnel';
    this.tunnel.visible = false;
    this.tunnel.renderOrder = 999;
    this.tunnel.frustumCulled = false;
    this.group.add(this.tunnel);
    this.cameraPosition = new THREE.Vector3();
    this.cameraRotation = new THREE.Quaternion();
    scene.add(this.group);
  }

  update(delta, state, camera, shipRotation = null) {
    if (!Number.isFinite(delta) || delta < 0 || !camera?.isCamera) {
      throw new TypeError('Travel effect updates require a delta and camera.');
    }
    if (shipRotation !== null && !shipRotation?.isQuaternion) {
      throw new TypeError('Travel effect ship rotation must be a quaternion.');
    }
    this.time += delta;
    const active = ACTIVE_STATES.has(state?.state);
    const mode = state?.state?.startsWith('Jump')
      ? state.state === PROPULSION_STATES.JUMP_CHARGING
        ? 1
        : state.state === PROPULSION_STATES.JUMP_ARRIVAL
          ? 3
          : 2
      : state?.state?.startsWith('Cruise')
        ? 1
        : 0;
    let amount = active ? this.intensity : 0;
    if (state?.state === PROPULSION_STATES.JUMP_TRANSIT) amount *= 0.9;
    if (
      state?.state === PROPULSION_STATES.JUMP_ARRIVAL &&
      !this.reducedFlashing
    ) {
      amount *= 0.72 + Math.sin(this.time * 2.2) * 0.18;
    }
    if (this.reducedFlashing) amount *= 0.62;
    this.group.visible = amount > 0;
    this.group.position.copy(camera.getWorldPosition(this.cameraPosition));
    camera.getWorldQuaternion(this.cameraRotation);
    this.group.quaternion.copy(this.cameraRotation);
    this.tunnel.quaternion
      .copy(this.cameraRotation)
      .invert()
      .multiply(shipRotation ?? this.cameraRotation);
    this.tunnel.visible =
      amount > 0 && state?.state === PROPULSION_STATES.JUMP_TRANSIT;
    const uniforms = this.points.material.uniforms;
    uniforms.uTime.value = this.time;
    uniforms.uIntensity.value = amount;
    uniforms.uMode.value = mode;
    uniforms.uColor.value.set(mode > 1 ? 0xb394ff : 0x56e6f4);
    this.tunnel.material.uniforms.uTime.value =
      this.time * (this.reducedFlashing ? 0.35 : 1);
    this.tunnel.material.uniforms.uIntensity.value = amount;
  }

  dispose() {
    this.scene.remove(this.group);
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.tunnel.geometry.dispose();
    this.tunnel.material.dispose();
  }
}
