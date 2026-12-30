import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { deriveSeed, SeededRandom } from '../../engine/procedural/index.js';
import { starterStationId } from './stationGenerator.js';
import {
  COMPACT_STATION_LAYOUT_VERSION,
  generateExteriorBays,
  StationPortReservations,
} from './stationLayout.js';
import { generateStationInterior } from './stationInterior.js';
import { generateStationInteriorDetails } from './stationInteriorDetails.js';
import { TransformComponent } from '../../engine/ecs/components.js';
import { VehicleCollisionComponent } from '../../engine/controllers/flightSystem.js';
import { HangarGuides } from './hangarGuides.js';

const METRES_PER_SOLAR_RADIUS = 695_700_000;
const BOX_FACE_ORDER = [
  'positiveX',
  'negativeX',
  'positiveY',
  'negativeY',
  'positiveZ',
  'negativeZ',
];

/** Renders generated stations for one active star system at a time. */
export class StationVisuals {
  constructor(scene, universe, demo = null) {
    this.scene = scene;
    this.universe = universe;
    this.activeSystemId = null;
    this.visuals = [];
    this.demo = demo;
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
      const visual = createStationVisual(
        station,
        system,
        body,
        this.demo?.stationLayoutVersion,
      );
      if (this.demo?.getStationPortReservations) {
        visual.portReservations = this.demo.getStationPortReservations(station.id);
      }
      visual.hangarGuides.update(visual.portReservations);
      this.visuals.push(visual);
      this.scene.add(this.visuals.at(-1).group);
    }

    this.activeSystemId = systemId;
    this.solarSystem = solarSystem;
  }

  update(alpha, getBodyPosition, docking = null, getShipTransform = null) {
    for (const visual of this.visuals) {
      visual.hangarGuides.update(visual.portReservations);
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
      this.clearColliders(visual);
      this.scene.remove(visual.group);
      visual.hangarGuides.dispose();
      for (const mesh of visual.instancedDetails) mesh.dispose();
      for (const geometry of visual.geometries) geometry.dispose();
      for (const material of visual.materials) material.dispose();
    }
    this.visuals = [];
    this.activeSystemId = null;
    this.solarSystem = null;
  }

  /** Maintains nearby rotated exterior colliders in the current render frame. */
  updateColliders() {
    const demo = this.demo;
    if (!demo) return;
    const world = demo.engine.world;
    const ship = demo.travel.flight.entity;
    const transform = world.getComponent(ship, TransformComponent);
    const collision = world.getComponent(ship, VehicleCollisionComponent);
    for (const visual of this.visuals) {
      const body = demo.getBodyPosition(visual.bodyId);
      if (!body || !transform || !collision) {
        this.clearColliders(visual);
        continue;
      }
      const centre = body
        .clone()
        .add(visual.getOffsetAt(demo.travel.currentPresentation.elapsed ?? 0));
      if (
        transform.position.distanceTo(centre) > 3000 &&
        demo.stationDocking?.reservedStation !== visual
      ) {
        this.clearColliders(visual);
        continue;
      }
      const rotation = visual.group.quaternion;
      const inverse = rotation.clone().invert();
      const shipBounds = new THREE.Box3()
        .setFromCenterAndSize(
          new THREE.Vector3(),
          collision.halfExtents.clone().multiplyScalar(2),
        )
        .applyMatrix4(
          new THREE.Matrix4().compose(
            transform.position.clone().sub(centre).applyQuaternion(inverse),
            inverse.multiply(transform.rotation),
            new THREE.Vector3(1, 1, 1),
          ),
        );
      for (const [index, part] of visual.solidParts.entries()) {
        const position = part.position
          .clone()
          .applyQuaternion(rotation)
          .add(centre);
        let entity = visual.colliderEntities.get(index);
        if (entity === undefined) {
          const bounds = new THREE.Box3(
            part.position.clone().sub(part.halfExtents),
            part.position.clone().add(part.halfExtents),
          );
          if (shipBounds.intersectsBox(bounds)) continue;
          entity = world.createEntity(`Station collider ${visual.id}/${index}`);
          const pose = world.addComponent(
            entity,
            new TransformComponent({
              position,
              rotation: rotation.clone(),
            }),
          );
          try {
            demo.physics.createBox(entity, part.halfExtents, pose);
            visual.colliderEntities.set(index, entity);
          } catch (error) {
            world.destroyEntity(entity);
            throw error;
          }
        } else {
          const pose = world.getComponent(entity, TransformComponent);
          pose.position.copy(position);
          pose.rotation.copy(rotation);
        }
      }
    }
  }

  clearColliders(visual) {
    if (!this.demo) return;
    for (const entity of visual.colliderEntities.values()) {
      this.demo.physics.removeCollider(entity);
      this.demo.engine.world.destroyEntity(entity);
    }
    visual.colliderEntities.clear();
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

/**
 * Copies scaled, translated boxes into one mesh. `userData.stationBoxes` records
 * each box's index range and source metadata for inspection.
 */
function mergeStaticBoxes(boxes, material) {
  let start = 0;
  const stationBoxes = [];
  const copies = boxes.map(({ geometry, position, scale, source }) => {
    const copy = geometry.clone().scale(...scale).translate(...position);
    copy.clearGroups();
    stationBoxes.push({ ...source, start, count: copy.index.count });
    start += copy.index.count;
    return copy;
  });
  const merged = mergeGeometries(copies);
  for (const copy of copies) copy.dispose();
  if (!merged) throw new Error('Could not merge station geometry.');
  merged.computeBoundingSphere();
  const mesh = new THREE.Mesh(merged, material);
  mesh.userData.stationBoxes = stationBoxes;
  return mesh;
}

function createStationVisual(
  station,
  system,
  body,
  layoutVersion = COMPACT_STATION_LAYOUT_VERSION,
) {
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
  const detailMaterials = {
    rib: new THREE.MeshBasicMaterial({ color: 0x929e99 }),
    panel: new THREE.MeshBasicMaterial({ color: 0x536d75 }),
    cyan: materials[2],
    amber: new THREE.MeshBasicMaterial({ color: 0xe9b864 }),
    crate: new THREE.MeshBasicMaterial({ color: 0x806f58 }),
    plant: new THREE.MeshBasicMaterial({ color: 0x326b4d }),
  };
  materials.push(
    ...Object.values(detailMaterials).filter(
      (material) => !materials.includes(material),
    ),
  );
  const geometries = [
    new THREE.BoxGeometry(360, 180, 260),
    new THREE.BoxGeometry(900, 50, 70),
    new THREE.BoxGeometry(180, 120, 180),
    new THREE.BoxGeometry(540, 12, 220),
    new THREE.BoxGeometry(10, 108, 10),
  ];
  const group = new THREE.Group();
  const solidParts = [];
  group.name = station.id;
  group.userData.stationId = station.id;

  // Static boxes are merged into one mesh per material to limit draw calls.
  const batches = new Map();
  const addBox = (
    geometry,
    material,
    position,
    { scale = [1, 1, 1], source = {} } = {},
  ) => {
    if (!batches.has(material)) batches.set(material, []);
    batches.get(material).push({ geometry, position, scale, source });
  };
  const addSolid = (geometry, material, position, source) => {
    addBox(geometry, material, position, { source });
    geometry.computeBoundingBox();
    solidParts.push({
      position: new THREE.Vector3(...position),
      halfExtents: geometry.boundingBox
        .getSize(new THREE.Vector3())
        .multiplyScalar(0.5),
    });
  };
  addSolid(geometries[0], materials[0], [0, 0, 0]);
  addSolid(geometries[1], materials[1], [0, 0, 0]);
  for (const side of [-1, 1]) {
    addSolid(geometries[2], materials[0], [side * 540, 0, 0]);
    addSolid(geometries[3], materials[3], [0, 0, side * 190]);
    addSolid(geometries[2], materials[2], [side * 170, 110, 0]);
  }
  addSolid(geometries[4], materials[1], [0, 144, 0]);

  const bays = generateExteriorBays({
    seed: system.seed,
    stationId: station.id,
    layoutVersion,
  });
  const interior = generateStationInterior({
    seed: system.seed,
    stationId: station.id,
    bays,
    layoutVersion,
  });
  const supportGeometry = new THREE.BoxGeometry(12, 198, 12);
  geometries.push(supportGeometry);
  for (const bay of bays.slice(1)) {
    const [x, , z] = bay.position;
    // Compact bridges cross the solar panels, so keep their faces inside them.
    const bridgeHeight =
      layoutVersion >= COMPACT_STATION_LAYOUT_VERSION ? 10 : 12;
    const bridgeGeometry = new THREE.BoxGeometry(12, bridgeHeight, Math.abs(z));
    geometries.push(bridgeGeometry);
    addSolid(bridgeGeometry, materials[1], [x, 0, z / 2]);
    addSolid(supportGeometry, materials[1], [x, 100, z]);
  }
  for (const part of interior.solidParts) {
    const geometry = new THREE.BoxGeometry(...part.size);
    if (part.omitBottom || part.omitFaces) {
      // Remove only faces hidden by the adjoining roof or hangar wall.
      const omitted = new Set(part.omitFaces);
      if (part.omitBottom) omitted.add('negativeY');
      const source = geometry.index.array;
      const indices = geometry.groups
        .filter((group) => !omitted.has(BOX_FACE_ORDER[group.materialIndex]))
        .flatMap((group) =>
          Array.from(source.slice(group.start, group.start + group.count)),
        );
      geometry.setIndex(indices);
    }
    geometry.clearGroups();
    geometries.push(geometry);
    addSolid(
      geometry,
      materials[part.surface === 'floor' ? 3 : part.surface === 'wall' ? 0 : 1],
      part.position,
      { stationInteriorPart: part },
    );
    if (part.surface === 'wall' && Math.max(part.size[0], part.size[2]) > 4) {
      const [x, y, z] = part.position;
      addBox(geometry, materials[2], [x, y + 1.5, z], {
        scale: [1.02, 0.035, 1.02],
      });
    }
  }
  const markings = [
    new THREE.BoxGeometry(1, 0.06, 50),
    new THREE.BoxGeometry(50, 0.06, 1),
  ];
  geometries.push(...markings);
  for (const bay of bays) {
    for (const side of [-1, 1]) {
      for (const [axis, geometry] of markings.entries()) {
        const position = [...bay.position];
        position[1] += 0.04;
        position[axis === 0 ? 0 : 2] += side * 25;
        addBox(geometry, materials[2], position);
      }
    }
  }

  const details = generateStationInteriorDetails({
    seed: system.seed,
    stationId: station.id,
    role: station.role,
    interior,
    bays,
  });
  const detailGeometries = new Map();
  const corridorDetails = new Map();
  for (const detail of details) {
    if (detail.kind.startsWith('corridor-')) {
      if (!corridorDetails.has(detail.material)) {
        corridorDetails.set(detail.material, []);
      }
      corridorDetails.get(detail.material).push(detail);
      continue;
    }
    const key = detail.size.join(',');
    let geometry = detailGeometries.get(key);
    if (!geometry) {
      geometry = new THREE.BoxGeometry(...detail.size);
      detailGeometries.set(key, geometry);
      geometries.push(geometry);
    }
    addBox(geometry, detailMaterials[detail.material], detail.position, {
      source: { stationInteriorDetail: detail.kind },
    });
  }

  const mergedGeometries = [];
  for (const [material, boxes] of batches) {
    const mesh = mergeStaticBoxes(boxes, material);
    mergedGeometries.push(mesh.geometry);
    group.add(mesh);
  }
  // The box templates are copied into the merged buffers and never uploaded.
  for (const geometry of geometries) geometry.dispose();
  geometries.length = 0;
  geometries.push(...mergedGeometries);

  const instancedDetails = [];
  if (corridorDetails.size) {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const transform = new THREE.Object3D();
    geometries.push(geometry);
    for (const [material, entries] of corridorDetails) {
      const mesh = new THREE.InstancedMesh(
        geometry,
        detailMaterials[material],
        entries.length,
      );
      mesh.userData.stationInteriorDetail = 'corridor';
      entries.forEach((detail, index) => {
        transform.position.set(...detail.position);
        transform.rotation.set(...(detail.rotation ?? [0, 0, 0]));
        transform.scale.set(...detail.size);
        transform.updateMatrix();
        mesh.setMatrixAt(index, transform.matrix);
      });
      mesh.computeBoundingSphere();
      instancedDetails.push(mesh);
      group.add(mesh);
    }
  }

  const offset = getStationVisualOffset(station, system, body);
  group.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    offset.clone().normalize(),
  );
  group.visible = false;

  const primaryPortId = `${station.id}/port/primary`;
  const hangarGuides = new HangarGuides(group, bays);
  return {
    ...station,
    group,
    body,
    offset,
    geometries,
    materials,
    instancedDetails,
    hangarGuides,
    solidParts,
    colliderEntities: new Map(),
    bays,
    interior,
    dockingOffset: new THREE.Vector3(0, 200, 0),
    dockingGateHeight: 75,
    primaryPortId,
    portReservations: new StationPortReservations(bays),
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
