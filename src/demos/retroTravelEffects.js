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
    this.cruiseLevel = 0;
    this.cruiseActive = false;
    this.cruiseDistance = 0;
    this.group = new THREE.Group();
    this.group.name = 'Procedural travel effect';
    const random = new SeededRandom(seed);
    const positions = [];
    const visibilityRanks = [];
    for (let index = 0; index < 360; index += 1) {
      visibilityRanks.push((index + 0.5) / 360);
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
    geometry.setAttribute(
      'visibilityRank',
      new THREE.Float32BufferAttribute(visibilityRanks, 1),
    );
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uMode: { value: 0 },
        uDensity: { value: 1 },
        uCruiseMotion: { value: false },
        uCruiseDistance: { value: 0 },
        uColor: { value: new THREE.Color(0x56e6f4) },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uIntensity;
        uniform float uMode;
        uniform float uDensity;
        uniform bool uCruiseMotion;
        uniform float uCruiseDistance;
        attribute float visibilityRank;
        varying float vBrightness;
        void main() {
          vec3 point = position;
          float rate = uMode > 1.5 ? 3.8 : 1.0;
          float travel = uCruiseMotion ? uCruiseDistance : uTime * rate * 70.0;
          point.z = mod(position.z + travel + 500.0, 1000.0) - 500.0;
          float depthFactor = clamp((500.0 - abs(point.z)) / 500.0, 0.0, 1.0);
          point.xy *= 1.0 + uIntensity * depthFactor * (uMode > 1.5 ? 2.8 : 0.6);
          vec4 viewPosition = modelViewMatrix * vec4(point, 1.0);
          gl_Position = projectionMatrix * viewPosition;
          gl_PointSize = (1.0 + uIntensity * (uMode > 1.5 ? 2.0 : 0.7)) *
            (100.0 / max(1.0, -viewPosition.z));
          float visibility = 1.0 - smoothstep(uDensity - 0.08, uDensity, visibilityRank);
          vBrightness = depthFactor * uIntensity * visibility;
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

  update(delta, state, camera, shipRotation = null, cruiseConfig = null) {
    if (!Number.isFinite(delta) || delta < 0 || !camera?.isCamera) {
      throw new TypeError('Travel effect updates require a delta and camera.');
    }
    if (shipRotation !== null && !shipRotation?.isQuaternion) {
      throw new TypeError('Travel effect ship rotation must be a quaternion.');
    }
    this.time += delta;
    const active = ACTIVE_STATES.has(state?.state);
    const cruising = state?.state?.startsWith('Cruise') === true;
    const jumping = state?.state?.startsWith('Jump') === true;
    let targetCruiseLevel = 0;
    if (cruising) {
      const speed = state.cruiseSpeed;
      const minimumSpeed = Math.max(
        1,
        cruiseConfig?.initialSpeed ?? 300_000,
        cruiseConfig?.proximityMinimumSpeed ?? 0,
      );
      const maximumSpeed = cruiseConfig?.maximumSpeed ?? 500_000_000_000;
      if (
        !Number.isFinite(speed) ||
        speed < 0 ||
        !Number.isFinite(minimumSpeed) ||
        !Number.isFinite(maximumSpeed) ||
        maximumSpeed < minimumSpeed
      ) {
        throw new RangeError(
          'Cruise effects require a nonnegative speed and valid speed limits.',
        );
      }
      if (speed > 0) {
        const speedRatio =
          maximumSpeed === minimumSpeed
            ? 0
            : THREE.MathUtils.clamp(
                Math.log(Math.max(1, speed / minimumSpeed)) /
                  Math.log(maximumSpeed / minimumSpeed),
                0,
                1,
              );
        targetCruiseLevel = 0.25 + speedRatio * 0.75;
      }
    }
    if (targetCruiseLevel > 0 && !this.cruiseActive) {
      this.cruiseLevel = targetCruiseLevel;
    } else {
      this.cruiseLevel +=
        (targetCruiseLevel - this.cruiseLevel) * (1 - Math.exp(-4 * delta));
    }
    this.cruiseActive = targetCruiseLevel > 0;
    if (jumping || (targetCruiseLevel === 0 && this.cruiseLevel < 0.001)) {
      this.cruiseLevel = 0;
    }
    const cruiseVisible = cruising || this.cruiseLevel > 0;
    const mode = jumping
      ? state.state === PROPULSION_STATES.JUMP_CHARGING
        ? 1
        : state.state === PROPULSION_STATES.JUMP_ARRIVAL
          ? 3
          : 2
      : cruiseVisible
        ? 1
        : 0;
    let amount = cruiseVisible
      ? this.intensity * 0.85 * this.cruiseLevel
      : active
        ? this.intensity
        : 0;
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
    const speedLevel = THREE.MathUtils.clamp(
      (this.cruiseLevel - 0.25) / 0.75,
      0,
      1,
    );
    const movementRate = 1 + 5 * speedLevel;
    // Integrate motion rather than rescaling elapsed time when speed changes.
    this.cruiseDistance =
      (this.cruiseDistance + delta * movementRate * 70) % 1000;
    uniforms.uCruiseMotion.value = cruiseVisible;
    uniforms.uCruiseDistance.value = this.cruiseDistance;
    uniforms.uDensity.value = cruiseVisible
      ? 0.12 + 0.63 * speedLevel
      : 1.08;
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
