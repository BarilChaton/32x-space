import * as THREE from 'three';

const MAX_SAMPLES = 12;
const EARTH_REFERENCE_DENSITY_KG_M3 = 1.225;

/** Creates stable uniform references shared by the shell and terrain haze. */
export function createAtmosphereUniforms() {
  return {
    observer: { value: new THREE.Vector3() },
    sunDirection: { value: new THREE.Vector3(1, 0, 0) },
    outerRadius: { value: 1 },
    planetRadiusMetres: { value: 1 },
    scaleHeight: { value: 0.001 },
    density: { value: 0 },
    densityMultiplier: { value: 1 },
    rayleighMultiplier: { value: 1 },
    mieMultiplier: { value: 1 },
    exposure: { value: 1 },
    hazeMultiplier: { value: 1 },
    stellarIntensity: { value: 1 },
    rayleigh: { value: new THREE.Vector3(0, 0, 0) },
    absorption: { value: new THREE.Vector3(0, 0, 0) },
    mie: { value: 0 },
    aerosol: { value: 0 },
    anisotropy: { value: 0 },
    tint: { value: new THREE.Color(0xffffff) },
    samples: { value: 8 },
    cameraInside: { value: false },
    overlayPass: { value: true },
    scatteringEnabled: { value: 0 },
  };
}

/** Returns the signed elevation of a stellar direction above local radial up. */
export function calculateLocalStellarElevation(stellarDirection, localUp) {
  if (
    !stellarDirection?.isVector3 ||
    !localUp?.isVector3 ||
    stellarDirection.lengthSq() === 0 ||
    localUp.lengthSq() === 0
  ) {
    throw new TypeError(
      'Stellar direction and local up must be nonzero vectors.',
    );
  }
  return Math.asin(
    THREE.MathUtils.clamp(
      stellarDirection.clone().normalize().dot(localUp.clone().normalize()),
      -1,
      1,
    ),
  );
}

/** Returns the same stellar azimuth at a requested local elevation. */
export function createStellarDirectionAtLocalElevation(
  stellarDirection,
  localUp,
  elevationRadians,
) {
  if (
    !stellarDirection?.isVector3 ||
    !localUp?.isVector3 ||
    stellarDirection.lengthSq() === 0 ||
    localUp.lengthSq() === 0 ||
    !Number.isFinite(elevationRadians) ||
    Math.abs(elevationRadians) > Math.PI / 2
  ) {
    throw new TypeError(
      'Nonzero directions and an elevation between -pi/2 and pi/2 are required.',
    );
  }
  const up = localUp.clone().normalize();
  const tangent = stellarDirection.clone().normalize();
  tangent.addScaledVector(up, -tangent.dot(up));
  if (tangent.lengthSq() < 1e-12) {
    const reference =
      Math.abs(up.y) < 0.9
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);
    tangent.crossVectors(reference, up);
  }
  return tangent
    .normalize()
    .multiplyScalar(Math.cos(elevationRadians))
    .addScaledVector(up, Math.sin(elevationRadians));
}

/** Estimates vertical optical depth at altitude using the renderer calibration. */
export function calculateAtmosphericOpticalDepth(
  profile,
  altitudeMetres,
  { densityMultiplier = 1, rayleighMultiplier = 1, mieMultiplier = 1 } = {},
) {
  if (!profile || !Number.isFinite(altitudeMetres)) {
    throw new TypeError('An atmosphere and finite altitude are required.');
  }
  if (!profile.present) return 0;
  validateProfile(profile);
  if (
    ![densityMultiplier, rayleighMultiplier, mieMultiplier].every(
      (value) => Number.isFinite(value) && value >= 0,
    )
  ) {
    throw new RangeError('Optical-depth multipliers must be nonnegative.');
  }
  const density =
    (profile.physical.surfaceDensityKgM3 / EARTH_REFERENCE_DENSITY_KG_M3) *
    Math.exp(
      -Math.max(0, altitudeMetres) / profile.physical.scaleHeightMetres,
    ) *
    densityMultiplier;
  const { rayleigh, absorption, mie, aerosolDensity } = profile.visual;
  const rayleighDepth =
    ((rayleigh[0] * 0.046 + rayleigh[1] * 0.108 + rayleigh[2] * 0.265) / 3) *
    rayleighMultiplier;
  const mieDepth = 0.08 * (0.25 + 3 * mie) * aerosolDensity * mieMultiplier;
  const absorptionDepth =
    ((absorption[0] + absorption[1] + absorption[2]) / 3) * 0.03;
  return density * (rayleighDepth + mieDepth + absorptionDepth);
}

/** Categorizes the smooth elevation range for the demo's local-time readout. */
export function classifyAtmosphericDayPhase(
  elevationRadians,
  hours,
  rotationPeriodHours = 24,
) {
  if (
    !Number.isFinite(elevationRadians) ||
    !Number.isFinite(hours) ||
    !Number.isFinite(rotationPeriodHours) ||
    rotationPeriodHours <= 0
  ) {
    throw new TypeError(
      'Finite stellar elevation and local time are required.',
    );
  }
  const elevationDegrees = THREE.MathUtils.radToDeg(elevationRadians);
  const isMorning = hours < rotationPeriodHours / 2;
  if (elevationDegrees < -18) return 'NIGHT';
  if (elevationDegrees < 0) return 'TWILIGHT';
  if (elevationDegrees < 5) return isMorning ? 'SUNRISE' : 'SUNSET';
  if (elevationDegrees < 20) return isMorning ? 'MORNING' : 'EVENING';
  return 'DAYTIME';
}

function validateProfile(profile) {
  if (!profile?.present) {
    throw new TypeError('An atmospheric profile and parent are required.');
  }
  const physical = profile.physical;
  const visual = profile.visual;
  if (
    !Number.isFinite(profile.radiusMetres) ||
    profile.radiusMetres <= 0 ||
    !Number.isFinite(physical?.thicknessMetres) ||
    physical.thicknessMetres <= 0 ||
    !Number.isFinite(physical.scaleHeightMetres) ||
    physical.scaleHeightMetres <= 0 ||
    !Number.isFinite(physical.surfaceDensityKgM3) ||
    physical.surfaceDensityKgM3 < 0 ||
    !Array.isArray(visual?.rayleigh) ||
    visual.rayleigh.length !== 3 ||
    !Array.isArray(visual.absorption) ||
    visual.absorption.length !== 3 ||
    ![...visual.rayleigh, ...visual.absorption].every(
      (value) => Number.isFinite(value) && value >= 0,
    ) ||
    ![visual.mie, visual.aerosolDensity].every(
      (value) => Number.isFinite(value) && value >= 0,
    ) ||
    !Number.isFinite(visual.anisotropy) ||
    Math.abs(visual.anisotropy) >= 1 ||
    typeof visual.color !== 'string'
  ) {
    throw new TypeError('Invalid atmospheric rendering profile.');
  }
}

/**
 * Renders one data-driven spherical atmosphere in the parent's render frame.
 * The caller owns the profile, stellar direction, and body transform.
 *
 * `surface` is the object whose materials use
 * `configureAtmosphericTerrainMaterial`. While it is visible the shell draws
 * only the sky behind it, so the ground looks the same from inside and outside
 * the atmosphere. Otherwise, the shell also overlays the disk seen from space.
 */
export class AtmosphereRenderer {
  constructor({
    parent,
    profile,
    samples = 8,
    uniforms = null,
    surface = null,
    surfaceElevationMetres = 0,
  }) {
    if (!parent?.isObject3D) {
      throw new TypeError('An atmospheric profile and parent are required.');
    }
    validateProfile(profile);
    if (!Number.isInteger(samples) || samples < 1 || samples > MAX_SAMPLES) {
      throw new RangeError('Invalid atmospheric rendering sample count.');
    }
    this.uniforms = uniforms ?? createAtmosphereUniforms();
    this.observer = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.inverseRotation = new THREE.Quaternion();
    this.sun = new THREE.Vector3();
    this.geometry = new THREE.SphereGeometry(1, 96, 48);
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'Atmospheric scattering';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.surface = surface;
    // Resolved at draw time, after every system has set surface visibility.
    this.mesh.onBeforeRender = () => this.selectPass();
    parent.add(this.mesh);
    this.options = {};
    this.setProfile(profile, { surfaceElevationMetres });
    this.setOptions({ samples });
  }

  /**
   * Reuses the shell and uniform storage for temporary diagnostic profiles.
   * `surfaceElevationMetres` is the typical ground height above the profile
   * radius; density is measured from there so raised terrain stays in the air.
   */
  setProfile(profile, { surfaceElevationMetres = 0 } = {}) {
    validateProfile(profile);
    if (!Number.isFinite(surfaceElevationMetres) || surfaceElevationMetres < 0) {
      throw new RangeError('Surface elevation must be non-negative.');
    }
    this.profile = profile;
    this.radiusMetres = profile.radiusMetres + surfaceElevationMetres;
    const physical = profile.physical;
    const visual = profile.visual;
    this.uniforms.planetRadiusMetres.value = this.radiusMetres;
    this.uniforms.scaleHeight.value =
      physical.scaleHeightMetres / this.radiusMetres;
    this.uniforms.density.value = Math.min(
      16,
      physical.surfaceDensityKgM3 / EARTH_REFERENCE_DENSITY_KG_M3,
    );
    this.uniforms.rayleigh.value.set(...visual.rayleigh);
    this.uniforms.absorption.value.set(...visual.absorption);
    this.uniforms.mie.value = visual.mie;
    this.uniforms.aerosol.value = visual.aerosolDensity;
    this.uniforms.anisotropy.value = visual.anisotropy;
    this.uniforms.tint.value.set(visual.color);
    this.uniforms.scatteringEnabled.value = 1;
    this.setOptions(this.options);
  }

  /** Applies temporary rendering overrides without mutating generated data. */
  setOptions({
    enabled = true,
    density = 1,
    thickness = 1,
    rayleigh = 1,
    mie = 1,
    exposure = 1,
    haze = 1,
    stellarIntensity = 1,
    samples = 8,
  } = {}) {
    if (
      typeof enabled !== 'boolean' ||
      ![
        density,
        thickness,
        rayleigh,
        mie,
        exposure,
        haze,
        stellarIntensity,
      ].every((value) => Number.isFinite(value) && value >= 0) ||
      thickness <= 0 ||
      !Number.isInteger(samples) ||
      samples < 1 ||
      samples > MAX_SAMPLES
    ) {
      throw new RangeError('Invalid atmospheric rendering options.');
    }
    this.options = {
      enabled,
      density,
      thickness,
      rayleigh,
      mie,
      exposure,
      haze,
      stellarIntensity,
      samples,
    };
    this.mesh.visible = enabled;
    this.uniforms.scatteringEnabled.value = enabled ? 1 : 0;
    this.uniforms.densityMultiplier.value = density;
    this.uniforms.rayleighMultiplier.value = rayleigh;
    this.uniforms.mieMultiplier.value = mie;
    this.uniforms.exposure.value = exposure;
    this.uniforms.hazeMultiplier.value = haze;
    this.uniforms.stellarIntensity.value = stellarIntensity;
    this.uniforms.samples.value = samples;
    const outerRadius =
      1 +
      (this.profile.physical.thicknessMetres * thickness) / this.radiusMetres;
    this.uniforms.outerRadius.value = outerRadius;
    this.mesh.scale.setScalar(this.radiusMetres * outerRadius);
  }

  /**
   * Updates from the camera and world-space direction towards the light.
   * The mesh can be translated or rotated with its parent reference frame.
   */
  update(camera, stellarDirection) {
    if (
      !camera?.isCamera ||
      !stellarDirection?.isVector3 ||
      !Number.isFinite(stellarDirection.x) ||
      !Number.isFinite(stellarDirection.y) ||
      !Number.isFinite(stellarDirection.z) ||
      stellarDirection.lengthSq() === 0
    ) {
      throw new TypeError(
        'A camera and nonzero stellar direction are required.',
      );
    }
    this.mesh.updateWorldMatrix(true, false);
    camera.updateWorldMatrix(true, false);
    this.mesh.getWorldPosition(this.center);
    this.mesh.getWorldQuaternion(this.rotation);
    this.inverseRotation.copy(this.rotation).invert();
    camera.getWorldPosition(this.observer);
    this.observer
      .sub(this.center)
      .applyQuaternion(this.inverseRotation)
      .divideScalar(this.radiusMetres);
    this.sun
      .copy(stellarDirection)
      .normalize()
      .applyQuaternion(this.inverseRotation);
    this.uniforms.observer.value.copy(this.observer);
    this.uniforms.sunDirection.value.copy(this.sun);
    this.uniforms.cameraInside.value =
      this.observer.length() < this.uniforms.outerRadius.value;
    this.selectPass();
  }

  /** Chooses front faces (disk overlay) or back faces (sky only). */
  selectPass() {
    this.uniforms.overlayPass.value =
      !this.uniforms.cameraInside.value && !this.surface?.visible;
  }

  /** Removes the shell and releases its GPU resources. */
  dispose() {
    this.uniforms.scatteringEnabled.value = 0;
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * Adds depth-aware atmospheric perspective to camera-relative opaque terrain.
 * It integrates and blends exactly like the shell, limited to the air between
 * the camera and the fragment. Near fragments receive negligible optical depth.
 * The `haze` renderer option scales the effect from 0 to 1.
 */
export function configureAtmosphericTerrainMaterial(material, uniforms) {
  if (!material?.isMaterial || !uniforms?.observer?.value?.isVector3) {
    throw new TypeError('A material and atmosphere uniforms are required.');
  }
  const previousCompile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previousCompile?.call(material, shader, renderer);
    for (const name of [
      'observer',
      'sunDirection',
      'rayleigh',
      'absorption',
      'tint',
      'outerRadius',
      'planetRadiusMetres',
      'scaleHeight',
      'density',
      'densityMultiplier',
      'rayleighMultiplier',
      'mieMultiplier',
      'mie',
      'aerosol',
      'anisotropy',
      'exposure',
      'hazeMultiplier',
      'stellarIntensity',
      'samples',
      'scatteringEnabled',
    ]) {
      shader.uniforms[`atmosphere_${name}`] = uniforms[name];
    }
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec3 atmospherePosition;',
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\natmospherePosition = positionHigh + positionLow;',
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 atmospherePosition;
      uniform float atmosphere_planetRadiusMetres;
      uniform float atmosphere_hazeMultiplier;
      ${scatteringChunk('atmosphere_')}

      vec3 applyAtmosphereTerrainHaze(vec3 surfaceColor) {
        if (atmosphere_scatteringEnabled < 0.5 ||
            atmosphere_hazeMultiplier <= 0.0) return surfaceColor;
        vec3 segment = atmospherePosition / atmosphere_planetRadiusMetres -
          atmosphere_observer;
        float segmentLength = length(segment);
        if (segmentLength <= 0.000001) return surfaceColor;
        vec3 ray = segment / segmentLength;
        vec2 outer = atmosphere_sphereIntersection(
          atmosphere_observer, ray, atmosphere_outerRadius);
        float start = max(0.0, outer.x);
        float end = min(segmentLength, outer.y);
        if (end <= start) return surfaceColor;
        vec4 air = atmosphere_airColor(ray, start, end, true);
        vec3 airColor = clamp(
          linearToOutputTexel(vec4(air.rgb, 1.0)).rgb, 0.0, 1.0);
        return mix(surfaceColor, airColor,
          air.a * min(1.0, atmosphere_hazeMultiplier));
      }`,
    );
    // Blended after color conversion, like the alpha-blended sky shell.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <colorspace_fragment>',
      '#include <colorspace_fragment>\ngl_FragColor.rgb = applyAtmosphereTerrainHaze(gl_FragColor.rgb);',
    );
  };
  material.customProgramCacheKey = () =>
    `${previousKey?.() ?? ''}|atmosphere-terrain-haze-v2`;
}

/**
 * GLSL single-scattering integral shared by the sky shell and terrain haze.
 * Returns straight-alpha linear color for a ray segment in planet radii.
 */
function scatteringChunk(p) {
  return `
  uniform vec3 ${p}observer;
  uniform vec3 ${p}sunDirection;
  uniform vec3 ${p}rayleigh;
  uniform vec3 ${p}absorption;
  uniform vec3 ${p}tint;
  uniform float ${p}outerRadius;
  uniform float ${p}scaleHeight;
  uniform float ${p}density;
  uniform float ${p}densityMultiplier;
  uniform float ${p}rayleighMultiplier;
  uniform float ${p}mieMultiplier;
  uniform float ${p}mie;
  uniform float ${p}aerosol;
  uniform float ${p}anisotropy;
  uniform int ${p}samples;
  uniform float ${p}exposure;
  uniform float ${p}stellarIntensity;
  uniform float ${p}scatteringEnabled;

  vec2 ${p}sphereIntersection(vec3 origin, vec3 ray, float radius) {
    float b = dot(origin, ray);
    float c = dot(origin, origin) - radius * radius;
    float discriminant = b * b - c;
    if (discriminant < 0.0) return vec2(1.0, -1.0);
    float root = sqrt(discriminant);
    return vec2(-b - root, -b + root);
  }

  vec4 ${p}airColor(vec3 ray, float start, float end, bool hitsSurface) {
    float stepLength = (end - start) / float(${p}samples);
    float opticalDepth = 0.0;
    vec3 scattered = vec3(0.0);
    vec3 betaR = ${p}rayleigh * vec3(0.046, 0.108, 0.265) * ${p}rayleighMultiplier;
    float betaM = 0.08 * (0.25 + 3.0 * ${p}mie) * ${p}aerosol * ${p}mieMultiplier;
    vec3 extinction = betaR + vec3(betaM) + ${p}absorption * 0.03;
    float mu = dot(ray, ${p}sunDirection);
    float phaseR = 0.0596831 * (1.0 + mu * mu);
    float g = ${p}anisotropy;
    float phaseM = (1.0 - g * g) /
      (12.56637 * pow(max(0.001, 1.0 + g * g - 2.0 * g * mu), 1.5));

    for (int i = 0; i < ${MAX_SAMPLES}; i++) {
      if (i >= ${p}samples) break;
      float distance = start + (float(i) + 0.5) * stepLength;
      vec3 point = ${p}observer + ray * distance;
      float height = max(0.0, length(point) - 1.0);
      float localDensity = exp(-height / ${p}scaleHeight) * ${p}density * ${p}densityMultiplier;
      float amount = localDensity * stepLength / ${p}scaleHeight;
      vec3 up = normalize(point);
      float pointRadius = length(point);
      float horizonElevation = -acos(clamp(1.0 / pointRadius, 0.0, 1.0));
      float visibleSun = smoothstep(
        horizonElevation - 0.003,
        horizonElevation + 0.003,
        dot(up, ${p}sunDirection)
      );
      float sunDepth = localDensity / max(
        0.02,
        dot(up, ${p}sunDirection) - horizonElevation
      );
      vec3 attenuation = exp(-extinction * (opticalDepth + sunDepth));
      scattered += attenuation * (betaR * phaseR + vec3(betaM * phaseM)) *
        amount * visibleSun * ${p}stellarIntensity;
      opticalDepth += amount;
    }
    vec3 transmission = exp(-extinction * opticalDepth);
    float alpha = clamp(1.0 - dot(transmission, vec3(0.333333)), 0.0, 0.98);
    vec3 light = scattered * ${p}tint * ${p}exposure * 24.0;
    vec3 observerUp = normalize(${p}observer);
    float solarElevation = asin(clamp(dot(observerUp, ${p}sunDirection), -1.0, 1.0));
    float viewElevation = asin(clamp(dot(observerUp, ray), -1.0, 1.0));
    vec3 sunTangent = ${p}sunDirection - observerUp * dot(observerUp, ${p}sunDirection);
    vec3 viewTangent = ray - observerUp * dot(observerUp, ray);
    float azimuthAlignment = 0.0;
    if (dot(sunTangent, sunTangent) > 0.000001 &&
        dot(viewTangent, viewTangent) > 0.000001) {
      azimuthAlignment = max(
        0.0,
        dot(normalize(sunTangent), normalize(viewTangent))
      );
    }
    float horizonView = 1.0 - smoothstep(0.02, 0.3, abs(viewElevation));
    float twilight = exp(-abs(solarElevation) * 5.0);
    float solarPath = min(
      20.0,
      ${p}density * ${p}densityMultiplier /
        max(0.035, abs(sin(solarElevation)))
    );
    vec3 directSunTransmission = exp(-extinction * solarPath);
    float brightestSunTransmission = max(
      max(directSunTransmission.r, directSunTransmission.g),
      max(directSunTransmission.b, 0.0001)
    );
    vec3 horizonSunTransmission =
      directSunTransmission * directSunTransmission /
      brightestSunTransmission;
    // The glow ignores path length, so short rays to the ground must fade it.
    float glowWeight = hitsSurface ? alpha * alpha : 1.0;
    light += horizonSunTransmission * ${p}tint * ${p}exposure *
      ${p}stellarIntensity * 24.0 * horizonView * twilight * glowWeight *
      (0.35 + 0.65 * pow(azimuthAlignment, 4.0));
    return vec4(light / max(alpha, 0.0001), alpha);
  }
`;
}

const vertexShader = `
  varying vec3 shellPosition;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    shellPosition = position;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

const fragmentShader = `
  uniform bool overlayPass;
  varying vec3 shellPosition;
  #include <logdepthbuf_pars_fragment>
  ${scatteringChunk('')}

  void main() {
    if (scatteringEnabled < 0.5) discard;
    if (overlayPass != gl_FrontFacing) discard;
    #include <logdepthbuf_fragment>
    vec3 ray = normalize(shellPosition * outerRadius - observer);
    vec2 outer = sphereIntersection(observer, ray, outerRadius);
    float start = max(0.0, outer.x);
    float end = outer.y;
    // Only the overlay lacks terrain geometry to end rays at the ground.
    vec2 solid = sphereIntersection(observer, ray, 1.0);
    if (overlayPass && solid.x > start) end = min(end, solid.x);
    if (end <= start) discard;
    gl_FragColor = airColor(ray, start, end, false);
    #include <colorspace_fragment>
  }
`;
