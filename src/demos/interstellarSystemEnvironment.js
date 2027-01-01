import * as THREE from 'three';
import {
  DISTANCE_UNITS,
  SegmentedPosition,
} from '../engine/coordinates/astronomicalCoordinates.js';
import { calculateSolarSystemPositions } from '../game/universe/solarSystemPositions.js';
import {
  createGasGiantAppearance,
  createIceGiantAppearance,
  createGasGiantTextureData,
} from '../game/planets/gasGiantAppearance.js';
import { PixelPlanetMaterial } from '../engine/rendering/pixelPlanetMaterial.js';
import { createPlanetaryTextureWorker } from '../game/planets/planetaryTextureWorkerFactory.js';
import { WorkerPool } from '../engine/streaming/workerPool.js';
import { planetaryRotation } from '../game/planets/planetaryReferenceFrame.js';
import { createStellarVisuals } from '../engine/rendering/stellarVisuals.js';
import { celestialRadiusMetres, METRES_PER_AU } from './celestialScale.js';
import {
  AsteroidFieldMaterial,
  createAsteroidFieldPatch,
  updateAsteroidFieldView,
} from '../game/universe/asteroidFieldAppearance.js';

const MESH_MINIMUM_DIAMETER_PIXELS = 1.5;
const GAS_GIANT_DOT_DIAMETER_PIXELS = 1;
const GAS_GIANT_MESH_DIAMETER_PIXELS = 3;

/** Builds temporary low-poly solar-system views owned by an environment scope. */
export class InterstellarSystemEnvironment {
  constructor({
    scene,
    solarSystem,
    coordinates,
    floatingOrigin = null,
    terrainVersion,
    textureWorkerFactory = createPlanetaryTextureWorker,
  }) {
    this.scene = scene;
    this.solarSystem = solarSystem;
    this.coordinates = coordinates;
    this.terrainVersion = terrainVersion;
    this.group = new THREE.Group();
    this.group.name = `System ${solarSystem.systemId}`;
    if (floatingOrigin)
      this.group.position.copy(floatingOrigin.origin).negate();
    this.meshes = new Map();
    this.fieldPatches = new Map();
    this.bodies = new Map();
    this.points = new Map();
    this.stellarVisuals = new Map();
    this.bodyRadiiMetres = new Map();
    this.fieldRenderBodyPosition = null;
    this.solidBodies = new Map();
    this.simulationTime = 0;
    this.textureWorkers = null;
    this.disposed = false;
    this.build();
    scene.add(this.group);
    this.releaseOrigin = floatingOrigin?.registerObject(this.group);
    this.update(0);
    /** Settles once every background surface map is applied or abandoned. */
    this.surfaceTexturesReady = this.loadSurfaceTextures(textureWorkerFactory);
  }

  build() {
    for (const star of this.solarSystem.stars) {
      const radius = celestialRadiusMetres(star);
      const visual = createStellarVisuals({
        seed: star.seed ?? star.id,
        color: star.color ?? '#fff0bd',
        radius,
      });
      this.addBody(star, null, null, visual.mesh);
      this.group.add(visual.billboard);
      this.stellarVisuals.set(star.id, visual);
    }
    for (const planet of this.solarSystem.planets) {
      const radius = celestialRadiusMetres(planet);
      if (['gasGiant', 'iceGiant'].includes(planet.classification)) {
        this.addBody(
          planet,
          new THREE.SphereGeometry(radius, 64, 32),
          new PixelPlanetMaterial(
            createGasGiantTextureData(
              planet.classification === 'iceGiant'
                ? createIceGiantAppearance(planet)
                : createGasGiantAppearance(planet),
            ),
          ),
        );
        continue;
      }
      this.addSolidBody(
        planet,
        radius,
        2,
        planet.baseColorPalette?.[0] ?? '#81715e',
      );
    }
    for (const moon of this.solarSystem.moons) {
      this.addSolidBody(
        moon,
        celestialRadiusMetres(moon),
        1,
        moon.composition === 'icy' ? 0x92cad4 : 0x9b8c76,
      );
    }
    for (const ring of this.solarSystem.rings) {
      const parent = this.solarSystem.planets.find(
        (planet) => planet.id === ring.parentPlanetId,
      );
      if (!parent) continue;
      const radius = celestialRadiusMetres(parent);
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(
          radius * ring.innerRadiusPlanetRadii,
          radius * ring.outerRadiusPlanetRadii,
          32,
        ),
        new AsteroidFieldMaterial({
          seed: ring.seed ?? ring.id,
          kind: 'ring',
          composition: ring.composition,
          innerRadius: radius * ring.innerRadiusPlanetRadii,
          outerRadius: radius * ring.outerRadiusPlanetRadii,
        }),
      );
      mesh.rotation.x = Math.PI / 2 + ring.inclinationRad;
      mesh.frustumCulled = false;
      const followParent = () => {
        const position = this.fieldRenderBodyPosition?.(ring.parentPlanetId);
        if (position) {
          mesh.position.copy(position).sub(this.group.position);
          mesh.updateWorldMatrix(true, false);
        }
      };
      mesh.onBeforeRender = (renderer, _scene, camera) => {
        followParent();
        updateAsteroidFieldView(mesh, camera, null, renderer);
      };
      this.addBody(ring, null, null, mesh);
      this.addFieldPatch(ring.id, mesh, followParent);
    }

    for (const belt of this.solarSystem.asteroidBelts) {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(
          belt.innerRadiusAu * METRES_PER_AU,
          belt.outerRadiusAu * METRES_PER_AU,
          48,
        ),
        new AsteroidFieldMaterial({
          seed: belt.seed ?? belt.id,
          kind: 'belt',
          composition: belt.composition,
          innerRadius: belt.innerRadiusAu * METRES_PER_AU,
          outerRadius: belt.outerRadiusAu * METRES_PER_AU,
        }),
      );
      mesh.rotation.x = Math.PI / 2 + belt.inclinationRad;
      mesh.onBeforeRender = (renderer, _scene, camera) =>
        updateAsteroidFieldView(mesh, camera, null, renderer);
      this.addBody(belt, null, null, mesh);
      this.addFieldPatch(belt.id, mesh);
    }
  }

  /** Camera-local near sheet; see AsteroidFieldMaterial for the precision reason. */
  addFieldPatch(id, mesh, prepare = null) {
    const patch = createAsteroidFieldPatch(mesh);
    patch.userData.bodyId = id;
    patch.onBeforeRender = (renderer, _scene, camera) => {
      prepare?.();
      updateAsteroidFieldView(mesh, camera, patch, renderer);
    };
    this.group.add(patch);
    this.fieldPatches.set(id, patch);
  }

  /** Starts as a plain ball; seeded bodies receive a surface map later. */
  addSolidBody(body, radius, detail, color) {
    this.addBody(
      body,
      new THREE.IcosahedronGeometry(radius, detail),
      new THREE.MeshBasicMaterial({ color, toneMapped: false }),
    );
    if (body.seed !== undefined) this.solidBodies.set(body.id, body);
  }

  /** One worker per system, so disposal cancels all of its pending maps. */
  async loadSurfaceTextures(workerFactory) {
    if (!workerFactory || !this.solidBodies.size) return;
    this.textureWorkers = new WorkerPool({ workerCount: 1, workerFactory });
    await Promise.all(
      [...this.solidBodies.values()].map(async (body) => {
        try {
          const texture = await this.textureWorkers.submit('planet.texture', {
            body,
            version: this.terrainVersion,
          }).promise;
          this.applySurfaceTexture(body.id, texture);
        } catch (error) {
          if (!this.disposed) {
            console.warn(`Surface map unavailable for ${body.id}:`, error);
          }
        }
      }),
    );
    this.textureWorkers.dispose();
  }

  applySurfaceTexture(id, texture) {
    if (this.disposed) return;
    const mesh = this.meshes.get(id);
    const material = new PixelPlanetMaterial({
      ...texture,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    mesh.material.dispose();
    mesh.material = material;
    this.points.get(id)?.material.color.copy(material.averageColor);
    this.update(this.simulationTime);
  }

  addBody(body, geometry, material, object = null) {
    const mesh = object ?? new THREE.Mesh(geometry, material);
    if (geometry) mesh.geometry = geometry;
    if (material) mesh.material = material;
    mesh.userData.bodyId = body.id;
    this.group.add(mesh);
    this.meshes.set(body.id, mesh);
    const celestial =
      body.orbit || this.solarSystem.stars.some((star) => star.id === body.id);
    if (celestial) {
      this.bodies.set(body.id, body);
      const radiusMetres = celestialRadiusMetres(body);
      const point = new THREE.Points(
        new THREE.BufferGeometry(),
        new THREE.PointsMaterial({
          color:
            mesh.material?.averageColor ?? mesh.material?.color ?? 0xffffff,
          size: 2,
          sizeAttenuation: false,
          depthWrite: true,
          transparent:
            ['gasGiant', 'iceGiant'].includes(body.classification) ||
            this.solarSystem.stars.includes(body),
        }),
      );
      point.geometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([0, 0, 0], 3),
      );
      point.frustumCulled = false;
      this.group.add(point);
      this.points.set(body.id, point);
      this.bodyRadiiMetres.set(body.id, radiusMetres);
    }
  }

  update(simulationTimeSeconds) {
    if (this.disposed) return;
    this.simulationTime = simulationTimeSeconds;
    const positions = calculateSolarSystemPositions(
      this.solarSystem,
      simulationTimeSeconds,
    );
    for (const [id, mesh] of this.meshes) {
      const body = this.bodies.get(id);
      if (!body) {
        const ring = this.solarSystem.rings.find((item) => item.id === id);
        if (ring) {
          const parentPosition = positions.get(ring.parentPlanetId);
          if (parentPosition) mesh.position.fromArray(scaleAu(parentPosition));
        }
        continue;
      }
      const position = positions.get(body.id);
      if (position) {
        mesh.position.fromArray(scaleAu(position));
        if (this.solidBodies.has(id)) {
          mesh.quaternion.copy(
            planetaryRotation(body, simulationTimeSeconds).rotation,
          );
        }
        const point = this.points.get(id);
        if (point) point.position.copy(mesh.position);
        const stellar = this.stellarVisuals.get(id);
        if (stellar) {
          stellar.billboard.position.copy(mesh.position);
          stellar.time.value = (simulationTimeSeconds * 0.015) % (Math.PI * 2);
        }
        if (mesh.material instanceof PixelPlanetMaterial) {
          const starPosition = positions.get(this.solarSystem.stars[0]?.id);
          if (starPosition) {
            mesh.material.sunDirection
              .fromArray(starPosition)
              .sub(new THREE.Vector3(...position))
              .normalize();
            if (this.solidBodies.has(id)) {
              mesh.material.sunDirection.applyQuaternion(
                mesh.quaternion.clone().invert(),
              );
            }
          }
        }
      }
    }
  }

  updateProjectedSizes(camera, viewportHeight) {
    if (this.disposed || !camera || viewportHeight <= 0) return;
    camera.updateMatrixWorld(true);
    this.group.updateMatrixWorld(true);
    const cameraPosition = camera.getWorldPosition(new THREE.Vector3());
    const cameraDirection = camera.getWorldDirection(new THREE.Vector3());
    const focalPixels =
      viewportHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    for (const [id, mesh] of this.meshes) {
      const point = this.points.get(id);
      if (!point) continue;
      const bodyPosition = mesh.getWorldPosition(new THREE.Vector3());
      const offset = bodyPosition.sub(cameraPosition);
      const depth = offset.dot(cameraDirection);
      const radius = this.bodyRadiiMetres.get(id);
      const diameterPixels = depth > 0 ? (2 * radius * focalPixels) / depth : 0;
      const stellar = this.stellarVisuals.get(id);
      if (stellar) {
        const meshOpacity = THREE.MathUtils.smoothstep(diameterPixels, 1, 4);
        mesh.material.opacity = meshOpacity;
        mesh.material.depthWrite = meshOpacity === 1;
        point.material.opacity = 1 - meshOpacity;
        point.material.depthWrite = meshOpacity === 0;
        mesh.visible = depth > 0 && meshOpacity > 0;
        point.visible = depth > 0 && meshOpacity < 1;
        stellar.billboard.visible = depth > 0;
        if (depth > 0) {
          const halfSize = Math.max(radius * 1.5, (depth / focalPixels) * 20);
          stellar.billboard.scale.setScalar(halfSize);
          stellar.billboard.quaternion.copy(
            camera.getWorldQuaternion(new THREE.Quaternion()),
          );
          stellar.haloRadius.value = radius / halfSize;
          stellar.distant.value =
            1 - THREE.MathUtils.smoothstep(diameterPixels, 8, 40);
        }
        continue;
      }
      if (
        ['gasGiant', 'iceGiant'].includes(this.bodies.get(id).classification)
      ) {
        const meshOpacity = THREE.MathUtils.smoothstep(
          diameterPixels,
          GAS_GIANT_DOT_DIAMETER_PIXELS,
          GAS_GIANT_MESH_DIAMETER_PIXELS,
        );
        mesh.material.opacity = meshOpacity;
        mesh.material.depthWrite = meshOpacity === 1;
        point.material.opacity = 1 - meshOpacity;
        point.material.depthWrite = meshOpacity === 0;
        mesh.visible = meshOpacity > 0;
        point.visible = depth > 0 && meshOpacity < 1;
        continue;
      }
      mesh.visible = diameterPixels >= MESH_MINIMUM_DIAMETER_PIXELS;
      point.visible = depth > 0 && !mesh.visible;
    }
  }

  destination(id, simulationTimeSeconds) {
    const body = this.bodies.get(id);
    if (!body) return null;
    const positionAu = calculateSolarSystemPositions(
      this.solarSystem,
      simulationTimeSeconds,
    ).get(id);
    if (!positionAu) return null;
    return this.createDestination(body, positionAu);
  }

  /** Returns swept positions for every star, planet and moon in this system. */
  safetyBodies(startTimeSeconds, endTimeSeconds) {
    const startPositions = calculateSolarSystemPositions(
      this.solarSystem,
      startTimeSeconds,
    );
    const endPositions = calculateSolarSystemPositions(
      this.solarSystem,
      endTimeSeconds,
    );
    return [...this.bodies.values()].map((body) => {
      const start = startPositions.get(body.id);
      const end = endPositions.get(body.id);
      if (!start || !end) {
        throw new RangeError(
          `Missing safety position for celestial body: ${body.id}`,
        );
      }
      return {
        ...this.createDestination(body, start),
        nextPosition: SegmentedPosition.from(
          end,
          DISTANCE_UNITS.ASTRONOMICAL_UNITS,
          { segmentSize: this.coordinates.segmentSize },
        ),
      };
    });
  }

  createDestination(body, positionAu) {
    return {
      id: body.id,
      name: body.name ?? body.id,
      kind: this.solarSystem.stars.includes(body)
        ? 'star'
        : body.parentPlanetId
          ? 'moon'
          : 'planet',
      classification: body.classification,
      frameId: 'stellar',
      position: SegmentedPosition.from(
        positionAu,
        DISTANCE_UNITS.ASTRONOMICAL_UNITS,
        { segmentSize: this.coordinates.segmentSize },
      ),
      radiusMetres: celestialRadiusMetres(body),
      positionAu,
    };
  }

  renderPosition(id, simulationTimeSeconds) {
    const body = this.bodies.get(id);
    if (!body) return new THREE.Vector3();
    const position = calculateSolarSystemPositions(
      this.solarSystem,
      simulationTimeSeconds,
    ).get(id);
    return position
      ? new THREE.Vector3(...scaleAu(position)).add(this.group.position)
      : new THREE.Vector3();
  }

  safeArrivalPosition(
    simulationTimeSeconds,
    {
      minimumDistanceMetres = 0.5 * METRES_PER_AU,
      safetyDistanceMetres = 0.03 * METRES_PER_AU,
    } = {},
  ) {
    if (
      !Number.isFinite(minimumDistanceMetres) ||
      minimumDistanceMetres < 0 ||
      !Number.isFinite(safetyDistanceMetres) ||
      safetyDistanceMetres < 0
    ) {
      throw new RangeError('Arrival distances must be finite and nonnegative.');
    }
    const positions = calculateSolarSystemPositions(
      this.solarSystem,
      simulationTimeSeconds,
    );
    if (this.solarSystem.stars.length === 0) {
      throw new RangeError('An arrival system must contain a star.');
    }
    const orbitExtent = (body) =>
      body.orbit
        ? body.orbit.semiMajorAxisAu * (1 + body.orbit.eccentricity)
        : 0;
    const planetExtents = new Map(
      this.solarSystem.planets.map((planet) => [
        planet.id,
        orbitExtent(planet),
      ]),
    );
    let maximumExtentMetres = 0;
    let maximumStellarOrbitMetres = 0;
    for (const body of [
      ...this.solarSystem.stars,
      ...this.solarSystem.planets,
      ...this.solarSystem.moons,
    ]) {
      const position = positions.get(body.id);
      if (!position) {
        throw new RangeError(`Missing arrival position for body: ${body.id}`);
      }
      const parentExtent = body.parentPlanetId
        ? planetExtents.get(body.parentPlanetId)
        : 0;
      if (parentExtent === undefined) {
        throw new RangeError(`Unknown parent planet: ${body.parentPlanetId}`);
      }
      const extentAu = Math.max(
        new THREE.Vector3(...position).length(),
        parentExtent + orbitExtent(body),
      );
      maximumExtentMetres = Math.max(
        maximumExtentMetres,
        extentAu * METRES_PER_AU + celestialRadiusMetres(body),
      );
      if (this.solarSystem.stars.includes(body)) {
        maximumStellarOrbitMetres = Math.max(
          maximumStellarOrbitMetres,
          extentAu * METRES_PER_AU,
        );
      }
    }
    const margin = Math.max(1, maximumExtentMetres * Number.EPSILON * 8);
    const radius = Math.max(
      maximumStellarOrbitMetres + minimumDistanceMetres,
      maximumExtentMetres + safetyDistanceMetres + margin,
    );
    return new THREE.Vector3(0, radius, 0);
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.textureWorkers?.dispose();
    this.releaseOrigin?.();
    this.scene.remove(this.group);
    const geometries = new Set();
    const materials = new Set();
    this.group.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
      for (const material of Array.isArray(object.material)
        ? (object.material ?? [])
        : [object.material]) {
        if (material) materials.add(material);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    this.meshes.clear();
    this.fieldPatches.clear();
    this.bodies.clear();
    this.points.clear();
    this.stellarVisuals.clear();
    this.bodyRadiiMetres.clear();
    this.solidBodies.clear();
    this.fieldRenderBodyPosition = null;
  }
}

function scaleAu(position) {
  return position.map((component) => component * METRES_PER_AU);
}
