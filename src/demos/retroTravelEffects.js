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
    scene.add(this.group);
  }

  update(delta, state, camera) {
    if (!Number.isFinite(delta) || delta < 0 || !camera?.isCamera) {
      throw new TypeError('Travel effect updates require a delta and camera.');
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
    this.group.position.copy(camera.getWorldPosition(new THREE.Vector3()));
    this.group.quaternion.copy(
      camera.getWorldQuaternion(new THREE.Quaternion()),
    );
    const uniforms = this.points.material.uniforms;
    uniforms.uTime.value = this.time;
    uniforms.uIntensity.value = amount;
    uniforms.uMode.value = mode;
    uniforms.uColor.value.set(mode > 1 ? 0xb394ff : 0x56e6f4);
  }

  dispose() {
    this.scene.remove(this.group);
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
