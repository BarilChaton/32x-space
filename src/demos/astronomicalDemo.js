import * as THREE from 'three';
import {
  AstronomicalPositionComponent,
  CameraRelativeRenderer,
  DISTANCE_UNITS,
  fromMetres,
  SegmentedPosition,
} from '../engine/coordinates/astronomicalCoordinates.js';
import {
  CHARACTER_BINDINGS,
  CharacterComponent,
  CharacterSystem,
} from '../engine/controllers/characterSystem.js';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import { FloatingOriginSystem } from '../engine/coordinates/floatingOriginSystem.js';
import { PhysicsSystem } from '../engine/physics/physicsSystem.js';
import { PlayerControllerComponent } from '../engine/controllers/controllerOwnership.js';
import { SpaceshipFlightComponent } from '../engine/controllers/flightSystem.js';
import { ReferenceFrameComponent } from '../engine/coordinates/referenceFrameSystem.js';
import { FlightDemo } from './flightDemo.js';

const TRAVEL_SCALES = Object.freeze({
  local: { speed: 45, label: 'm/s' },
  kilometre: { speed: 100_000, label: 'km/s' },
  au: { speed: 149_597_870_700, label: 'AU/s' },
  lightYear: { speed: 9_460_730_472_580_800, label: 'ly/s' },
});

/** Reuses the flight demo to validate segmented coordinates and local rebasing. */
export class AstronomicalDemo extends FlightDemo {
  static async create(engine, options = {}) {
    const physics = await PhysicsSystem.create();
    try {
      return new AstronomicalDemo(engine, { ...options, physics });
    } catch (error) {
      physics.dispose();
      throw error;
    }
  }

  constructor(
    engine,
    {
      stats,
      travelScaleSelect,
      automaticButton,
      manualButton,
      physics,
      rebaseThreshold = 10_000,
      rebaseGridSize = 1_000,
    },
  ) {
    super(engine, { speed: {}, thrust: {}, boost: {}, device: {} });
    if (!physics) throw new TypeError('AstronomicalDemo requires physics.');
    this.statsElement = stats;
    this.travelScaleSelect = travelScaleSelect;
    this.automaticButton = automaticButton;
    this.manualButton = manualButton;
    this.physics = physics;
    this.coordinates = engine.coordinates;
    this.authoritativePosition = new SegmentedPosition();
    this.travelledMetres = 0;
    this.lastControlledEntity = null;
    this.lastLocalPosition = null;
    this.environmentEntities = [];
    this.distantObjects = [];
    this.cameraRelativeRenderer = new CameraRelativeRenderer(this.coordinates, {
      renderScale: 1e-11,
      maxDistance: 500,
    });

    engine.input.contexts.set('demo.character', CHARACTER_BINDINGS);
    this.world.addComponent(this.player, new CharacterComponent());
    this.playerCoordinates = this.world.addComponent(
      this.player,
      new AstronomicalPositionComponent(this.authoritativePosition, 'local'),
    );
    this.shipCoordinates = this.world.addComponent(
      this.entity,
      new AstronomicalPositionComponent(this.authoritativePosition, 'local'),
    );

    this.createWalkableEnvironment();
    this.physics.createBox(
      this.entity,
      new THREE.Vector3(2.4, 0.55, 2.1),
      this.world.getComponent(this.entity, TransformComponent),
    );
    this.coordinateTracker = this.world.addSystem({
      fixedUpdate: () => this.updateAuthoritativePosition(),
      rebase: (shift) => this.lastLocalPosition?.sub(shift),
    });
    this.floatingOrigin = this.world.addSystem(
      new FloatingOriginSystem(this.world, {
        threshold: rebaseThreshold,
        gridSize: rebaseGridSize,
        frames: this.frames,
        physics,
        renderSystem: engine.renderSystem,
        getObserverPosition: () => this.getControlledTransform()?.position,
      }),
    );
    this.floatingOrigin.registerParticipant(this.coordinateTracker);
    this.floatingOrigin.registerObject(this.environment);
    this.floatingOrigin.registerCamera(this.camera.camera);
    this.physics = this.world.addSystem(physics);
    this.characterSystem = this.world.addSystem(
      new CharacterSystem(this.physics),
    );

    this.distantObjects = [
      { position: SegmentedPosition.from([1, 0.4, 0], 'ly'), color: 0xf0bd69 },
      {
        position: SegmentedPosition.from([-0.5, 0.2, 0.7], 'ly'),
        color: 0x71dff2,
      },
      {
        position: SegmentedPosition.from([1, -0.3, -0.6], 'au'),
        color: 0xb7e9ff,
      },
    ].map(({ position, color }) => {
      const object = new THREE.Mesh(
        new THREE.OctahedronGeometry(2.2, 0),
        new THREE.MeshBasicMaterial({ color }),
      );
      object.userData.astronomicalPosition = position;
      engine.scene.add(object);
      return object;
    });

    this.selectedTravelScale = travelScaleSelect?.value ?? 'local';
    this.setTravelScale(this.selectedTravelScale);
    this.handleTravelScale = () => this.setTravelScale(travelScaleSelect.value);
    this.handleManualRebase = () => this.floatingOrigin.rebaseObserver();
    this.handleAutomaticRebase = () => {
      this.floatingOrigin.automatic = !this.floatingOrigin.automatic;
      this.updateAutomaticButton();
    };
    travelScaleSelect?.addEventListener('change', this.handleTravelScale);
    manualButton?.addEventListener('click', this.handleManualRebase);
    automaticButton?.addEventListener('click', this.handleAutomaticRebase);
    this.updateAutomaticButton();
  }

  createWalkableEnvironment() {
    const floor = this.createBoxEntity(
      'Precision demo floor',
      new THREE.Vector3(30, 0.5, 30),
      new THREE.Vector3(0, -0.5, 0),
      0x263e50,
    );
    this.physics.createBox(
      floor,
      new THREE.Vector3(30, 0.5, 30),
      this.world.getComponent(floor, TransformComponent),
    );
    for (const [name, position, halfExtents] of [
      ['North wall', [0, 2, -15], [15, 2, 0.35]],
      ['East wall', [15, 2, 0], [0.35, 2, 15]],
      ['West wall', [-15, 2, 0], [0.35, 2, 15]],
      ['Walkable platform', [4, 0.25, -5], [3, 0.25, 3]],
    ]) {
      const entity = this.createBoxEntity(
        name,
        new THREE.Vector3(...halfExtents),
        new THREE.Vector3(...position),
        name === 'Walkable platform' ? 0x3f6875 : 0x203646,
      );
      this.physics.createBox(
        entity,
        new THREE.Vector3(...halfExtents),
        this.world.getComponent(entity, TransformComponent),
      );
    }
  }

  createBoxEntity(name, halfExtents, position, color) {
    const entity = this.world.createEntity(name);
    this.world.addComponent(entity, new TransformComponent({ position }));
    this.world.addComponent(
      entity,
      new MeshRendererComponent(
        new THREE.Mesh(
          new THREE.BoxGeometry(
            halfExtents.x * 2,
            halfExtents.y * 2,
            halfExtents.z * 2,
          ),
          new THREE.MeshStandardMaterial({ color, flatShading: true }),
        ),
      ),
    );
    this.environmentEntities.push(entity);
    return entity;
  }

  setTravelScale(scale) {
    const setting = TRAVEL_SCALES[scale];
    if (!setting) throw new RangeError(`Unknown travel scale: ${scale}`);
    this.selectedTravelScale = scale;
    const flight = this.world.getComponent(
      this.entity,
      SpaceshipFlightComponent,
    );
    flight.config.maxSpeed = setting.speed;
    flight.config.boostSpeed = setting.speed * 2;
    flight.config.acceleration = setting.speed * 4;
    flight.config.deceleration = setting.speed * 2;
    flight.config.braking = setting.speed * 4;
  }

  getControlledTransform() {
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    return controller
      ? this.world.getComponent(controller.target, TransformComponent)
      : null;
  }

  fixedUpdate(delta, input) {
    super.fixedUpdate(delta, input);
    if (input.getAction('interact').pressed) this.togglePilotOwnership();
  }

  togglePilotOwnership() {
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    const shipTransform = this.world.getComponent(
      this.entity,
      TransformComponent,
    );
    const playerTransform = this.world.getComponent(
      this.player,
      TransformComponent,
    );
    if (controller.seat !== null) {
      const exitPosition = shipTransform.position
        .clone()
        .add(new THREE.Vector3(3, 0.92, 0));
      this.ownership.exitVehicle(this.player, {
        position: exitPosition,
        isSafePosition: (position, rotation) =>
          this.physics.capsuleClear(this.player, position, rotation, 0.6, 0.3),
      });
    } else if (
      playerTransform.position.distanceTo(shipTransform.position) < 10
    ) {
      this.ownership.enterVehicle(this.player, this.entity);
    }
  }

  updateAuthoritativePosition() {
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    const transform = this.world.getComponent(
      controller.target,
      TransformComponent,
    );
    if (this.lastControlledEntity !== controller.target) {
      this.lastControlledEntity = controller.target;
      this.lastLocalPosition = transform.position.clone();
    } else {
      const displacement = transform.position
        .clone()
        .sub(this.lastLocalPosition);
      this.authoritativePosition.addMeters(displacement);
      this.travelledMetres += displacement.length();
      this.lastLocalPosition.copy(transform.position);
    }
    this.playerCoordinates.position.copy(this.authoritativePosition);
    this.shipCoordinates.position.copy(this.authoritativePosition);
  }

  update(delta, input) {
    super.update(delta, input);
    const transform = this.getControlledTransform();
    const activePosition =
      this.world.getComponent(
        this.world.getComponent(this.player, PlayerControllerComponent).target,
        AstronomicalPositionComponent,
      )?.position ?? this.authoritativePosition;
    const cameraPosition = this.coordinates
      .toUniverse(activePosition, 'local')
      .addMeters(this.engine.camera.position.clone().sub(transform.position));
    for (const object of this.distantObjects) {
      this.cameraRelativeRenderer.update(
        object,
        object.userData.astronomicalPosition,
        cameraPosition,
      );
      object.position.add(this.engine.camera.position);
    }
    this.updateStats(transform);
  }

  updateStats(transform) {
    if (!this.statsElement || !transform) return;
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    const frame = this.world.getComponent(
      controller.target,
      ReferenceFrameComponent,
    );
    const physicsPosition = this.physics.colliders
      .get(controller.target)
      ?.translation();
    const unit = formatUnit(this.travelledMetres);
    const authoritative = this.coordinates.toUniverse(
      this.authoritativePosition,
      'local',
    );
    const precision =
      Number.EPSILON *
      Math.max(
        1,
        Math.abs(transform.position.x),
        Math.abs(transform.position.y),
        Math.abs(transform.position.z),
      );
    const point = (value) =>
      `${value.x.toPrecision(5)}, ${value.y.toPrecision(5)}, ${value.z.toPrecision(5)}`;
    this.statsElement.textContent = [
      `FRAME       ${frame ? this.world.getEntityName(frame.parent) : 'LOCAL SPACE'}`,
      `UNIVERSE    ${formatAstronomicalPoint(authoritative)}`,
      `RENDER      ${point(transform.position)} m`,
      `PHYSICS     ${physicsPosition ? point(physicsPosition) : 'no collider'} m`,
      `TRAVEL      ${fromMetres(this.travelledMetres, unit.unit).toPrecision(5)} ${unit.label}`,
      `ORIGIN      ${this.floatingOrigin.shiftCount} shifts / ${point(this.floatingOrigin.origin)} m`,
      `PRECISION   ~${precision.toExponential(2)} m local / segmented ${this.authoritativePosition.segmentSize} m`,
      `SCALE       ${this.selectedTravelScale} / ${TRAVEL_SCALES[this.selectedTravelScale].label}`,
      `REBASE      ${this.floatingOrigin.automatic ? 'AUTO' : 'MANUAL'} @ ${this.floatingOrigin.threshold} m`,
      `FPS         ${this.engine.fpsCounter.fps ?? '--'}`,
    ].join('\n');
  }

  updateAutomaticButton() {
    if (this.automaticButton) {
      this.automaticButton.textContent = `AUTO REBASE: ${this.floatingOrigin.automatic ? 'ON' : 'OFF'}`;
    }
  }

  dispose() {
    this.travelScaleSelect?.removeEventListener(
      'change',
      this.handleTravelScale,
    );
    this.manualButton?.removeEventListener('click', this.handleManualRebase);
    this.automaticButton?.removeEventListener(
      'click',
      this.handleAutomaticRebase,
    );
    for (const object of this.distantObjects) {
      this.engine.scene.remove(object);
      object.geometry.dispose();
      object.material.dispose();
    }
    for (const entity of this.environmentEntities) {
      this.world.destroyEntity(entity);
    }
    this.world.removeSystem(this.characterSystem);
    this.world.removeSystem(this.physics);
    this.world.removeSystem(this.floatingOrigin);
    this.world.removeSystem(this.coordinateTracker);
    super.dispose();
  }
}

function formatUnit(metres) {
  const magnitude = Math.abs(metres);
  if (magnitude >= 9_460_730_472_580_800) {
    return { unit: DISTANCE_UNITS.LIGHT_YEARS, label: 'ly' };
  }
  if (magnitude >= 149_597_870_700) {
    return { unit: DISTANCE_UNITS.ASTRONOMICAL_UNITS, label: 'AU' };
  }
  if (magnitude >= 1_000) {
    return { unit: DISTANCE_UNITS.KILOMETRES, label: 'km' };
  }
  return { unit: DISTANCE_UNITS.METRES, label: 'm' };
}

function formatAstronomicalPoint(position) {
  const magnitude = position.toVector3().length();
  const unit = formatUnit(magnitude);
  const values = position
    .toVector3()
    .toArray()
    .map((component) => fromMetres(component, unit.unit).toPrecision(4));
  return `${values.join(', ')} ${unit.label}`;
}
