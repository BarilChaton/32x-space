import * as THREE from 'three';

/**
 * Renders a body-relative procedural cloud shell. Time is supplied by the
 * caller in simulation seconds; the renderer never advances it itself.
 */
export class PlanetaryCloudRenderer {
  constructor({ parent, descriptor }) {
    if (!parent?.isObject3D) throw new TypeError('A parent is required.');
    const layer = descriptor?.layers?.[0];
    if (!layer || !Number.isFinite(descriptor.radiusMetres)) {
      throw new TypeError('A cloud descriptor is required.');
    }
    this.descriptor = descriptor;
    this.layer = layer;
    this.observer = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.inverseRotation = new THREE.Quaternion();
    this.cameraRotation = new THREE.Quaternion();
    this.rotationMatrix = new THREE.Matrix4();
    this.uniforms = {
      observer: { value: new THREE.Vector3() },
      sunDirection: { value: new THREE.Vector3(1, 0, 0) },
      cameraToBody: { value: new THREE.Matrix3() },
      inverseProjection: { value: new THREE.Matrix4() },
      cloudProjection: { value: new THREE.Matrix4() },
      cloudColor: { value: new THREE.Color(layer.color) },
      atmosphereColor: { value: new THREE.Color(0xffffff) },
      shellRadius: { value: 1 },
      innerRadius: { value: 1 },
      planetRadiusMetres: { value: descriptor.radiusMetres },
      coverage: { value: layer.coverage },
      density: { value: layer.density },
      opacity: { value: layer.opacity },
      formationScale: { value: layer.formationScale },
      detailScale: { value: layer.detailScale },
      seedOffset: { value: (layer.seed % 100000) / 37 },
      windAngle: { value: 0 },
      quality: { value: 2 },
      cameraInside: { value: false },
      stellarIntensity: { value: 1 },
    };
    this.geometry = new THREE.PlaneGeometry(2, 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'Procedural planetary clouds';
    this.mesh.renderOrder = 9;
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
    this.setOptions();
  }

  /** Applies transient display options without mutating generated parameters. */
  setOptions({
    enabled = true,
    coverage = this.layer.coverage,
    density = this.layer.density,
    altitudeMetres = this.layer.altitudeMetres,
    thickness = 1,
    speed = this.layer.movementRadiansPerSecond,
    direction = this.layer.direction,
    quality = 2,
    formationScale = this.layer.formationScale,
  } = {}) {
    if (
      typeof enabled !== 'boolean' ||
      ![coverage, density].every(
        (v) => Number.isFinite(v) && v >= 0 && v <= 1,
      ) ||
      !Number.isFinite(altitudeMetres) ||
      altitudeMetres <= 0 ||
      !Number.isFinite(thickness) ||
      thickness <= 0 ||
      !Number.isFinite(speed) ||
      speed < 0 ||
      ![-1, 1].includes(direction) ||
      ![1, 2, 3].includes(quality) ||
      !Number.isFinite(formationScale) ||
      formationScale <= 0
    ) {
      throw new RangeError('Invalid cloud rendering options.');
    }
    this.options = {
      enabled,
      coverage,
      density,
      altitudeMetres,
      thickness,
      speed,
      direction,
      quality,
      formationScale,
    };
    this.mesh.visible = enabled && coverage > 0 && density > 0;
    this.uniforms.coverage.value = coverage;
    this.uniforms.density.value = density;
    this.uniforms.opacity.value = this.layer.opacity;
    this.uniforms.formationScale.value = formationScale;
    this.uniforms.quality.value = quality;
    const halfThickness = (this.layer.thicknessMetres * thickness) / 2;
    this.uniforms.innerRadius.value =
      1 +
      Math.max(0, altitudeMetres - halfThickness) /
        this.descriptor.radiusMetres;
    this.uniforms.shellRadius.value =
      1 + (altitudeMetres + halfThickness) / this.descriptor.radiusMetres;
    this.mesh.scale.setScalar(this.descriptor.radiusMetres + altitudeMetres);
  }

  /** Updates body-relative observer, stellar direction, and absolute wind phase. */
  update(camera, stellarDirection, simulationTimeSeconds, atmosphere = null) {
    if (
      !camera?.isCamera ||
      !stellarDirection?.isVector3 ||
      stellarDirection.lengthSq() === 0 ||
      !Number.isFinite(simulationTimeSeconds)
    ) {
      throw new TypeError(
        'Camera, stellar direction, and simulation time are required.',
      );
    }
    this.mesh.updateWorldMatrix(true, false);
    camera.updateWorldMatrix(true, false);
    this.mesh.getWorldPosition(this.center);
    this.mesh.getWorldQuaternion(this.rotation);
    this.inverseRotation.copy(this.rotation).invert();
    camera.getWorldQuaternion(this.cameraRotation);
    this.cameraRotation.premultiply(this.inverseRotation);
    this.rotationMatrix.makeRotationFromQuaternion(this.cameraRotation);
    this.uniforms.cameraToBody.value.setFromMatrix4(this.rotationMatrix);
    this.uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse);
    this.uniforms.cloudProjection.value.copy(camera.projectionMatrix);
    camera.getWorldPosition(this.observer);
    this.uniforms.observer.value
      .copy(this.observer)
      .sub(this.center)
      .applyQuaternion(this.inverseRotation)
      .divideScalar(this.descriptor.radiusMetres);
    this.uniforms.sunDirection.value
      .copy(stellarDirection)
      .normalize()
      .applyQuaternion(this.inverseRotation);
    this.uniforms.cameraInside.value =
      this.uniforms.observer.value.length() < this.uniforms.shellRadius.value;
    this.uniforms.windAngle.value =
      (simulationTimeSeconds * this.options.speed * this.options.direction) %
      (Math.PI * 2);
    if (atmosphere?.tint)
      this.uniforms.atmosphereColor.value.copy(atmosphere.tint.value);
    this.uniforms.stellarIntensity.value =
      atmosphere?.stellarIntensity?.value ?? 1;
  }

  /** Releases the layer's owned geometry and material. */
  dispose() {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

const vertexShader = `
  varying vec2 screenPosition;
  void main() {
    screenPosition = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = `
  uniform vec3 observer;
  uniform vec3 sunDirection;
  uniform mat3 cameraToBody;
  uniform mat4 inverseProjection;
  uniform mat4 cloudProjection;
  uniform vec3 cloudColor;
  uniform vec3 atmosphereColor;
  uniform float shellRadius;
  uniform float innerRadius;
  uniform float planetRadiusMetres;
  uniform float coverage;
  uniform float density;
  uniform float opacity;
  uniform float formationScale;
  uniform float detailScale;
  uniform float seedOffset;
  uniform float windAngle;
  uniform int quality;
  uniform float stellarIntensity;
  varying vec2 screenPosition;
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  uniform float logDepthBufFC;
  #endif

  vec2 sphereIntersection(vec3 origin, vec3 ray, float radius) {
    float b = dot(origin, ray);
    float discriminant = b * b - (dot(origin, origin) - radius * radius);
    if (discriminant < 0.0) return vec2(1.0, -1.0);
    float root = sqrt(discriminant);
    return vec2(-b - root, -b + root);
  }

  float hash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x),
          mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
          mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  void main() {
    vec4 projected = inverseProjection * vec4(screenPosition, 0.0, 1.0);
    vec3 viewRay = normalize(projected.xyz);
    vec3 ray = normalize(cameraToBody * viewRay);
    vec2 outer = sphereIntersection(observer, ray, shellRadius);
    float start = max(0.0, outer.x);
    float end = outer.y;
    if (end <= start) discard;
    vec2 inner = sphereIntersection(observer, ray, innerRadius);
    if (inner.x <= inner.y) {
      if (length(observer) < innerRadius) start = max(start, inner.y);
      else if (inner.x > start) end = min(end, inner.x);
    }
    if (end <= start) discard;
    float sampleDistance = (start + end) * 0.5;
    vec3 normal = normalize(observer + ray * sampleDistance);
    float c = cos(windAngle);
    float s = sin(windAngle);
    vec3 p = vec3(c * normal.x - s * normal.z, normal.y,
                  s * normal.x + c * normal.z) * formationScale + seedOffset;
    float field = noise3(p) * 0.62 + noise3(p * 2.03 + 13.1) * 0.27;
    if (quality >= 2) field += noise3(p * detailScale + 31.7) * 0.11;
    else field += 0.055;
    if (quality >= 3) field += (noise3(p * detailScale * 2.0 + 51.2) - 0.5) * 0.07;
    vec3 localDetail = (p - seedOffset) * 100.0 + seedOffset;
    float detailVisibility = 1.0 - smoothstep(0.35, 1.0, length(fwidth(localDetail)));
    float localField = noise3(localDetail + 71.9) * 0.7
      + noise3(localDetail * 2.03 + 97.3) * 0.3;
    field = mix(field, mix(field, localField, 0.65), detailVisibility);
    float threshold = 0.63 - coverage * 0.32;
    float mask = smoothstep(threshold - 0.045, threshold + 0.045, field);
    float pathLength = (end - start) / max(0.000001, shellRadius - innerRadius);
    float alpha = mask * (1.0 - exp(-density * opacity * min(pathLength, 5.0)));
    if (alpha < 0.005) discard;
    vec4 clip = cloudProjection * vec4(viewRay * sampleDistance * planetRadiusMetres, 1.0);
    #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    gl_FragDepth = log2(1.0 + max(0.0, clip.w)) * logDepthBufFC * 0.5;
    #else
    gl_FragDepth = (clip.z / clip.w) * 0.5 + 0.5;
    #endif
    float elevation = dot(normal, sunDirection);
    float day = smoothstep(-0.15, 0.25, elevation);
    float twilight = (1.0 - smoothstep(-0.08, 0.25, abs(elevation))) * day;
    vec3 lightColor = mix(vec3(1.0, 0.53, 0.32), vec3(1.0), day);
    lightColor = mix(lightColor, atmosphereColor, twilight * 0.25);
    vec3 color = cloudColor * lightColor * (0.015 + day * min(stellarIntensity, 2.0));
    gl_FragColor = vec4(color, alpha);
    #include <colorspace_fragment>
  }
`;
