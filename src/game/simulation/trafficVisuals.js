import * as THREE from 'three';
import { SeededRandom } from '../../engine/procedural/index.js';
import { calculateStarDirection } from '../navigation/starTargetingSystem.js';
import { METRES_PER_UNIT } from '../../engine/coordinates/astronomicalCoordinates.js';
import { createGameShipMesh, generateGameShipDesign } from '../ships/gameShip.js';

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
    this.effects = [];
  }

  getDepartureHeading(ship) {
    if (!ship.destinationId) {
      return new THREE.Vector3(0, 0, -1)
        .applyQuaternion(this.anchorRotation);
    }

    return calculateStarDirection(
      this.demo.engine.coordinates,
      this.demo.traffic.universe,
      ship.systemId,
      ship.destinationId,
    );
  }

  update(delta = 0) {
    const travel = this.demo.travel;
    const system = travel.navigation.currentSystem;

    if (!system || !travel.currentPresentation) return;

    if (system.id !== this.systemId) {
      this.clear();
      this.clearEffects();

      this.systemId = system.id;

      // Use a system-local arrival location, not the player's position.
      // Reconstruct the same system-local anchor after revisiting or loading.
      const record = travel.currentPresentation;
      this.anchor = record.presentation.safeArrivalPosition(
        0,
        travel.arrivalConfig,
      );
      const star = record.presentation.destination(
        record.solarSystem.stars[0].id,
        0,
      );
      const towardStar = new THREE.Vector3(...star.positionAu)
        .multiplyScalar(METRES_PER_UNIT.astronomicalUnits)
        .sub(this.anchor)
        .normalize();
      this.anchorRotation = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, -1),
        towardStar,
      );
    }

    for (const event of this.demo.traffic.drainEvents()) {
      if (event.ship.systemId === system.id) {
        this.addEffect(event.type, this.getLocalPosition(event.ship));
      }
    }
    this.updateEffects(delta);

    const visibleShips = this.demo.traffic.ships.filter(
      (ship) =>
        ['in-system', 'surveying', 'departing'].includes(ship.phase) &&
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
        const catalogue = travel.universe.assetCatalogue ?? [];
        const design = generateGameShipDesign(
          `${this.demo.traffic.universe.seed}:${ship.id}`,
          { assetCatalogue: catalogue },
        );

        model = createGameShipMesh(design, catalogue);
        model.name = ship.id;

        this.group.add(model);
        this.models.set(ship.id, model);
      }

      model.position
        .copy(this.getLocalPosition(ship))
        .sub(travel.floatingOrigin.origin);
      model.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, -1),
        this.getHeading(ship),
      );
      if (
        ship.destinationId &&
        ship.phase === 'departing' &&
        ship.remainingSeconds <= 3 &&
        model.userData.chargeLeg !== ship.leg
      ) {
        model.userData.chargeLeg = ship.leg;
        this.addEffect('charging', this.getLocalPosition(ship), ship.id);
      }
      this.updateDebugLabel(ship, model);
    }
  }

  getPathStart(ship) {
    const random = new SeededRandom(
      `${ship.systemId}:${ship.id}:${ship.leg}:local-flight`,
    );

    const offset = new THREE.Vector3(
      random.float(-180, 180),
      random.float(-80, 80),
      -250,
    ).applyQuaternion(this.anchorRotation);

    return this.anchor.clone().add(offset);
  }

  getLocalTargetPosition(ship) {
    if (!ship.localTargetId) return null;

    const record = this.demo.travel.currentPresentation;

    const target = record.presentation.destination(
      ship.localTargetId,
      record.elapsed ?? 0,
    );

    if (!target || !Number.isFinite(target.radiusMetres)) {
      return null;
    }

    const centre = target.position.toVector3();
    const approach = this.anchor.clone().sub(centre);

    if (approach.lengthSq() < 1e-12) {
      approach.set(1, 0, 0);
    }

    const clearance = Math.max(
      100_000,
      target.radiusMetres * 0.05,
    );

    return centre.addScaledVector(
      approach.normalize(),
      target.radiusMetres + clearance,
    );
  }

  getHeading(ship) {
    if (ship.phase === 'departing') {
      return this.getDepartureHeading(ship);
    }

    const target = this.getLocalTargetPosition(ship);

    if (target) {
      const direction = target.sub(this.getPathStart(ship));

      if (direction.lengthSq() > 0) {
        return direction.normalize();
      }
    }

    // Fallback for systems with no planets.
    if (!ship.destinationId) {
      return new THREE.Vector3(0, 0, -1)
        .applyQuaternion(this.anchorRotation);
    }

    return calculateStarDirection(
      this.demo.engine.coordinates,
      this.demo.traffic.universe,
      ship.systemId,
      ship.destinationId,
    );
  }

  getLocalPosition(ship) {
    const start = this.getPathStart(ship);
    const target = this.getLocalTargetPosition(ship);

    if (ship.phase === 'surveying') {
      // Stay at the approach point while the planet moves.
      return target ?? start;
    }

    if (ship.phase === 'departing') {
      const heading = this.getDepartureHeading(ship);

      // In a planetless system, continue from the old local-path endpoint.
      const departureStart = target ?? start.clone()
        .addScaledVector(heading, 90 * 8);

      const elapsed = THREE.MathUtils.clamp(
        20 - ship.remainingSeconds,
        0,
        20,
      );

      return departureStart.addScaledVector(heading, elapsed * 8);
    }

    if (target && ship.localDurationSeconds > 0) {
      const duration = ship.localDurationSeconds;

      // Leave enough time for each stage, including on older saves.
      const localStageSeconds = Math.min(20, duration / 3);

      const remaining = THREE.MathUtils.clamp(
        ship.remainingSeconds,
        0,
        duration,
      );

      const elapsed = duration - remaining;
      const direction = target.clone().sub(start);
      const distance = direction.length();

      if (distance < 0.001) return target;

      direction.normalize();

      // Local flight covers up to 160 metres at each end.
      const localDistance = Math.min(160, distance / 3);

      const cruiseStart = start
        .clone()
        .addScaledVector(direction, localDistance);

      const cruiseEnd = target
        .clone()
        .addScaledVector(direction, -localDistance);

      // Stage 1: slow local flight.
      if (elapsed < localStageSeconds) {
        return start.lerp(
          cruiseStart,
          elapsed / localStageSeconds,
        );
      }

      // Stage 3: slow final approach.
      if (remaining <= localStageSeconds) {
        return cruiseEnd.lerp(
          target,
          1 - remaining / localStageSeconds,
        );
      }

      // Stage 2: fast cruise between the two local-flight areas.
      const cruiseDuration = duration - 2 * localStageSeconds;

      const cruiseProgress = THREE.MathUtils.clamp(
        (elapsed - localStageSeconds) / cruiseDuration,
        0,
        1,
      );

      const eased =
        cruiseProgress * cruiseProgress * (3 - 2 * cruiseProgress);

      return cruiseStart.lerp(cruiseEnd, eased);
    }

    // Existing fallback for systems without planets.
    return start.addScaledVector(
      this.getHeading(ship),
      (90 - ship.remainingSeconds) * 8,
    );
  }

  addEffect(type, position, followId = null) {
    const material = new THREE.MeshBasicMaterial({
      color: type === 'arrival' ? 0x71f6dc : 0xb47cff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(8, 11, 16), material);
    this.group.add(mesh);
    this.effects.push({
      mesh,
      position: position.clone(),
      elapsed: 0,
      followId,
    });
  }

  getLocalActivity(ship) {
    if (!ship.destinationId) return 'IDLE';

    if (ship.phase === 'surveying') {
      return 'SURVEYING';
    }

    if (ship.phase === 'departing') {
      return ship.remainingSeconds <= 3
        ? 'JUMP CHARGING'
        : 'DEPARTING';
    }

    if (!ship.localTargetId || !ship.localDurationSeconds) {
      return 'IN SYSTEM';
    }

    const localStageSeconds = Math.min(
      20,
      ship.localDurationSeconds / 3,
    );

    const elapsed =
      ship.localDurationSeconds - ship.remainingSeconds;

    if (elapsed < localStageSeconds) {
      return 'LOCAL FLIGHT';
    }

    if (ship.remainingSeconds <= localStageSeconds) {
      return 'APPROACH';
    }

    return 'CRUISE';
  }

  updateEffects(delta) {
    for (let index = this.effects.length - 1; index >= 0; index -= 1) {
      const effect = this.effects[index];
      effect.elapsed += Math.max(0, delta);
      if (effect.elapsed >= 2) {
        this.group.remove(effect.mesh);
        effect.mesh.geometry.dispose();
        effect.mesh.material.dispose();
        this.effects.splice(index, 1);
        continue;
      }
      const followed = this.models.get(effect.followId);
      if (followed)
        effect.position
          .copy(followed.position)
          .add(this.demo.travel.floatingOrigin.origin);
      effect.mesh.position
        .copy(effect.position)
        .sub(this.demo.travel.floatingOrigin.origin);
      this.demo.engine.camera.getWorldQuaternion(effect.mesh.quaternion);
      effect.mesh.scale.setScalar(1 + effect.elapsed * 2);
      effect.mesh.material.opacity = 0.9 * (1 - effect.elapsed / 2);
    }
  }

  clearEffects() {
    for (const effect of this.effects) {
      this.group.remove(effect.mesh);
      effect.mesh.geometry.dispose();
      effect.mesh.material.dispose();
    }
    this.effects.length = 0;
  }

  updateDebugLabel(ship, model) {
    const markerContainer = document.querySelector('.navigation-hud__markers');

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
    if (toShip.dot(cameraForward) <= 0 || this.demo.travel.mapOpen) {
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

    const planet = ship.localTargetId
      ? this.demo.travel.currentPresentation.solarSystem.planets.find(
        (body) => body.id === ship.localTargetId,
      )
      : null;

    const activity = this.getLocalActivity(ship);

    label.textContent =
      `${ship.id} / ${activity} / ` +
      `PLANET ${planet?.name ?? 'NONE'} / ` +
      `NEXT ${destination?.name ?? 'NONE'} / ` +
      `${Math.ceil(ship.remainingSeconds)}S / ` +
      formatTrafficDistance(toShip.length());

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
    this.clearEffects();
    this.scene.remove(this.group);
  }
}

function formatTrafficDistance(metres) {
  const metresPerAu = METRES_PER_UNIT.astronomicalUnits;

  if (metres < 1_000) {
    return `${Math.round(metres)} M`;
  }

  if (metres < metresPerAu * 0.01) {
    return `${(metres / 1_000).toFixed(1)} KM`;
  }

  return `${(metres / metresPerAu).toFixed(2)} AU`;
}
