import * as THREE from 'three';
import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { starterStationId } from './stationGenerator.js';
import { StationPortReservations } from './stationLayout.js';

const METRES_PER_SOLAR_RADIUS = 695_700_000;

/** Renders generated stations for one active star system at a time. */
export class StationVisuals {
  constructor(scene, universe) {
    this.scene = scene;
    this.universe = universe;
    this.activeSystemId = null;
    this.visuals = [];
  }

  setActiveSystem(systemId, solarSystem) {
    if (this.activeSystemId === systemId && this.solarSystem === solarSystem) {
      return;
    }

    this.clear();
    if (!solarSystem) return;

    const system = this.universe.query.findByIdentifier(systemId);
    if (!system) throw new RangeError(`Unknown star system: ${systemId}`);
    const bodies = new Map(
      [...solarSystem.planets, ...solarSystem.moons, ...solarSystem.stars].map(
        (body) => [body.id, body],
      ),
    );

    for (const station of this.universe.stations ?? []) {
      if (station.systemId !== systemId) continue;
      if (station.id === starterStationId(station.systemId, station.bodyId)) {
        continue;
      }

      const body = bodies.get(station.bodyId);
      if (!body) {
        throw new RangeError(
          `Station ${station.id} references an unknown body: ${station.bodyId}`,
        );
      }
      this.visuals.push(createStationVisual(station, system, body));
      this.scene.add(this.visuals.at(-1).group);
    }

    this.activeSystemId = systemId;
    this.solarSystem = solarSystem;
  }

  update(alpha, getBodyPosition, docking = null, getShipTransform = null) {
    for (const visual of this.visuals) {
      const bodyPosition = getBodyPosition(visual.body.id, alpha);
      if (!bodyPosition) {
        visual.group.visible = false;
        continue;
      }
      visual.group.position.copy(bodyPosition).add(visual.offset);
      if (docking?.mode === 'docked' && docking.reservedStation === visual) {
        const ship = getShipTransform?.(alpha);
        if (ship) {
          visual.group.position.copy(ship.position).sub(docking.relative);
        }
      }
      visual.group.visible = true;
    }
  }

  clear() {
    for (const visual of this.visuals) {
      this.scene.remove(visual.group);
      for (const geometry of visual.geometries) geometry.dispose();
      for (const material of visual.materials) material.dispose();
    }
    this.visuals = [];
    this.activeSystemId = null;
    this.solarSystem = null;
  }

  dispose() {
    this.clear();
  }
}

/** Returns the deterministic body-relative position used by a station visual. */
export function getStationVisualOffset(station, system, body) {
  const radiusMetres = getBodyRadiusMetres(body);
  const random = new SeededRandom(
    deriveSeed(
      system.seed,
      'station-visual-position-v1',
      body.seed ?? body.id,
      station.id,
    ),
  );
  const vertical = random.float(-1, 1);
  const angle = random.float(0, Math.PI * 2);
  const horizontal = Math.sqrt(1 - vertical * vertical);
  const direction = new THREE.Vector3(
    horizontal * Math.cos(angle),
    vertical,
    horizontal * Math.sin(angle),
  );
  const isStar = Number.isFinite(body.radiusSolar);
  const altitude = isStar
    ? Math.max(radiusMetres * 2, 5_000_000)
    : Math.max(radiusMetres * 0.12, 100_000);
  return direction.multiplyScalar(radiusMetres + altitude);
}

function createStationVisual(station, system, body) {
  const random = new SeededRandom(
    deriveSeed(system.seed, 'station-visual-model-v1', station.id),
  );
  const hullColours = [0x71858c, 0x8a8275, 0x687d79, 0x777589];
  const materials = [
    new THREE.MeshBasicMaterial({
      color: hullColours[random.integer(0, hullColours.length - 1)],
    }),
    new THREE.MeshBasicMaterial({ color: 0x293d49 }),
    new THREE.MeshBasicMaterial({ color: 0x79d9cc }),
    new THREE.MeshBasicMaterial({ color: 0x426b86 }),
  ];
  const geometries = [
    new THREE.BoxGeometry(360, 180, 260),
    new THREE.BoxGeometry(900, 50, 70),
    new THREE.BoxGeometry(180, 120, 180),
    new THREE.BoxGeometry(540, 12, 220),
    new THREE.BoxGeometry(100, 2, 100),
    new THREE.BoxGeometry(10, 108, 10),
  ];
  const group = new THREE.Group();
  const solidParts = [];
  group.name = station.id;
  group.userData.stationId = station.id;

  const addMesh = (geometry, material, position) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    group.add(mesh);
    geometry.computeBoundingBox();
    solidParts.push({
      position: new THREE.Vector3(...position),
      halfExtents: geometry.boundingBox
        .getSize(new THREE.Vector3())
        .multiplyScalar(0.5),
    });
  };
  addMesh(geometries[0], materials[0], [0, 0, 0]);
  addMesh(geometries[1], materials[1], [0, 0, 0]);
  for (const side of [-1, 1]) {
    addMesh(geometries[2], materials[0], [side * 540, 0, 0]);
    addMesh(geometries[3], materials[3], [0, 0, side * 190]);
    addMesh(geometries[2], materials[2], [side * 170, 110, 0]);
  }
  addMesh(geometries[5], materials[1], [0, 144, 0]);
  addMesh(geometries[4], materials[2], [0, 199, 0]);

  const offset = getStationVisualOffset(station, system, body);
  group.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    offset.clone().normalize(),
  );
  group.visible = false;

  const primaryPortId = `${station.id}/port/primary`;
  return {
    ...station,
    group,
    body,
    offset,
    geometries,
    materials,
    solidParts,
    dockingOffset: new THREE.Vector3(0, 200, 0),
    dockingGateHeight: 75,
    primaryPortId,
    portReservations: new StationPortReservations([
      {
        id: primaryPortId,
        operational: true,
        maxSize: [56, 35, 56],
      },
    ]),
    getOffsetAt: () => offset.clone(),
  };
}

function getBodyRadiusMetres(body) {
  if (Number.isFinite(body.radiusKm)) return body.radiusKm * 1_000;
  if (Number.isFinite(body.radiusSolar)) {
    return body.radiusSolar * METRES_PER_SOLAR_RADIUS;
  }
  throw new TypeError(`Body ${body.id} has no physical radius.`);
}
