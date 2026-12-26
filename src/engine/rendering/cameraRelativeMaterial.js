import * as THREE from 'three';

/**
 * Adds split body-relative positions to a geometry without changing its local bounds.
 * Shared world vertices retain the same float pair despite different chunk origins.
 */
export function updateCameraRelativeGeometry(geometry, positions, localOrigin) {
  for (const name of ['positionHigh', 'positionLow']) {
    if (!geometry.hasAttribute(name)) {
      geometry.setAttribute(
        name,
        new THREE.BufferAttribute(new Float32Array(positions.length), 3),
      );
    }
  }
  const high = geometry.getAttribute('positionHigh');
  const low = geometry.getAttribute('positionLow');
  for (let index = 0; index < positions.length; index += 1) {
    const position = positions[index] + localOrigin[index % 3];
    high.array[index] = position;
    low.array[index] = position - high.array[index];
  }
  high.needsUpdate = true;
  low.needsUpdate = true;
}

/**
 * Enables high/low camera-relative projection on an ordinary Three.js material.
 * Geometry and camera positions must use the same body-relative frame.
 */
export function configureCameraRelativeMaterial(
  material,
  camera,
  { getCameraPosition = () => camera.position } = {},
) {
  const cameraHigh = { value: new THREE.Vector3() };
  const cameraLow = { value: new THREE.Vector3() };
  material.onBeforeRender = () => {
    const position = getCameraPosition();
    cameraHigh.value.set(
      Math.fround(position.x),
      Math.fround(position.y),
      Math.fround(position.z),
    );
    cameraLow.value.copy(position).sub(cameraHigh.value);
  };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.terrainCameraHigh = cameraHigh;
    shader.uniforms.terrainCameraLow = cameraLow;
    shader.vertexShader =
      `
      attribute vec3 positionHigh;
      attribute vec3 positionLow;
      uniform vec3 terrainCameraHigh;
      uniform vec3 terrainCameraLow;
    ` +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `vec3 relativePosition = (positionHigh - terrainCameraHigh) +
                              (positionLow - terrainCameraLow);
       vec4 mvPosition = vec4(mat3(viewMatrix) * mat3(modelMatrix) * relativePosition, 1.0);
       gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  material.customProgramCacheKey = () => 'camera-relative-high-low-v2';
}
