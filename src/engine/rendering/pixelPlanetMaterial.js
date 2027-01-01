import * as THREE from 'three';

/**
 * Owns a pixel-art RGBA planet map with filtered distance LOD and stepped
 * body-local sunlight. Set sunDirection from the planet toward its light.
 */
export class PixelPlanetMaterial extends THREE.MeshBasicMaterial {
  constructor({
    data,
    width,
    height,
    averageColor,
    colorSpace = THREE.SRGBColorSpace,
  }) {
    if (
      !(data instanceof Uint8Array) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      data.length !== width * height * 4 ||
      !Array.isArray(averageColor) ||
      averageColor.length !== 3 ||
      !averageColor.every(
        (channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1,
      )
    ) {
      throw new TypeError('Pixel planets require valid RGBA texture data.');
    }
    const map = new THREE.DataTexture(data, width, height);
    map.colorSpace = colorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.magFilter = THREE.NearestFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    super({ map, transparent: true, toneMapped: false });
    this.sunDirection = new THREE.Vector3(1, 0, 0);
    this.averageColor = new THREE.Color().setRGB(...averageColor, colorSpace);
    this.onBeforeCompile = (shader) => {
      shader.uniforms.planetSunDirection = { value: this.sunDirection };
      shader.vertexShader =
        'varying vec3 planetNormal;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nplanetNormal = normal;',
        );
      shader.fragmentShader =
        'varying vec3 planetNormal;\nuniform vec3 planetSunDirection;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `vec3 surfaceDirection = normalize(planetNormal);
           vec3 directionDx = dFdx(surfaceDirection);
           vec3 directionDy = dFdy(surfaceDirection);
           float radialSquared = max(dot(surfaceDirection.xz, surfaceDirection.xz), 1e-8);
           float radial = sqrt(radialSquared);
           vec2 surfaceUv = vec2(
             atan(surfaceDirection.z, -surfaceDirection.x) / 6.28318530718,
             asin(clamp(surfaceDirection.y, -1.0, 1.0)) / 3.14159265359 + 0.5);
           vec2 uvDx = vec2(
             (surfaceDirection.z * directionDx.x - surfaceDirection.x * directionDx.z) /
               (6.28318530718 * radialSquared),
             dFdx(surfaceUv.y));
           vec2 uvDy = vec2(
             (surfaceDirection.z * directionDy.x - surfaceDirection.x * directionDy.z) /
               (6.28318530718 * radialSquared),
             dFdy(surfaceUv.y));
           // Longitude is undefined at the poles; do not blur across latitude there.
           float polarFootprint = smoothstep(0.0, 0.15, radial);
           uvDx.x *= polarFootprint;
           uvDy.x *= polarFootprint;
           diffuseColor *= textureGrad(map, surfaceUv, uvDx, uvDy);
           float sunlight = smoothstep(-0.2, 1.0,
             dot(surfaceDirection, planetSunDirection));
           diffuseColor.rgb *= 0.22 + 0.78 * floor(sunlight * 7.0 + 0.5) / 7.0;`,
        );
    };
  }

  customProgramCacheKey() {
    return 'pixel-planet-v2';
  }

  dispose() {
    this.map.dispose();
    super.dispose();
  }
}
