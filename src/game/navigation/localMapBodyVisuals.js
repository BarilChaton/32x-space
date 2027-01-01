import * as THREE from 'three';
import { PixelPlanetMaterial } from '../../engine/rendering/pixelPlanetMaterial.js';
import { WorkerPool } from '../../engine/streaming/workerPool.js';
import { createPlanetaryTextureWorker } from '../planets/planetaryTextureWorkerFactory.js';
import { planetaryRotation } from '../planets/planetaryReferenceFrame.js';
import { createStellarVisuals } from '../../engine/rendering/stellarVisuals.js';

/** Map-owned, cached materials; only surface generation runs in the worker. */
export class LocalMapBodyVisuals {
  constructor({
    terrainVersion,
    workerFactory = createPlanetaryTextureWorker,
    getSurfaceTexture = () => null,
  } = {}) {
    this.terrainVersion = terrainVersion;
    this.disposed = false;
    this.materials = new Map();
    this.stellarTimes = new Map();
    this.surfaceTextures = new Map();
    this.getSurfaceTexture = getSurfaceTexture;
    this.workers = workerFactory
      ? new WorkerPool({ workerCount: 1, workerFactory })
      : null;
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
    this.renderer.setSize(192, 192);
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    this.camera.position.z = 3;
    this.geometry = new THREE.SphereGeometry(1, 32, 16);
    this.placeholderMaterial = new THREE.MeshBasicMaterial();
    this.mesh = new THREE.Mesh(this.geometry, this.placeholderMaterial);
    this.scene.add(this.mesh);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(-2, 3, 4);
    this.scene.add(light);
    this.viewRotation = new THREE.Quaternion();
    this.inverseRotation = new THREE.Quaternion();
    this.sun = new THREE.Vector3();
  }

  materialFor(body, kind) {
    if (this.materials.has(body.id)) return this.materials.get(body.id);
    if (kind === 'STAR') {
      const visual = createStellarVisuals({
        seed: body.seed ?? body.id,
        color: body.color ?? '#fff0bd',
        radius: 1,
      });
      // Only the surface material is used with the map's shared sphere.
      visual.mesh.geometry.dispose();
      visual.billboard.geometry.dispose();
      visual.billboard.material.dispose();
      this.materials.set(body.id, visual.mesh.material);
      this.stellarTimes.set(body.id, visual.time);
      return visual.mesh.material;
    }
    const material = new THREE.MeshLambertMaterial({
      color:
        body.baseColorPalette?.[0] ??
        (body.composition === 'icy' ? '#92cad4' : '#9b8c76'),
      flatShading: true,
      toneMapped: false,
    });
    this.materials.set(body.id, material);
    if (body.seed !== undefined) {
      const promise =
        this.getSurfaceTexture(body) ??
        this.workers?.submit('planet.texture', {
          body,
          version: this.terrainVersion,
        }).promise;
      if (promise) {
        this.surfaceTextures.set(body.id, promise);
        promise
          .then((texture) => {
            if (this.disposed) return;
            const giant = ['gasGiant', 'iceGiant'].includes(
              body.classification,
            );
            const textured = new PixelPlanetMaterial({
              ...texture,
              colorSpace: giant
                ? THREE.SRGBColorSpace
                : THREE.LinearSRGBColorSpace,
            });
            material.dispose();
            this.materials.set(body.id, textured);
          })
          .catch((error) => {
            if (!this.disposed) {
              console.warn(
                `Local map surface unavailable for ${body.id}:`,
                error,
              );
            }
          });
      }
    }
    return material;
  }

  textureFor(body) {
    return this.surfaceTextures.get(body.id) ?? null;
  }

  /** The returned canvas is reused: composite it before rendering another body. */
  render(body, { kind, yaw, pitch, elapsed, position, sunPosition }) {
    const material = this.materialFor(body, kind);
    this.mesh.material = material;
    const rotation = planetaryRotation(body, elapsed).rotation;
    this.viewRotation.setFromEuler(new THREE.Euler(pitch, -yaw, 0, 'XYZ'));
    this.mesh.quaternion.copy(this.viewRotation).multiply(rotation);
    const stellarTime = this.stellarTimes.get(body.id);
    if (stellarTime) stellarTime.value = (elapsed * 0.015) % (Math.PI * 2);
    if (material instanceof PixelPlanetMaterial) {
      this.inverseRotation.copy(rotation).invert();
      this.sun
        .fromArray(sunPosition)
        .sub(new THREE.Vector3(...position))
        .applyQuaternion(this.inverseRotation);
      if (this.sun.lengthSq() === 0) this.sun.set(1, 0, 0);
      material.sunDirection.copy(this.sun.normalize());
    }
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.workers?.dispose();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    this.stellarTimes.clear();
    this.surfaceTextures.clear();
    this.geometry.dispose();
    this.placeholderMaterial.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
