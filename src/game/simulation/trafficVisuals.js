import * as THREE from 'three';
import { SeededRandom } from '../../engine/procedural/index.js';
import {
  createShipMesh,
  generateShipDesign,
} from '../ships/shipGenerator.js';

export class TrafficVisuals {
  constructor(demo) {
    this.demo = demo;
    this.scene = demo.engine.scene;
    this.group = new THREE.Group();
    this.group.name = 'Visible AI traffic';

    this.scene.add(this.group);

    this.models = new Map();
    this.systemId = null;
    this.anchor = null;
    this.anchorRotation = null;
  }

  update() {
    const travel = this.demo.travel;
    const system = travel.navigation.currentSystem;

    if (!system || !travel.currentPresentation) return;

    if (system.id !== this.systemId) {
      this.clear();

      this.systemId = system.id;

      // Use a system-local arrival location, not the player's position.
      const arrival = travel.getArrival(system);

      this.anchor = arrival.position.clone();
      this.anchorRotation = arrival.rotation.clone();
    }

    const visibleShips = this.demo.traffic.ships.filter(
      (ship) =>
        ship.phase === 'in-system' &&
        ship.systemId === system.id,
    );

    const visibleIds = new Set(visibleShips.map((ship) => ship.id));

    for (const [id, model] of this.models) {
      if (!visibleIds.has(id)) {
        this.removeModel(id, model);
      }
    }

    for (const ship of visibleShips) {
      let model = this.models.get(ship.id);

      if (!model) {
        const design = generateShipDesign(
          `${this.demo.traffic.universe.seed}:${ship.id}`,
        );

        model = createShipMesh(design);
        model.name = ship.id;

        this.group.add(model);
        this.models.set(ship.id, model);
      }

      const random = new SeededRandom(
        `${system.id}:${ship.id}:local-flight`,
      );

      const offset = new THREE.Vector3(
        random.float(-180, 180),
        random.float(-80, 80),
        -250 - (90 - ship.remainingSeconds) * 8,
      ).applyQuaternion(this.anchorRotation);

      model.position
        .copy(this.anchor)
        .add(offset)
        .sub(travel.floatingOrigin.origin);

      model.quaternion.copy(this.anchorRotation);
      this.updateDebugLabel(ship, model);
    }
  }

  updateDebugLabel(ship, model) {
    const markerContainer = document.querySelector(
      '.navigation-hud__markers',
    );

    if (!markerContainer) return;

    let label = model.userData.trafficDebugLabel;

    if (!label) {
      label = document.createElement('span');
      label.className = 'traffic-debug-label';
      markerContainer.append(label);
      model.userData.trafficDebugLabel = label;
    }

    const camera = this.demo.engine.camera;
    camera.updateMatrixWorld(true);

    // The traffic group is positioned at the scene origin.
    const worldPosition = model.position.clone();
    const cameraPosition = camera.getWorldPosition(new THREE.Vector3());
    const cameraForward = camera.getWorldDirection(new THREE.Vector3());

    const toShip = worldPosition.clone().sub(cameraPosition);

    // Hide labels behind the camera or while the sector map is open.
    if (
      toShip.dot(cameraForward) <= 0 ||
      this.demo.travel.mapOpen
    ) {
      label.hidden = true;
      return;
    }

    const projected = worldPosition.clone().project(camera);

    if (
      Math.abs(projected.x) > 1 ||
      Math.abs(projected.y) > 1 ||
      projected.z < -1 ||
      projected.z > 1
    ) {
      label.hidden = true;
      return;
    }

    const destination = this.demo.traffic.universe.query.findByIdentifier(
      ship.destinationId,
    );

    label.textContent =
      `${ship.id} / ${ship.phase.toUpperCase()} / ` +
      `NEXT ${destination?.name ?? 'NONE'} / ` +
      `${Math.ceil(ship.remainingSeconds)}S / ` +
      `${Math.round(toShip.length())}M`;

    label.style.left = `${(projected.x * 0.5 + 0.5) * 100}%`;
    label.style.top = `${(-projected.y * 0.5 + 0.5) * 100}%`;
    label.hidden = false;
  }

  removeModel(id, model) {
    model.userData.trafficDebugLabel?.remove();
    this.group.remove(model);

    const geometries = new Set();
    const materials = new Set();

    model.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);

      if (Array.isArray(object.material)) {
        object.material.forEach((material) => materials.add(material));
      } else if (object.material) {
        materials.add(object.material);
      }
    });

    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());

    this.models.delete(id);
  }

  clear() {
    for (const [id, model] of this.models) {
      this.removeModel(id, model);
    }
  }

  dispose() {
    this.clear();
    this.scene.remove(this.group);
  }
}