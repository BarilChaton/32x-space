import * as THREE from 'three';
import {
  DISTANCE_UNITS,
  SegmentedPosition,
} from '../engine/coordinates/astronomicalCoordinates.js';
import { calculateSolarSystemPositions } from '../game/universe/solarSystemPositions.js';
import { celestialRadiusMetres, METRES_PER_AU } from './celestialScale.js';

const MESH_MINIMUM_DIAMETER_PIXELS = 1.5;

/** Builds temporary low-poly solar-system views owned by an environment scope. */
export class InterstellarSystemEnvironment {
  constructor({ scene, solarSystem, coordinates, floatingOrigin = null }) {
    this.scene = scene;
    this.solarSystem = solarSystem;
    this.coordinates = coordinates;
    this.group = new THREE.Group();
    this.group.name = `System ${solarSystem.systemId}`;
    if (floatingOrigin)
      this.group.position.copy(floatingOrigin.origin).negate();
    this.meshes = new Map();
    this.bodies = new Map();
    this.points = new Map();
    this.bodyRadiiMetres = new Map();
    this.disposed = false;
    this.build();
    scene.add(this.group);
    this.releaseOrigin = floatingOrigin?.registerObject(this.group);
    this.update(0);
  }

  build() {
    for (const star of this.solarSystem.stars) {
      const radius = celestialRadiusMetres(star);
      this.addBody(
        star,
        new THREE.IcosahedronGeometry(radius, 1),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(star.color ?? '#fff0bd'),
        }),
      );
    }
    for (const planet of this.solarSystem.planets) {
      const radius = celestialRadiusMetres(planet);
      const color =
        planet.baseColorPalette?.[0] ??
        (planet.classification === 'iceGiant' ? '#85aeb7' : '#81715e');
      this.addBody(
        planet,
        new THREE.IcosahedronGeometry(radius, 2),
        new THREE.MeshBasicMaterial({ color }),
      );
    }
    for (const moon of this.solarSystem.moons) {
      this.addBody(
        moon,
        new THREE.IcosahedronGeometry(celestialRadiusMetres(moon), 1),
        new THREE.MeshBasicMaterial({
          color: moon.composition === 'icy' ? 0x92cad4 : 0x9b8c76,
        }),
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
        new THREE.MeshBasicMaterial({
          color: 0xb9a98b,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.55,
        }),
      );
      mesh.rotation.x = Math.PI / 2 + ring.inclinationRad;
      this.addBody(ring, null, null, mesh);
    }
    for (const belt of this.solarSystem.asteroidBelts) {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(
          belt.innerRadiusAu * METRES_PER_AU,
          belt.outerRadiusAu * METRES_PER_AU,
          48,
        ),
        new THREE.MeshBasicMaterial({
          color: 0x807566,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.15,
        }),
      );
      mesh.rotation.x = Math.PI / 2 + belt.inclinationRad;
      this.addBody(belt, null, null, mesh);
    }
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
          color: material?.color ?? 0xffffff,
          size: radiusMetres * 2,
          sizeAttenuation: true,
          depthWrite: true,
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
    const positions = calculateSolarSystemPositions(
      this.solarSystem,
      simulationTimeSeconds,
    );
    for (const [id, mesh] of this.meshes) {
      const body = this.bodies.get(id);
      if (!body) {
        const ring = this.solarSystem.rings.find((item) => item.id === id);
        const belt = this.solarSystem.asteroidBelts.find(
          (item) => item.id === id,
        );
        if (ring) {
          const parentPosition = positions.get(ring.parentPlanetId);
          if (parentPosition) mesh.position.fromArray(scaleAu(parentPosition));
        } else if (belt) {
          mesh.position.set(
            ((belt.innerRadiusAu + belt.outerRadiusAu) / 2) * METRES_PER_AU,
            0,
            0,
          );
        }
        continue;
      }
      const position = positions.get(body.id);
      if (position) {
        mesh.position.fromArray(scaleAu(position));
        const point = this.points.get(id);
        if (point) point.position.copy(mesh.position);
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
      mesh.visible = diameterPixels >= MESH_MINIMUM_DIAMETER_PIXELS;
      point.visible = depth > 0 && !mesh.visible;
      if (point.visible) {
        point.material.size = Math.max(2 * radius, depth / focalPixels);
      }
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

  safeArrivalPosition(simulationTimeSeconds) {
    const positions = calculateSolarSystemPositions(
      this.solarSystem,
      simulationTimeSeconds,
    );
    let radius = 0.5;
    for (const star of this.solarSystem.stars) {
      const position = positions.get(star.id) ?? [0, 0, 0];
      const bodyRadiusAu = celestialRadiusMetres(star) / METRES_PER_AU;
      radius = Math.max(
        radius,
        new THREE.Vector3(...position).length() + bodyRadiusAu,
      );
    }
    for (const moon of this.solarSystem.moons) {
      const position = positions.get(moon.id) ?? [0, 0, 0];
      const bodyRadiusAu = celestialRadiusMetres(moon) / METRES_PER_AU;
      radius = Math.max(
        radius,
        new THREE.Vector3(...position).length() + bodyRadiusAu,
      );
    }
    for (const planet of this.solarSystem.planets) {
      const position = positions.get(planet.id) ?? [0, 0, 0];
      const bodyRadiusAu = celestialRadiusMetres(planet) / METRES_PER_AU;
      radius = Math.max(
        radius,
        new THREE.Vector3(...position).length() + bodyRadiusAu,
      );
    }
    const directions = deterministicDirections(32);
    for (let shell = 0; shell < 12; shell += 1) {
      const candidateRadius = radius + shell * 0.25;
      for (const direction of directions) {
        const candidate = direction.clone().multiplyScalar(candidateRadius);
        const clear = [
          ...this.solarSystem.stars.map((body) => ({
            body,
            radius: celestialRadiusMetres(body) / METRES_PER_AU,
          })),
          ...this.solarSystem.planets.map((body) => ({
            body,
            radius: celestialRadiusMetres(body) / METRES_PER_AU,
          })),
          ...this.solarSystem.moons.map((body) => ({
            body,
            radius: celestialRadiusMetres(body) / METRES_PER_AU,
          })),
        ].every(({ body, radius: bodyRadius }) => {
          const bodyPosition = positions.get(body.id) ?? [0, 0, 0];
          return (
            candidate.distanceTo(new THREE.Vector3(...bodyPosition)) >
            bodyRadius + 0.02
          );
        });
        if (clear) return candidate.multiplyScalar(METRES_PER_AU);
      }
    }
    return new THREE.Vector3(0, 0, (radius + 3) * METRES_PER_AU);
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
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
    this.bodies.clear();
    this.points.clear();
    this.bodyRadiiMetres.clear();
  }
}

function scaleAu(position) {
  return position.map((component) => component * METRES_PER_AU);
}

function deterministicDirections(count) {
  const directions = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let index = 0; index < count; index += 1) {
    const y = 1 - (index / (count - 1)) * 2;
    const radial = Math.sqrt(1 - y * y);
    const angle = goldenAngle * index;
    directions.push(
      new THREE.Vector3(Math.cos(angle) * radial, y, Math.sin(angle) * radial),
    );
  }
  return directions;
}
