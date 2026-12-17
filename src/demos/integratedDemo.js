import * as THREE from 'three';
import {
  PersistentEntityComponent,
  MeshRendererComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import {
  CHARACTER_BINDINGS,
  CharacterComponent,
  CharacterSystem,
} from '../engine/controllers/characterSystem.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../engine/controllers/controllerOwnership.js';
import { FirstPersonCamera } from '../engine/cameras/firstPersonCamera.js';
import { FlightCamera } from '../engine/cameras/flightCamera.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../engine/controllers/flightSystem.js';
import {
  InteractionComponent,
  InteractionSystem,
} from '../engine/interactions/interactionSystem.js';
import { ReferenceFrameSystem } from '../engine/coordinates/referenceFrameSystem.js';
import { SeededRandom } from '../engine/procedural/index.js';

const key = (code) => ({ type: 'key', code });
const button = (index) => ({ type: 'button', index });
const axis = (index, scale = 1) => ({ type: 'axis', index, scale });

const INTEGRATED_FLIGHT_BINDINGS = {
  thrust: [key('KeyW'), button(7)],
  brake: [key('KeyS'), button(6)],
  rollLeft: [key('KeyA'), button(4)],
  rollRight: [key('KeyD'), button(5)],
  boost: [key('ShiftLeft'), button(1)],
  pitch: [axis(1, -1)],
  yaw: [axis(0, -1)],
  lookX: [axis(2)],
  lookY: [axis(3)],
  landing: [key('KeyL'), button(3)],
  interact: [key('KeyE'), button(2)],
};

/** Temporary walkable hangar integrating character, interaction and flight systems. */
export class IntegratedDemo {
  constructor(engine, hud, physics) {
    this.engine = engine;
    this.world = engine.world;
    this.hud = hud;
    this.physics = physics;
    this.entities = [];
    this.elapsed = 0;
    this.enabled = true;
    this.lastTarget = null;
    this.flightCamera = new FlightCamera(engine.camera, {
      mode: 'cockpit',
      cockpitOffset: [0, 1.4, 0.1],
    });
    this.flightCamera.mode = 'cockpit';
    this.characterCamera = new FirstPersonCamera(engine.camera, {
      headBob: true,
    });
    this.flightCamera.initialized = false;
    this.materials = {
      floor: new THREE.MeshStandardMaterial({
        color: 0x293f4c,
        flatShading: true,
        roughness: 1,
      }),
      wall: new THREE.MeshStandardMaterial({
        color: 0x506471,
        flatShading: true,
        roughness: 1,
      }),
      accent: new THREE.MeshStandardMaterial({
        color: 0x27a9b5,
        flatShading: true,
        roughness: 1,
        emissive: 0x06353b,
      }),
      ship: new THREE.MeshStandardMaterial({
        color: 0x8db8c0,
        flatShading: true,
        roughness: 1,
      }),
      shipDark: new THREE.MeshStandardMaterial({
        color: 0x245061,
        flatShading: true,
        roughness: 1,
      }),
      canopy: new THREE.MeshStandardMaterial({
        color: 0x38b9c9,
        flatShading: true,
        roughness: 0.4,
        emissive: 0x07343b,
      }),
    };

    this.environment = new THREE.Group();
    this.environment.add(new THREE.HemisphereLight(0xbdeeff, 0x14202c, 1.4));
    const hangarLight = new THREE.DirectionalLight(0xffedc4, 2.2);
    hangarLight.position.set(-6, 12, 8);
    this.environment.add(hangarLight);
    engine.scene.add(this.environment);

    engine.input.registerContext('integrated.character', CHARACTER_BINDINGS);
    engine.input.registerContext(
      'integrated.flight',
      INTEGRATED_FLIGHT_BINDINGS,
    );
    this.frames = this.world.addSystem(new ReferenceFrameSystem(this.world));
    this.world.addSystem(physics);
    this.characterSystem = this.world.addSystem(new CharacterSystem(physics));

    this.createHangar();
    this.createSpaceEnvironment();
    this.createPlayerAndShip();

    this.cameraSystem = {
      fixedUpdate: (delta, input) => this.fixedUpdate(delta, input),
      update: (delta, input, alpha) => this.update(delta, input, alpha),
    };
    this.world.addSystem(this.cameraSystem);
    this.interactionSystem = this.world.addSystem(
      new InteractionSystem(this.world, engine.camera, {
        getActor: () => this.player,
        onPrompt: (prompt) => {
          this.hud.prompt.textContent = prompt ? `[E] ${prompt}` : '';
        },
      }),
    );
    this.flightSystem = this.world.addSystem(new FlightSystem(physics));
  }

  createHangar() {
    this.hangarDecorations = new THREE.Group();
    this.environment.add(this.hangarDecorations);
    this.box('Hangar floor', [0, -0.25, 0], [32, 0.5, 44], 'floor');
    this.box('West wall', [-16, 5, 0], [0.5, 10, 44], 'wall');
    this.box('East wall', [16, 5, 0], [0.5, 10, 44], 'wall');
    this.box('Rear wall', [0, 5, 22], [32, 10, 0.5], 'wall');
    this.box('Entrance left wall', [-11, 5, -22], [10, 10, 0.5], 'wall');
    this.box('Entrance right wall', [11, 5, -22], [10, 10, 0.5], 'wall');
    this.box('West roof', [-8, 10, 0], [16, 0.5, 44], 'wall');
    this.box('East roof', [8, 10, 0], [16, 0.5, 44], 'wall');
    this.box('Entrance lintel', [0, 9.5, -22], [12, 1, 0.5], 'accent');

    const landingPad = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.04, 16),
      this.materials.accent,
    );
    landingPad.position.set(0, 0.025, 0);
    this.hangarDecorations.add(landingPad);
    for (const x of [-5, 5]) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.045, 12),
        this.materials.canopy,
      );
      strip.position.set(x, 0.05, 0);
      this.hangarDecorations.add(strip);
    }

    const entranceGlow = new THREE.Mesh(
      new THREE.BoxGeometry(11, 0.12, 0.12),
      this.materials.canopy,
    );
    entranceGlow.position.set(0, 8.9, -21.7);
    this.hangarDecorations.add(entranceGlow);
  }

  createSpaceEnvironment() {
    const random = new SeededRandom('integrated-hangar-space');
    const positions = [];
    for (let index = 0; index < 1400; index++) {
      positions.push(
        random.float(-500, 500),
        random.float(20, 200),
        random.float(-700, 500),
      );
    }
    const stars = new THREE.BufferGeometry();
    stars.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    );
    this.environment.add(
      new THREE.Points(
        stars,
        new THREE.PointsMaterial({
          color: 0xb9e8ff,
          size: 1.2,
          sizeAttenuation: false,
        }),
      ),
    );
    const markerGeometry = new THREE.OctahedronGeometry(4, 0);
    const markerMaterial = new THREE.MeshStandardMaterial({
      color: 0xd7a765,
      flatShading: true,
    });
    for (let index = 0; index < 7; index++) {
      const marker = new THREE.Mesh(markerGeometry, markerMaterial);
      marker.position.set(
        random.float(-180, 180),
        random.float(30, 90),
        -280 - index * 75,
      );
      this.environment.add(marker);
    }
  }

  createPlayerAndShip() {
    this.player = this.world.createEntity('Hangar pilot');
    this.entities.push(this.player);
    this.world.addComponent(
      this.player,
      new PersistentEntityComponent('demo.player'),
    );
    this.playerTransform = this.world.addComponent(
      this.player,
      new TransformComponent({
        position: new THREE.Vector3(0, 1.2, 14),
      }),
    );
    this.character = this.world.addComponent(
      this.player,
      new CharacterComponent(),
    );
    this.world.addComponent(
      this.player,
      new PlayerControllerComponent('integrated.character'),
    );
    this.world.addComponent(this.player, new ControlTargetComponent());

    this.shipEntity = this.world.createEntity('Temporary hangar spacecraft');
    this.entities.push(this.shipEntity);
    this.world.addComponent(
      this.shipEntity,
      new PersistentEntityComponent('demo.spaceship'),
    );
    this.shipTransform = this.world.addComponent(
      this.shipEntity,
      new TransformComponent({
        position: new THREE.Vector3(0, 0.65, 0),
      }),
    );
    this.world.addComponent(this.shipEntity, new SpaceshipFlightComponent());
    this.shipState = this.world.addComponent(
      this.shipEntity,
      new SpaceshipStateComponent({
        landingPosition: new THREE.Vector3(0, 0.65, 0),
      }),
    );
    this.world.addComponent(this.shipEntity, new VehicleCollisionComponent());
    this.world.addComponent(this.shipEntity, new ControlTargetComponent());
    this.seat = this.world.addComponent(
      this.shipEntity,
      new PilotSeatComponent({
        position: new THREE.Vector3(0, 1.35, 0),
        context: 'integrated.flight',
        exitPositions: [
          new THREE.Vector3(3.2, 0.27, 0),
          new THREE.Vector3(-3.2, 0.27, 0),
          new THREE.Vector3(0, 0.27, 3.1),
        ],
      }),
    );
    const shipObject = this.createShipModel();
    this.shipObject = shipObject;
    this.world.addComponent(
      this.shipEntity,
      new MeshRendererComponent(shipObject),
    );
    this.physics.createBox(
      this.shipEntity,
      new THREE.Vector3(2.4, 0.55, 2.1),
      this.shipTransform,
    );

    this.ownership = this.world.addSystem(
      new ControllerOwnership(this.world, this.engine.input, this.frames),
    );
    this.ownership.claimCharacter(this.player);

    this.world.addComponent(
      this.shipEntity,
      new InteractionComponent({
        prompt: 'BOARD SHIP',
        distance: 7,
        available: (world, vehicle, actor) =>
          actor === this.player &&
          this.world.getComponent(actor, PlayerControllerComponent).target ===
            actor &&
          this.seat.occupant === null &&
          this.shipState.state === SpaceshipStateComponent.LANDED &&
          this.world.getComponent(vehicle, ControlTargetComponent).owner ===
            null,
        interact: (_world, vehicle, actor) =>
          this.ownership.enterVehicle(actor, vehicle),
      }),
    );

    this.exitEntity = this.world.createEntity('Ship exit position');
    this.entities.push(this.exitEntity);
    this.world.addComponent(
      this.exitEntity,
      new PersistentEntityComponent('demo.ship-exit'),
    );
    this.world.addComponent(this.exitEntity, new TransformComponent());
    this.frames.attach(this.exitEntity, this.shipEntity, {
      position: new THREE.Vector3(0, 1.35, 1.2),
      rotation: new THREE.Quaternion(),
    });
    this.world.addComponent(
      this.exitEntity,
      new InteractionComponent({
        prompt: 'EXIT SHIP',
        distance: 3,
        mode: 'proximity',
        available: (_world, _target, actor) =>
          actor === this.player &&
          this.world.getComponent(actor, PlayerControllerComponent).target ===
            this.shipEntity &&
          this.shipState.state === SpaceshipStateComponent.LANDED &&
          this.ownership.canExitVehicle(actor, {
            isSafePosition: (position, rotation, vehicle) =>
              this.isSafeExitPosition(position, rotation, vehicle),
          }),
        interact: (_world, _target, actor) =>
          this.ownership.exitVehicle(actor, {
            isSafePosition: (position, rotation, vehicle) =>
              this.isSafeExitPosition(position, rotation, vehicle),
          }),
      }),
    );
  }

  createShipModel() {
    const ship = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(3.1, 0.65, 4.2),
      this.materials.ship,
    );
    hull.position.y = 0.1;
    ship.add(hull);
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(1.05, 1.8, 5),
      this.materials.ship,
    );
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0.08, -2.6);
    ship.add(nose);
    const wing = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 0.18, 1.25),
      this.materials.shipDark,
    );
    wing.position.set(0, -0.05, 0.6);
    ship.add(wing);
    const canopy = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.85, 0),
      this.materials.canopy,
    );
    canopy.scale.set(0.8, 0.55, 1.2);
    canopy.position.set(0, 0.68, -0.15);
    ship.add(canopy);
    return ship;
  }

  box(name, position, size, materialName) {
    const entity = this.world.createEntity(name);
    this.entities.push(entity);
    const transform = this.world.addComponent(
      entity,
      new TransformComponent({
        position: new THREE.Vector3(...position),
      }),
    );
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(...size),
      this.materials[materialName],
    );
    this.world.addComponent(entity, new MeshRendererComponent(mesh));
    this.physics.createBox(
      entity,
      new THREE.Vector3(...size).multiplyScalar(0.5),
      transform,
    );
    return entity;
  }

  isSafeExitPosition(position, rotation, vehicle) {
    const config = this.character.config;
    return this.physics.capsuleClear(
      this.player,
      position,
      rotation,
      config.standingHalfHeight,
      config.radius,
      new Set([vehicle]),
    );
  }

  fixedUpdate(_delta, input) {
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    const piloting = controller.target === this.shipEntity;
    if (piloting !== (this.lastTarget === this.shipEntity)) {
      const flight = this.world.getComponent(
        this.shipEntity,
        SpaceshipFlightComponent,
      );
      Object.assign(flight.controls, {
        pitch: 0,
        yaw: 0,
        roll: 0,
        thrust: 0,
        brake: 0,
        boost: false,
      });
      flight.landingRequested = false;
      this.flightCamera.initialized = false;
      this.lastTarget = piloting ? this.shipEntity : this.player;
    }
    const flight = this.world.getComponent(
      this.shipEntity,
      SpaceshipFlightComponent,
    );
    if (!piloting) return;
    if (!this.enabled) {
      Object.assign(flight.controls, {
        pitch: 0,
        yaw: 0,
        roll: 0,
        thrust: 0,
        brake: 1,
        boost: false,
      });
      flight.landingRequested = false;
      return;
    }

    const action = (name) => input.getAction(name);
    const mouse =
      typeof document !== 'undefined' &&
      document.pointerLockElement === input.canvas
        ? input.getMouseDelta()
        : { x: 0, y: 0 };
    const usePad = input.activeDevice === 'gamepad';
    Object.assign(flight.controls, {
      pitch: usePad ? action('pitch').value : -mouse.y * 0.003,
      yaw: usePad ? action('yaw').value : -mouse.x * 0.003,
      roll: action('rollLeft').value - action('rollRight').value,
      thrust: action('thrust').value,
      brake: action('brake').value,
      boost: action('boost').held,
    });
    flight.landingRequested = action('landing').pressed;
  }

  update(delta, input, alpha = 1) {
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    const target = controller.target;
    const transform = this.engine.renderSystem.getInterpolatedTransform(
      target,
      alpha,
    );
    if (target === this.shipEntity) {
      this.flightCamera.update(delta, transform, this.seat);
    } else {
      this.characterCamera.update(transform, delta, this.character);
    }

    const flight = this.world.getComponent(
      this.shipEntity,
      SpaceshipFlightComponent,
    );
    this.shipObject.visible = target !== this.shipEntity;
    this.hud.speed.textContent = Math.round(flight.speed);
    this.hud.state.textContent = this.shipState.state.toUpperCase();
    this.hud.device.textContent = input.activeDevice.toUpperCase();
  }

  dispose() {
    this.world.removeSystem(this.interactionSystem);
    this.world.removeSystem(this.flightSystem);
    this.world.removeSystem(this.cameraSystem);
    this.world.removeSystem(this.characterSystem);
    for (const entity of this.entities) this.world.destroyEntity(entity);
    this.world.removeSystem(this.ownership);
    this.world.removeSystem(this.frames);
    this.world.removeSystem(this.physics);
    this.engine.input.unregisterContext('integrated.flight');
    this.engine.input.unregisterContext('integrated.character');
    this.engine.scene.remove(this.environment);
    const sharedMaterials = new Set(Object.values(this.materials));
    this.environment.traverse((object) => {
      object.geometry?.dispose();
      if (Array.isArray(object.material))
        object.material.forEach((material) => {
          if (!sharedMaterials.has(material)) material.dispose();
        });
      else if (object.material && !sharedMaterials.has(object.material))
        object.material.dispose();
    });
  }
}
